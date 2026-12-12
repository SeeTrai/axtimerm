// SPDX-License-Identifier: AGPL-3.0-only

// The single place that changes runs (phase-04b P4B.2). Every operation: one BEGIN IMMEDIATE
// transaction → load the event's participants and runs → apply a pure operation from
// domain/queue → rescore the whole event → save only what changed, an audit entry and, for times,
// a timer event → commit → push the changes to the queue, runs, results (and reg) streams.

import { auditRepo } from '../db/repos/audit.js';
import { eventStatsRepo } from '../db/repos/eventStats.js';
import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { participantsRepo } from '../db/repos/participants.js';
import { pointsTablesRepo } from '../db/repos/pointsTables.js';
import { runsRepo } from '../db/repos/runs.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import * as queue from '../domain/queue/index.js';
import { refuse } from '../domain/queue/state.js';
import { PARTICIPANT_RESULT_FIELDS, rescoreDrivers, runSnapshot } from '../domain/scoring/index.js';
import { EVENTS, STREAMS } from '../realtime/events.js';
import { createChrono } from './chrono.js';
import { createCombiner } from './combined.js';

/** @typedef {import('../db/repos/runs.js').Run} Run */
/** @typedef {import('../db/repos/participants.js').Participant} Participant */
/** @typedef {import('../domain/queue/state.js').EventState} EventState */
/** @typedef {import('../domain/queue/state.js').QueueRun} QueueRun */
/** @typedef {import('../domain/queue/state.js').Refusal} Refusal */
/** @typedef {import('../domain/scoring/types.js').ParticipantResults} ParticipantResults */
/** @typedef {import('../db/repos/timerEvents.js').TimerSource} TimerSource */
/** @typedef {import('../domain/scoring/stats.js').EventStats} EventStats */
/**
 * A change to the cars on course made by someone other than the timer itself, so the hardware
 * manager can make the timer's own list match: a car that left the course (`remove_start`, with
 * its place `index`, oldest first), a reset start (the newest car), a reset finish (the last car
 * to finish goes back on course, first in line; `startStamp` is that car's start stamp, null when
 * it wasn't started by the timer) or a cleared course. `countBefore` is how many cars were on
 * course before it.
 * @typedef {{
 *   eventId: number,
 *   kind: 'remove_start' | 'reset_start' | 'reset_finish' | 'clear',
 *   index?: number,
 *   startStamp?: string | null,
 *   countBefore: number,
 *   source: TimerSource,
 * }} CourseChange
 */

/**
 * An event as the service keeps it in memory between operations (see `load`).
 * @typedef {object} LoadedEvent
 * @property {number} rev The event's data counter when this was read or written.
 * @property {Participant[]} participants
 * @property {Map<number, ParticipantResults>} results Cached results by participant id.
 * @property {Run[]} runs In run order, as runs.listByEvent returns them.
 * @property {EventStats | null} stats
 * @property {Map<number, Run>} runById
 * @property {ReturnType<typeof toQueueParticipant>[]} queueParticipants What the queue operations see.
 * @property {QueueRun[]} queueRuns What the queue operations see, one per run in `runs`. The
 *   operations hand back unchanged runs as the same objects, which is how the service tells which
 *   drivers an operation touched.
 * @property {Map<number, QueueRun>} queueRunById
 * @property {Summaries | null} summaries Each driver's totals from the last scoring, so the next
 *   one only reworks the drivers that changed. Null right after reading from the database: the
 *   stored totals may predate a registration edit, so the first operation scores everyone.
 * @property {{ conePenaltyMs: number, maxRuns: number }} eventRules The rules `summaries` used.
 */

/** @typedef {ReadonlyMap<number, import('../domain/scoring/types.js').ParticipantSummary>} Summaries */

/** How many events stay in memory. Only the live event is busy; a second covers a switch. */
const LOADED_EVENTS = 2;

/**
 * The operations, by name. Each gets the event's state, the arguments and `{ now }`.
 * @type {Record<string, (state: EventState, args: any, clock: { now: number }) => ({ ok: true, state: EventState } & Record<string, unknown>) | Refusal>}
 */
const OPERATIONS = {
  queueAdd: (s, a) => queue.queueAdd(s, a),
  queueAddUnknown: (s, a) => queue.queueAddUnknown(s, a),
  queueReorder: (s, a) => queue.queueReorder(s, a),
  queueRemove: (s, a) => queue.queueRemove(s, a),
  finishNext: queue.finishNext,
  finishRun: queue.finishRun,
  leftCourse: queue.leftCourse,
  quickChange: queue.quickChange,
  setCones: (s, a) => queue.setCones(s, a),
  resetFinish: (s, a) => queue.resetFinish(s, a),
  deleteRunKeepTimes: (s, a) => queue.deleteRunKeepTimes(s, a),
  changeTimeMoveUp: queue.changeTimeMoveUp,
  swapDriver: (s, a) => queue.swapDriver(s, a),
  deleteRun: (s, a) => queue.deleteRun(s, a),
  recalc: (s) => ({ ok: true, state: s }),
};

