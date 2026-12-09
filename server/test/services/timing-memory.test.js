// SPDX-License-Identifier: AGPL-3.0-only
// The timing service keeps the live event in memory and rescores only the drivers an operation
// touched. These tests check that what it writes always equals a full rescore from the database,
// and that edits made around it (registration, event settings) are picked up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventStatsRepo } from '../../src/db/repos/eventStats.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

/** A small seeded random generator (mulberry32), so a failure can be replayed by its seed. */
function random(/** @type {number} */ seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (/** @type {number} */ lo, /** @type {number} */ hi) =>
      lo + Math.floor(next() * (hi - lo + 1)),
    pick: (/** @type {readonly any[]} */ list) => list[Math.floor(next() * list.length)],
  };
}

const CLASSES = [
  { className: 'SS', paxIndexE4: 8570 },
  { className: 'STR', paxIndexE4: 8300 },
  { className: 'GS', paxIndexE4: 8000, paxClass: 'ST' },
];

/** @param {import('node:test').TestContext} t */
function setup(t) {
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { conePenaltyMs: 2000 });
  return {
    db,
    event,
    timing: createTimingService({ db, clock }),
    tick: () => {
      now += 1000;
    },
  };
}

/**
 * Everything the service stores for an event, read straight from the database.
 * @param {import('../../src/db/sqlite.js').Db} db @param {number} eventId
 */
const stored = (db, eventId) => ({
  runs: runsRepo(db).listByEvent(eventId),
  results: [...participantsRepo(db).resultsByEvent(eventId)].sort((a, b) => a[0] - b[0]),
  stats: eventStatsRepo(db).get(eventId),
});

/**
 * A fresh service (nothing in memory) recalculating the event must find nothing to change.
 * @param {import('../../src/db/sqlite.js').Db} db @param {number} eventId @param {string} label
 */
function assertEqualsFullRescore(db, eventId, label) {
  const before = stored(db, eventId);
  const fresh = createTimingService({ db, clock: () => 1_750_000_000_000 });
  assert.equal(fresh.apply(eventId, 'recalc', {}, { actor: 'check' }).ok, true);
  assert.deepEqual(stored(db, eventId), before, label);
}

test('random event days: every operation stores exactly what a full rescore gives', (t) => {
  for (let seed = 1; seed <= 6; seed++) {
    const { db, event, timing, tick } = setup(t);
    const r = random(seed);
    const drivers = Array.from({ length: 12 }, (_, i) =>
      aParticipant(db, event.id, { carNumber: String(i + 1), ...r.pick(CLASSES) }),
    );
    const who = { actor: 'keeper' };
    const finished = () =>
      runsRepo(db).listPage(event.id, { status: 'F', limit: 500, offset: 0 }).items;
    const queued = () =>
      runsRepo(db).listPage(event.id, { status: 'Q', limit: 500, offset: 0 }).items;
    const anyRunId = (/** @type {any[]} */ list) => (list.length ? r.pick(list).id : 0);

    for (let step = 0; step < 120; step++) {
      tick();
      const kind = r.int(0, 15);
      if (kind <= 3) {
        timing.apply(event.id, 'queueAdd', { participantId: r.pick(drivers), session: 1 }, who);
      } else if (kind <= 6) {
        timing.apply(event.id, 'finishNext', { rawMs: 45000 + r.int(0, 12) * 250 }, who);
      } else if (kind === 7) {
        const args = { runId: anyRunId(finished()), station: r.int(0, 12), cones: r.int(0, 3) };
        timing.apply(event.id, 'setCones', args, { actor: 'cones' });
      } else if (kind === 8) {
        const penalty = r.pick(['', 'dnf', 'off', 'rerun']);
        timing.apply(event.id, 'quickChange', { runId: anyRunId(finished()), penalty }, who);
      } else if (kind === 9) {
        const args = { runId: anyRunId(finished()), rawMs: 44000 + r.int(0, 12) * 250 };
        timing.apply(event.id, 'finishRun', args, who);
      } else if (kind === 10) {
        timing.apply(event.id, 'resetFinish', {}, who);
      } else if (kind === 11) {
        const args = { runId: anyRunId(finished()), participantId: r.pick(drivers) };
        timing.apply(event.id, 'swapDriver', args, who);
      } else if (kind === 12) {
        timing.apply(event.id, 'deleteRun', { runId: anyRunId(finished()) }, who);
      } else if (kind === 13) {
        timing.apply(event.id, 'queueRemove', { runId: anyRunId(queued()) }, who);
      } else if (kind === 14) {
        // Registration moves a driver to another class between runs.
        participantsRepo(db).update(r.pick(drivers), r.pick(CLASSES));
      } else {
        // The event's cone penalty or max runs changes mid-day.
        eventsRepo(db).update(event.id, {
          conePenaltyMs: r.pick([1000, 2000]),
          maxRunsPerDriver: r.pick([0, 3]),
        });
      }
      if (step % 10 === 9) {
        // Registration and settings edits don't rescore by themselves (the next timing
        // operation does), so let the service in memory take one more, empty, step first.
        if (kind >= 14) timing.apply(event.id, 'recalc', {}, who);
        assertEqualsFullRescore(db, event.id, `seed ${seed}, step ${step}`);
      }
    }
    timing.apply(event.id, 'recalc', {}, who);
    assertEqualsFullRescore(db, event.id, `seed ${seed}, end`);
  }
});

