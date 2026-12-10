// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditRepo } from '../../src/db/repos/audit.js';
import { eventStatsRepo } from '../../src/db/repos/eventStats.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { timerEventsRepo } from '../../src/db/repos/timerEvents.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import { createHub } from '../../src/realtime/hub.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

/**
 * A hub that records what would be sent, by stream.
 * @returns {import('../../src/realtime/hub.js').Hub & { sent: { stream: string, name: string, payload: any, seq: number }[] }}
 */
function recordingHub() {
  const hub = createHub({ clock: () => 0 });
  /** @type {{ stream: string, name: string, payload: any, seq: number }[]} */
  const sent = [];
  return {
    ...hub,
    sent,
    publish(eventId, stream, name, payload) {
      const seq = hub.publish(eventId, stream, name, payload);
      sent.push({ stream, name, payload, seq });
      return seq;
    },
  };
}

/** @param {import('node:test').TestContext} t */
function setup(t) {
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { conePenaltyMs: 2000 });
  const ada = aParticipant(db, event.id, { carNumber: '1', paxIndexE4: 8570 });
  const bea = aParticipant(db, event.id, { carNumber: '2', paxIndexE4: 8570 });
  const cy = aParticipant(db, event.id, { carNumber: '3', className: 'STR', paxIndexE4: 8300 });
  const hub = recordingHub();
  const timing = createTimingService({ db, hub, clock });
  const who = { actor: 'keeper' };
  return {
    db,
    event,
    ids: { ada, bea, cy },
    hub,
    timing,
    who,
    tick: (/** @type {number} */ ms) => {
      now += ms;
    },
    /** @param {any} r */
    ok(r) {
      assert.equal(r.ok, true, JSON.stringify(r));
      return r;
    },
  };
}

/** @param {import('../../src/db/sqlite.js').Db} db @param {number} eventId */
const runRows = (db, eventId) =>
  runsRepo(db)
    .listByEvent(eventId)
    .map((r) => [r.participantId, r.runNumber, r.status, r.rawMs, r.totalMs]);

test('a queued run for a driver from another event is left out of the queue', (t) => {
  const { db, event, ids, hub, timing, who, ok } = setup(t);
  const other = anEvent(db, { clubId: event.clubId, seasonId: event.seasonId });
  const stranger = aParticipant(db, other.id, { carNumber: '99' });
  runsRepo(db).saveChanges(event.id, {
    inserted: [
      {
        id: -1,
        eventId: event.id,
        participantId: stranger,
        runNumber: 1,
        driverRunNumber: 0,
        session: 1,
        runGroupId: null,
        status: 'Q',
        rawMs: 0,
        cones: 0,
        coneHits: [],
        penalty: '',
        totalMs: 0,
        paxMs: 0,
        splits: [],
        finishedAt: null,
        rankOverall: 0,
        rankClass: 0,
        rankPax: 0,
        rankOverallChange: 0,
        rankClassChange: 0,
        rankPaxChange: 0,
        timeOffBestMs: 0,
        timeOffPaxMs: 0,
      },
    ],
    updated: [],
    deleted: [],
  });
  assert.deepEqual(timing.snapshots.queue(event.id).items, []);

  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  const items = hub.sent.find((m) => m.name === EVENTS.QUEUE_UPDATE)?.payload.items;
  assert.deepEqual(
    items.map((/** @type {{ participantId: number, driver: { carNumber: string } }} */ i) => [
      i.participantId,
      i.driver.carNumber,
    ]),
    [[ids.ada, '1']],
  );
});

test('queueAdd stores a queued run and pushes the whole queue', (t) => {
  const { db, event, ids, hub, timing, who, ok } = setup(t);
  const added = ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  const [run] = runsRepo(db).listByEvent(event.id);
  assert.equal(added.runId, run.id, 'the real id, not the temporary one');
  assert.deepEqual(runRows(db, event.id), [[ids.ada, 1, 'Q', 0, 0]]);
  const queue = hub.sent.filter((m) => m.stream === STREAMS.QUEUE);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].name, EVENTS.QUEUE_UPDATE);
  assert.deepEqual(
    queue[0].payload.items.map((/** @type {any} */ i) => [i.id, i.driver.carNumber]),
    [[run.id, '1']],
  );
  assert.equal(queue[0].payload.items[0].driver.notes, undefined, 'no private fields');
  const entry = auditRepo(db).listForEvent(event.id).items.at(-1);
  assert.equal(entry?.action, 'timing.queueAdd');
  assert.equal(entry?.actor, 'keeper');
});

