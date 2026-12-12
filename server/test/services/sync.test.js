// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { multiDayRepo } from '../../src/db/repos/multiDay.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { seasonsRepo } from '../../src/db/repos/seasons.js';
import { syncRepo } from '../../src/db/repos/sync.js';
import { createSync } from '../../src/services/sync.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id, { year: 2026 });
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const ada = aParticipant(db, event.id, {
    carNumber: '1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    paxIndexE4: 8570,
    notes: 'owes $40',
    paid: false,
  });
  const bea = aParticipant(db, event.id, { carNumber: '2', paxIndexE4: 8570 });
  let n = 0;
  const sync = createSync({ db, clock, newId: () => `live-${++n}` });
  const timing = createTimingService({ db, clock });
  const who = { actor: 'keeper' };
  return {
    db,
    club,
    season,
    event,
    ids: { ada, bea },
    sync,
    timing,
    who,
    repo: syncRepo(db),
    tick: (/** @type {number} */ ms) => {
      now += ms;
    },
    /** Outbox rows as [kind, rowId, deleted]. */
    outbox: () =>
      syncRepo(db)
        .pending()
        .map((r) => [r.kind, r.rowId, r.deleted]),
  };
}

/** Publish and send the first, whole-event batch, so later tests see only new changes. */
function published(/** @type {ReturnType<typeof setup>} */ s) {
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  const [batch] = s.sync.takeBatches();
  s.sync.ack(batch, { events: [] });
  return s;
}

test('an event that is not published notes nothing', (t) => {
  const s = setup(t);
  const r = s.timing.apply(s.event.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  assert.equal(r.ok, true);
  s.timing.apply(s.event.id, 'finishNext', { rawMs: 45_000 }, s.who);
  assert.deepEqual(s.outbox(), []);
});

test('publishing makes a live id once and asks for the whole event', (t) => {
  const s = setup(t);
  const first = s.sync.publish(s.event.id);
  assert.equal(first?.liveId, 'live-1');
  assert.equal(first?.needsFull, true);
  s.sync.pause(s.event.id);
  assert.equal(s.sync.state(s.event.id)?.enabled, false);
  const again = s.sync.publish(s.event.id);
  assert.equal(again?.liveId, 'live-1', 'the live id is kept');
  assert.equal(again?.enabled, true);
  assert.equal(s.sync.publish(9999), null);
});

test('a finish notes exactly the run, the drivers whose results changed and the stats', (t) => {
  const s = published(setup(t));
  s.timing.apply(s.event.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  const queued = s.outbox().filter(([kind]) => kind === 'run');
  assert.equal(queued.length, 1);
  const runId = queued[0][1];
  s.timing.apply(s.event.id, 'finishNext', { rawMs: 45_000 }, s.who);
  // The run once (coalesced), Ada's results, the stats. Bea has no time, so her line didn't move.
  assert.deepEqual(
    s.outbox().sort(),
    [
      ['participant', s.ids.ada, false],
      ['run', runId, false],
      ['stats', 0, false],
    ].sort(),
  );
});

test('repeated changes to one row coalesce into one, with a newer id', (t) => {
  const s = published(setup(t));
  const participants = participantsRepo(s.db);
  participants.update(s.ids.bea, { firstName: 'Bea' });
  const [first] = s.repo.pending();
  participants.update(s.ids.bea, { firstName: 'Beatrice' });
  participants.update(s.ids.bea, { lastName: 'Smith' });
  const rows = s.repo.pending();
  assert.equal(rows.length, 1);
  assert.ok(rows[0].id > first.id);
});

test('changes to private fields are not noted', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, {
    paid: true,
    checkedIn: true,
    teched: true,
    notes: 'paid cash',
  });
  assert.deepEqual(s.outbox(), []);
});

