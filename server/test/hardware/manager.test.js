// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { parseCapture } from '../../src/hardware/capture.js';
import {
  BACKOFF_MS,
  createHardwareManager,
  GARBLED_AFTER,
  GARBLED_HELP,
  LOG_SIZE,
} from '../../src/hardware/manager.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { atBaud, deviceWrites } from '../helpers/hardwareStream.js';

const ascii = (/** @type {string} */ s) => Buffer.from(s, 'latin1');
const ja = (/** @type {string} */ flagAndDigits) =>
  Buffer.concat([ascii(flagAndDigits), Buffer.from([13, 10])]);

/** A serial port stand-in: an EventEmitter with close(), and write() that keeps what it was sent. */
function fakePort() {
  const port =
    /** @type {EventEmitter & { closed: boolean, close: () => Promise<void>, written: number[][], failWrites: boolean, write: (bytes: Uint8Array) => Promise<void> }} */ (
      new EventEmitter()
    );
  port.closed = false;
  port.close = async () => {
    port.closed = true;
  };
  port.written = [];
  port.failWrites = false;
  port.write = async (bytes) => {
    if (port.failWrites) throw new Error('Writing failed');
    port.written.push([...bytes]);
  };
  return port;
}

/** Timers the test fires by hand. */
function fakeTimers() {
  /** @type {{ fn: () => void, ms: number, id: number }[]} */
  const pending = [];
  let id = 0;
  return {
    pending,
    setTimer: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      pending.push({ fn, ms, id: ++id });
      return id;
    },
    clearTimer: (/** @type {number} */ handle) => {
      const i = pending.findIndex((p) => p.id === handle);
      if (i !== -1) pending.splice(i, 1);
    },
    async fire() {
      const next = pending.shift();
      assert.ok(next, 'a timer is waiting');
      next.fn();
      await new Promise((resolve) => setImmediate(resolve));
      return next.ms;
    },
  };
}

/** A timing service stand-in that records calls. */
function fakeTiming() {
  /** @type {any[]} */
  const calls = [];
  /** Operation names the fake refuses, like the real service does in some states. */
  const refuse = new Set();
  return {
    calls,
    refuse,
    start: (/** @type {number} */ id, /** @type {any} */ args) => {
      calls.push(['start', id, args.stamp, args.source]);
      return { ok: true };
    },
    apply: (/** @type {number} */ id, /** @type {string} */ name, /** @type {any} */ args) => {
      calls.push([name, id, args]);
      if (refuse.has(name)) return { ok: false, code: 'conflict', message: 'Refused.' };
      return { ok: true, matchedRunId: name === 'finishNext' ? 1 : undefined };
    },
    timerEvent: (/** @type {number} */ id, /** @type {string} */ kind) => {
      calls.push([kind, id]);
      return { ok: true };
    },
  };
}

/** A manager with fakes all round; `ports` are handed out by openPort in order. */
function setup({
  settings = {},
  /** @type {{ id: number, numberOfSplits: number } | null} */
  live = { id: 7, numberOfSplits: 1 },
  ports = [fakePort()],
  failures = 0,
} = {}) {
  /** Tests change these to turn hardware off or switch the live event mid-test. */
  const world = {
    settings: { enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono', ...settings },
    live,
  };
  const timers = fakeTimers();
  const timing = fakeTiming();
  /** @type {any[]} */
  const statuses = [];
  /** @type {string[]} */
  const opened = [];
  let failLeft = failures;
  const manager = createHardwareManager({
    timing: /** @type {any} */ (timing),
    getLiveEvent: () => world.live,
    settings: { get: () => ({ ...world.settings }) },
    openPort: async (path) => {
      opened.push(path);
      if (failLeft > 0) {
        failLeft--;
        throw new Error('Error: Permission denied, cannot open /dev/ttyUSB0');
      }
      const port = ports.shift();
      assert.ok(port, 'no more fake ports');
      return port;
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    clock: () => 1000,
    onStatus: (s) => statuses.push(s),
  });
  return { manager, timers, timing, statuses, opened, world };
}

test('bytes from the timer become timing calls for the live event', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port] });
  await manager.start();
  assert.equal(manager.status().state, 'connected');
  port.emit('data', ja('A100000'));
  port.emit('data', ja('C120000').subarray(0, 3));
  port.emit('data', ja('C120000').subarray(3));
  port.emit('data', ja('B145000'));
  port.emit('data', ja('A200000'));
  port.emit('data', ja('B245000'));
  port.emit('data', Buffer.from([128, 48, 48, 48, 48, 48, 48, 13, 10])); // reset finish
  port.emit('data', ja('S250000'));
  assert.deepEqual(timing.calls, [
    ['start', 7, '100000', 'hardware'],
    ['finishNext', 7, { rawMs: 45000, splits: [20000] }],
    ['start', 7, '200000', 'hardware'],
    // The second car missed the split: no split times rather than a gap.
    ['finishNext', 7, { rawMs: 45000, splits: [] }],
    ['resetFinish', 7, {}],
    ['reset_start', 7],
  ]);
  assert.equal(manager.status().onCourse, 0);
});

