// SPDX-License-Identifier: AGPL-3.0-only

// The demo timer: keeps the demo club's event running by itself, so every screen and phone has
// something to show. It does what volunteers would: the car queuer keeps a few cars in line,
// the timer starts a car every few seconds and finishes it after its run, and the cone counter
// adds cones a moment later. When a heat has had all its runs, the next heat goes out. Every
// change goes through the real timing service (timer source "replay"), so a person can work the
// Time Keeper, queue or cone screens at the same time.
//
// It only ever drives an event of the demo club, and it lives in the server process: it stops
// when the server stops.

import { eventsRepo } from '../db/repos/events.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { runsRepo } from '../db/repos/runs.js';
import { demoNextInLine, demoRun, seededRandom } from '../domain/demo.js';

/** Cars kept waiting in line (not yet started). */
export const DEMO_TIMER_QUEUE = 5;
/** A car starts this often (at speed 1). */
export const DEMO_TIMER_START_GAP_MS = 12_000;
/** The cone counter radios cones in this long after the finish (at speed 1). */
export const DEMO_TIMER_CONE_DELAY_MS = 3_000;
/** Runs per driver per heat when the event sets no limit. */
const RUNS_WITHOUT_LIMIT = 4;
export const DEMO_TIMER_SPEEDS = Object.freeze([1, 2, 5]);

const WHO = Object.freeze({ actor: 'demo-timer', source: /** @type {const} */ ('replay') });

/**
 * @typedef {object} DemoTimerStatus
 * @property {boolean} running
 * @property {number | null} eventId
 * @property {number} speed
 * @property {string} note What happened last, in words (why it stopped, for example).
 */

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('./timing.js').createTimingService>} deps.timing
 * @param {() => number | null} deps.demoClubId The demo club's id, or null when there is none.
 * @param {{ setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (handle: any) => void }} [deps.timers]
 * @param {() => number} [deps.clock] Epoch ms; the timing service's clock, which stamps starts.
 * @param {import('../log.js').Logger} [deps.log]
 * @param {number} [deps.seed]
 */