test('a rolled back change leaves no outbox rows', (t) => {
  const s = published(setup(t));
  assert.throws(() =>
    s.db.transaction(() => {
      participantsRepo(s.db).update(s.ids.ada, { carNumber: '11' });
      assert.equal(s.outbox().length, 1);
      throw new Error('boom');
    }),
  );
  assert.deepEqual(s.outbox(), []);
  // A refused timing operation writes nothing either.
  const refused = s.timing.apply(s.event.id, 'queueRemove', { runId: 12345 }, s.who);
  assert.equal(refused.ok, false);
  assert.deepEqual(s.outbox(), []);
});

test('a removed entry is noted as removed, with its runs', (t) => {
  const s = published(setup(t));
  s.timing.apply(s.event.id, 'queueAdd', { carNumber: '2', session: 1 }, s.who);
  const runId = s.repo.pending().find((r) => r.kind === 'run')?.rowId;
  s.repo.removeSent(s.repo.pending().map((r) => r.id));
  participantsRepo(s.db).remove(s.ids.bea);
  assert.deepEqual(
    s.outbox().sort(),
    [
      ['participant', s.ids.bea, true],
      ['run', runId, true],
    ].sort(),
  );
});

test('event details and run groups are noted as the event', (t) => {
  const s = published(setup(t));
  eventsRepo(s.db).update(s.event.id, { locationName: 'Airfield' });
  eventsRepo(s.db).setSession(s.event.id, 2, null);
  assert.deepEqual(s.outbox(), [['event', 0, false]]);
  s.repo.removeSent(s.repo.pending().map((r) => r.id));
  // Going live and its data counter change all day and are not on the results sheet.
  eventsRepo(s.db).setLive(s.event.id);
  assert.deepEqual(s.outbox(), []);
});

test('a deleted event leaves only its removal, which outlives the event', (t) => {
  const s = published(setup(t));
  s.timing.apply(s.event.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  eventsRepo(s.db).remove(s.event.id);
  const rows = s.repo.pending();
  assert.deepEqual(
    rows.map((r) => [r.kind, r.liveId, r.deleted]),
    [['event', 'live-1', true]],
  );
  assert.equal(s.sync.state(s.event.id), null);
  const [batch] = s.sync.takeBatches();
  assert.deepEqual(batch.body.events, [
    {
      liveId: 'live-1',
      full: false,
      changes: [{ id: rows[0].id, kind: 'event', rowId: 0, deleted: true, data: null }],
    },
  ]);
  s.sync.ack(batch, {});
  assert.deepEqual(s.outbox(), []);
});

test('the first batch is the whole event, with results-sheet fields only', (t) => {
  const s = setup(t);
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  s.timing.apply(s.event.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  s.timing.apply(s.event.id, 'finishNext', { rawMs: 45_000 }, s.who);
  const batches = s.sync.takeBatches();
  assert.equal(batches.length, 1);
  const [batch] = batches;
  assert.equal(batch.key, 'key-1');
  assert.equal(batch.body.protocol, 1);
  const [ev] = batch.body.events;
  assert.equal(ev.liveId, 'live-1');
  assert.equal(ev.full, true);
  const ids = new Set(ev.changes.map((c) => c.id));
  assert.equal(ids.size, 1, 'every row of a whole event carries one change id');
  assert.ok([...ids][0] > Math.max(0, ...s.repo.pending().map((r) => r.id)));
  assert.deepEqual(ev.changes.map((c) => c.kind).sort(), [
    'event',
    'participant',
    'participant',
    'run',
    'stats',
  ]);
  const event = /** @type {any} */ (ev.changes.find((c) => c.kind === 'event')?.data);
  assert.equal(event.seasonName, '2026');
  assert.equal(event.runGroups.length, 7);
  const ada = /** @type {any} */ (
    ev.changes.find((c) => c.kind === 'participant' && c.rowId === s.ids.ada)?.data
  );
  assert.equal(ada.firstName, 'Ada');
  assert.equal(ada.bestMs, 45_000);
  assert.equal(ada.paxIndexE4, 8570);
  const json = JSON.stringify(batch.body);
  for (const secret of ['owes', 'notes', 'paid', 'memberId', 'externalId', 'email', 'teched']) {
    assert.ok(!json.includes(secret), `${secret} must not be sent`);
  }
  s.sync.ack(batch, { events: [{ liveId: 'live-1', url: 'https://club.axti.me/e/1' }] });
  assert.deepEqual(s.outbox(), [], 'the whole event covers the changes noted before it');
  const state = s.sync.state(s.event.id);
  assert.equal(state?.needsFull, false);
  assert.equal(state?.liveUrl, 'https://club.axti.me/e/1');
  assert.equal(state?.lastSentAt, 1_750_000_000_000);
});

test('a change made while a batch is on its way stays for the next one', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  const [batch] = s.sync.takeBatches();
  assert.equal(batch.body.events[0].changes.length, 1);
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '8' });
  s.sync.ack(batch, {});
  const [next] = s.sync.takeBatches();
  const [change] = next.body.events[0].changes;
  assert.equal(/** @type {any} */ (change.data).carNumber, '8');
});

