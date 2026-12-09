// SPDX-License-Identifier: AGPL-3.0-only

// The real golden events, replayed as timer bytes (phase 5, P5.8, test plan section 4). Each
// anonymized event from the 2015 backup (server/test/fixtures/golden/rm-real-*) has every run's
// raw time, cones and penalty. Here its runs are driven again: the Car Queuer queues each car,
// the timer sends its start and finish as bytes (several cars on course, false starts and
// finishes undone, unplugs, TLink errors and resends), the bytes go through a port into the real
// hardware manager, the manager feeds the real timing service on a temp database, and the cone
// counter and Time Keeper call cones and penalties as each car finishes. Every run must end up
// with its stored raw time, and the event must score exactly as scoreEvent scores the fixture
// (which golden.test.js ties to the results rm stored).
//
// The backup holds finish times, not serial bytes, so this checks the path from bytes to
// results, not the devices' exact byte formats; real captures will check those.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { pointsTablesRepo } from '../../src/db/repos/pointsTables.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { PARTICIPANT_RESULT_FIELDS, scoreEvent } from '../../src/domain/scoring/event.js';
import { createHardwareManager } from '../../src/hardware/manager.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { CLOCK_DIGITS, encodeSteps, eventDay, seededRandom } from '../helpers/hardwareStream.js';

/** @typedef {import('../../src/hardware/framing.js').Device} Device */