test('without a live event nothing is recorded and the log says so', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port], live: null });
  await manager.start();
  port.emit('data', ja('A100000'));
  assert.deepEqual(timing.calls, []);
  assert.match(manager.status().log.at(-1).text, /No live event: Start was not recorded/);
});

test('a disconnect clears the cars on course in the timing service too', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port] });
  await manager.start();
  port.emit('data', Buffer.concat([ja('A100000'), Buffer.from([248])]));
  assert.deepEqual(timing.calls.at(-1), ['clear', 7]);
  assert.equal(manager.status().log.at(-1).level, 'warn');
});

test('unplugging reconnects with growing waits, then picks up again', async () => {
  const first = fakePort();
  const second = fakePort();
  const { manager, timers, opened, timing } = setup({ ports: [first, second], failures: 0 });
  await manager.start();
  first.emit('close');
  assert.equal(manager.status().state, 'reconnecting');
  assert.equal(await timers.fire(), BACKOFF_MS[0]);
  assert.equal(manager.status().state, 'connected');
  assert.deepEqual(opened, ['/dev/ttyUSB0', '/dev/ttyUSB0']);
  // The old port's late bytes are ignored; the new one's count.
  first.emit('data', ja('A100000'));
  second.emit('data', ja('A100000'));
  assert.equal(timing.calls.length, 1);
});

test('a port that will not open is retried with backoff and explained', async () => {
  const { manager, timers } = setup({ failures: 3 });
  await manager.start();
  assert.equal(manager.status().state, 'reconnecting');
  if (process.platform === 'linux') assert.match(manager.status().error, /dialout/);
  const waits = [];
  for (let i = 0; i < 3; i++) waits.push(await timers.fire());
  assert.deepEqual(waits, BACKOFF_MS.slice(0, 3));
  assert.equal(manager.status().state, 'connected');
  assert.equal(manager.status().error, null);
});

test('stop closes the port and cancels a pending reconnect', async () => {
  const port = fakePort();
  const { manager, timers } = setup({ ports: [port] });
  await manager.start();
  port.emit('close');
  assert.equal(timers.pending.length, 1);
  await manager.stop();
  assert.equal(timers.pending.length, 0);
  assert.equal(manager.status().state, 'stopped');
});

test('disabled or unset hardware does not open a port', async () => {
  const off = setup({ settings: { enabled: false } });
  await off.manager.start();
  assert.equal(off.manager.status().state, 'disabled');
  assert.deepEqual(off.opened, []);
  const unset = setup({ settings: { port: '' } });
  await unset.manager.start();
  assert.equal(unset.manager.status().state, 'error');
  assert.match(unset.manager.status().error, /Choose a port/);
});