/** @typedef {keyof typeof OPERATIONS} OperationName */

/** Result fields an operation returns that name rows (temporary ids become real ones). */
const RUN_ID_RESULTS = ['runId', 'matchedRunId', 'resetRunId'];

/** Run fields compared to decide whether a stored row needs writing. */
const RUN_FIELDS = /** @type {const} */ ([
  'participantId',
  'runNumber',
  'driverRunNumber',
  'session',
  'runGroupId',
  'status',
  'rawMs',
  'cones',
  'penalty',
  'totalMs',
  'paxMs',
  'finishedAt',
  'rankOverall',
  'rankClass',
  'rankPax',
  'rankOverallChange',
  'rankClassChange',
  'rankPaxChange',
  'timeOffBestMs',
  'timeOffPaxMs',
]);

/** @param {Run} a @param {Run} b */
const sameRun = (a, b) =>
  RUN_FIELDS.every((f) => a[f] === b[f]) &&
  JSON.stringify(a.splits) === JSON.stringify(b.splits) &&
  JSON.stringify(a.coneHits) === JSON.stringify(b.coneHits);

const NO_SNAPSHOT = Object.freeze({
  rankOverall: 0,
  rankClass: 0,
  rankPax: 0,
  rankOverallChange: 0,
  rankClassChange: 0,
  rankPaxChange: 0,
  timeOffBestMs: 0,
  timeOffPaxMs: 0,
});

/** @param {Participant} p */
const toQueueParticipant = (p) => ({
  id: p.id,
  carNumber: p.carNumber,
  firstName: p.firstName,
  lastName: p.lastName,
  className: p.className,
  runGroupId: p.runGroupId,
  isPlaceholder: p.isPlaceholder,
});

/** @param {Run} r @returns {QueueRun} */
const toQueueRun = (r) => ({
  id: r.id,
  participantId: r.participantId,
  runNumber: r.runNumber,
  session: r.session,
  runGroupId: r.runGroupId,
  status: r.status,
  rawMs: r.rawMs,
  cones: r.cones,
  coneHits: r.coneHits,
  penalty: r.penalty,
  splits: r.splits,
  finishedAt: r.finishedAt,
});

/**
 * What a driver looks like on the public streams: no contact details, payment or notes.
 * @param {Participant} p
 */
const driverOf = (p) => ({
  id: p.id,
  carNumber: p.carNumber,
  firstName: p.firstName,
  lastName: p.lastName,
  className: p.className,
  paxClass: p.paxClass,
  isLadies: p.isLadies,
  isFun: p.isFun,
  runGroupId: p.runGroupId,
});

/**
 * One driver's line in a `results:update` message. A driver already on the board gets only the
 * fields that changed (with `id`): a new fastest time moves the place and gap of everyone behind
 * it, and sending each of them whole (name, car, class and every result) made a message over
 * 100 KB that took 1.5 s to reach 150 phones over the Pi's Wi-Fi. A driver new to the results
 * gets the whole line. Clients merge it into the line they hold (web `mergeResults`).
 * @param {object} p the driver as scored
 * @param {object | undefined} old the driver's results before this change
 * @param {Map<number, Participant>} byId
 */
function resultUpdateItem(p, old, byId) {
  const cur = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (p));
  const id = /** @type {number} */ (cur.id);
  if (!old) {
    return {
      ...driverOf(/** @type {Participant} */ (byId.get(id))),
      ...Object.fromEntries(PARTICIPANT_RESULT_FIELDS.map((f) => [f, cur[f]])),
    };
  }
  const before = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (old));
  /** @type {Record<string, unknown>} */
  const item = { id };
  for (const f of PARTICIPANT_RESULT_FIELDS) if (before[f] !== cur[f]) item[f] = cur[f];
  return item;
}

/**
 * Cone hits as the database gives them back: stations with cones, by station. Keeps the copy in
 * memory equal to a fresh read.
 * @param {Run} r
 * @returns {Run}
 */
const asStored = (r) => ({
  ...r,
  coneHits: r.coneHits.filter((h) => h.cones > 0).sort((a, b) => a.station - b.station),
});

/**
 * Builds the in-memory event, with the queue views and lookups it needs.
 * @param {Omit<LoadedEvent, 'runById' | 'queueParticipants' | 'queueRuns' | 'queueRunById'> & { queueRuns?: QueueRun[], queueParticipants?: LoadedEvent['queueParticipants'] }} parts
 * @returns {LoadedEvent}
 */