test('finishNext times the next car, rescores, stores a snapshot and a timer event', (t) => {
  const { db, event, ids, hub, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
  hub.sent.length = 0;
  const done = ok(
    timing.apply(event.id, 'finishNext', { rawMs: 45000 }, { ...who, source: 'manual' }),
  );
  const runs = runsRepo(db).listByEvent(event.id);
  assert.equal(done.matchedRunId, runs[0].id);
  assert.deepEqual(runRows(db, event.id), [
    [ids.ada, 1, 'F', 45000, 45000],
    [ids.bea, 2, 'Q', 0, 0],
  ]);
  assert.deepEqual([runs[0].paxMs, runs[0].driverRunNumber, runs[0].rankOverall], [38565, 1, 1]);
  const results = participantsRepo(db).resultsByEvent(event.id).get(ids.ada);
  assert.deepEqual([results?.bestMs, results?.rankOverall, results?.rankClass], [45000, 1, 1]);
  assert.equal(eventStatsRepo(db).get(event.id)?.ttod?.participantId, ids.ada);
  const [timer] = timerEventsRepo(db).listByEvent(event.id);
  assert.deepEqual(
    [timer.kind, timer.source, timer.rawMs, timer.runId],
    ['finish', 'manual', 45000, runs[0].id],
  );

  const streams = hub.sent.map((m) => m.name);
  assert.deepEqual(streams, [
    EVENTS.QUEUE_UPDATE,
    EVENTS.RUNS_UPSERT,
    EVENTS.RESULTS_UPDATE,
    EVENTS.CHRONO_STATE,
  ]);
  const results2 = hub.sent.find((m) => m.name === EVENTS.RESULTS_UPDATE)?.payload;
  assert.deepEqual(
    results2.items.map((/** @type {any} */ p) => [p.id, p.bestMs]),
    [[ids.ada, 45000]],
  );
});

test('each stream counts its own seq', (t) => {
  const { event, hub, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
  const queueSeqs = hub.sent.filter((m) => m.stream === STREAMS.QUEUE).map((m) => m.seq);
  assert.deepEqual(queueSeqs, [1, 2, 3], 'no gaps from the runs and results messages');
});

test('a refused operation writes nothing and sends nothing', (t) => {
  const { db, event, hub, timing, who } = setup(t);
  const before = auditRepo(db).listForEvent(event.id).total;
  const refused = timing.apply(event.id, 'queueAdd', { carNumber: '99', session: 1 }, who);
  assert.equal(refused.ok, false);
  assert.equal(/** @type {any} */ (refused).code, 'not_found');
  assert.equal(auditRepo(db).listForEvent(event.id).total, before);
  assert.deepEqual(hub.sent, []);
  assert.equal(timing.apply(999, 'recalc', {}, who).ok, false);
});

test('an unknown car gets a placeholder driver, sent to the registration stream too', (t) => {
  const { db, event, hub, timing, who, ok } = setup(t);
  const added = ok(
    timing.apply(event.id, 'queueAddUnknown', { session: 1, runGroupId: null }, who),
  );
  const placeholder = participantsRepo(db).getById(added.participantId);
  assert.deepEqual(
    [placeholder?.carNumber, placeholder?.lastName, placeholder?.isPlaceholder],
    ['0XXX', 'DRIVER', true],
  );
  assert.equal(runsRepo(db).listByEvent(event.id)[0].participantId, added.participantId);
  const reg = hub.sent.find((m) => m.stream === STREAMS.REG);
  assert.equal(reg?.payload.participant.id, added.participantId);
  // Found later: swap the run to the real driver.
  ok(
    timing.apply(
      event.id,
      'swapDriver',
      { runId: added.runId, participantId: added.participantId },
      who,
    ),
  );
});

test('delete keep times shifts times through the database without breaking run order', (t) => {
  const { db, event, ids, timing, who, ok } = setup(t);
  for (const car of ['1', '2', '3'])
    ok(timing.apply(event.id, 'queueAdd', { carNumber: car, session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 41000 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 42000 }, who));
  const [first] = runsRepo(db).listByEvent(event.id);
  ok(timing.apply(event.id, 'deleteRunKeepTimes', { runId: first.id }, who));
  assert.deepEqual(runRows(db, event.id), [
    [ids.bea, 1, 'F', 41000, 41000],
    [ids.cy, 2, 'F', 42000, 42000],
  ]);
  // Ada lost her only run: her results go back to nothing.
  assert.equal(participantsRepo(db).resultsByEvent(event.id).get(ids.ada)?.rankOverall, 0);
});

test('after a driver is removed, the rest are placed again and every screen hears it', (t) => {
  const { db, event, ids, hub, timing, who, ok } = setup(t);
  for (const car of ['1', '2', '3'])
    ok(timing.apply(event.id, 'queueAdd', { carNumber: car, session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 41000 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 42000 }, who));
  // Ada is queued again behind Cy.
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  const results = () => participantsRepo(db).resultsByEvent(event.id);
  assert.equal(results().get(ids.bea)?.rankOverall, 2);
  const adaRuns = runsRepo(db).finishedIds(ids.ada);
  // What the API does: delete the entry (runs go by cascade), then tell the timing service.
  participantsRepo(db).remove(ids.ada);
  hub.sent.length = 0;
  ok(timing.afterDriverRemoved(event.id, { removedRunIds: adaRuns, actor: 'reg' }));

  assert.equal(results().get(ids.bea)?.rankOverall, 1, 'Bea leads now');
  const sent = (/** @type {string} */ name) => hub.sent.filter((m) => m.name === name);
  assert.deepEqual(sent(EVENTS.RUNS_REMOVE)[0]?.payload, { ids: adaRuns });
  const queue = sent(EVENTS.QUEUE_INIT)[0]?.payload.items;
  assert.ok(Array.isArray(queue));
  assert.ok(
    queue.every((/** @type {any} */ q) => q.participantId !== ids.ada),
    'her queued run is gone from the queue screens',
  );
  assert.ok(
    sent(EVENTS.RESULTS_UPDATE)[0]?.payload.items.some(
      (/** @type {any} */ r) => r.id === ids.bea && r.rankOverall === 1,
    ),
    'the new places go out',
  );
});

test('cones rescore the run and reach the runs stream', (t) => {
  const { db, event, hub, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who));
  const [run] = runsRepo(db).listByEvent(event.id);
  hub.sent.length = 0;
  ok(
    timing.apply(event.id, 'setCones', { runId: run.id, station: 4, cones: 2 }, { actor: 'cones' }),
  );
  const [after] = runsRepo(db).listByEvent(event.id);
  assert.deepEqual(
    [after.cones, after.totalMs, after.coneHits],
    [2, 49000, [{ station: 4, cones: 2 }]],
  );
  // The announcer snapshot taken at the finish is kept.
  assert.equal(after.rankOverall, 1);
  const upsert = hub.sent.find((m) => m.name === EVENTS.RUNS_UPSERT);
  assert.deepEqual(
    upsert?.payload.items.map((/** @type {any} */ r) => r.totalMs),
    [49000],
  );
  assert.equal(
    hub.sent.some((m) => m.stream === STREAMS.QUEUE),
    false,
    'the queue did not change',
  );
});

test('reset finish sends the run back to the queue and off the runs list', (t) => {
  const { db, event, hub, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who));
  hub.sent.length = 0;
  const reset = ok(timing.apply(event.id, 'resetFinish', {}, who));
  const [run] = runsRepo(db).listByEvent(event.id);
  assert.equal(reset.resetRunId, run.id);
  assert.equal(run.status, 'Q');
  assert.deepEqual(hub.sent.find((m) => m.name === EVENTS.RUNS_REMOVE)?.payload.ids, [run.id]);
  assert.equal(timerEventsRepo(db).listByEvent(event.id).at(-1)?.kind, 'reset_finish');
});

