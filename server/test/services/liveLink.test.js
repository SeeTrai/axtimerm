// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncLinksRepo } from '../../src/db/repos/syncLinks.js';
import {
  CODE_RETRY_MS,
  createLiveLink,
  GIVE_UP_MS,
  LiveLinkError,
  MAX_SERVER_WAIT_MS,
  REVIEW_MS,
  REVIEW_POLL_MS,
  tidyCode,
} from '../../src/services/liveLink.js';
import { createSync } from '../../src/services/sync.js';
import { liveClient } from '../../src/services/syncSender.js';
import { aClub } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { startFakeLive } from '../helpers/fakeLive.js';

const KEY = 'test-club-key-0001';
const INSTALL = { id: '7b3c1f0e-9d2a-4c55-8e61-1a2b3c4d5e6f', name: 'Trailer Pi' };
const PREFILL = {
  club: { name: 'Home Autocross', shortName: 'home' },
  contact: { name: 'Pat Admin', email: 'pat@example.test' },
};

/**
 * A club, RM's sync and the link service against a fake live server. Time moves only with
 * `tick`; passes run with `link.passNow()`.
 * @param {import('node:test').TestContext} t
 */
async function setup(t, { timers = undefined } = /** @type {{ timers?: any }} */ ({})) {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home' } });
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db, { shortName: 'home' });
  const sync = createSync({ db, clock });
  let kicks = 0;
  const client = liveClient({ baseUrl: live.url, clock, installId: INSTALL.id });
  const link = createLiveLink({
    db,
    sync,
    sender: { kick: () => kicks++ },
    client,
    install: INSTALL,
    clock,
    timers,
  });
  t.after(() => link.stop());
  return {
    db,
    club,
    sync,
    live,
    link,
    client,
    kicks: () => kicks,
    tick: (/** @type {number} */ ms) => {
      now += ms;
    },
    now: () => now,
  };
}

test('a pairing: RM shows the code, polls, and saves the key once an Admin approves it', async (t) => {
  const { db, club, sync, live, link, kicks, tick, now } = await setup(t);
  const view = await link.startPairing(club.id, PREFILL);
  assert.equal(view.kind, 'pairing');
  assert.equal(view.status, 'waiting');
  assert.equal(view.code, 'PAIR-0001');
  assert.equal(view.url, 'https://live.test/link/PAIR-0001');
  assert.equal(view.expiresAt, now() + 30 * 60_000);
  assert.ok(!JSON.stringify(view).includes('poll-secret'), 'the poll secret stays on the server');
  const start = live.state.requests.find((r) => r.path === '/api/v1/link/start');
  assert.deepEqual(start?.body, {
    protocol: 1,
    rmVersion: start?.body.rmVersion,
    install: INSTALL,
    ...PREFILL,
  });
  assert.equal(start?.key, null, 'link/start goes without a key');

  // Not due yet: nothing is asked.
  await link.passNow();
  assert.equal(live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length, 0);
  tick(5000);
  await link.passNow();
  assert.equal(link.view(club.id)?.status, 'waiting');
  const poll = live.state.requests.find((r) => r.path === '/api/v1/link/poll');
  assert.equal(poll?.key, 'poll-secret-1');

  live.approve('PAIR-0001', 'home');
  tick(5000);
  await link.passNow();
  assert.equal(link.view(club.id), null, 'the link is done');
  assert.equal(sync.clubKey(club.id), KEY);
  assert.deepEqual(sync.liveClub(club.id), { name: 'Club home', url: 'https://home.test' });
  assert.equal(kicks(), 1, 'the sender starts at once');
  assert.equal(live.state.installs.get(INSTALL.id), 'Trailer Pi');
  const audit = db
    .prepare('SELECT actor, action FROM audit_log WHERE club_id = ?')
    .all(club.id)
    .map((r) => ({ ...r }));
  assert.deepEqual(audit, [{ actor: 'system', action: 'sync.key.linked' }]);
});

test('a new club waiting for live’s review is asked about every 10 minutes, for a week', async (t) => {
  const { club, sync, live, link, tick, now } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  live.approve('PAIR-0001', 'home', { review: true });
  tick(5000);
  await link.passNow();
  const review = link.view(club.id);
  assert.equal(review?.status, 'review');
  assert.equal(review?.expiresAt, now() + REVIEW_MS);
  const polls = () => live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length;
  const before = polls();
  tick(REVIEW_POLL_MS - 1);
  await link.passNow();
  assert.equal(polls(), before, 'not asked again before 10 minutes');
  live.finishReview('PAIR-0001');
  tick(1);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), KEY);
});