test('a club without a key waits; a deleted club is dropped', (t) => {
  const s = setup(t);
  s.sync.publish(s.event.id);
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  assert.deepEqual(s.sync.takeBatches(), []);
  assert.equal(s.outbox().length, 1);
  clubsRepo(s.db).remove(s.club.id);
  // The event's removal is waiting now, and the club has no key and no row.
  assert.deepEqual(s.outbox(), [['event', 0, true]]);
  assert.deepEqual(s.sync.takeBatches(), []);
  assert.deepEqual(s.outbox(), []);
});

test('the server can ask for an event again, and a failure keeps the changes', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  const [batch] = s.sync.takeBatches();
  s.sync.failed(batch, 'offline');
  assert.equal(s.sync.state(s.event.id)?.lastError, 'offline');
  assert.equal(s.outbox().length, 1);
  const [again] = s.sync.takeBatches();
  s.sync.ack(again, { events: [{ liveId: 'live-1', resync: true }] });
  assert.equal(s.sync.state(s.event.id)?.lastError, null);
  assert.equal(s.sync.state(s.event.id)?.needsFull, true);
  assert.equal(s.sync.takeBatches()[0].body.events[0].full, true);
});

test('after a restore every published event goes whole; a new key does the same', (t) => {
  const s = published(setup(t));
  s.sync.afterRestore();
  assert.equal(s.sync.state(s.event.id)?.needsFull, true);
  const [batch] = s.sync.takeBatches();
  s.sync.ack(batch, {});
  assert.equal(s.sync.state(s.event.id)?.needsFull, false);
  s.sync.setClubKey(s.club.id, 'key-2');
  assert.equal(s.sync.state(s.event.id)?.needsFull, true);
});

test('pausing drops what was waiting and stops noting', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  s.sync.pause(s.event.id);
  assert.deepEqual(s.outbox(), []);
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '8' });
  assert.deepEqual(s.outbox(), []);
});

test('a batch holds at most maxChanges single changes', (t) => {
  const s = published(setup(t));
  for (let i = 0; i < 5; i++) aParticipant(s.db, s.event.id);
  const [batch] = s.sync.takeBatches({ maxChanges: 3 });
  assert.equal(batch.body.events[0].changes.length, 3);
  s.sync.ack(batch, {});
  assert.equal(s.outbox().length, 2);
});

test('the answer to an older whole send does not clear a newer ask for one', (t) => {
  const s = setup(t);
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  const [old] = s.sync.takeBatches();
  // Paused and edited while the batch was on its way, then turned back on.
  s.sync.pause(s.event.id);
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '9' });
  s.sync.publish(s.event.id);
  s.sync.ack(old, {});
  assert.equal(s.sync.state(s.event.id)?.needsFull, true);
  const [next] = s.sync.takeBatches();
  assert.equal(next.body.events[0].full, true);
  s.sync.ack(next, {});
  assert.equal(s.sync.state(s.event.id)?.needsFull, false);
});