test('starts put cars on course; a finish without a time takes it from the oldest start', (t) => {
  const { db, event, timing, who, tick, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.start(event.id, { source: 'manual', actor: 'starter' }));
  tick(1000);
  ok(timing.start(event.id, { source: 'manual', actor: 'starter' }));
  tick(44000);
  assert.equal(timing.snapshots.chrono(event.id).onCourse.length, 2);
  ok(timing.apply(event.id, 'finishNext', {}, { ...who, source: 'manual' }));
  assert.equal(runsRepo(db).listByEvent(event.id)[0].rawMs, 45000);
  assert.equal(timing.snapshots.chrono(event.id).onCourse.length, 1);
  ok(timing.timerEvent(event.id, 'reset_start', { source: 'manual', actor: 'starter' }));
  assert.equal(timing.snapshots.chrono(event.id).onCourse.length, 0);
  assert.equal(
    timing.timerEvent(event.id, 'reset_start', { source: 'manual', actor: 'x' }).ok,
    false,
  );
  assert.equal(
    timing.apply(event.id, 'finishNext', {}, who).ok,
    false,
    'no time and nobody on course',
  );
});

test('a restart rebuilds the cars on course from the stored timer events', (t) => {
  const { db, event, timing, tick, ok } = setup(t);
  ok(timing.start(event.id, { source: 'hardware', stamp: '000100', actor: null }));
  tick(500);
  ok(timing.start(event.id, { source: 'hardware', stamp: '000600', actor: null }));
  const restarted = createTimingService({ db, clock: () => 0 });
  assert.deepEqual(
    restarted.snapshots.chrono(event.id).onCourse.map((s) => s.stamp),
    ['000100', '000600'],
  );
  ok(timing.timerEvent(event.id, 'clear', { source: 'manual', actor: 'keeper' }));
  assert.deepEqual(createTimingService({ db }).snapshots.chrono(event.id).onCourse, []);
});