test('operator resets go through the timer, so TLink gets reset buttons', async () => {
  const port = fakePort();
  const { manager, timing } = setup({
    ports: [port],
    settings: { interface: 'tlink-direct' },
    live: { id: 7, numberOfSplits: 0 },
  });
  await manager.start();
  port.emit('data', ascii('A000001000\rA000002000\r'));
  manager.resetStart();
  assert.equal(manager.status().onCourse, 1);
  port.emit('data', ascii('B000046000\r'));
  manager.resetFinish();
  assert.equal(manager.status().onCourse, 1);
  manager.resetAll();
  assert.equal(manager.status().onCourse, 0);
  assert.deepEqual(
    timing.calls.map((c) => c[0]),
    ['start', 'start', 'reset_start', 'finishNext', 'resetFinish', 'clear'],
  );
});

test('battery levels and warnings reach the status, and the log keeps the last 50 lines', async () => {
  const port = fakePort();
  const { manager } = setup({ ports: [port], settings: { interface: 'tlink-direct' } });
  await manager.start();
  port.emit('data', ascii('ZB99890009\r'));
  assert.deepEqual(manager.status().battery, { A: 9, B: 9, C: 8, D: 9, E: 0, F: 0, G: 0, Z: 9 });
  for (let i = 0; i < LOG_SIZE + 5; i++) port.emit('data', ascii('B000046000\r'));
  const { log } = manager.status();
  assert.equal(log.length, LOG_SIZE);
  assert.match(log.at(-1).text, /no car on course/);
});

test('raw bytes are recorded when recording is on', async () => {
  const port = fakePort();
  /** @type {Uint8Array[]} */
  const written = [];
  const timers = fakeTimers();
  const manager = createHardwareManager({
    timing: /** @type {any} */ (fakeTiming()),
    getLiveEvent: () => ({ id: 1, numberOfSplits: 0 }),
    settings: {
      get: () => ({ enabled: true, port: 'COM3', interface: 'jacircuits-normal', recordRaw: true }),
    },
    openPort: async () => port,
    createRecorder: () => ({ write: (bytes) => written.push(bytes) }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  await manager.start();
  port.emit('data', Buffer.from([128, 49]));
  assert.deepEqual(
    written.map((b) => [...b]),
    [[128, 49]],
  );
});

test('a replay of a derived capture finishes the queued runs in a real event', async (t) => {
  let now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock });
  const who = { actor: 'queuer' };
  for (let i = 1; i <= 10; i++) {
    const id = aParticipant(db, event.id, { carNumber: String(i) });
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const timers = fakeTimers();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: settingsRepo(db),
    clock,
    setTimer: (fn, ms) => {
      now += ms;
      return timers.setTimer(fn, ms);
    },
    clearTimer: timers.clearTimer,
  });
  const file = new URL(
    '../fixtures/hardware/jacircuits-chrono/derived-ten-runs.axtcap',
    import.meta.url,
  );
  const done = manager.replay(parseCapture(readFileSync(file, 'utf8')), {
    name: 'ten-runs',
    speed: 5,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.status().state, 'replaying');
  while (timers.pending.length > 0) await timers.fire();
  await done;
  assert.equal(manager.status().state, 'disabled');
  const finished = runsRepo(db)
    .listByEvent(event.id)
    .sort((a, b) => a.runNumber - b.runNumber)
    .map((r) => [r.status, r.rawMs]);
  assert.deepEqual(
    finished.map((r) => r[0]),
    Array(10).fill('F'),
  );
  assert.deepEqual(
    finished.map((r) => r[1]),
    [45123, 46874, 44012, 51230, 47999, 43567, 49001, 45500, 46250, 44444],
  );
});

test('three cars on course, one a DNF: the replay times all three and the DNF never counts', async (t) => {
  const now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { numberOfSplits: 1 });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock });
  const who = { actor: 'queuer' };
  const drivers = [];
  for (const car of ['1', '2', '3']) {
    const id = aParticipant(db, event.id, { carNumber: car });
    drivers.push(id);
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const timers = fakeTimers();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: settingsRepo(db),
    clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const file = new URL(
    '../fixtures/hardware/jacircuits-chrono/derived-three-cars-on-course.axtcap',
    import.meta.url,
  );
  const done = manager.replay(parseCapture(readFileSync(file, 'utf8')), {
    name: 'three-cars',
    speed: 'instant',
  });
  await new Promise((resolve) => setImmediate(resolve));
  while (timers.pending.length > 0) await timers.fire();
  await done;

  const byRun = () =>
    runsRepo(db)
      .listByEvent(event.id)
      .sort((a, b) => a.runNumber - b.runNumber);
  assert.deepEqual(
    byRun().map((r) => [r.participantId, r.rawMs, r.splits]),
    [
      [drivers[0], 46000, [21000]],
      [drivers[1], 46500, [22500]],
      [drivers[2], 46200, [22000]],
    ],
  );
  // The Time Keeper marks car 2's run a DNF: it keeps its time but has no best.
  const dnfRun = byRun()[1];
  assert.equal(
    timing.apply(event.id, 'quickChange', { runId: dnfRun.id, penalty: 'dnf' }, who).ok,
    true,
  );
  const results = timing.snapshots.results(event.id).items;
  const second = results.find((/** @type {any} */ p) => p.id === drivers[1]);
  const first = results.find((/** @type {any} */ p) => p.id === drivers[0]);
  assert.equal(byRun()[1].penalty, 'dnf');
  assert.ok(!second.bestMs, JSON.stringify(second));
  assert.equal(first.bestMs, 46000);
});

