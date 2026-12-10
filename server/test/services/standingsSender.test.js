// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { pointsTablesRepo } from '../../src/db/repos/pointsTables.js';
import { createHub } from '../../src/realtime/hub.js';
import { createStandingsSender, STANDINGS_EVERY_MS } from '../../src/services/standingsSender.js';
import { createSync } from '../../src/services/sync.js';
import { liveClient } from '../../src/services/syncSender.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, aMember, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { startFakeLive } from '../helpers/fakeLive.js';

const KEY = 'test-club-key-0001';
const OTHER_KEY = 'other-club-key-0002';

/**
 * A club with a key, a 2027 season with two counting events (the first published) where Ada
 * and Bea each finished once, and a standings sender pointed at a fake live server.
 * @param {import('node:test').TestContext} t
 */
async function setup(t) {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home', [OTHER_KEY]: 'home' } });
  let now = 1_800_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id, { year: 2027 });
  pointsTablesRepo(db).replace(season.id, { class: [10, 9, 8], pax: [10, 9, 8] });
  const ada = aMember(db, club.id, { firstName: 'Ada', lastName: 'Lane' });
  const bea = aMember(db, club.id, { firstName: 'Bea', lastName: 'Moss' });
  const timing = createTimingService({ db, hub: createHub({ clock }), clock });
  const who = { actor: 'keeper' };
  /** @param {string} date @param {number} eventNumber */
  const makeEvent = (date, eventNumber) => {
    const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { date, eventNumber });
    aParticipant(db, event.id, {
      carNumber: '1',
      memberId: ada.id,
      firstName: 'Ada',
      lastName: 'Lane',
    });
    aParticipant(db, event.id, {
      carNumber: '2',
      memberId: bea.id,
      firstName: 'Bea',
      lastName: 'Moss',
    });
    return event;
  };
  /** @param {number} eventId @param {string} car @param {number} rawMs */
  const finish = (eventId, car, rawMs) => {
    assert.equal(timing.apply(eventId, 'queueAdd', { carNumber: car, session: 1 }, who).ok, true);
    assert.equal(timing.apply(eventId, 'finishNext', { rawMs }, who).ok, true);
  };
  const first = makeEvent('2027-04-11', 1);
  const second = makeEvent('2027-05-02', 2);
  finish(first.id, '1', 50_000);
  finish(first.id, '2', 51_000);
  const sync = createSync({ db, clock });
  sync.setClubKey(club.id, KEY);
  /** @type {{ msg: string, fields: any }[]} */
  const warnings = [];
  const log = /** @type {any} */ ({
    warn: (/** @type {string} */ msg, /** @type {any} */ fields) => warnings.push({ msg, fields }),
    error: () => {},
  });
  const sender = createStandingsSender({
    db,
    sync,
    client: liveClient({ baseUrl: live.url, clock }),
    clock,
    log,
  });
  t.after(() => sender.stop());
  return {
    db,
    club,
    season,
    first,
    second,
    sync,
    sender,
    live,
    warnings,
    finish,
    tick: (/** @type {number} */ ms) => {
      now += ms;
    },
    /** What live holds for the 2027 season. */
    held: () => live.state.standings.get('home:2027'),
    /** Standings requests live got. */
    standingsRequests: () => live.state.requests.filter((r) => r.path.includes('/standings')),
  };
}

test('nothing goes out until one of the season’s events is published', async (t) => {
  const { sender, standingsRequests } = await setup(t);
  assert.equal(await sender.sendNow(), true);
  assert.equal(standingsRequests().length, 0);
});

test('a published season goes out whole, once, and again when a finish changes it', async (t) => {
  const { sync, sender, first, second, held, standingsRequests, finish, tick } = await setup(t);
  const liveId = sync.publish(first.id)?.liveId;
  assert.equal(await sender.sendNow(), true);
  const sent = held();
  assert.ok(sent?.body);
  assert.equal(sent.body.year, 2027);
  assert.equal(sent.body.epoch, sync.epoch());
  assert.deepEqual(sent.body.events, [
    { liveId, date: '2027-04-11', name: sent.body.events[0].name, eventNumber: 1 },
    { liveId: null, date: '2027-05-02', name: sent.body.events[1].name, eventNumber: 2 },
  ]);
  // Both are entered at the second event but haven't run: 0 points there, not null.
  assert.deepEqual(
    sent.body.boards.pax.map((/** @type {any} */ e) => [e.name, e.rank, e.points]),
    [
      ['Ada Lane', 1, [10000, 0]],
      ['Bea Moss', 2, [9000, 0]],
    ],
  );
  assert.doesNotMatch(JSON.stringify(sent.body), /memberId/);
  assert.equal(sender.status().state, 'ok');

  // Nothing changed: nothing goes.
  tick(STANDINGS_EVERY_MS);
  assert.equal(await sender.sendNow(), true);
  assert.equal(standingsRequests().length, 1);

  // Bea beats Ada at the second event (not published itself: still counts).
  finish(second.id, '2', 49_000);
  finish(second.id, '1', 52_000);
  tick(STANDINGS_EVERY_MS);
  assert.equal(await sender.sendNow(), true);
  assert.equal(standingsRequests().length, 2);
  const again = held();
  assert.ok(again && again.seq > sent.seq);
  assert.deepEqual(
    again.body.boards.pax.map((/** @type {any} */ e) => [e.name, e.points]),
    [
      ['Ada Lane', [10000, 9000]],
      ['Bea Moss', [9000, 10000]],
    ],
  );
});