test('a pairing turned down on live, or one that ran out, says so and stops asking', async (t) => {
  const { club, live, link, tick } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  live.cancel('PAIR-0001');
  tick(5000);
  await link.passNow();
  const cancelled = link.view(club.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.match(String(cancelled?.message), /turned down/);

  // Live says when a pairing has run out.
  await link.startPairing(club.id, PREFILL);
  live.expire('PAIR-0002');
  tick(5000);
  await link.passNow();
  assert.equal(link.view(club.id)?.status, 'expired');
  const polls = live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length;
  tick(60_000);
  await link.passNow();
  assert.equal(
    live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length,
    polls,
    'an expired pairing is not asked about again',
  );
});

test('a pairing approved for review while RM was offline is still collected; RM gives up only after 8 days', async (t) => {
  const { club, sync, live, link, tick } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  live.state.down = true;
  tick(5000);
  await link.passNow();
  // An Admin approves it for review while RM is offline, past the 30-minute code life.
  live.approve('PAIR-0001', 'home', { review: true });
  tick(2 * 60 * 60_000);
  live.state.down = false;
  await link.passNow();
  assert.equal(link.view(club.id)?.status, 'review');
  live.finishReview('PAIR-0001');
  tick(REVIEW_POLL_MS);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), KEY);

  await link.startPairing(club.id, PREFILL);
  live.state.down = true;
  tick(GIVE_UP_MS);
  await link.passNow();
  assert.equal(link.view(club.id)?.status, 'expired');
});

test('while live can’t be reached a pairing keeps waiting and says why; “slow down” is obeyed', async (t) => {
  const { club, sync, live, link, tick } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  live.state.down = true;
  tick(5000);
  await link.passNow();
  const offline = link.view(club.id);
  assert.equal(offline?.status, 'waiting');
  assert.equal(offline?.offline, true);
  assert.match(String(offline?.message), /can’t reach live\.axti\.me/);
  live.state.down = false;
  live.state.linkFailWith.push({ status: 429, retryAfter: '30' });
  tick(5000);
  await link.passNow();
  assert.equal(link.view(club.id)?.offline, false);
  live.approve('PAIR-0001', 'home');
  tick(29_000);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), null, 'waits out Retry-After');
  tick(1000);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), KEY);
});

test('a long Retry-After from live is waited out in full, up to a day', async (t) => {
  const { club, sync, live, link, tick } = await setup(t);
  const code = live.makeConnectCode('home');
  live.state.linkFailWith.push({ status: 429, retryAfter: '3600' });
  await link.saveCode(club.id, code, 'admin');
  tick(3599_000);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), null);
  tick(1000);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), KEY);
  assert.equal(MAX_SERVER_WAIT_MS, 24 * 60 * 60_000);
});

test('cancelling while live is still answering the start leaves nothing behind', async (t) => {
  const { club, link } = await setup(t);
  const starting = link.startPairing(club.id, PREFILL);
  link.cancel(club.id);
  await assert.rejects(starting, LiveLinkError);
  assert.equal(link.view(club.id), null);
});

test('a pairing from a database restored off another computer is dropped, not polled', async (t) => {
  const { db, club, live, link, tick } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  db.prepare("UPDATE sync_links SET install_id = 'another-computer'").run();
  tick(5000);
  const polls = live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length;
  await link.passNow();
  assert.equal(live.state.requests.filter((r) => r.path === '/api/v1/link/poll').length, polls);
  assert.equal(link.view(club.id), null);
});

test('starting a pairing with no internet says to use a connect code', async (t) => {
  const { club, live, link } = await setup(t);
  live.state.down = true;
  await assert.rejects(link.startPairing(club.id, PREFILL), (err) => {
    assert.ok(err instanceof LiveLinkError);
    assert.equal(err.offline, true);
    assert.match(err.message, /connect code/);
    return true;
  });
  assert.equal(link.view(club.id), null);
});

test('an RM 2.3 import’s cloud key goes along with the pairing', async (t) => {
  const { db, club, live, link } = await setup(t);
  syncLinksRepo(db).setRm2Key(club.id, 'old-cloud-key-123');
  await link.startPairing(club.id, { club: PREFILL.club });
  const start = live.state.requests.find((r) => r.path === '/api/v1/link/start');
  assert.equal(start?.body.rm2CloudKey, 'old-cloud-key-123');
  assert.equal(start?.body.contact, undefined, 'no contact when the admin has no email');
});