test('a stop right after a start wins: no port stays open', async () => {
  const port = fakePort();
  const { manager, opened } = setup({ ports: [port] });
  const starting = manager.start();
  await manager.stop();
  await starting;
  assert.equal(manager.status().state, 'stopped');
  assert.ok(opened.length === 0 || port.closed, 'the port was never opened, or was closed');
});

test('turning hardware off and starting again closes the open port', async () => {
  const port = fakePort();
  const { manager, timing, world } = setup({ ports: [port] });
  await manager.start();
  world.settings.enabled = false;
  await manager.start();
  assert.equal(port.closed, true);
  assert.equal(manager.status().state, 'disabled');
  port.emit('data', ja('A100000'));
  assert.deepEqual(timing.calls, []);
});

test('a stop right after a replay starts wins: nothing is played into the event', async () => {
  const capture = parseCapture(
    readFileSync(
      new URL('../fixtures/hardware/jacircuits-chrono/derived-ten-runs.axtcap', import.meta.url),
      'utf8',
    ),
  );
  const { manager, timing } = setup();
  const playing = manager.replay(capture, { name: 'ten runs', speed: 'instant' });
  await manager.stop();
  await playing;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.status().replay, null);
  assert.equal(manager.status().state, 'stopped');
  assert.deepEqual(timing.calls, []);
});

test("a start from another live event never pairs with this event's finish", async () => {
  const port = fakePort();
  const { manager, timing, world } = setup({ ports: [port] });
  await manager.start();
  port.emit('data', ja('A100000'));
  world.live = { id: 8, numberOfSplits: 0 };
  port.emit('data', ja('B145000'));
  assert.equal(manager.status().onCourse, 0);
  assert.deepEqual(
    timing.calls.map((c) => [c[0], c[1]]),
    [['start', 7]],
  );
  assert.match(
    manager
      .status()
      .log.map((l) => l.text)
      .join('\n'),
    /live event changed/,
  );
});

test('a start with no live event is not kept on course for the next event', async () => {
  const port = fakePort();
  const { manager, timing, world } = setup({ ports: [port], live: null });
  await manager.start();
  port.emit('data', ja('A100000'));
  world.live = { id: 7, numberOfSplits: 0 };
  port.emit('data', ja('B145000'));
  assert.deepEqual(timing.calls, []);
});

test('the port closing with a car on course clears it in the timing service too', async () => {
  const first = fakePort();
  const { manager, timing } = setup({ ports: [first, fakePort()] });
  await manager.start();
  first.emit('data', ja('A100000'));
  first.emit('close');
  assert.deepEqual(timing.calls.at(-1), ['clear', 7]);
  assert.equal(manager.status().onCourse, 0);
});