test('an answer for a deleted event leaves a new event with its old id alone', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '9' });
  const [batch] = s.sync.takeBatches();
  eventsRepo(s.db).remove(s.event.id);
  // SQLite hands the id out again; the new event is published with a new live id.
  const again = anEvent(s.db, { clubId: s.club.id, seasonId: s.season.id });
  assert.equal(again.id, s.event.id);
  s.sync.publish(again.id);
  s.sync.failed(batch, 'offline');
  s.sync.ack(batch, { events: [{ liveId: 'live-1', url: 'https://old', resync: true }] });
  const state = s.sync.state(again.id);
  assert.equal(state?.liveId, 'live-2');
  assert.equal(state?.lastError, null);
  assert.equal(state?.liveUrl, null);
  assert.equal(state?.needsFull, true);
});

test('a new season year notes the event of its published events', (t) => {
  const s = published(setup(t));
  seasonsRepo(s.db).update(s.season.id, { year: 2027 });
  assert.deepEqual(s.outbox(), [['event', 0, false]]);
  const [batch] = s.sync.takeBatches();
  assert.equal(/** @type {any} */ (batch.body.events[0].changes[0].data).seasonName, '2027');
});

test('changes of a club without a key do not take up the batch ahead of other clubs', (t) => {
  const s = published(setup(t));
  const away = aClub(s.db);
  const awaySeason = aSeason(s.db, away.id);
  const awayEvent = anEvent(s.db, { clubId: away.id, seasonId: awaySeason.id });
  s.sync.publish(awayEvent.id);
  for (let i = 0; i < 5; i++) aParticipant(s.db, awayEvent.id);
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '9' });
  const batches = s.sync.takeBatches({ maxChanges: 3 });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].clubId, s.club.id);
  assert.equal(batches[0].body.events[0].changes.length, 1);
});

test('each club gets its own requests, and each whole event a request of its own', (t) => {
  const s = setup(t);
  const other = aClub(s.db);
  const otherSeason = aSeason(s.db, other.id, { year: 2026 });
  const otherEvent = anEvent(s.db, { clubId: other.id, seasonId: otherSeason.id });
  const second = anEvent(s.db, { clubId: s.club.id, seasonId: s.season.id });
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.setClubKey(other.id, 'key-2');
  for (const id of [s.event.id, second.id, otherEvent.id]) s.sync.publish(id);
  const batches = s.sync.takeBatches();
  assert.deepEqual(
    batches.map((b) => [b.key, b.body.events.length, b.body.events[0].full]),
    [
      ['key-1', 1, true],
      ['key-1', 1, true],
      ['key-2', 1, true],
    ],
  );
  for (const b of batches) s.sync.ack(b, {});

  // The first club's changes fill its own request; the other club's still go.
  for (let i = 0; i < 5; i++) aParticipant(s.db, s.event.id);
  aParticipant(s.db, otherEvent.id);
  const next = s.sync.takeBatches({ maxChanges: 3 });
  assert.deepEqual(
    next.map((b) => [b.key, b.body.events[0].changes.length]),
    [
      ['key-1', 3],
      ['key-2', 1],
    ],
  );
});

test('every request carries the install epoch, and a restore makes a new one', (t) => {
  const s = setup(t);
  let n = 0;
  const sync = createSync({ db: s.db, newEpoch: () => `epoch-${++n}` });
  sync.setClubKey(s.club.id, 'key-1');
  sync.publish(s.event.id);
  const [first] = sync.takeBatches();
  assert.equal(first.body.epoch, 'epoch-1');
  sync.ack(first, {});
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  assert.equal(sync.takeBatches()[0].body.epoch, 'epoch-1', 'kept between sends');
  sync.afterRestore();
  assert.equal(sync.takeBatches()[0].body.epoch, 'epoch-2');
});

test('a failure notes whether the server could be reached', (t) => {
  const s = published(setup(t));
  participantsRepo(s.db).update(s.ids.ada, { carNumber: '7' });
  const [batch] = s.sync.takeBatches();
  s.sync.failed(batch, 'no answer', { offline: true });
  assert.equal(s.sync.state(s.event.id)?.lastErrorOffline, true);
  s.sync.failed(batch, 'key refused');
  assert.equal(s.sync.state(s.event.id)?.lastErrorOffline, false);
  s.sync.failed(batch, 'no answer', { offline: true });
  s.sync.ack(batch, {});
  assert.equal(s.sync.state(s.event.id)?.lastErrorOffline, false);
});

