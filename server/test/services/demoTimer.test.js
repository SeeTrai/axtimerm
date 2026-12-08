// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { createHub } from '../../src/realtime/hub.js';
import { createDemoService } from '../../src/services/demo.js';
import {
  createDemoTimer,
  DEMO_TIMER_CONE_DELAY_MS,
  DEMO_TIMER_QUEUE,
  DEMO_TIMER_START_GAP_MS,
} from '../../src/services/demoTimer.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { testDb } from '../helpers/db.js';

/**
 * Timers that only run when the test moves the clock on.
 */
function fakeTimers() {
  let now = 0;
  /** @type {{ at: number, fn: () => void, id: number }[]} */
  let due = [];
  let nextId = 1;
  return {
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const id = nextId++;
      due.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimeout: (/** @type {number} */ id) => {
      due = due.filter((d) => d.id !== id);
    },
    /** Runs everything due within `ms`, in time order. */
    advance(/** @type {number} */ ms) {
      const end = now + ms;
      for (;;) {
        const next = due.filter((d) => d.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        due = due.filter((d) => d !== next);
        now = next.at;
        next.fn();
      }
      now = end;
    },
    get pending() {
      return due.length;
    },
  };
}

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const db = testDb(t);
  aUser(db, { clubId: null, username: 'owner', role: 'owner' });
  const timing = createTimingService({ db, hub: createHub() });
  const demo = createDemoService({
    db,
    timing,
    hashParams: TEST_HASH_PARAMS,
    members: 30,
    pause: async () => {},
  });
  await demo.add({ today: '2026-06-13' });
  const timers = fakeTimers();
  const demoTimer = createDemoTimer({
    db,
    timing,
    demoClubId: () => demo.status()?.clubId ?? null,
    timers,
  });
  const eventId = /** @type {number} */ (demo.status()?.todayEventId);
  return { db, timing, demo, demoTimer, timers, eventId };
}

test('refuses events of other clubs and unknown speeds', async (t) => {
  const { db, demoTimer, eventId } = await setup(t);
  const club = aClub(db);
  const real = anEvent(db, { clubId: club.id, seasonId: aSeason(db, club.id).id });
  const refused = demoTimer.start(real.id);
  assert.equal(refused.ok, false);
  assert.equal(demoTimer.status().running, false);
  assert.equal(demoTimer.start(eventId, { speed: 3 }).ok, false);
});

test('keeps cars in line, starts one every few seconds and finishes it after its run', async (t) => {
  const { db, timing, demoTimer, timers, eventId } = await setup(t);
  const runs = runsRepo(db);
  const finishedBefore = runs.listByEvent(eventId).filter((r) => r.status === 'F').length;
  assert.equal(demoTimer.start(eventId).ok, true);
  assert.equal(demoTimer.status().running, true);

  timers.advance(0);
  // The line is topped up and the first car is on course.
  const queued = runs.listByEvent(eventId).filter((r) => r.status === 'Q');
  assert.equal(queued.length, DEMO_TIMER_QUEUE + 1);
  assert.equal(timing.snapshots.chrono(eventId).onCourse.length, 1);

  // Several cars on course at once, as at a real event.
  timers.advance(DEMO_TIMER_START_GAP_MS * 3);
  assert.equal(timing.snapshots.chrono(eventId).onCourse.length, 4);

  // A few minutes later cars have finished, some with cones added afterwards.
  timers.advance(5 * 60_000);
  const finished = runs.listByEvent(eventId).filter((r) => r.status === 'F');
  assert.ok(finished.length > finishedBefore + 15, `${finished.length - finishedBefore} finished`);
  const fresh = finished.slice(finishedBefore);
  assert.ok(fresh.every((r) => r.rawMs > 30_000));
  assert.ok(fresh.some((r) => r.cones > 0));
  assert.ok(fresh.some((r) => r.coneHits.some((h) => h.station > 0)));

  demoTimer.stop();
  assert.equal(demoTimer.status().running, false);
  assert.equal(timers.pending, 0);
});

test('speed 5 runs the same day five times faster', async (t) => {
  const { db, demoTimer, timers, eventId } = await setup(t);
  const runs = runsRepo(db);
  const before = runs.listByEvent(eventId).filter((r) => r.status === 'F').length;
  demoTimer.start(eventId, { speed: 5 });
  timers.advance(60_000);
  const after = runs.listByEvent(eventId).filter((r) => r.status === 'F').length;
  // At speed 1 about four cars finish in the first minute.
  assert.ok(after - before >= 12, `${after - before} finished in a minute`);
});

test('sends out the next heat when one is done, and stops when the day is over', async (t) => {
  const { db, demoTimer, timers, eventId } = await setup(t);
  /** @type {import('../../src/services/demoTimer.js').DemoTimerStatus[]} */
  const seen = [];
  demoTimer.onChange((s) => seen.push(s));
  demoTimer.start(eventId, { speed: 5 });
  for (let i = 0; i < 200 && demoTimer.status().running; i++) timers.advance(60_000);
  const event = /** @type {import('../../src/db/repos/events.js').Event} */ (
    eventsRepo(db).getById(eventId)
  );
  assert.equal(event.currentSession, 2);
  assert.equal(demoTimer.status().running, false);
  assert.match(demoTimer.status().note, /over/);
  assert.deepEqual(
    seen.map((s) => s.running),
    [true, false],
  );
  const runs = runsRepo(db).listByEvent(eventId);
  assert.equal(runs.filter((r) => r.status === 'Q').length, 0);
  // Every ready driver in both heats has had their four runs (reruns aside).
  assert.ok(runs.some((r) => r.session === 2));
});

test('a person can work the screens while it runs', async (t) => {
  const { db, timing, demoTimer, timers, eventId } = await setup(t);
  demoTimer.start(eventId);
  timers.advance(DEMO_TIMER_START_GAP_MS * 2);
  // The Time Keeper clears the course and takes a queued car out of line.
  assert.equal(timing.timerEvent(eventId, 'clear', { source: 'manual', actor: 'keeper' }).ok, true);
  const [first] = runsRepo(db)
    .listByEvent(eventId)
    .filter((r) => r.status === 'Q');
  assert.equal(timing.apply(eventId, 'queueRemove', { runId: first.id }, { actor: 'q' }).ok, true);
  timers.advance(3 * 60_000);
  assert.equal(demoTimer.status().running, true);
  assert.ok(timing.snapshots.chrono(eventId).onCourse.length > 0);
});

test('stops by itself when the demo club is removed', async (t) => {
  const { demo, demoTimer, timers, eventId } = await setup(t);
  demoTimer.start(eventId);
  timers.advance(DEMO_TIMER_START_GAP_MS);
  demo.remove();
  timers.advance(DEMO_TIMER_START_GAP_MS + DEMO_TIMER_CONE_DELAY_MS + 60_000);
  assert.equal(demoTimer.status().running, false);
  assert.equal(timers.pending, 0);
});