test('a connect code from live: used at once, or as soon as live can be reached', async (t) => {
  const { club, sync, live, link, tick } = await setup(t);
  const wrong = await link.saveCode(club.id, 'zzzz-zzzz', 'admin');
  assert.equal(wrong.linked, false);
  assert.equal(wrong.link?.status, 'refused');
  assert.match(String(wrong.link?.message), /doesn’t know that connect code/);

  const code = live.makeConnectCode('home');
  live.state.down = true;
  const later = await link.saveCode(club.id, code.toLowerCase(), 'admin');
  assert.equal(later.linked, false);
  assert.equal(later.link?.status, 'waiting');
  assert.equal(later.link?.offline, true);
  assert.equal(later.link?.code, 'ABCD2345');
  live.state.down = false;
  tick(CODE_RETRY_MS - 1);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), null);
  tick(1);
  await link.passNow();
  assert.equal(sync.clubKey(club.id), KEY);
  assert.equal(link.view(club.id), null);
  const redeem = live.state.requests.find(
    (r) => r.path === '/api/v1/link/redeem' && r.body.code === 'ABCD2345',
  );
  assert.deepEqual(redeem?.body.install, INSTALL);

  const now = await link.saveCode(club.id, live.makeConnectCode('home', 'WXYZ6789'), 'admin');
  assert.equal(now.linked, true);
});

test('cancel forgets a link; a newer pairing is not overwritten by an older answer', async (t) => {
  const { club, link, live, tick } = await setup(t);
  await link.startPairing(club.id, PREFILL);
  assert.equal(link.cancel(club.id), true);
  assert.equal(link.view(club.id), null);
  assert.equal(link.cancel(club.id), false);

  await link.startPairing(club.id, PREFILL);
  tick(5000);
  const polling = link.passNow();
  // Started again while the poll is under way.
  await link.startPairing(club.id, PREFILL);
  await polling;
  assert.equal(link.view(club.id)?.code, 'PAIR-0003');
  assert.equal(live.state.pairings.size, 3);
});

test('disconnect forgets the key here and takes this computer off the club’s list', async (t) => {
  const { club, sync, live, link } = await setup(t);
  await link.saveCode(club.id, live.makeConnectCode('home'), 'admin');
  assert.equal(live.state.installs.has(INSTALL.id), true);
  assert.deepEqual(await link.disconnect(club.id), { toldLive: true });
  assert.equal(sync.clubKey(club.id), null);
  assert.equal(live.state.installs.has(INSTALL.id), false);
  const unlink = live.state.requests.find((r) => r.path === '/api/v1/link/install');
  assert.equal(unlink?.key, KEY);

  sync.setClubKey(club.id, KEY);
  live.state.down = true;
  assert.deepEqual(await link.disconnect(club.id), { toldLive: false });
  assert.equal(sync.clubKey(club.id), null, 'forgotten here even when live can’t be told');
});

test('the club key travels with this computer’s install id', async (t) => {
  const { live, client } = await setup(t);
  live.state.installs.set(INSTALL.id, 'Trailer Pi');
  const hello = await client.hello(KEY);
  assert.deepEqual(hello.install, { name: 'Trailer Pi' });
  const sent = live.state.requests.find((r) => r.path === '/api/v1/hello');
  assert.equal(sent?.install, INSTALL.id);
});

test('connect codes are tidied, not rewritten', () => {
  assert.equal(tidyCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(tidyCode('ab cd 23 45'), 'ABCD2345');
});

test('the background poller asks only while a link waits, at live’s interval', async (t) => {
  /** @type {{ ms: number, fn: () => void }[]} */
  const scheduled = [];
  const timers = {
    setTimeout: /** @type {any} */ (
      (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
        const entry = { ms, fn };
        scheduled.push(entry);
        return entry;
      }
    ),
    clearTimeout: /** @type {any} */ (
      (/** @type {any} */ entry) => {
        const i = scheduled.indexOf(entry);
        if (i >= 0) scheduled.splice(i, 1);
      }
    ),
  };
  const { club, sync, live, link, tick } = await setup(t, { timers });
  link.start();
  assert.equal(scheduled.length, 0, 'nothing to wait for, so nothing is scheduled');
  await link.startPairing(club.id, PREFILL);
  assert.deepEqual(
    scheduled.map((e) => e.ms),
    [5000],
  );
  live.approve('PAIR-0001', 'home');
  tick(5000);
  const next = /** @type {{ fn: () => void }} */ (scheduled.shift());
  next.fn();
  for (let i = 0; i < 50 && sync.clubKey(club.id) === null; i++) {
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(sync.clubKey(club.id), KEY);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(scheduled.length, 0, 'done: nothing more is scheduled');
});