test('a reset finish the timing service refuses leaves the timer as it was', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port], live: { id: 7, numberOfSplits: 0 } });
  await manager.start();
  port.emit('data', Buffer.concat([ja('A100000'), ja('B145000')]));
  timing.refuse.add('resetFinish');
  manager.resetFinish();
  assert.equal(manager.status().onCourse, 0);
  assert.match(manager.status().log.at(-1).text, /Refused/);
});

test('restarting with a car on course clears it in the timing service too', async () => {
  const first = fakePort();
  const { manager, timing } = setup({ ports: [first, fakePort()] });
  await manager.start();
  first.emit('data', ja('A100000'));
  await manager.start();
  assert.deepEqual(timing.calls.at(-1), ['clear', 7]);
  assert.equal(manager.status().onCourse, 0);
});

test('a slow stop finishing after a replay began leaves the replay named', async () => {
  const capture = parseCapture(
    readFileSync(
      new URL('../fixtures/hardware/jacircuits-chrono/derived-ten-runs.axtcap', import.meta.url),
      'utf8',
    ),
  );
  /** @type {() => void} */
  let finishClose = () => {};
  const port = fakePort();
  port.close = () =>
    new Promise((resolve) => {
      finishClose = () => resolve(undefined);
    });
  const { manager } = setup({ ports: [port] });
  await manager.start();
  const stopping = manager.stop();
  manager.replay(capture, { name: 'ten runs', speed: 1 });
  finishClose();
  await stopping;
  assert.equal(manager.status().replay?.name, 'ten runs');
});

test('left course on the Time Keeper drops the same start from the timer, so later times are right', async (t) => {
  const now = 1_750_000_000_000;
  const clock = () => now;
  const db = testDb(t, { clock });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { numberOfSplits: 1 });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock });
  const who = { actor: 'keeper' };
  const drivers = [];
  for (const car of ['1', '2', '3']) {
    const id = aParticipant(db, event.id, { carNumber: car });
    drivers.push(id);
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const port = fakePort();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: {
      get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono' }),
    },
    openPort: async () => port,
    clock,
  });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('A110000'));
  port.emit('data', ja('C125000')); // car 1's split
  port.emit('data', ja('C131000')); // car 2's split, then car 2 drives off
  port.emit('data', ja('A140000'));
  assert.equal(manager.status().onCourse, 3);

  const runs = () =>
    runsRepo(db)
      .listByEvent(event.id)
      .sort((a, b) => a.runNumber - b.runNumber);
  assert.equal(timing.apply(event.id, 'leftCourse', { runId: runs()[1].id }, who).ok, true);
  assert.equal(manager.status().onCourse, 2);

  port.emit('data', ja('C160000')); // car 3's split
  port.emit('data', ja('B146000'));
  port.emit('data', ja('B186000'));
  assert.deepEqual(
    runs().map((r) => [r.participantId, r.penalty, r.rawMs, r.splits]),
    [
      [drivers[0], '', 46000, [25000]],
      [drivers[1], 'dnf', 0, []],
      [drivers[2], '', 46000, [20000]],
    ],
  );
  await manager.stop();
});