export function createDemoTimer({
  db,
  timing,
  demoClubId,
  timers = { setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout },
  clock = Date.now,
  log,
  seed = 20261208,
}) {
  const events = eventsRepo(db);
  const participants = participantsRepo(db);
  const runs = runsRepo(db);
  const groups = runGroupsRepo(db);
  const rng = seededRandom(seed);
  /** Every timer this has set, so stop() can cancel them all. */
  /** @type {Set<unknown>} */
  const pending = new Set();
  /** @type {unknown} The finish of the oldest car on course (finishes go in start order). */
  let finishHandle = null;
  /** Cone calls still to come. */
  let conesDue = 0;
  /** What each car the demo timer started will do, by its start's timer event id. */
  /** @type {Map<number, { rawMs: number, cones: number, penalty: '' | 'dnf' | 'off' }>} */
  const planned = new Map();
  /** @type {DemoTimerStatus} */
  let status = { running: false, eventId: null, speed: 1, note: '' };
  /** @type {Set<(status: DemoTimerStatus) => void>} */
  const listeners = new Set();
  /** @type {(() => void) | null} */
  let unsubscribe = null;

  /**
   * Runs `fn` after `ms` real milliseconds, but only while the timer runs and its event still
   * belongs to the demo club: an event deleted meanwhile could have its id reused by a real one.
   * @param {() => void} fn
   * @param {number} ms
   */
  function later(fn, ms) {
    const handle = timers.setTimeout(
      () => {
        pending.delete(handle);
        if (!status.running) return;
        if (!demoEvent()) return stop('The demo event is gone.');
        try {
          fn();
        } catch (err) {
          log?.error(`Demo timer stopped: ${err instanceof Error ? err.message : String(err)}`);
          stop('Stopped after an error; see the log.');
        }
      },
      Math.max(0, Math.round(ms)),
    );
    pending.add(handle);
    return handle;
  }

  /** @param {unknown} handle */
  function cancel(handle) {
    if (handle === null) return;
    timers.clearTimeout(handle);
    pending.delete(handle);
  }

  /** @param {string} note */
  function stop(note) {
    for (const handle of pending) timers.clearTimeout(handle);
    pending.clear();
    finishHandle = null;
    conesDue = 0;
    unsubscribe?.();
    unsubscribe = null;
    const changed = status.running;
    status = { ...status, running: false, note };
    if (changed) for (const fn of listeners) fn(status);
  }

  /** The event, while it still belongs to the demo club. */
  function demoEvent() {
    const event = status.eventId === null ? null : events.getById(status.eventId);
    return event && event.clubId === demoClubId() ? event : null;
  }

  /**
   * Plans the finish of the oldest car on course, from when it started and how long its run
   * takes at the current speed. Called again whenever the cars on course change in a way the
   * timer didn't make (Left course, reset start, clear course, a finish from a person) or the
   * speed changes, so a stale plan never gives one car's time to another.
   */
  function planFinish() {
    cancel(finishHandle);
    finishHandle = null;
    if (!status.running || status.eventId === null) return;
    const eventId = status.eventId;
    const [first] = timing.snapshots.chrono(eventId).onCourse;
    if (!first) return;
    // A car a person started gets a plain run.
    const plan = (first.id !== null && planned.get(first.id)) || {
      rawMs: 60_000,
      cones: 0,
      penalty: /** @type {''} */ (''),
    };
    const due = first.at + plan.rawMs / status.speed;
    finishHandle = later(() => {
      finishHandle = null;
      const [still] = timing.snapshots.chrono(eventId).onCourse;
      if (!still || still.id !== first.id) return planFinish();
      if (first.id !== null) planned.delete(first.id);
      const finished = check(timing.apply(eventId, 'finishNext', { rawMs: plan.rawMs }, WHO));
      const runId = /** @type {number | null} */ (finished.matchedRunId);
      if (runId !== null && (plan.cones || plan.penalty)) {
        conesDue++;
        later(() => {
          conesDue--;
          // A person may have changed or deleted the run meanwhile; then the cones are dropped.
          const result = plan.penalty
            ? timing.apply(eventId, 'quickChange', { runId, penalty: plan.penalty }, WHO)
            : timing.apply(
                eventId,
                'setCones',
                { runId, station: 1 + Math.floor(rng() * 8), cones: plan.cones },
                WHO,
              );
          if (!result.ok) log?.debug(`Demo timer cones skipped: ${result.message}`);
        }, DEMO_TIMER_CONE_DELAY_MS / status.speed);
      }
      planFinish();
    }, due - clock());
  }

  /** One beat: top up the line, start a car, and move to the next heat when this one is done. */
  function tick() {
    const event = demoEvent();
    if (!event) return stop('The demo event is gone.');
    const entries = participants.listByEvent(event.id);
    const eventRuns = runs.listByEvent(event.id);
    const maxRuns = event.maxRunsPerDriver || RUNS_WITHOUT_LIMIT;
    const queued = eventRuns.filter((r) => r.status === 'Q');
    const onCourse = timing.snapshots.chrono(event.id).onCourse.length;
    const waiting = queued.length - onCourse;

    const next = demoNextInLine(
      {
        participants: entries,
        runs: eventRuns,
        session: event.currentSession,
        runGroupId: event.currentRunGroupId,
        maxRuns,
      },
      DEMO_TIMER_QUEUE - waiting,
    );
    for (const participantId of next) {
      check(
        timing.apply(event.id, 'queueAdd', { participantId, session: event.currentSession }, WHO),
      );
    }

    if (waiting + next.length > 0) {
      startCar(event.id, entries, eventRuns, onCourse);
    } else if (queued.length === 0 && onCourse === 0 && conesDue === 0) {
      // The heat is done once its last car is in and its cones are called.
      if (!nextHeat(event)) return stop('Today’s event is over: every heat has had its runs.');
    }
    later(tick, DEMO_TIMER_START_GAP_MS / status.speed);
  }

  /**
   * Starts the next car in line and plans its run (time, cones) from the driver's pace.
   * @param {number} eventId
   * @param {import('../db/repos/participants.js').Participant[]} entries
   * @param {import('../db/repos/runs.js').Run[]} eventRuns Before this beat's queueing.
   * @param {number} onCourse
   */
  function startCar(eventId, entries, eventRuns, onCourse) {
    const line = runs
      .listByEvent(eventId)
      .filter((r) => r.status === 'Q')
      .sort((a, b) => a.runNumber - b.runNumber);
    const car = line[onCourse];
    if (!car) return;
    const driver = entries.find((p) => p.id === car.participantId);
    const done = eventRuns.filter((r) => r.participantId === car.participantId && r.status === 'F');
    const run = demoRun(rng, { paceMs: paceOf(driver, done) }, 0);
    check(timing.start(eventId, { ...WHO }));
    const started = timing.snapshots.chrono(eventId).onCourse.at(-1);
    if (started?.id != null) planned.set(started.id, run);
    if (finishHandle === null) planFinish();
  }

  /**
   * Sends out the next run group as the next session. Returns false after the last one.
   * @param {import('../db/repos/events.js').Event} event
   */
  function nextHeat(event) {
    const list = groups.list(event.id);
    const index = list.findIndex((g) => g.id === event.currentRunGroupId);
    const after = list[index + 1];
    if (index < 0 || !after || event.currentSession >= event.sessions) return false;
    events.setSession(event.id, event.currentSession + 1, after.id);
    status = { ...status, note: `Heat ${event.currentSession + 1} (${after.name}) is out.` };
    return true;
  }

  return {
    /** @returns {DemoTimerStatus} */
    status: () => ({ ...status }),

    /**
     * Starts driving an event of the demo club (or changes the speed). Refused for any other
     * event.
     * @param {number} eventId
     * @param {{ speed?: number }} [options]
     * @returns {{ ok: true, status: DemoTimerStatus } | { ok: false, message: string }}
     */
    start(eventId, { speed = 1 } = {}) {
      const event = events.getById(eventId);
      if (!event || event.clubId !== demoClubId()) {
        return { ok: false, message: 'The demo timer only runs events of the demo club.' };
      }
      if (!DEMO_TIMER_SPEEDS.includes(speed)) {
        return { ok: false, message: `Speed must be one of ${DEMO_TIMER_SPEEDS.join(', ')}.` };
      }
      const restart = status.running && status.eventId !== eventId;
      if (restart) stop('');
      const wasRunning = status.running;
      status = { running: true, eventId, speed, note: '' };
      if (!wasRunning) {
        for (const fn of listeners) fn(status);
        unsubscribe = timing.onCourseChange((change) => {
          if (change.eventId === status.eventId) planFinish();
        });
        later(tick, 0);
      }
      // A new speed applies to the cars already on course too, keeping finishes in order.
      planFinish();
      return { ok: true, status: { ...status } };
    },

    /** Stops it; cars on course stay there for the Time Keeper. */
    stop() {
      stop(status.running ? 'Stopped.' : status.note);
      return { ...status };
    },

    /**
     * Calls `fn` when the timer starts or stops.
     * @param {(status: DemoTimerStatus) => void} fn
     */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * A driver's pace for the demo: a little off their best so far, or from their class index.
 * @param {import('../db/repos/participants.js').Participant | undefined} driver
 * @param {import('../db/repos/runs.js').Run[]} done Their finished runs.
 */
function paceOf(driver, done) {
  const clean = done.filter((r) => !r.penalty && r.rawMs > 0).map((r) => r.rawMs);
  if (clean.length > 0) return Math.min(...clean) + 700;
  const index = driver && !driver.isFun ? driver.paxIndexE4 : 8000;
  return Math.round((46_000 * 10_000) / index) + 3_000;
}

/**
 * @template {{ ok: boolean }} T
 * @param {T} result
 * @returns {any}
 */
function check(result) {
  if (!result.ok) throw new Error(/** @type {any} */ (result).message ?? 'refused');
  return result;
}