const dir = new URL('../fixtures/golden/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => /^rm-real-\d+\.json$/.test(f))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));

/** A time the JaCircuits clock and time frames can carry (6 digits of ms). */
const JA_MAX_MS = 999999;
/** What the timer sends for a run stored without a time; the Time Keeper then sets it to 0. */
const PLACEHOLDER_MS = 50000;

/**
 * The cases. Every event runs on TLink (9-digit clock); JaCircuits Chrono and Normal take only the
 * events whose times all fit their 6-digit clock (some events stored placeholder times of 666 s
 * and more for runs that never really finished). Each replay takes a few seconds, so `npm test`
 * replays every event once, on the devices in turn, and the nightly job (AXTIME_REPLAY_ALL=1)
 * replays every event on every device it fits.
 * @type {{ fixture: any, device: Device }[]}
 */
const CASES = fixtures.flatMap((fixture, i) => {
  const fits = fixture.runs.every((/** @type {any} */ r) => (r.rawMs ?? 0) <= JA_MAX_MS);
  /** @type {Device[]} */
  const devices = fits
    ? ['tlink-direct', 'jacircuits-chrono', 'jacircuits-normal']
    : ['tlink-direct'];
  if (process.env.AXTIME_REPLAY_ALL === '1') return devices.map((device) => ({ fixture, device }));
  return [{ fixture, device: devices[i % devices.length] }];
});

/** A serial port stand-in for the manager. */
function fakePort() {
  const port = /** @type {EventEmitter & { close: () => Promise<void> }} */ (new EventEmitter());
  port.close = async () => {};
  return port;
}

for (const { fixture, device } of CASES) {
  test(`${fixture.fixture} replayed as ${device} bytes scores like the stored event`, async (t) => {
    const base = 1_750_000_000_000;
    let now = base;
    const clock = () => now;
    const db = testDb(t, { clock });

    // The club's season and the event, with the rules the fixture was scored under.
    const { eventRules, seasonRules } = fixture;
    const club = aClub(db);
    const season = aSeason(db, club.id, {
      classPointsMethod: seasonRules.classMethod,
      minClassPoints: seasonRules.minClassPoints,
      minPaxPoints: seasonRules.minPaxPoints,
    });
    pointsTablesRepo(db).replace(season.id, {
      class: seasonRules.classPoints,
      pax: seasonRules.paxPoints,
    });
    const event = anEvent(
      db,
      { clubId: club.id, seasonId: season.id },
      {
        conePenaltyMs: eventRules.conePenaltyMs,
        maxRunsPerDriver: eventRules.maxRuns,
        sessions: eventRules.sessions,
      },
    );
    eventsRepo(db).setLive(event.id);
    /** @type {Map<string, number>} fixture participant → database id */
    const ids = new Map();
    for (const p of fixture.participants) {
      ids.set(
        p.id,
        aParticipant(db, event.id, {
          firstName: p.firstName,
          lastName: p.lastName,
          carNumber: p.carNumber,
          className: p.className,
          paxClass: p.paxClass,
          paxIndexE4: p.paxIndexE4,
          isLadies: p.isLadies,
          isFun: p.isFun,
        }),
      );
    }

    // The manager, on a port the test writes the timer's bytes into.
    const timing = createTimingService({ db, clock });
    const port = fakePort();
    const manager = createHardwareManager({
      timing,
      getLiveEvent: () => eventsRepo(db).getLive(),
      settings: { get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: device }) },
      openPort: async () => port,
      setTimer: () => 0,
      clearTimer: () => {},
      clock,
    });
    await manager.start();
    t.after(() => manager.stop());
    assert.equal(manager.status().state, 'connected');

    // The day: each run in order, timed by the timer. A driver's next run waits until their last
    // one finished, since a driver is in the queue once at a time.
    const runs = /** @type {any[]} */ (fixture.runs);
    /** @type {Map<string, number>} */
    const lastRunOf = new Map();
    const carRuns = runs.map((run, i) => {
      const after = lastRunOf.get(run.participantId);
      lastRunOf.set(run.participantId, i);
      return { rawMs: run.rawMs || PLACEHOLDER_MS, ...(after === undefined ? {} : { after }) };
    });
    const seed = Number(fixture.fixture.replace(/\D/g, '')) * 31 + device.length;
    const rng = seededRandom(seed);
    const clockStart = Math.floor(rng() * 10 ** CLOCK_DIGITS[device]);
    const day = eventDay({
      device,
      runs: carRuns,
      rng,
      gapMs: [10000, 25000],
      mishaps: 0.02,
      clockStart,
    });

    const who = { actor: 'golden-replay' };
    /** @type {number[]} database run id per fixture run */
    const runIds = [];
    const ok = (/** @type {any} */ result, /** @type {string} */ what) =>
      assert.equal(result.ok, true, `${what}: ${JSON.stringify(result)}`);
    const queue = (/** @type {number} */ i) => {
      const run = runs[i];
      const added = timing.apply(
        event.id,
        'queueAdd',
        { participantId: ids.get(run.participantId), session: run.session },
        who,
      );
      ok(added, `queue run ${run.id}`);
      runIds[i] = /** @type {number} */ (/** @type {any} */ (added).runId);
    };

    // Thousands of small commits: skip the disk flush after each (CI on Windows is slow at it).
    await db.withFastWrites(async () => {
      for (const step of day.steps) {
        now = base + step.t;
        // The Car Queuer queues each car before it starts (JaCircuits Normal sends no starts, so
        // there the car is queued just before its time arrives).
        if (step.role === 'start' || (step.role === 'finish' && runIds[step.car] === undefined)) {
          queue(/** @type {number} */ (step.car));
        }
        for (const chunk of encodeSteps(device, clockStart, [step])) {
          port.emit('data', Buffer.from(chunk.bytes));
        }
        if (step.role === 'finish') {
          // The cone counter and the Time Keeper call the run's cones and penalty; a run stored
          // without a time gets its time cleared.
          const run = runs[/** @type {number} */ (step.car)];
          /** @type {Record<string, unknown>} */
          const edit = {};
          if (run.cones) edit.cones = run.cones;
          if (run.penalty) edit.penalty = run.penalty;
          if (!run.rawMs) edit.rawMs = 0;
          if (Object.keys(edit).length > 0) {
            ok(
              timing.apply(
                event.id,
                'quickChange',
                { runId: runIds[/** @type {number} */ (step.car)], ...edit },
                who,
              ),
              `call run ${run.id}`,
            );
          }
        }
      }
    });

    // Every run: its driver, session, raw time, cones and penalty, in run order.
    const stored = runsRepo(db)
      .listByEvent(event.id)
      .sort((a, b) => a.runNumber - b.runNumber);
    const fromDb = new Map([...ids].map(([fixtureId, dbId]) => [dbId, fixtureId]));
    assert.deepEqual(
      stored.map((r) => [
        fromDb.get(r.participantId),
        r.status,
        r.session,
        r.rawMs,
        r.cones,
        r.penalty,
      ]),
      runs.map((r) => [r.participantId, 'F', r.session, r.rawMs ?? 0, r.cones, r.penalty]),
    );

    // The results: what scoreEvent makes of the fixture, field by field, for every driver.
    const expected = scoreEvent(fixture);
    const results = new Map(
      timing.snapshots.results(event.id).items.map((/** @type {any} */ p) => [fromDb.get(p.id), p]),
    );
    const diffs = [];
    for (const p of expected.participants) {
      const got = results.get(String(p.id));
      assert.ok(got, `driver ${p.id} has results`);
      for (const field of PARTICIPANT_RESULT_FIELDS) {
        const want = /** @type {any} */ (p)[field];
        if (got[field] !== want) diffs.push({ driver: p.id, field, want, got: got[field] });
      }
    }
    assert.deepEqual(diffs, []);

    // The top times block (TTOD, PAX, ladies, men's, fun, cone killer, most DNFs and reruns).
    const stats = timing.snapshots.results(event.id).stats;
    const named = Object.fromEntries(
      Object.entries(/** @type {Record<string, any>} */ (stats)).map(([key, value]) => [
        key,
        {
          ...value,
          participantId: value.participantId === null ? null : fromDb.get(value.participantId),
        },
      ]),
    );
    assert.deepEqual(named, expected.stats);
  });
}