test('a restore (new epoch) or a new key sends the season again', async (t) => {
  const { sync, sender, first, club, held, standingsRequests } = await setup(t);
  sync.publish(first.id);
  await sender.sendNow();
  sync.afterRestore();
  await sender.sendNow();
  assert.equal(standingsRequests().length, 2);
  assert.equal(held()?.epoch, sync.epoch());
  sync.setClubKey(club.id, OTHER_KEY);
  await sender.sendNow();
  assert.equal(standingsRequests().length, 3);
  assert.equal(standingsRequests()[2].key, OTHER_KEY);
});

test('a season with no published event left is taken off live, once', async (t) => {
  const { db, sync, sender, first, held, standingsRequests } = await setup(t);
  sync.publish(first.id);
  await sender.sendNow();
  eventsRepo(db).remove(first.id);
  assert.equal(await sender.sendNow(), true);
  const removal = standingsRequests().at(-1);
  assert.equal(removal?.path, '/api/v1/standings/2027');
  assert.deepEqual(Object.keys(removal?.body ?? {}).sort(), ['epoch', 'protocol', 'seq']);
  assert.equal(held()?.body, null);
  await sender.sendNow();
  assert.equal(standingsRequests().length, 2);
});

test('a removal never goes with a different key: the old season is forgotten instead', async (t) => {
  const { db, sync, sender, first, club, standingsRequests } = await setup(t);
  sync.publish(first.id);
  await sender.sendNow();
  sync.setClubKey(club.id, OTHER_KEY);
  eventsRepo(db).remove(first.id);
  await sender.sendNow();
  assert.equal(standingsRequests().length, 1);
});

test('a body live refuses (400) is logged and not sent again', async (t) => {
  const { sync, sender, first, live, warnings, standingsRequests } = await setup(t);
  sync.publish(first.id);
  live.state.standingsFailWith.push({ status: 400 });
  assert.equal(await sender.sendNow(), true);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].fields.status, 400);
  await sender.sendNow();
  assert.equal(standingsRequests().length, 1);
});

test('when live can’t be reached or fails, the season waits for the next pass', async (t) => {
  const { sync, sender, first, live, held } = await setup(t);
  sync.publish(first.id);
  live.state.down = true;
  assert.equal(await sender.sendNow(), false);
  assert.equal(sender.status().state, 'offline');
  live.state.down = false;
  live.state.standingsFailWith.push({ status: 500 });
  assert.equal(await sender.sendNow(), false);
  assert.equal(sender.status().state, 'error');
  assert.equal(held(), undefined);
  assert.equal(await sender.sendNow(), true);
  assert.ok(held()?.body);
});

test('failures are logged once per run of the same failure, with the club and year', async (t) => {
  const { sync, sender, first, club, live, warnings } = await setup(t);
  sync.publish(first.id);
  live.state.down = true;
  await sender.sendNow();
  await sender.sendNow();
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].fields.clubId, club.id);
  assert.equal(warnings[0].fields.year, 2027);
  live.state.down = false;
  live.state.standingsFailWith.push({ status: 500 });
  await sender.sendNow();
  assert.equal(warnings.length, 2);
  assert.equal(warnings[1].fields.status, 500);
});

test('seq never goes back across a restart, even when the clock does', async (t) => {
  const { db, sync, sender, first, second, live, held, finish, tick } = await setup(t);
  sync.publish(first.id);
  await sender.sendNow();
  const before = held()?.seq ?? 0;
  await sender.stop();
  tick(-3_600_000);
  // A new sender, as after a restart, with the clock an hour behind.
  const restarted = createStandingsSender({
    db,
    sync,
    client: liveClient({ baseUrl: live.url, clock: () => 0 }),
    clock: () => before - 3_600_000,
  });
  finish(second.id, '1', 49_000);
  assert.equal(await restarted.sendNow(), true);
  assert.ok((held()?.seq ?? 0) > before);
  assert.ok(held()?.body.boards.pax[0].points[1] > 0);
});