function loadedEvent(parts) {
  const queueRuns = parts.queueRuns ?? parts.runs.map(toQueueRun);
  return {
    ...parts,
    runById: new Map(parts.runs.map((r) => [r.id, r])),
    queueParticipants: parts.queueParticipants ?? parts.participants.map(toQueueParticipant),
    queueRuns,
    queueRunById: new Map(queueRuns.map((r) => [r.id, r])),
  };
}

/** @param {Run} r */
const runItem = (r) => {
  const { eventId, ...rest } = r;
  return rest;
};

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../realtime/hub.js').Hub} [deps.hub]
 * @param {() => number} [deps.clock] Epoch ms.
 */
export function createTimingService({ db, hub, clock = Date.now }) {
  const events = eventsRepo(db);
  const seasons = seasonsRepo(db);
  const pointsTables = pointsTablesRepo(db);
  const participants = participantsRepo(db);
  const runs = runsRepo(db);
  const stats = eventStatsRepo(db);
  const audit = auditRepo(db);
  const chrono = createChrono({ db });
  const combiner = createCombiner({ db });
  const multiDay = multiDayRepo(db);
  /** Day 2 and later of a multi-day event. @param {number} id */
  const multiDayOf = (id) =>
    (multiDay.getById(id)?.days ?? []).filter((d) => d.dayNumber > 1).map((d) => d.eventId);
  const multiDayIds = () => multiDay.allIds();

  // Reading the whole event was most of an operation's cost (63% of a finish with 300 drivers
  // and 3,000 runs), so the service keeps the events it works on in memory. It writes every
  // change through to SQLite, and the event's data counter (migration 007, raised by triggers)
  // tells it when anything else changed the drivers or runs, for example registration.
  /** @type {Map<number, LoadedEvent>} */
  const loaded = new Map();

  /**
   * The event's drivers, results, runs and stats: from memory when nothing changed them since.
   * `fresh` reads the database whatever is in memory, and leaves no totals to reuse, so the
   * operation scores every driver (Recalculate).
   * @param {number} eventId
   * @param {{ fresh?: boolean }} [options]
   * @returns {LoadedEvent}
   */
  function load(eventId, { fresh = false } = {}) {
    const rev = /** @type {number} */ (events.dataRev(eventId));
    const hit = loaded.get(eventId);
    if (hit && hit.rev === rev && !fresh) return hit;
    return loadedEvent({
      rev,
      participants: participants.listByEvent(eventId),
      results: participants.resultsByEvent(eventId),
      runs: runs.listByEvent(eventId),
      stats: stats.get(eventId),
      summaries: null,
      eventRules: { conePenaltyMs: 0, maxRuns: 0 },
    });
  }

  /** @param {number} eventId @param {LoadedEvent} entry */
  function remember(eventId, entry) {
    loaded.delete(eventId);
    loaded.set(eventId, entry);
    for (const id of loaded.keys()) {
      if (loaded.size <= LOADED_EVENTS) break;
      loaded.delete(id);
    }
  }

  /** @param {number} seasonId */
  function seasonRulesOf(seasonId) {
    const season = seasons.getById(seasonId);
    const tables = pointsTables.get(seasonId);
    return {
      classPoints: tables.class,
      paxPoints: tables.pax,
      classMethod: season?.classPointsMethod ?? 'table',
      minClassPoints: season?.minClassPoints ?? 0,
      minPaxPoints: season?.minPaxPoints ?? 0,
    };
  }

  /**
   * The queue message: queued runs in order, each with its driver.
   * A run whose participant is not in this event is left out. The foreign key only requires the
   * participant row to exist, so a run can point at another event's driver; sending `driver: null`
   * would break every client that reads `driver.carNumber`.
   * @param {readonly Run[]} eventRuns
   * @param {Map<number, Participant>} byId
   */
  const queueOf = (eventRuns, byId) =>
    eventRuns
      .filter((r) => r.status === 'Q')
      .sort((a, b) => a.runNumber - b.runNumber)
      .flatMap((r) => {
        const p = byId.get(r.participantId);
        return p ? [{ ...runItem(r), driver: driverOf(p) }] : [];
      });

  /** @param {number} eventId */
  const queueItems = (eventId) =>
    queueOf(
      runs.listByEvent(eventId),
      new Map(participants.listByEvent(eventId).map((p) => [p.id, p])),
    );

  /** @param {number} eventId @param {number} [limit] */
  const recentRuns = (eventId, limit = 50) =>
    runs
      .listByEvent(eventId)
      .filter((r) => r.status === 'F')
      .reverse()
      .slice(0, limit)
      .map(runItem);

  /** @param {number} eventId */
  const resultItems = (eventId) => {
    const results = participants.resultsByEvent(eventId);
    // Day 2 and later of a multi-day event also carry the combined results (phase-14 P14.4);
    // other events send exactly what they did before.
    const event = events.getById(eventId);
    const combinedDay = event && event.multiDayId !== null && event.dayNumber > 1 ? event : null;
    const combined = combinedDay ? participants.combinedByEvent(eventId) : null;
    const dayBests = combinedDay ? combiner.dayBests(combinedDay) : null;
    return participants.listByEvent(eventId).map((p) => ({
      ...driverOf(p),
      ...results.get(p.id),
      ...combined?.get(p.id),
      ...dayBests?.get(p.id),
    }));
  };

  /** @param {number} eventId */
  const chronoMessage = (eventId) => ({
    onCourse: chrono.get(eventId).onCourse,
    serverTime: clock(),
  });

  /**
   * Applies one operation inside a transaction and returns what to broadcast.
   * @param {number} eventId
   * @param {OperationName} name
   * @param {any} args
   * @param {{ actor: string | null, source?: TimerSource, stamp?: string | null }} who
   */
  function applyInTransaction(eventId, name, args, { actor, source = 'keeper', stamp = null }) {
    const now = clock();
    const event = events.getById(eventId);
    if (!event) return { refusal: refuse('not_found', 'No such event.') };
    // Every operation ends in a rescore, which would replace results that are settled.
    if (event.resultsSettled) return { refusal: refuse('conflict', SETTLED) };

    // Recalculate is the way to rebuild everything from what is stored, so it never trusts memory.
    const current = load(eventId, { fresh: name === 'recalc' });
    const storedParticipants = current.participants;
    const resultsBefore = current.results;
    const storedById = current.runById;
    const before = { participants: current.queueParticipants, runs: current.queueRuns };

    // A finish with no time from the timer takes it from the oldest car on course.
    let opArgs = args;
    // Reset finish undoes a real finish, never a car that left the course.
    if (name === 'resetFinish') opArgs = { ...args, exclude: chrono.leftCourseRunIds(eventId) };
    if (name === 'finishNext' && args.rawMs === undefined) {
      const start = chrono.get(eventId).onCourse[0];
      if (!start) return { refusal: refuse('validation', 'No time given and no car on course.') };
      opArgs = { ...args, rawMs: now - start.at };
    }

    const result = OPERATIONS[name](before, opArgs, { now });
    if (result.ok === false) return { refusal: result };
    const after = result.state;

    // A car that left the course takes its start with it: the queued run's place is its place
    // among the cars on course.
    /** @type {{ id: number, index: number, countBefore: number } | null} */
    let removedStart = null;
    if (name === 'leftCourse') {
      const course = chrono.get(eventId).onCourse;
      const index = /** @type {number} */ (result.courseIndex);
      const start = course[index];
      if (!start || start.id === null) {
        return {
          refusal: refuse(
            'conflict',
            'That car has not started. Finish it or take it out of the queue instead.',
          ),
        };
      }
      removedStart = { id: start.id, index, countBefore: course.length };
    }
    // A reset finish puts the car back on course: the timer must put its start back too (TK-13).
    const courseBefore = chrono.get(eventId);
    const resetFinishFrom =
      name === 'resetFinish'
        ? {
            countBefore: courseBefore.onCourse.length,
            startStamp: courseBefore.finished.at(-1)?.stamp ?? null,
          }
        : null;

    // New placeholder drivers first, so their runs can point at real ids.
    /** @type {Map<number, number>} */
    const participantIds = new Map();
    for (const p of after.participants.filter((x) => x.id < 0)) {
      participantIds.set(
        p.id,
        participants.create({
          eventId,
          firstName: p.firstName,
          lastName: p.lastName,
          carNumber: p.carNumber,
          className: p.className,
          runGroupId: p.runGroupId,
          isPlaceholder: true,
        }),
      );
    }
    // Reading is most of an operation's cost, so the event is read again only when a placeholder
    // driver was added.
    const allParticipants =
      participantIds.size > 0 ? participants.listByEvent(eventId) : storedParticipants;
    const byId = new Map(allParticipants.map((p) => [p.id, p]));
    const realParticipant = (/** @type {number} */ id) => participantIds.get(id) ?? id;
    const afterRuns =
      participantIds.size > 0
        ? after.runs.map((r) =>
            r.participantId < 0 ? { ...r, participantId: realParticipant(r.participantId) } : r,
          )
        : after.runs;

    // Which runs the operation changed, added or removed: it hands back the others untouched.
    // Their drivers are the only ones whose runs and totals are worked out again.
    const changedRuns = afterRuns.filter((r) => current.queueRunById.get(r.id) !== r);
    const added = changedRuns.filter((r) => r.id < 0).length;
    const afterIds =
      before.runs.length > afterRuns.length - added ? new Set(afterRuns.map((r) => r.id)) : null;
    const deletedRuns = afterIds ? before.runs.filter((r) => !afterIds.has(r.id)) : [];
    /** @type {Set<number>} */
    const touched = new Set();
    for (const r of [...changedRuns, ...deletedRuns]) {
      touched.add(r.participantId);
      const old = storedById.get(r.id);
      if (old) touched.add(old.participantId);
    }

    const eventRules = { conePenaltyMs: event.conePenaltyMs, maxRuns: event.maxRunsPerDriver };
    const sameRules =
      current.eventRules.conePenaltyMs === eventRules.conePenaltyMs &&
      current.eventRules.maxRuns === eventRules.maxRuns;
    const scored = rescoreDrivers({
      participants: allParticipants,
      runs: afterRuns,
      eventRules,
      seasonRules: seasonRulesOf(event.seasonId),
      previous: current.summaries && sameRules ? { summaries: current.summaries } : null,
      touched,
    });
    const resultsAfter = new Map(scored.participants.map((p) => [p.id, p]));

    // A run that just finished keeps a snapshot of what it did for its driver (announcer).
    /** @type {Run[]} The rescored runs: the touched drivers' (or all, after a fresh read). */
    const finalRuns = scored.runs.map((r) => {
      const old = storedById.get(r.id);
      const justFinished = r.status === 'F' && old?.status !== 'F';
      const keep = old && r.status === 'F' && !justFinished ? old : NO_SNAPSHOT;
      const snapshot = justFinished
        ? runSnapshot(
            resultsBefore.get(r.participantId) ?? { ...NO_SNAPSHOT, bestMs: 0, bestPaxMs: 0 },
            /** @type {any} */ (resultsAfter.get(r.participantId)),
            r,
          )
        : {
            rankOverall: keep.rankOverall,
            rankClass: keep.rankClass,
            rankPax: keep.rankPax,
            rankOverallChange: keep.rankOverallChange,
            rankClassChange: keep.rankClassChange,
            rankPaxChange: keep.rankPaxChange,
            timeOffBestMs: keep.timeOffBestMs,
            timeOffPaxMs: keep.timeOffPaxMs,
          };
      return { ...r, eventId, ...snapshot };
    });

    const changes = {
      inserted: finalRuns.filter((r) => r.id < 0),
      updated: finalRuns.filter((r) => {
        const old = storedById.get(r.id);
        return r.id > 0 && old !== undefined && !sameRun(old, r);
      }),
      deleted: deletedRuns.map((r) => r.id),
    };
    const runIds = runs.saveChanges(eventId, changes);
    const realId = (/** @type {number} */ id) => runIds.get(id) ?? id;
    const savedRuns = [...changes.updated, ...changes.inserted].map((r) => ({
      ...r,
      id: realId(r.id),
    }));

    const changedResults = scored.participants.filter((p) => {
      const old = resultsBefore.get(p.id);
      const cur = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (p));
      return (
        !old ||
        PARTICIPANT_RESULT_FIELDS.some(
          (f) =>
            /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (old))[f] !== cur[f],
        )
      );
    });
    for (const p of changedResults) {
      participants.saveResults(
        p.id,
        /** @type {ParticipantResults} */ (/** @type {unknown} */ (p)),
      );
    }
    // A linked day's new bests move the combined results of this day and the days after it
    // (phase-14 P14.4). Recalculate combines the whole multi-day event again.
    const movedIds = new Set(
      changedResults
        .filter((p) => {
          const old = resultsBefore.get(p.id);
          return !old || old.bestMs !== p.bestMs || old.bestPaxMs !== p.bestPaxMs;
        })
        .map((p) => p.id),
    );
    const bestsMoved = movedIds.size > 0;
    const combined =
      event.multiDayId !== null && (name === 'recalc' || bestsMoved)
        ? combiner.recombine(event.multiDayId, {
            fromDay: name === 'recalc' ? 2 : event.dayNumber,
            movedIds,
          })
        : new Map();
    // A driver who raced only the earlier days shows on the later days' combined boards but has
    // no stored line there, so a change to their time can move no stored column. Every later
    // day still gets an update, empty or not, so open boards read themselves again.
    if (event.multiDayId !== null && (name === 'recalc' || bestsMoved)) {
      for (const day of multiDay.getById(event.multiDayId)?.days ?? []) {
        const later = name === 'recalc' || day.dayNumber > event.dayNumber;
        if (day.dayNumber > 1 && day.eventId !== eventId && later && !combined.has(day.eventId)) {
          combined.set(day.eventId, []);
        }
      }
    }
    const oldStats = current.stats;
    const statsChanged = JSON.stringify(oldStats) !== JSON.stringify(scored.stats);
    if (statsChanged) stats.save(eventId, scored.stats);

    /** @type {Record<string, unknown>} */
    const extras = {};
    for (const [key, value] of Object.entries(result)) {
      if (key === 'ok' || key === 'state') continue;
      extras[key] =
        RUN_ID_RESULTS.includes(key) && typeof value === 'number'
          ? realId(value)
          : key === 'participantId' && typeof value === 'number'
            ? (participantIds.get(value) ?? value)
            : value;
    }

    // Times and resets are kept as timer events, matched or not, and drive the on-course list.
    if (name === 'finishNext') {
      chrono.record({
        eventId,
        source,
        kind: 'finish',
        rawMs: opArgs.rawMs,
        stamp,
        runId: /** @type {number | null} */ (extras.matchedRunId ?? null),
        at: now,
      });
    } else if (name === 'resetFinish') {
      chrono.record({
        eventId,
        source,
        kind: 'reset_finish',
        runId: /** @type {number} */ (extras.resetRunId),
        at: now,
      });
    } else if (removedStart) {
      chrono.record({
        eventId,
        source,
        kind: 'remove_start',
        runId: /** @type {number} */ (extras.runId),
        startId: removedStart.id,
        at: now,
      });
    }

    audit.record({
      actor,
      clubId: event.clubId,
      eventId,
      action: `timing.${name}`,
      detail: { args, ...extras },
    });

    const wasQueued = (/** @type {Run} */ r) => r.status === 'Q';
    const queueChanged =
      changes.inserted.some(wasQueued) ||
      changes.updated.some((r) => wasQueued(r) || storedById.get(r.id)?.status === 'Q') ||
      changes.deleted.some((id) => storedById.get(id)?.status === 'Q');
    // The event as it is now, for the next operation. Runs the scoring didn't touch are the same
    // rows as before; the touched ones are kept as a fresh read would return them.
    /** @type {Map<number, Run>} */
    const rescored = new Map(finalRuns.map((r) => [r.id, asStored({ ...r, id: realId(r.id) })]));
    /** @type {Run[]} */
    const nextRuns = [];
    /** @type {QueueRun[]} */
    const nextQueueRuns = [];
    for (const r of afterRuns) {
      const fresh = rescored.get(r.id);
      if (fresh) {
        nextRuns.push(fresh);
        nextQueueRuns.push(toQueueRun(fresh));
      } else {
        nextRuns.push(/** @type {Run} */ (storedById.get(r.id)));
        nextQueueRuns.push(/** @type {QueueRun} */ (current.queueRunById.get(r.id)));
      }
    }
    nextRuns.sort((a, b) => a.runNumber - b.runNumber);
    nextQueueRuns.sort((a, b) => a.runNumber - b.runNumber);
    const next = loadedEvent({
      rev: /** @type {number} */ (events.dataRev(eventId)),
      participants: allParticipants,
      // The scored drivers carry every result field (and a few more, which nothing reads).
      results: /** @type {Map<number, ParticipantResults>} */ (
        /** @type {unknown} */ (resultsAfter)
      ),
      runs: nextRuns,
      stats: statsChanged ? scored.stats : oldStats,
      summaries: scored.summaries,
      eventRules,
      queueRuns: nextQueueRuns,
      queueParticipants:
        participantIds.size > 0
          ? allParticipants.map(toQueueParticipant)
          : current.queueParticipants,
    });
    return {
      result: { ok: true, ...extras },
      next,
      broadcast: {
        eventId,
        queue: queueChanged ? queueOf(nextRuns, byId) : null,
        upserted: savedRuns.filter((r) => r.status === 'F').map(runItem),
        removed: [
          ...changes.deleted.filter((id) => storedById.get(id)?.status === 'F'),
          ...changes.updated
            .filter((r) => r.status === 'Q' && storedById.get(r.id)?.status === 'F')
            .map((r) => r.id),
        ],
        results: changedResults.map((p) => resultUpdateItem(p, resultsBefore.get(p.id), byId)),
        stats: statsChanged ? scored.stats : null,
        combined: [...combined],
        newParticipants: [...participantIds.values()].map((id) => byId.get(id)),
        chronoChanged: name === 'finishNext' || name === 'resetFinish' || removedStart !== null,
        courseChange: removedStart
          ? /** @type {Omit<CourseChange, 'eventId'>} */ ({
              kind: 'remove_start',
              index: removedStart.index,
              countBefore: removedStart.countBefore,
              source,
            })
          : resetFinishFrom !== null
            ? /** @type {Omit<CourseChange, 'eventId'>} */ ({
                kind: 'reset_finish',
                countBefore: resetFinishFrom.countBefore,
                startStamp: resetFinishFrom.startStamp,
                source,
              })
            : null,
      },
    };
  }

  /** @param {NonNullable<ReturnType<typeof applyInTransaction>['broadcast']>} b */
  function publish(b) {
    if (!hub) return;
    const { eventId } = b;
    for (const participant of b.newParticipants) {
      hub.publish(eventId, STREAMS.REG, EVENTS.REG_UPSERT, { participant });
    }
    if (b.queue) {
      hub.publish(eventId, STREAMS.QUEUE, EVENTS.QUEUE_UPDATE, { items: b.queue });
    }
    if (b.removed.length > 0) {
      hub.publish(eventId, STREAMS.RUNS, EVENTS.RUNS_REMOVE, { ids: b.removed });
    }
    if (b.upserted.length > 0) {
      hub.publish(eventId, STREAMS.RUNS, EVENTS.RUNS_UPSERT, { items: b.upserted });
    }
    if (b.results.length > 0 || b.stats) {
      hub.publish(eventId, STREAMS.RESULTS, EVENTS.RESULTS_UPDATE, {
        items: b.results,
        stats: b.stats ?? stats.get(eventId),
      });
    }
    // Combined lines go to each day's own results stream, this one's included, after its update.
    for (const [dayEventId, items] of b.combined) {
      hub.publish(dayEventId, STREAMS.RESULTS, EVENTS.RESULTS_UPDATE, {
        items,
        stats: stats.get(dayEventId),
      });
    }
    if (b.chronoChanged) {
      hub.publish(eventId, STREAMS.CHRONO, EVENTS.CHRONO_STATE, chronoMessage(eventId));
    }
  }

  /**
   * Who wants to hear about changes to the cars on course (the hardware manager, whose timer
   * keeps its own list of start stamps).
   * @type {Set<(change: CourseChange) => void>}
   */
  const courseListeners = new Set();

  /** Called after the commit. @param {CourseChange} change */
  function tellCourseListeners(change) {
    for (const listener of courseListeners) {
      try {
        listener(change);
      } catch {
        // The change is committed; a listener's trouble must not turn it into an error.
      }
    }
  }

  return {
    /**
     * Runs one operation. Returns `{ ok: true, ...ids }` (temporary ids replaced by real ones)
     * or a refusal `{ ok: false, code, message }`; nothing is written when it is refused.
     * @param {number} eventId
     * @param {OperationName} name
     * @param {any} args
     * @param {{ actor: string | null, source?: TimerSource, stamp?: string | null }} who
     * @returns {({ ok: true } & Record<string, unknown>) | Refusal}
     */
    apply(eventId, name, args, who) {
      if (!Object.hasOwn(OPERATIONS, name)) throw new TypeError(`Unknown operation ${name}`);
      /** @type {ReturnType<typeof applyInTransaction>} */
      let outcome;
      try {
        outcome = db.transaction(() => {
          const done = applyInTransaction(eventId, name, args, who);
          // A refusal changes nothing; rolling back also keeps a stray write from slipping in.
          if (done.refusal) throw new Refused(done.refusal);
          return done;
        });
      } catch (err) {
        chrono.forget(eventId);
        if (err instanceof Refused) return err.refusal;
        loaded.delete(eventId);
        throw err;
      }
      if (outcome.next) remember(eventId, outcome.next);
      if (outcome.broadcast) publish(outcome.broadcast);
      const change = outcome.broadcast?.courseChange;
      if (change) tellCourseListeners({ eventId, ...change });
      return /** @type {{ ok: true } & Record<string, unknown>} */ (outcome.result);
    },

    /**
     * A start from the timer or the manual timer: one more car on course.
     * @param {number} eventId
     * @param {{ source: TimerSource, stamp?: string | null, actor: string | null }} args
     */
    start(eventId, { source, stamp = null, actor }) {
      return this.timerEvent(eventId, 'start', { source, stamp, actor });
    },

    /**
     * Drops the newest start (a false start), or clears everything on course.
     * @param {number} eventId
     * @param {'start' | 'reset_start' | 'clear'} kind
     * @param {{ source: TimerSource, stamp?: string | null, actor: string | null }} args
     * @returns {{ ok: true } | Refusal}
     */
    timerEvent(eventId, kind, { source, stamp = null, actor }) {
      const event = events.getById(eventId);
      if (!event) return refuse('not_found', 'No such event.');
      const countBefore = chrono.get(eventId).onCourse.length;
      if (kind === 'reset_start' && countBefore === 0) {
        return refuse('conflict', 'No car is on course.');
      }
      try {
        db.transaction(() => {
          chrono.record({ eventId, source, kind, stamp, at: clock() });
          if (kind !== 'start') {
            audit.record({ actor, clubId: event.clubId, eventId, action: `timing.${kind}` });
          }
        });
      } catch (err) {
        chrono.forget(eventId);
        throw err;
      }
      hub?.publish(eventId, STREAMS.CHRONO, EVENTS.CHRONO_STATE, chronoMessage(eventId));
      if (kind !== 'start') tellCourseListeners({ eventId, kind, countBefore, source });
      return { ok: true };
    },

    /**
     * Calls `listener` after each committed change to the cars on course other than a start
     * (left course, reset start, clear), whoever made it. Returns an unsubscribe.
     * @param {(change: CourseChange) => void} listener
     */
    onCourseChange(listener) {
      courseListeners.add(listener);
      return () => courseListeners.delete(listener);
    },

    /**
     * After a driver was taken off an event (their runs go with them by cascade): rescore what is
     * left, so places and stats don't keep the removed driver, and tell the runs and queue screens,
     * and results screens, which a rescore alone doesn't (it reads the runs already gone). Call
     * after the commit.
     * @param {number} eventId
     * @param {{ removedRunIds: readonly number[], actor: string | null }} args finished runs that went
     * @returns {({ ok: true } & Record<string, unknown>) | Refusal}
     */
    afterDriverRemoved(eventId, { removedRunIds, actor }) {
      const result = this.apply(eventId, 'recalc', {}, { actor });
      if (hub) {
        if (removedRunIds.length > 0) {
          hub.publish(eventId, STREAMS.RUNS, EVENTS.RUNS_REMOVE, { ids: [...removedRunIds] });
        }
        hub.publish(eventId, STREAMS.QUEUE, EVENTS.QUEUE_INIT, { items: queueItems(eventId) });
      }
      // A results update only carries changed places, so the removed driver's line needs a new
      // snapshot to go.
      this.publishResults(eventId);
      return result;
    },

    /**
     * Combines a multi-day event's days again after a change made outside timing (linking or
     * unlinking a day, carry-over, an entry's link or class, a rule change), and sends the days
     * whose combined results moved a fresh results snapshot. Returns those days' event ids.
     * @param {number} multiDayId
     * @returns {number[]}
     */
    recombine(multiDayId) {
      const changed = db.transaction(() => combiner.recombine(multiDayId));
      // A link change can move a day's per-day bests without moving any stored total or place
      // (unlinking day 1 of three), so every later day gets a fresh snapshot, changed or not.
      const days = multiDayOf(multiDayId);
      for (const eventId of days) this.publishResults(eventId);
      return [...new Set([...changed.keys(), ...days])];
    },

    /**
     * Combines every multi-day event again: at startup, so results stored before an upgrade (or
     * in a restored backup) are filled in. Only what changed is written; nobody is listening yet.
     * Returns how many entries changed.
     */
    recombineAll() {
      return db.transaction(() => {
        let n = 0;
        for (const id of multiDayIds()) {
          for (const items of combiner.recombine(id).values()) n += items.length;
        }
        return n;
      });
    },

    /**
     * Sends the results stream a fresh snapshot, after a change made outside the timing
     * service (registration) that results viewers must see: a new, edited or removed driver.
     * The snapshot replaces the viewer's list, and its `seq` moves the stream on, so a viewer
     * who reconnects later gets it too.
     * @param {number} eventId
     */
    publishResults(eventId) {
      hub?.publish(eventId, STREAMS.RESULTS, EVENTS.RESULTS_INIT, {
        items: resultItems(eventId),
        stats: stats.get(eventId),
      });
    },

    /**
     * Drops everything kept in memory, so the next operation reads the database again: after a
     * backup was restored underneath (P8.5), event data counters can repeat with other data.
     */
    forgetAll() {
      loaded.clear();
      chrono.forgetAll();
    },

    /** Snapshots for the streams' init messages. */
    snapshots: {
      /** @param {number} eventId */
      queue: (eventId) => ({ items: queueItems(eventId) }),
      /** @param {number} eventId */
      runs: (eventId) => ({ items: recentRuns(eventId) }),
      /** @param {number} eventId */
      results: (eventId) => ({ items: resultItems(eventId), stats: stats.get(eventId) }),
      /** @param {number} eventId */
      chrono: (eventId) => chronoMessage(eventId),
    },
  };
}

/** Why a change to an event with settled results is refused. */
export const SETTLED =
  'The results of this event are settled, so nothing changes them. To correct them, reopen the results in Event setup first.';

/** Carries a refusal out of the transaction so it rolls back. */
class Refused extends Error {
  /** @param {Refusal} refusal */
  constructor(refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}