test('two connections queuing one after the other never lose a car', (t) => {
  const { db, event, timing, who, ok } = setup(t);
  const other = openDatabase(db.path, { clock: db.clock });
  // Closed here, not in t.after: the temp-db cleanup runs first and Windows can't delete a
  // database file that is still open.
  try {
    const second = createTimingService({ db: other });
    ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
    ok(second.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
    ok(timing.apply(event.id, 'queueAdd', { carNumber: '3', session: 1 }, who));
  } finally {
    other.close();
  }
  assert.deepEqual(
    runRows(db, event.id).map((r) => r[1]),
    [1, 2, 3],
  );
});

test('stream snapshots: queue in order, newest runs first, public results without private fields', (t) => {
  const { event, ids, timing, who, ok } = setup(t);
  for (const car of ['1', '2'])
    ok(timing.apply(event.id, 'queueAdd', { carNumber: car, session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 44000 }, who));
  const { snapshots } = timing;
  assert.deepEqual(
    snapshots.queue(event.id).items.map((i) => i.participantId),
    [ids.ada],
  );
  assert.deepEqual(
    snapshots.runs(event.id).items.map((r) => r.rawMs),
    [44000, 45000],
  );
  const results = snapshots.results(event.id);
  const bea = results.items.find((p) => p.id === ids.bea);
  assert.equal(bea?.bestMs, 44000);
  assert.equal(/** @type {any} */ (bea).notes, undefined);
  assert.equal(/** @type {any} */ (bea).paid, undefined);
  assert.equal(results.stats?.ttod?.participantId, ids.bea);
});

test('cones called after the finish rescore the whole event and push new places at once', (t) => {
  const { db, event, ids, hub, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 45000 }, who));
  ok(timing.apply(event.id, 'finishNext', { rawMs: 46000 }, who));
  const results = () => participantsRepo(db).resultsByEvent(event.id);
  assert.deepEqual(
    [results().get(ids.ada)?.rankOverall, results().get(ids.bea)?.rankOverall],
    [1, 2],
  );

  // Both cars are long past the finish when station 5 radios in a cone on Ada's run.
  const [adaRun] = runsRepo(db).listByEvent(event.id);
  hub.sent.length = 0;
  ok(
    timing.apply(
      event.id,
      'setCones',
      { runId: adaRun.id, station: 5, cones: 1 },
      { actor: 'cones' },
    ),
  );

  assert.deepEqual(
    [results().get(ids.ada)?.bestMs, results().get(ids.ada)?.rankOverall],
    [47000, 2],
  );
  assert.deepEqual(
    [results().get(ids.bea)?.rankOverall, results().get(ids.bea)?.rankClass],
    [1, 1],
  );
  assert.equal(eventStatsRepo(db).get(event.id)?.ttod?.participantId, ids.bea);
  const update = hub.sent.find((m) => m.name === EVENTS.RESULTS_UPDATE)?.payload;
  assert.deepEqual(
    update.items.map((/** @type {any} */ p) => [p.id, p.rankOverall]).sort(),
    [
      [ids.ada, 2],
      [ids.bea, 1],
    ].sort(),
  );
  assert.equal(update.stats.ttod.participantId, ids.bea);
  // Bea was on the board already: only what changed comes, not her name, car and class again.
  const bea = update.items.find((/** @type {any} */ p) => p.id === ids.bea);
  assert.equal(bea.carNumber, undefined);
  assert.equal(bea.bestMs, undefined, 'her best time did not change');
  assert.equal(bea.rankOverall, 1);
  assert.deepEqual(
    hub.sent
      .find((m) => m.name === EVENTS.RUNS_UPSERT)
      ?.payload.items.map((/** @type {any} */ r) => r.totalMs),
    [47000],
  );
});