test('a whole send always starts with the event row, every row carrying one id', (t) => {
  const s = setup(t);
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  const [batch] = s.sync.takeBatches();
  const { changes } = batch.body.events[0];
  assert.equal(changes[0].kind, 'event');
  assert.equal(new Set(changes.map((c) => c.id)).size, 1);
});

test('multi-day: day 2 sends combined results and day bests, and a day-1 correction reaches it (P14.7)', (t) => {
  const s = setup(t);
  const sun = anEvent(s.db, { clubId: s.club.id, seasonId: s.season.id }, { date: '2026-05-02' });
  const ada2 = aParticipant(s.db, sun.id, { carNumber: '1', firstName: 'Ada', paxIndexE4: 8570 });
  participantsRepo(s.db).setPreviousDay(ada2, s.ids.ada);
  const days = multiDayRepo(s.db);
  const group = days.create({
    eventId: s.event.id,
    clubId: s.club.id,
    seasonId: s.season.id,
    name: 'Twin',
  });
  days.appendDay(group.id, sun.id);
  s.timing.apply(s.event.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  s.timing.apply(s.event.id, 'finishNext', { rawMs: 50_000 }, s.who);
  s.timing.apply(sun.id, 'queueAdd', { carNumber: '1', session: 1 }, s.who);
  s.timing.apply(sun.id, 'finishNext', { rawMs: 45_000 }, s.who);

  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  s.sync.publish(sun.id);
  const batches = s.sync.takeBatches();
  const all = batches.flatMap((b) => b.body.events);
  const sat = all.find((/** @type {any} */ e) => e.liveId === 'live-1');
  const day2 = all.find((/** @type {any} */ e) => e.liveId === 'live-2');
  const eventOf = (/** @type {any} */ ev) =>
    ev.changes.find((/** @type {any} */ c) => c.kind === 'event').data;
  assert.deepEqual(eventOf(day2).multiDay, {
    name: 'Twin',
    dayNumber: 2,
    pointsFrom: 'combined',
    missingDay: 'unranked',
    days: [
      { liveId: 'live-1', date: s.event.date, name: s.event.name },
      { liveId: 'live-2', date: sun.date, name: sun.name },
    ],
  });
  const adaSun = /** @type {any} */ (day2.changes.find((/** @type {any} */ c) => c.rowId === ada2))
    .data;
  assert.equal(adaSun.combinedMs, 95_000);
  assert.equal(adaSun.rankCombinedOverall, 1);
  assert.deepEqual(adaSun.dayBestMs, [50_000, 45_000]);
  // Day 1's entries carry no combined fields.
  const adaSat = /** @type {any} */ (
    sat.changes.find((/** @type {any} */ c) => c.rowId === s.ids.ada)
  ).data;
  assert.equal('combinedMs' in adaSat, false);
  for (const b of batches) s.sync.ack(b, { events: [] });

  // Cones on day 1 move day 2's combined line: its entry is in the outbox.
  const satRun = runsRepo(s.db)
    .listByEvent(s.event.id)
    .find((r) => r.participantId === s.ids.ada);
  assert.ok(satRun);
  s.timing.apply(s.event.id, 'setCones', { runId: satRun.id, station: 1, cones: 1 }, s.who);
  assert.ok(
    s.repo
      .pending()
      .some((r) => r.eventId === sun.id && r.kind === 'participant' && r.rowId === ada2),
  );
  // Renaming the whole event sends both days' event rows again.
  days.update(group.id, { name: 'Twin Cities' });
  const eventRows = s.repo
    .pending()
    .filter((r) => r.kind === 'event')
    .map((r) => r.eventId);
  assert.deepEqual(eventRows.sort(), [s.event.id, sun.id].sort());
  for (const b of s.sync.takeBatches()) s.sync.ack(b, { events: [] });
  assert.equal(s.repo.pending().length, 0);
  // Each day's event row lists every day's name and date, so a new date on day 2 sends both.
  eventsRepo(s.db).update(sun.id, { date: '2026-05-03' });
  const afterDate = s.repo
    .pending()
    .filter((r) => r.kind === 'event')
    .map((r) => r.eventId);
  assert.deepEqual(afterDate.sort(), [s.event.id, sun.id].sort());
});

test('an event that is not a day sends multiDay null and no combined fields', (t) => {
  const s = setup(t);
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  const [batch] = s.sync.takeBatches();
  const ev = /** @type {any} */ (batch.body.events[0]);
  assert.equal(ev.changes.find((/** @type {any} */ c) => c.kind === 'event').data.multiDay, null);
  const p = ev.changes.find((/** @type {any} */ c) => c.kind === 'participant').data;
  assert.equal('combinedMs' in p, false);
  assert.equal('dayBestMs' in p, false);
});

test('multi-day: a relinked day-2 entry goes again, even when no combined value moves (P14.7)', (t) => {
  const s = setup(t);
  const sun = anEvent(s.db, { clubId: s.club.id, seasonId: s.season.id }, { date: '2026-05-02' });
  const ada2 = aParticipant(s.db, sun.id, { carNumber: '1', paxIndexE4: 8570 });
  const parts = participantsRepo(s.db);
  parts.setPreviousDay(ada2, s.ids.ada);
  const days = multiDayRepo(s.db);
  const group = days.create({
    eventId: s.event.id,
    clubId: s.club.id,
    seasonId: s.season.id,
    name: 'Twin',
  });
  days.appendDay(group.id, sun.id);
  for (const [eventId, car] of [
    [s.event.id, '1'],
    [s.event.id, '2'],
    [sun.id, '1'],
  ]) {
    s.timing.apply(
      /** @type {number} */ (eventId),
      'queueAdd',
      { carNumber: car, session: 1 },
      s.who,
    );
    s.timing.apply(/** @type {number} */ (eventId), 'finishNext', { rawMs: 50_000 }, s.who);
  }
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(sun.id);
  for (const b of s.sync.takeBatches()) s.sync.ack(b, { events: [] });
  const queued = () =>
    s.repo
      .pending()
      .some((r) => r.eventId === sun.id && r.kind === 'participant' && r.rowId === ada2);
  assert.equal(queued(), false);

  // Relinked to Bea's day-1 entry, with the same best: no combined value moves, but the day
  // bests come from another entry now.
  parts.setPreviousDay(ada2, s.ids.bea);
  assert.equal(queued(), true);
});

test('multi-day: publishing, pausing and publishing a day again resends the other days (P14.7)', (t) => {
  const s = setup(t);
  const sun = anEvent(s.db, { clubId: s.club.id, seasonId: s.season.id }, { date: '2026-05-02' });
  const days = multiDayRepo(s.db);
  const group = days.create({
    eventId: s.event.id,
    clubId: s.club.id,
    seasonId: s.season.id,
    name: 'Twin',
  });
  days.appendDay(group.id, sun.id);
  s.sync.setClubKey(s.club.id, 'key-1');
  s.sync.publish(s.event.id);
  for (const b of s.sync.takeBatches()) s.sync.ack(b, { events: [] });
  /** Day 1's queued event row's view of day 2's live id, or undefined when none is queued. */
  const sundayAsSeenFromSaturday = () => {
    const batch = s.sync
      .takeBatches()
      .flatMap((b) => {
        s.sync.ack(b, { events: [] });
        return b.body.events;
      })
      .find((/** @type {any} */ e) => e.liveId === 'live-1');
    const row = batch?.changes.find((/** @type {any} */ c) => c.kind === 'event');
    return row ? /** @type {any} */ (row.data).multiDay.days[1].liveId : undefined;
  };

  s.sync.publish(sun.id);
  assert.equal(sundayAsSeenFromSaturday(), 'live-2');
  s.sync.pause(sun.id);
  assert.equal(sundayAsSeenFromSaturday(), null);
  s.sync.publish(sun.id);
  assert.equal(sundayAsSeenFromSaturday(), 'live-2');
});
