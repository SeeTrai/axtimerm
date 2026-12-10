// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventStatsRepo } from '../../../src/db/repos/eventStats.js';
import { participantsRepo } from '../../../src/db/repos/participants.js';
import { runsRepo } from '../../../src/db/repos/runs.js';
import { timerEventsRepo } from '../../../src/db/repos/timerEvents.js';
import { aClub, anEvent, aParticipant, aQueueRun, aSeason } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const driver = aParticipant(db, event.id);
  return { db, event, driver };
}

/**
 * A stored run row: the queue fields plus derived and snapshot fields.
 * @param {number} id @param {number} participantId @param {number} runNumber @param {number} eventId
 * @param {Partial<import('../../../src/db/repos/runs.js').Run>} [more]
 * @returns {import('../../../src/db/repos/runs.js').Run}
 */
const row = (id, participantId, runNumber, eventId, more = {}) => ({
  ...aQueueRun(id, participantId, runNumber),
  eventId,
  driverRunNumber: runNumber,
  totalMs: 45000,
  paxMs: 38565,
  rankOverall: 1,
  rankClass: 1,
  rankPax: 1,
  rankOverallChange: 0,
  rankClassChange: 0,
  rankPaxChange: 0,
  timeOffBestMs: 0,
  timeOffPaxMs: 0,
  ...more,
});

test('saveChanges inserts runs with their cone hits and maps temporary ids', (t) => {
  const { db, event, driver } = setup(t);
  const runs = runsRepo(db);
  const ids = runs.saveChanges(event.id, {
    inserted: [
      row(-1, driver, 1, event.id, {
        cones: 3,
        coneHits: [
          { station: 2, cones: 1 },
          { station: 5, cones: 2 },
        ],
        splits: [12000],
      }),
      row(-2, driver, 2, event.id, { status: 'Q', rawMs: 0, finishedAt: null }),
    ],
    updated: [],
    deleted: [],
  });
  const stored = runs.listByEvent(event.id);
  assert.deepEqual(
    stored.map((r) => r.id),
    [ids.get(-1), ids.get(-2)],
  );
  assert.deepEqual(stored[0].coneHits, [
    { station: 2, cones: 1 },
    { station: 5, cones: 2 },
  ]);
  assert.deepEqual(stored[0].splits, [12000]);
  assert.deepEqual([stored[1].status, stored[1].finishedAt], ['Q', null]);
});

test('finishedIds lists only a driver’s finished runs', (t) => {
  const { db, event, driver } = setup(t);
  const other = aParticipant(db, event.id, { carNumber: '77' });
  const runs = runsRepo(db);
  assert.deepEqual(runs.finishedIds(driver), []);
  runs.saveChanges(event.id, {
    inserted: [
      row(-1, driver, 1, event.id),
      row(-2, driver, 2, event.id),
      row(-3, other, 3, event.id),
      row(-4, driver, 4, event.id, { status: 'Q', rawMs: 0, finishedAt: null }),
    ],
    updated: [],
    deleted: [],
  });
  const ids = runs.listByEvent(event.id);
  assert.deepEqual(
    runs.finishedIds(driver),
    ids.filter((r) => r.participantId === driver && r.status === 'F').map((r) => r.id),
  );
  assert.equal(runs.finishedIds(driver).length, 2);
  assert.equal(runs.finishedIds(other).length, 1);
});

test('listPage pages and filters in SQL and reads only the page’s cone hits', (t) => {
  const { db, event, driver } = setup(t);
  const runs = runsRepo(db);
  const hit = (/** @type {number} */ station) => ({ cones: 1, coneHits: [{ station, cones: 1 }] });
  const ids = runs.saveChanges(event.id, {
    inserted: [
      row(-1, driver, 1, event.id, hit(1)),
      row(-2, driver, 2, event.id, hit(2)),
      row(-3, driver, 3, event.id, hit(3)),
      row(-4, driver, 4, event.id, { status: 'Q', rawMs: 0, finishedAt: null }),
    ],
    updated: [],
    deleted: [],
  });
  const page = runs.listPage(event.id, { limit: 2, offset: 1 });
  assert.equal(page.total, 4);
  assert.deepEqual(
    page.items.map((r) => r.id),
    [ids.get(-2), ids.get(-3)],
  );
  assert.deepEqual(
    page.items.map((r) => r.coneHits),
    [[{ station: 2, cones: 1 }], [{ station: 3, cones: 1 }]],
  );
  const queued = runs.listPage(event.id, { status: 'Q', limit: 10, offset: 0 });
  assert.equal(queued.total, 1);
  assert.deepEqual(
    queued.items.map((r) => r.id),
    [ids.get(-4)],
  );
  assert.deepEqual(runs.listPage(event.id, { status: 'F', limit: 10, offset: 5 }), {
    items: [],
    total: 3,
  });
});