test('left course: the car gets a DNF, its start comes off course, the next finish pairs right', (t) => {
  const { db, event, ids, hub, timing, who, tick, ok } = setup(t);
  for (const carNumber of ['1', '2', '3']) {
    ok(timing.apply(event.id, 'queueAdd', { carNumber, session: 1 }, who));
  }
  // Three cars on course; the middle one (car 2) drives off without finishing.
  ok(timing.start(event.id, { source: 'hardware', stamp: '000000', actor: null }));
  tick(10_000);
  ok(timing.start(event.id, { source: 'hardware', stamp: '010000', actor: null }));
  tick(10_000);
  ok(timing.start(event.id, { source: 'hardware', stamp: '020000', actor: null }));
  const queued = runsRepo(db).listByEvent(event.id);
  const bea = queued.find((r) => r.participantId === ids.bea);
  /** @type {any[]} */
  const heard = [];
  timing.onCourseChange((change) => heard.push(change));
  hub.sent.length = 0;

  const result = ok(timing.apply(event.id, 'leftCourse', { runId: bea?.id }, who));
  assert.equal(result.courseIndex, 1);
  assert.deepEqual(heard, [
    { eventId: event.id, kind: 'remove_start', index: 1, countBefore: 3, source: 'keeper' },
  ]);
  const run = runsRepo(db).getFull(/** @type {number} */ (bea?.id));
  assert.equal(run?.status, 'F');
  assert.equal(run?.penalty, 'dnf');
  assert.equal(run?.rawMs, 0);
  assert.deepEqual(
    timing.snapshots.chrono(event.id).onCourse.map((s) => s.stamp),
    ['000000', '020000'],
  );
  assert.ok(hub.sent.some((m) => m.stream === STREAMS.CHRONO));
  assert.ok(hub.sent.some((m) => m.stream === STREAMS.QUEUE));
  const removal = timerEventsRepo(db)
    .listByEvent(event.id)
    .find((e) => e.kind === 'remove_start');
  assert.equal(removal?.runId, bea?.id);

  // A restart drops the same car.
  assert.deepEqual(
    createTimingService({ db })
      .snapshots.chrono(event.id)
      .onCourse.map((s) => s.stamp),
    ['000000', '020000'],
  );

  // Cars 1 and 3 finish with their own starts' times.
  tick(30_000);
  ok(timing.apply(event.id, 'finishNext', {}, { ...who, source: 'manual' }));
  ok(timing.apply(event.id, 'finishNext', {}, { ...who, source: 'manual' }));
  const times = runsRepo(db)
    .listByEvent(event.id)
    .map((r) => [r.participantId, r.penalty, r.rawMs]);
  assert.deepEqual(times, [
    [ids.ada, '', 50_000],
    [ids.bea, 'dnf', 0],
    [ids.cy, '', 30_000],
  ]);
});