test('left course leaves the timer alone when its cars on course do not match', async () => {
  /** @type {((change: any) => void) | null} */
  let listener = null;
  const port = fakePort();
  const timing = {
    ...fakeTiming(),
    onCourseChange: (/** @type {(change: any) => void} */ fn) => {
      listener = fn;
    },
  };
  const other = createHardwareManager({
    timing: /** @type {any} */ (timing),
    getLiveEvent: () => ({ id: 7, numberOfSplits: 0 }),
    settings: {
      get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono' }),
    },
    openPort: async () => port,
    clock: () => 1000,
  });
  await other.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('A110000'));
  assert.ok(listener);
  const removal = { kind: 'remove_start', source: 'keeper' };
  /** @type {any} */ (listener)({ ...removal, eventId: 7, index: 0, countBefore: 3 });
  assert.equal(other.status().onCourse, 2, 'counts differ: nothing dropped');
  assert.match(other.status().log.at(-1)?.text ?? '', /different number of cars on course/);
  /** @type {any} */ (listener)({ ...removal, eventId: 8, index: 0, countBefore: 2 });
  assert.equal(other.status().onCourse, 2, 'another event: nothing dropped');
  /** @type {any} */ (listener)({
    ...removal,
    source: 'hardware',
    eventId: 7,
    index: 0,
    countBefore: 2,
  });
  assert.equal(other.status().onCourse, 2, 'the timer sent it itself: nothing dropped');
  /** @type {any} */ (listener)({ ...removal, eventId: 7, index: 0, countBefore: 2 });
  assert.equal(other.status().onCourse, 1);
  // A reset finish when the timer timed no finish of its own (the finish was typed in).
  /** @type {any} */ (listener)({
    kind: 'reset_finish',
    source: 'keeper',
    eventId: 7,
    countBefore: 1,
    startStamp: '100000',
  });
  assert.equal(other.status().onCourse, 1, 'nothing to put back');
  assert.match(other.status().log.at(-1)?.text ?? '', /the timer did not time that car/);
  /** @type {any} */ (listener)({
    kind: 'reset_finish',
    source: 'keeper',
    eventId: 7,
    countBefore: 4,
  });
  assert.match(
    other.status().log.at(-1)?.text ?? '',
    /A finish was reset, but .* different number/,
  );
  await other.stop();
});

test('reset start and clear course on the Time Keeper reach the timer too', async (t) => {
  const now = 1_750_000_000_000;
  const db = testDb(t, { clock: () => now });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock: () => now });
  const who = { actor: 'keeper' };
  const drivers = [];
  for (const car of ['1', '2']) {
    const id = aParticipant(db, event.id, { carNumber: car });
    drivers.push(id);
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const port = fakePort();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: {
      get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono' }),
    },
    openPort: async () => port,
    clock: () => now,
  });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('A110000')); // a false start
  assert.equal(timing.timerEvent(event.id, 'reset_start', { source: 'keeper', ...who }).ok, true);
  assert.equal(manager.status().onCourse, 1);
  port.emit('data', ja('B146000'));
  assert.equal(manager.status().onCourse, 0, 'the false start is gone from the timer too');
  assert.deepEqual(
    runsRepo(db)
      .listByEvent(event.id)
      .map((r) => [r.participantId, r.rawMs]),
    [
      [drivers[0], 46000],
      [drivers[1], 0],
    ],
  );

  port.emit('data', ja('A200000'));
  assert.equal(manager.status().onCourse, 1);
  assert.equal(timing.timerEvent(event.id, 'clear', { source: 'keeper', ...who }).ok, true);
  assert.equal(manager.status().onCourse, 0);
  port.emit('data', ja('B246000'));
  assert.equal(runsRepo(db).listByEvent(event.id)[1].status, 'Q', 'no start left to pair with');
  await manager.stop();
});

test('reset finish on the Time Keeper puts the car back on the timer too (TK-13)', async (t) => {
  const now = 1_750_000_000_000;
  const db = testDb(t, { clock: () => now });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock: () => now });
  const who = { actor: 'keeper' };
  const drivers = [];
  for (const car of ['1', '2']) {
    const id = aParticipant(db, event.id, { carNumber: car });
    drivers.push(id);
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const port = fakePort();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: {
      get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono' }),
    },
    openPort: async () => port,
    clock: () => now,
  });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('A110000'));
  // A finish from a stray beam: it goes to car 1, which is still out there.
  port.emit('data', ja('B120000'));
  assert.equal(manager.status().onCourse, 1);
  assert.equal(timing.apply(event.id, 'resetFinish', {}, who).ok, true);
  assert.equal(manager.status().onCourse, 2, 'car 1 is back on the timer');
  assert.match(manager.status().log.at(-1)?.text ?? '', /back on course/);
  // Its real finish is timed from its own start, and car 2's from its own.
  port.emit('data', ja('B146000'));
  port.emit('data', ja('B157000'));
  assert.deepEqual(
    runsRepo(db)
      .listByEvent(event.id)
      .filter((r) => r.status === 'F')
      .map((r) => [r.participantId, r.rawMs]),
    [
      [drivers[0], 46000],
      [drivers[1], 47000],
    ],
  );

  await manager.stop();
});