test('saveChanges can swap and shift run numbers despite the unique index', (t) => {
  const { db, event, driver } = setup(t);
  const runs = runsRepo(db);
  const ids = runs.saveChanges(event.id, {
    inserted: [
      row(-1, driver, 1, event.id),
      row(-2, driver, 2, event.id),
      row(-3, driver, 3, event.id),
    ],
    updated: [],
    deleted: [],
  });
  const [a, b, c] = runs.listByEvent(event.id);
  // Delete the first, swap the other two into 1 and 2, and add a new one at 3.
  runs.saveChanges(event.id, {
    inserted: [row(-9, driver, 3, event.id)],
    updated: [
      { ...c, runNumber: 1 },
      { ...b, runNumber: 2, coneHits: [] },
    ],
    deleted: [a.id],
  });
  const after = runs.listByEvent(event.id);
  assert.deepEqual(
    after.map((r) => [r.id, r.runNumber]),
    [
      [c.id, 1],
      [b.id, 2],
      [after[2].id, 3],
    ],
  );
  assert.equal(ids.size, 3);
});

test('deleting a participant deletes their runs and cone hits', (t) => {
  const { db, event, driver } = setup(t);
  const runs = runsRepo(db);
  runs.saveChanges(event.id, {
    inserted: [row(-1, driver, 1, event.id, { cones: 1, coneHits: [{ station: 0, cones: 1 }] })],
    updated: [],
    deleted: [],
  });
  participantsRepo(db).remove(driver);
  assert.deepEqual(runs.listByEvent(event.id), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM run_cone_hits').get()?.n, 0);
});

test('participant results are stored and read back', (t) => {
  const { db, event, driver } = setup(t);
  const repo = participantsRepo(db);
  const results = {
    bestMs: 45000,
    bestPaxMs: 38565,
    totalRuns: 2,
    countedRuns: 2,
    totalCones: 1,
    totalDnfs: 0,
    totalReruns: 0,
    rankOverall: 1,
    diffOverallMs: 0,
    diffPrevOverallMs: 0,
    rankPax: 1,
    diffPaxMs: 0,
    diffPrevPaxMs: 0,
    paxPointsE3: 10000,
    rankClass: 1,
    diffClassMs: 0,
    diffPrevClassMs: 0,
    classPointsE3: 10000,
  };
  repo.saveResults(driver, results);
  assert.deepEqual(repo.resultsByEvent(event.id).get(driver), results);
});

test('timer events: recorded in order, and listed since the last clear', (t) => {
  const { db, event } = setup(t);
  const repo = timerEventsRepo(db);
  repo.record({ eventId: event.id, source: 'manual', kind: 'start', at: 1 });
  repo.record({ eventId: event.id, source: 'manual', kind: 'clear', at: 2 });
  const id = repo.record({
    eventId: event.id,
    source: 'hardware',
    kind: 'start',
    stamp: '001234',
    at: 3,
  });
  repo.record({ eventId: event.id, source: 'hardware', kind: 'finish', rawMs: 45000, at: 4 });
  assert.equal(repo.listByEvent(event.id).length, 4);
  const since = repo.sinceLastClear(event.id);
  assert.deepEqual(
    since.map((e) => [e.kind, e.rawMs, e.stamp]),
    [
      ['start', null, '001234'],
      ['finish', 45000, null],
    ],
  );
  assert.equal(since[0].id, id);
});

test('event stats are saved and replaced', (t) => {
  const { db, event } = setup(t);
  const repo = eventStatsRepo(db);
  assert.equal(repo.get(event.id), null);
  const stats = /** @type {any} */ ({ ttod: { participantId: 1, ms: 45000 } });
  repo.save(event.id, stats);
  repo.save(event.id, { ...stats, ttod: { participantId: 2, ms: 44000 } });
  assert.deepEqual(repo.get(event.id), { ttod: { participantId: 2, ms: 44000 } });
});
