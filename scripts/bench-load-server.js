// SPDX-License-Identifier: AGPL-3.0-only

// The server half of the race-day load test (scripts/bench-load.js is the client half). Run it
// on the machine under test, for example the Pi at the event:
//
//   node scripts/bench-load-server.js [--drivers 300] [--runs 3000] [--port 5190]
//
// It makes a throwaway data folder in the current folder (never your real data), fills one event
// with drivers and a late-in-the-day board of runs through the timing service, sets one worker
// PIN for the Time Keeper, Cone Counter and Car Queuer, and starts the real AXti.me RM server on
// every network address. Beside it, on the next port, a small control service hands the client
// the event and PIN and reports this process's CPU, memory and event loop delay; it needs the
// key printed at start-up. Stop it with Ctrl+C; the data folder is deleted.
//
// scripts/bench-load.js without --bench starts this script itself on 127.0.0.1 (local mode).

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { arch, cpus, platform, totalmem } from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { hashPassword } from '../server/src/auth/password.js';
import { migrate } from '../server/src/db/migrate.js';
import { clubsRepo } from '../server/src/db/repos/clubs.js';
import { eventsRepo } from '../server/src/db/repos/events.js';
import { participantsRepo } from '../server/src/db/repos/participants.js';
import { runsRepo } from '../server/src/db/repos/runs.js';
import { seasonsRepo } from '../server/src/db/repos/seasons.js';
import { usersRepo } from '../server/src/db/repos/users.js';
import { workerPinsRepo } from '../server/src/db/repos/workerPins.js';
import { DB_FILE_NAME, openDatabase } from '../server/src/db/sqlite.js';
import { createHardwareManager } from '../server/src/hardware/manager.js';
import { lanUrls, startServer } from '../server/src/index.js';
import { createTimingService } from '../server/src/services/timing.js';

const HELP = `Usage: node scripts/bench-load-server.js [options]

  --drivers N   drivers in the event (default 300)
  --runs N      runs on the board before the test (default 3000)
  --port N      port for AXti.me RM (default 5190, beside a real install on 5181); the control
                service uses the next one
  --host H      address to listen on (default 0.0.0.0, every network)
  --synchronous full|normal
                how hard each save waits for the disk (default full, as the app does). normal
                is an experiment: it shows how much of a finish is the SD card's flush
  --help`;

const CLASSES = ['SS', 'AS', 'BS', 'CS', 'DS', 'ES', 'GS', 'STR', 'STU', 'STX', 'CSP', 'FUN'];
export const BENCH_ROLES = Object.freeze({
  timeKeeper: 'time_keeper',
  coneCounter: 'cone_counter',
  carQueuer: 'car_queuer',
});

/** A plausible raw time that differs from run to run. @param {number} i */
export const rawMsFor = (i) => 40_000 + ((i * 7919) % 15_000);

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      drivers: { type: 'string', default: '300' },
      runs: { type: 'string', default: '3000' },
      port: { type: 'string', default: '5190' },
      host: { type: 'string', default: '0.0.0.0' },
      synchronous: { type: 'string', default: 'full' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
  } else {
    const drivers = Number(values.drivers);
    const runs = Number(values.runs);
    const port = Number(values.port);
    if (![drivers, runs, port].every(Number.isInteger) || drivers < 1 || runs < 0) {
      console.error('--drivers, --runs and --port must be whole numbers');
      process.exit(2);
    }
    if (!['full', 'normal'].includes(values.synchronous)) {
      console.error('--synchronous must be full or normal');
      process.exit(2);
    }
    await runBenchServer({
      drivers,
      runs,
      port,
      host: values.host,
      synchronous: values.synchronous,
    });
  }
}

/**
 * @param {{ drivers: number, runs: number, port: number, host: string, synchronous: string }} opts
 */