test('reset finish leaves the timer alone when the car being put back was not its own', async (t) => {
  const now = 1_750_000_000_000;
  const db = testDb(t, { clock: () => now });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(event.id);
  const timing = createTimingService({ db, clock: () => now });
  const who = { actor: 'keeper' };
  const drivers = [];
  for (const car of ['1', '2', '3']) {
    const id = aParticipant(db, event.id, { carNumber: car });
    drivers.push(id);
    assert.equal(
      timing.apply(event.id, 'queueAdd', { participantId: id, session: 1 }, who).ok,
      true,
    );
  }
  const port = fakePort();
  const manager = createHardwareManager({
    timing,
    getLiveEvent: () => eventsRepo(db).getLive(),
    settings: {
      get: () => ({ enabled: true, port: '/dev/ttyUSB0', interface: 'jacircuits-chrono' }),
    },
    openPort: async () => port,
    clock: () => now,
  });
  await manager.start();
  // Car 1 runs on the timer.
  port.emit('data', ja('A100000'));
  port.emit('data', ja('B146000'));
  // Car 2 starts and finishes on the Manual Timer; then its finish is reset.
  assert.equal(timing.start(event.id, { source: 'manual', actor: 'manual' }).ok, true);
  assert.equal(
    timing.apply(event.id, 'finishNext', { rawMs: 50000 }, { ...who, source: 'manual' }).ok,
    true,
  );
  assert.equal(timing.apply(event.id, 'resetFinish', {}, who).ok, true);
  assert.equal(manager.status().onCourse, 0, "car 1's old start is not put back");
  assert.match(manager.status().log.at(-1)?.text ?? '', /the timer did not time that car/);
  await manager.stop();
});

test('a timer read at the wrong speed is flagged as unreadable data, once, until it reads again', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port], live: { id: 7, numberOfSplits: 0 } });
  await manager.start();
  // One unplug (a single disconnect byte) is not garbled data.
  port.emit('data', Buffer.from([248]));
  assert.equal(manager.status().garbled, false);
  port.emit('data', ja('A100000'));
  // The ten-runs fixture read at 4,800 baud instead of 9,600 (P5.8): mostly disconnect bytes.
  const file = new URL(
    '../fixtures/hardware/jacircuits-chrono/derived-ten-runs.axtcap',
    import.meta.url,
  );
  const reads = deviceWrites(parseCapture(readFileSync(file, 'utf8')).chunks);
  port.emit('data', Buffer.from(atBaud(reads, 9600, 4800)));
  const status = manager.status();
  assert.equal(status.garbled, true);
  assert.equal(status.log.filter((l) => l.text === GARBLED_HELP).length, 1, 'said once');
  assert.ok(!timing.calls.some((c) => c[0] === 'finishNext'), 'no time from garbage');
  // Readable again: the hint goes.
  port.emit('data', ja('A200000'));
  assert.equal(manager.status().garbled, false);
  await manager.stop();
});

test(`${GARBLED_AFTER} unreadable frames in a row (the wrong interface chosen) are flagged`, async () => {
  const port = fakePort();
  const { manager } = setup({ ports: [port], settings: { interface: 'tlink-direct' } });
  await manager.start();
  for (let i = 0; i < GARBLED_AFTER - 1; i++) port.emit('data', ja('A100000'));
  assert.equal(manager.status().garbled, false);
  port.emit('data', ja('B145000'));
  assert.equal(manager.status().garbled, true);
});

