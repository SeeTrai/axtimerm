// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { syncRepo } from '../../src/db/repos/sync.js';
import { createSync } from '../../src/services/sync.js';
import {
  createSyncSender,
  FIRST_BACKOFF_MS,
  liveClient,
  MAX_BACKOFF_MS,
  SEND_EVERY_MS,
} from '../../src/services/syncSender.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { startFakeLive } from '../helpers/fakeLive.js';

const KEY = 'test-club-key-0001';

/**
 * A club with a published event of three drivers, RM's sync and a sender pointed at a fake
 * live server. Timers are manual: tests run passes with `sendNow`, or step `timers`.
 * @param {import('node:test').TestContext} t
 */
async function setup(t) {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home', 'away-club-key-0002': 'away' } });
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  for (const n of ['1', '2', '3']) aParticipant(db, event.id, { carNumber: n });
  const sync = createSync({ db, clock });
  sync.setClubKey(club.id, KEY);
  const state = sync.publish(event.id);
  const timing = createTimingService({ db, clock });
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
  const sender = createSyncSender({
    sync,
    client: liveClient({ baseUrl: live.url, clock }),
    clock,
    timers,
  });
  t.after(() => sender.stop());
  return {
    db,
    club,
    season,
    event,
    liveId: /** @type {string} */ (state?.liveId),
    sync,
    sender,
    timing,
    live,
    scheduled,
    tick: (/** @type {number} */ ms) => {
      now += ms;
    },
    /** A finish for car `n`. @param {string} n @param {number} rawMs */
    run(n, rawMs) {
      timing.apply(event.id, 'queueAdd', { carNumber: n, session: 1 }, { actor: 't' });
      timing.apply(event.id, 'finishNext', { rawMs }, { actor: 't' });
    },
    /** Runs the next scheduled pass and returns the wait it scheduled after it. */
    async step() {
      const next = scheduled.shift();
      assert.ok(next, 'a pass is scheduled');
      next.fn();
      // The pass is async; wait for it and the follow-up schedule.
      for (let i = 0; i < 50 && scheduled.length === 0; i++) {
        await new Promise((r) => setImmediate(r));
      }
      return scheduled[0]?.ms;
    },
  };
}

test('the first send carries the whole event, then only changes, and the server matches RM', async (t) => {
  const s = await setup(t);
  assert.equal(await s.sender.sendNow(), true);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
  assert.equal(s.live.state.requests[0].key, KEY);
  assert.equal(s.live.state.requests[0].body.events[0].full, true);
  s.run('1', 45_000);
  s.run('2', 44_000);
  assert.equal(await s.sender.sendNow(), true);
  const last = s.live.state.requests.at(-1)?.body.events[0];
  assert.equal(last.full, false);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
  assert.deepEqual(syncRepo(s.db).pending(), []);
  const state = s.sync.state(s.event.id);
  assert.equal(state?.liveUrl, `https://home.test/e/${s.liveId}`);
  assert.equal(s.sender.status().state, 'ok');
});

test('an outage keeps every change, and they all arrive when the connection is back', async (t) => {
  const s = await setup(t);
  await s.sender.sendNow();
  s.live.state.down = true;
  s.run('1', 45_000);
  assert.equal(await s.sender.sendNow(), false);
  assert.equal(s.sender.status().state, 'offline');
  assert.match(String(s.sync.state(s.event.id)?.lastError), /could not be reached/);
  s.run('2', 44_000);
  s.run('1', 43_000);
  participantsRepo(s.db).update(participantsRepo(s.db).listByEvent(s.event.id)[2].id, {
    firstName: 'Late',
  });
  assert.equal(await s.sender.sendNow(), false);
  s.live.state.down = false;
  assert.equal(await s.sender.sendNow(), true);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
  assert.equal(s.sync.state(s.event.id)?.lastError, null);
});