test('a class change at registration shows in the next finish', (t) => {
  const { db, event, timing } = setup(t);
  const who = { actor: 'keeper' };
  const ada = aParticipant(db, event.id, { carNumber: '1', paxIndexE4: 8570 });
  const bea = aParticipant(db, event.id, { carNumber: '2', paxIndexE4: 8570 });
  for (const participantId of [ada, bea]) {
    timing.apply(event.id, 'queueAdd', { participantId, session: 1 }, who);
  }
  timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who);
  // Ada's car was in the wrong class: STR, index 0.830.
  participantsRepo(db).update(ada, { className: 'STR', paxIndexE4: 8300 });
  timing.apply(event.id, 'finishNext', { rawMs: 46000 }, who);

  const results = participantsRepo(db).resultsByEvent(event.id);
  assert.equal(results.get(ada)?.bestPaxMs, Math.floor((45000 * 8300) / 10000));
  assert.equal(results.get(ada)?.rankClass, 1);
  assert.equal(results.get(bea)?.rankClass, 1);
  assertEqualsFullRescore(db, event.id, 'after class change');
});

test('a driver deleted at registration takes their queued run out of memory too', (t) => {
  const { db, event, timing } = setup(t);
  const who = { actor: 'keeper' };
  const ada = aParticipant(db, event.id, { carNumber: '1' });
  const bea = aParticipant(db, event.id, { carNumber: '2' });
  timing.apply(event.id, 'queueAdd', { participantId: ada, session: 1 }, who);
  timing.apply(event.id, 'queueAdd', { participantId: bea, session: 1 }, who);
  participantsRepo(db).remove(ada);

  const done = timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who);
  assert.equal(done.ok, true);
  assert.deepEqual(
    runsRepo(db)
      .listByEvent(event.id)
      .map((run) => [run.participantId, run.status]),
    [[bea, 'F']],
  );
});

test("an event that reuses a deleted event's id never gets its drivers or runs from memory", (t) => {
  const { db, event, timing } = setup(t);
  const who = { actor: 'keeper' };
  const ada = aParticipant(db, event.id, { carNumber: '1' });
  timing.apply(event.id, 'queueAdd', { participantId: ada, session: 1 }, who);

  // The event is deleted and a new one takes its id (SQLite reuses the highest id).
  eventsRepo(db).remove(event.id);
  const replacement = anEvent(db, { clubId: event.clubId, seasonId: event.seasonId });
  assert.equal(replacement.id, event.id);
  const bea = aParticipant(db, replacement.id, { carNumber: '2' });
  const cy = aParticipant(db, replacement.id, { carNumber: '3' });

  assert.equal(
    timing.apply(replacement.id, 'queueAdd', { participantId: bea, session: 1 }, who).ok,
    true,
  );
  timing.apply(replacement.id, 'queueAdd', { participantId: cy, session: 1 }, who);
  assert.equal(timing.apply(replacement.id, 'finishNext', { rawMs: 45000 }, who).ok, true);
  assert.deepEqual(
    runsRepo(db)
      .listByEvent(replacement.id)
      .map((run) => [run.participantId, run.status]),
    [
      [bea, 'F'],
      [cy, 'Q'],
    ],
  );
});

test('Recalculate rebuilds from the database even when the event is in memory', (t) => {
  const { db, event, timing } = setup(t);
  const who = { actor: 'keeper' };
  const ada = aParticipant(db, event.id, { carNumber: '1' });
  timing.apply(event.id, 'queueAdd', { participantId: ada, session: 1 }, who);
  timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who);
  const good = participantsRepo(db).resultsByEvent(event.id).get(ada);

  // Stored totals gone wrong behind the service's back (they don't raise the data counter).
  participantsRepo(db).saveResults(
    ada,
    /** @type {any} */ ({ ...good, bestMs: 1, rankOverall: 9 }),
  );
  assert.equal(timing.apply(event.id, 'recalc', {}, who).ok, true);
  assert.deepEqual(participantsRepo(db).resultsByEvent(event.id).get(ada), good);
});
