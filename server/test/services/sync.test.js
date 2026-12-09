// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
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