test('left course is refused for a car that has not started or already finished', (t) => {
  const { db, event, timing, who, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
  ok(timing.start(event.id, { source: 'manual', actor: 'starter' }));
  const [first, second] = runsRepo(db).listByEvent(event.id);
  const notStarted = timing.apply(event.id, 'leftCourse', { runId: second.id }, who);
  assert.equal(notStarted.ok, false);
  assert.equal(/** @type {any} */ (notStarted).code, 'conflict');
  assert.equal(runsRepo(db).getById(second.id)?.status, 'Q', 'nothing written');
  ok(timing.apply(event.id, 'finishNext', { rawMs: 40_000 }, who));
  const finished = timing.apply(event.id, 'leftCourse', { runId: first.id }, who);
  assert.equal(/** @type {any} */ (finished).code, 'conflict');
  assert.equal(timing.apply(event.id, 'leftCourse', { runId: 999 }, who).ok, false);
});

test('reset start and clear tell the course listeners, with who sent them', (t) => {
  const { event, timing, ok } = setup(t);
  /** @type {any[]} */
  const heard = [];
  timing.onCourseChange((change) => heard.push(change));
  ok(timing.start(event.id, { source: 'hardware', stamp: '000100', actor: null }));
  ok(timing.start(event.id, { source: 'hardware', stamp: '000200', actor: null }));
  ok(timing.timerEvent(event.id, 'reset_start', { source: 'manual', actor: 'keeper' }));
  ok(timing.timerEvent(event.id, 'clear', { source: 'hardware', actor: null }));
  assert.deepEqual(heard, [
    { eventId: event.id, kind: 'reset_start', countBefore: 2, source: 'manual' },
    { eventId: event.id, kind: 'clear', countBefore: 1, source: 'hardware' },
  ]);
});

test('reset finish after a car left the course undoes the real finish, not the DNF', (t) => {
  const { db, event, ids, timing, who, tick, ok } = setup(t);
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who));
  ok(timing.apply(event.id, 'queueAdd', { carNumber: '2', session: 1 }, who));
  ok(timing.start(event.id, { source: 'manual', actor: 'starter' })); // car 1 at 0
  tick(10_000);
  ok(timing.start(event.id, { source: 'manual', actor: 'starter' })); // car 2 at 10 s
  tick(35_000);
  ok(timing.apply(event.id, 'finishNext', {}, { ...who, source: 'manual' })); // car 1: 45 s
  tick(5_000);
  const carTwo = runsRepo(db)
    .listByEvent(event.id)
    .find((r) => r.participantId === ids.bea);
  ok(timing.apply(event.id, 'leftCourse', { runId: carTwo?.id }, who));
  // Someone tripped the finish after all: undo car 1's finish, not car 2's DNF.
  const reset = ok(timing.apply(event.id, 'resetFinish', {}, who));
  const carOne = runsRepo(db)
    .listByEvent(event.id)
    .find((r) => r.participantId === ids.ada);
  assert.equal(reset.resetRunId, carOne?.id);
  assert.equal(carOne?.status, 'Q');
  assert.equal(timing.snapshots.chrono(event.id).onCourse.length, 1);
  tick(5_000);
  ok(timing.apply(event.id, 'finishNext', {}, { ...who, source: 'manual' }));
  assert.deepEqual(
    runsRepo(db)
      .listByEvent(event.id)
      .map((r) => [r.participantId, r.status, r.penalty, r.rawMs]),
    [
      [ids.ada, 'F', '', 55_000],
      [ids.bea, 'F', 'dnf', 0],
    ],
  );
});