test('a TLink read as JaCircuits (CR lines, never an LF) is flagged as runs keep coming', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port] });
  await manager.start();
  // A start and a finish per run: 22 bytes, none of them the LF JaCircuits waits for.
  const run = (/** @type {number} */ i) =>
    ascii(
      `A${String(i * 100000).padStart(9, '0')}\rB${String(i * 100000 + 46000).padStart(9, '0')}\r`,
    );
  for (let i = 1; i <= 2; i++) port.emit('data', run(i));
  assert.equal(manager.status().garbled, false, 'one overflow so far');
  for (let i = 3; i <= 6; i++) port.emit('data', run(i));
  assert.equal(manager.status().garbled, true);
  assert.ok(!timing.calls.some((c) => c[0] === 'finishNext'), 'no time from garbage');
  await manager.stop();
});

test('unreadable data is not shown once the timer is stopped, and a new timer starts clean', async () => {
  const first = fakePort();
  const second = fakePort();
  const { manager, world } = setup({
    ports: [first, second],
    settings: { interface: 'tlink-direct' },
  });
  await manager.start();
  first.emit('data', ascii('ZB92990009\r'));
  assert.deepEqual(manager.status().battery?.B, 2);
  for (let i = 0; i < GARBLED_AFTER; i++) first.emit('data', ja('A100000'));
  assert.equal(manager.status().garbled, true);
  await manager.stop();
  assert.equal(manager.status().garbled, false, 'nothing is connected to send garbage');
  // Switched to a JaCircuits timer: the TLink's battery levels don't belong to it.
  world.settings = { ...world.settings, interface: 'jacircuits-chrono' };
  await manager.start();
  assert.equal(manager.status().battery, null);
  assert.equal(manager.status().garbled, false);
  await manager.stop();
});

test('with the RA6X80 scoreboard on, each finish is written to the timer port as rm sent it', async () => {
  const port = fakePort();
  const { manager, timing } = setup({ ports: [port], settings: { display: 'ra6x80' } });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('B145123'));
  port.emit('data', ja('A200000'));
  port.emit('data', ja('S250000')); // reset start: nothing to show
  port.emit('data', ja('A300000'));
  port.emit('data', ja('B423456'));
  const digits = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));
  assert.deepEqual(port.written, [
    // 45.123 s: 0x80, digits last first, one pad byte (30), CR LF.
    [0x80, ...digits('32154'), 30, 13, 10],
    // 123.456 s: six digits, no pad.
    [0x80, ...digits('654321'), 13, 10],
  ]);
  // Timing itself is unchanged.
  assert.deepEqual(
    timing.calls.filter((c) => c[0] === 'finishNext').map((c) => c[2].rawMs),
    [45123, 123456],
  );
});

test('the scoreboard shows times from a timer that sends finished times only', async () => {
  const port = fakePort();
  const { manager } = setup({
    ports: [port],
    settings: { interface: 'jacircuits-normal', display: 'ra6x80' },
  });
  await manager.start();
  port.emit('data', Buffer.from([128, ...ascii('987650'), 13, 10])); // 56.789 s
  assert.deepEqual(port.written, [[0x80, ...ascii('98765'), 30, 13, 10]]);
});

test('without a scoreboard set nothing is written to the timer', async () => {
  const port = fakePort();
  const { manager } = setup({ ports: [port] });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('B145123'));
  assert.deepEqual(port.written, []);
});

test('a scoreboard write that fails is logged and timing goes on', async () => {
  const port = fakePort();
  port.failWrites = true;
  const { manager, timing } = setup({ ports: [port], settings: { display: 'ra6x80' } });
  await manager.start();
  port.emit('data', ja('A100000'));
  port.emit('data', ja('B145123'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(timing.calls.some((c) => c[0] === 'finishNext'));
  assert.ok(
    manager
      .status()
      .log.some(
        (l) => l.level === 'warn' && /Could not send the time to the scoreboard/.test(l.text),
      ),
  );
});