async function runBenchServer({ drivers, runs, port, host, synchronous }) {
  /** Messages for a parent process (local mode); plain lines otherwise. @param {any} m */
  const tell = (m) => {
    if (process.send) process.send(m);
    else if (m.type === 'progress') process.stdout.write(` ${m.runs}`);
  };
  // In the current folder, not the system temp folder: that can be a RAM disk (tmpfs), where the
  // flush each commit makes costs nothing. Run it from the disk the data folder will be on.
  const dataDir = mkdtempSync(path.join(process.cwd(), '.axtime-bench-'));
  const cleanup = () => rmSync(dataDir, { recursive: true, force: true });
  let seeded;
  try {
    if (!process.send) process.stdout.write(`Filling ${runs} runs for ${drivers} drivers…`);
    seeded = await seed({
      dataDir,
      drivers,
      runs,
      onProgress: (n) => tell({ type: 'progress', runs: n }),
    });
    if (!process.send) process.stdout.write(' done\n');
  } catch (err) {
    cleanup();
    throw err;
  }

  const running = await startServer({
    env: {
      AXTIME_DATA_DIR: dataDir,
      AXTIME_PORT: String(port),
      AXTIME_HOST: host,
      AXTIME_LOG_LEVEL: 'warn',
      // Every simulated phone comes from the bench laptop's one address: far more than the
      // per-address limit for visitors who aren't logged in, which one real phone never reaches.
      AXTIME_RATE_LIMIT: '0',
    },
    stdout: null,
  });
  // The bench event is the live one, so the announcer and on-course pages follow it.
  eventsRepo(running.db).setLive(seeded.eventId);
  if (synchronous !== 'full')
    running.db.raw.exec(`PRAGMA synchronous = ${synchronous.toUpperCase()}`);
  const simTimer = await startSimTimer(running);

  // How long timing saves take. Every timing change is one transaction ending in a COMMIT, which waits
  // for the disk (synchronous = FULL): on an SD card that wait can be long, and node:sqlite is
  // synchronous, so the whole server waits with it. Timed here by wrapping the bench server's
  // own handle; the app itself is unchanged. Only transactions are timed: the few writes made
  // outside one (a worker session's last-seen time, at most once a minute per session) are not.
  /** @type {number[]} */
  let commits = [];
  /** @type {number[]} */
  let saves = [];
  const raw = running.db.raw;
  const exec = raw.exec.bind(raw);
  raw.exec = (/** @type {string} */ sql) => {
    if (sql !== 'COMMIT') return exec(sql);
    const started = performance.now();
    try {
      return exec(sql);
    } finally {
      commits.push(performance.now() - started);
    }
  };
  const transaction = running.db.transaction;
  let depth = 0;
  running.db.transaction = (fn) => {
    const started = performance.now();
    depth++;
    try {
      return transaction(fn);
    } finally {
      depth--;
      if (depth === 0) saves.push(performance.now() - started);
    }
  };
  /** @param {number[]} list */
  const summary = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    return {
      n: sorted.length,
      p50: sorted[Math.floor(sorted.length / 2)] ?? 0,
      max: sorted.at(-1) ?? 0,
    };
  };

  // Resource samples, one a second, kept for an hour.
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  /** @type {any[]} */
  const samples = [];
  let lastCpu = process.cpuUsage();
  let lastAt = performance.now();
  const takeSample = () => {
    const now = performance.now();
    const cpu = process.cpuUsage(lastCpu);
    lastCpu = process.cpuUsage();
    samples.push({
      at: Date.now(),
      cpuPct: ((cpu.user + cpu.system) / 1000 / (now - lastAt)) * 100,
      rssMb: process.memoryUsage().rss / 1048576,
      loopP99Ms: loop.percentile(99) / 1e6,
      loopMaxMs: loop.max / 1e6,
      sockets: running.io.engine.clientsCount,
      commits: summary(commits),
      saves: summary(saves),
      commitList: commits,
      saveList: saves,
    });
    commits = [];
    saves = [];
    if (samples.length > 3600) samples.shift();
    lastAt = now;
    loop.reset();
  };
  const sampler = setInterval(takeSample, 1000);

  // The control service. A key keeps other people on the Wi-Fi from reading the PIN.
  const key = randomBytes(9).toString('base64url');
  const info = {
    port: running.port,
    eventId: seeded.eventId,
    pin: seeded.pin,
    roles: BENCH_ROLES,
    drivers: seeded.drivers,
    nextRun: runs,
    machine: `${platform()} ${arch()} ${cpus()[0]?.model ?? ''} ×${cpus().length}, ${Math.round(totalmem() / 1048576)} MB`,
    node: process.versions.node,
    synchronous,
  };
  const control = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bench');
    const send = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (url.searchParams.get('key') !== key) return send(403, { error: 'Wrong or missing key' });
    // Counted afresh: a second client run against the same server must go on with new drivers
    // and times. Repeating the first run's times would never move anyone's place, and the
    // standings messages would all be small.
    if (url.pathname === '/info') {
      return send(200, {
        ...info,
        nextRun: runsRepo(running.db).listByEvent(seeded.eventId).length,
      });
    }
    if (url.pathname === '/stats') {
      const since = Number(url.searchParams.get('since') ?? 0);
      // The client asks for one more sample at the end of play, so the saves of the last
      // partial second are counted too.
      if (url.searchParams.get('now') === '1') takeSample();
      return send(200, { samples: samples.filter((s) => s.at >= since) });
    }
    if (url.pathname === '/timer') {
      // `bench-load.js --via timer`: one start or finish from the simulated timer.
      const kind = url.searchParams.get('send');
      const rawMs = url.searchParams.has('rawMs')
        ? Number(url.searchParams.get('rawMs'))
        : undefined;
      if (kind !== 'start' && kind !== 'finish') return send(400, { error: 'send=start|finish' });
      if (rawMs !== undefined && !(Number.isInteger(rawMs) && rawMs > 0 && rawMs < 999999))
        return send(400, { error: 'rawMs must be whole ms under 1000 s' });
      return send(200, simTimer.send(kind, rawMs));
    }
    send(404, { error: 'Not found' });
  });
  control.listen(running.port + 1, host);
  await new Promise((resolve, reject) => {
    control.once('listening', resolve);
    control.once('error', reject);
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(sampler);
    control.close();
    await simTimer.stop();
    await running.stop();
    cleanup();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.on('message', (m) => {
    if (/** @type {any} */ (m)?.type === 'stop') stop();
  });
  process.on('disconnect', stop);

  tell({ type: 'ready', port: running.port, controlPort: running.port + 1, key });
  if (!process.send) {
    const urls = lanUrls(host, running.port).filter((u) => !u.includes('localhost'));
    console.log(`AXti.me RM bench server on ${info.machine}, Node ${info.node}`);
    console.log(
      `Event ${info.eventId}, ${drivers} drivers, ${runs} runs, saves flushed ` +
        `${synchronous === 'full' ? 'fully (as the app does)' : 'lightly (synchronous = NORMAL, experiment)'}.`,
    );
    const base = urls[0] ?? lanUrls(host, running.port)[0];
    const control = new URL(base);
    control.port = String(running.port + 1);
    console.log('\nRun the client with (from a laptop on the same network):');
    console.log(`  node scripts/bench-load.js --bench "${control.origin}/?key=${key}"`);
    const page = (/** @type {string} */ p) => `${base}/c/bench/events/${info.eventId}/${p}`;
    console.log('\nWatch it live in your own browser (open these on the same network):');
    console.log(`  Results       ${page('results')}`);
    console.log(`  Announcer     ${page('announcer')}`);
    console.log(`  On course     ${page('on-course')}`);
    console.log(`  Runs          ${page('runs')}`);
    // The same one-click links as the PIN cards' QR codes: the PIN after # logs straight in.
    const as = (/** @type {string} */ role) =>
      `${page('login')}#${new URLSearchParams({ role, pin: info.pin })}`;
    console.log(`  Worker screens (PIN ${info.pin}; one browser holds one role at a time):`);
    console.log(`    Time Keeper   ${as(BENCH_ROLES.timeKeeper)}`);
    console.log(`    Cone Counter  ${as(BENCH_ROLES.coneCounter)}`);
    console.log(`    Car Queuer    ${as(BENCH_ROLES.carQueuer)}`);
    console.log(`  Admin login   ${base}/login  user bench, password ${seeded.adminPassword}`);
    console.log(
      '  Watch only: the client is queuing cars and sending finishes, and anything you change\n' +
        '  on these screens (a car queued, a finish, a cone call) changes what it measures.',
    );
    console.log('\nCtrl+C stops the server and deletes its data.');
  }
}

/**
 * Make the bench event: club, season, drivers, one PIN for the three roles, and the runs.
 * @param {{ dataDir: string, drivers: number, runs: number, onProgress: (runs: number) => void }} o
 */
/**
 * A simulated JaCircuits Chrono timer for `bench-load.js --via timer`. It is a second hardware
 * manager (the app's own one stays off and the Hardware page shows that one), connected to a
 * fake serial port instead of a cable. Starts and finishes go in as the timer's bytes, so they
 * take the race-day path: framing → parser → timer state machine → manager → timing service.
 * @param {Awaited<ReturnType<typeof startServer>>} running
 */
async function startSimTimer(running) {
  /** @type {((chunk: Uint8Array) => void)[]} */
  let listeners = [];
  /** @type {import('../server/src/hardware/ports.js').PortLike} */
  const port = {
    on(event, listener) {
      if (event === 'data') listeners.push(listener);
    },
    close() {
      listeners = [];
    },
  };
  const events = eventsRepo(running.db);
  const manager = createHardwareManager({
    timing: running.timing,
    getLiveEvent: () => events.getLive(),
    settings: {
      get: () => ({
        enabled: true,
        port: 'bench-sim',
        interface: 'jacircuits-chrono',
        recordRaw: false,
      }),
    },
    log: running.log,
    openPort: async () => port,
    listPorts: async () => [],
  });
  await manager.start();

  // The timer's clock: ms on 6 digits, wrapping every 1000 s (the timer handles the wrap).
  const clockAt = (/** @type {number} */ ms) => String(ms % 1e6).padStart(6, '0');
  /** Clock readings of the cars on course, oldest first, as the timer pairs them. */
  /** @type {number[]} */
  const starts = [];
  // Cleared with the course (the client clears it before play), as the timer's own list is.
  running.timing.onCourseChange?.((change) => {
    if (change.kind === 'clear') starts.length = 0;
  });
  /** A JaCircuits frame: flag, the clock on 6 digits, CR LF. @param {string} flag @param {number} ms */
  const frame = (flag, ms) => new TextEncoder().encode(`${flag}${clockAt(ms)}\r\n`);

  return {
    /**
     * Sends one start or finish. A finish with `rawMs` is stamped that long after the oldest
     * start (the bench's fast pace can't wait for real lap times); without it, at the real clock.
     * @param {'start' | 'finish'} kind
     * @param {number} [rawMs]
     */
    send(kind, rawMs) {
      const now = Date.now();
      let ms = now;
      if (kind === 'start') starts.push(now);
      else {
        const start = starts.shift();
        if (start !== undefined && rawMs !== undefined) ms = start + rawMs;
      }
      const bytes = frame(kind === 'start' ? 'A' : 'B', ms);
      for (const listener of listeners) listener(bytes);
      const status = manager.status();
      return { onCourse: status.onCourse, last: status.log.at(-1)?.text ?? null };
    },
    stop: () => manager.stop(),
  };
}

async function seed({ dataDir, drivers, runs, onProgress }) {
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME));
  try {
    migrate(db);
    const club = clubsRepo(db).create({ name: 'Bench Club', shortName: 'bench' });
    // An owner account counts as finished first-run setup: without one, every page sends the
    // browser to the setup wizard. It also lets you look round as an admin while the bench runs.
    const adminPassword = randomBytes(9).toString('base64url');
    usersRepo(db).create({
      clubId: null,
      username: 'bench',
      passwordHash: await hashPassword(adminPassword),
      role: 'owner',
      displayName: 'Bench owner',
      email: null,
    });
    const season = seasonsRepo(db).create({ clubId: club.id, year: new Date().getFullYear() });
    const event = eventsRepo(db).create({
      clubId: club.id,
      seasonId: season.id,
      name: 'Load bench',
      date: new Date().toISOString().slice(0, 10),
      conePenaltyMs: 2000,
    });
    const participants = participantsRepo(db);
    /** @type {{ id: number, carNumber: string }[]} */
    const list = [];
    for (let i = 1; i <= drivers; i++) {
      const className = CLASSES[i % CLASSES.length];
      const id = participants.create({
        eventId: event.id,
        firstName: `Driver${i}`,
        lastName: 'Bench',
        carNumber: String(i),
        className,
        paxClass: i % 3 === 0 ? 'Street' : '',
        paxIndexE4: 7800 + ((i * 37) % 1700),
        isFun: className === 'FUN',
      });
      list.push({ id, carNumber: String(i) });
    }
    // A fresh PIN each time; the event and its data are deleted when the bench stops.
    const pin = String(randomBytes(4).readUInt32BE() % 1_000_000).padStart(6, '0');
    const pinHash = await hashPassword(pin);
    for (const role of Object.values(BENCH_ROLES)) {
      workerPinsRepo(db).put({
        eventId: event.id,
        role,
        pinHash,
        expiresAt: Date.now() + 86_400_000,
      });
    }
    // Fill the board through the timing service, as a real day would have.
    const timing = createTimingService({ db });
    const who = { actor: 'bench' };
    for (let i = 0; i < runs; i++) {
      timing.apply(
        event.id,
        'queueAdd',
        { carNumber: list[i % drivers].carNumber, session: 1 },
        who,
      );
      const done = timing.apply(event.id, 'finishNext', { rawMs: rawMsFor(i) }, who);
      if (!done.ok) throw new Error(`Filling runs failed: ${JSON.stringify(done)}`);
      if ((i + 1) % 500 === 0) onProgress(i + 1);
    }
    return { eventId: event.id, pin, drivers: list, adminPassword };
  } finally {
    db.close();
  }
}