test('a batch the server took but whose answer was lost is sent again without harm', async (t) => {
  const s = await setup(t);
  await s.sender.sendNow();
  s.run('1', 45_000);
  s.live.state.dropReplies = 1;
  assert.equal(await s.sender.sendNow(), false);
  assert.ok(syncRepo(s.db).pending().length > 0, 'RM does not know it arrived');
  s.run('1', 44_000);
  assert.equal(await s.sender.sendNow(), true);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
  // A late copy of the first batch changes nothing: its ids are older than what the server has.
  const firstDelta = s.live.state.requests[1].body;
  const before = s.live.event(s.liveId);
  await fetch(`${s.live.url}/api/v1/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(firstDelta),
  });
  assert.deepEqual(s.live.event(s.liveId), before);
});

test('one club failing does not hold up another', async (t) => {
  const s = await setup(t);
  const away = aClub(s.db);
  const awaySeason = aSeason(s.db, away.id);
  const awayEvent = anEvent(s.db, { clubId: away.id, seasonId: awaySeason.id });
  aParticipant(s.db, awayEvent.id);
  s.sync.setClubKey(away.id, 'away-club-key-0002');
  const awayLive = /** @type {string} */ (s.sync.publish(awayEvent.id)?.liveId);
  // The first request (the home club's) is refused; the away club's goes through.
  s.live.state.failWith.push({ status: 401 });
  assert.equal(await s.sender.sendNow(), false);
  assert.deepEqual(s.live.event(awayLive), s.sync.snapshot(awayEvent.id));
  assert.equal(s.live.event(s.liveId), null);
  assert.match(String(s.sync.state(s.event.id)?.lastError), /did not accept the club key/);
  assert.equal(s.sender.status().state, 'error');
  assert.equal(await s.sender.sendNow(), true);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
});

test('the server can ask for an event whole again', async (t) => {
  const s = await setup(t);
  await s.sender.sendNow();
  s.run('1', 45_000);
  s.live.state.askResync.add(s.liveId);
  await s.sender.sendNow();
  assert.equal(s.sync.state(s.event.id)?.needsFull, true);
  await s.sender.sendNow();
  assert.equal(s.live.state.requests.at(-1)?.body.events[0].full, true);
  assert.equal(s.sync.state(s.event.id)?.needsFull, false);
});

test('waits grow after each failure up to a minute, and drop back after a success', async (t) => {
  const s = await setup(t);
  s.live.state.down = true;
  s.sender.start();
  assert.equal(s.scheduled[0].ms, 0);
  const waits = [];
  for (let i = 0; i < 7; i++) waits.push(await s.step());
  assert.deepEqual(waits, [
    FIRST_BACKOFF_MS,
    FIRST_BACKOFF_MS * 2,
    FIRST_BACKOFF_MS * 4,
    FIRST_BACKOFF_MS * 8,
    FIRST_BACKOFF_MS * 16,
    MAX_BACKOFF_MS,
    MAX_BACKOFF_MS,
  ]);
  s.live.state.down = false;
  assert.equal(await s.step(), SEND_EVERY_MS);
  assert.deepEqual(s.live.event(s.liveId), s.sync.snapshot(s.event.id));
  // Resync and a new key don't wait out a backoff.
  s.sender.kick();
  assert.equal(s.scheduled.length, 1);
  assert.equal(s.scheduled[0].ms, 0);
});

test('a "slow down" answer is waited out', async (t) => {
  const s = await setup(t);
  s.live.state.failWith.push({ status: 429, retryAfter: '30' });
  s.sender.start();
  assert.equal(await s.step(), 30_000);
  assert.match(String(s.sender.status().message), /slow down/);
});

test('the key check names the club, or says what is wrong', async (t) => {
  const s = await setup(t);
  const client = liveClient({ baseUrl: s.live.url });
  const hello = await client.hello(KEY);
  assert.equal(hello.club.slug, 'home');
  await assert.rejects(client.hello('wrong-key-wrong-key'), /did not accept the club key/);
  const nowhere = liveClient({ baseUrl: 'http://127.0.0.1:9' });
  await assert.rejects(nowhere.hello(KEY), /could not be reached/);
});
