// SPDX-License-Identifier: GPL-3.0-only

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
import { seasonsRepo } from '../server/src/db/repos/seasons.js';
import { workerPinsRepo } from '../server/src/db/repos/workerPins.js';
import { DB_FILE_NAME, openDatabase } from '../server/src/db/sqlite.js';
import { lanUrls, startServer } from '../server/src/index.js';
import { createTimingService } from '../server/src/services/timing.js';

const HELP = `Usage: node scripts/bench-load-server.js [options]

  --drivers N   drivers in the event (default 300)
  --runs N      runs on the board before the test (default 3000)
  --port N      port for AXti.me RM (default 5190, beside a real install on 5181); the control
                service uses the next one
  --host H      address to listen on (default 0.0.0.0, every network)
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
    await runBenchServer({ drivers, runs, port, host: values.host });
  }
}

/**
 * @param {{ drivers: number, runs: number, port: number, host: string }} opts
 */
async function runBenchServer({ drivers, runs, port, host }) {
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
    },
    stdout: null,
  });

  // Resource samples, one a second, kept for an hour.
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  /** @type {{ at: number, cpuPct: number, rssMb: number, loopP99Ms: number, loopMaxMs: number, sockets: number }[]} */
  const samples = [];
  let lastCpu = process.cpuUsage();
  let lastAt = performance.now();
  const sampler = setInterval(() => {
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
    });
    if (samples.length > 3600) samples.shift();
    lastAt = now;
    loop.reset();
  }, 1000);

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
  };
  const control = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bench');
    const send = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (url.searchParams.get('key') !== key) return send(403, { error: 'Wrong or missing key' });
    if (url.pathname === '/info') return send(200, info);
    if (url.pathname === '/stats') {
      const since = Number(url.searchParams.get('since') ?? 0);
      return send(200, { samples: samples.filter((s) => s.at >= since) });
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
    console.log(`Event ${info.eventId}, ${drivers} drivers, ${runs} runs. Run the client with:`);
    for (const u of urls.length ? urls : lanUrls(host, running.port)) {
      const control = new URL(u);
      control.port = String(running.port + 1);
      console.log(`  node scripts/bench-load.js --bench "${control.origin}/?key=${key}"`);
    }
    console.log('Ctrl+C stops the server and deletes its data.');
  }
}

/**
 * Make the bench event: club, season, drivers, one PIN for the three roles, and the runs.
 * @param {{ dataDir: string, drivers: number, runs: number, onProgress: (runs: number) => void }} o
 */
async function seed({ dataDir, drivers, runs, onProgress }) {
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME));
  try {
    migrate(db);
    const club = clubsRepo(db).create({ name: 'Bench Club', shortName: 'bench' });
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
    return { eventId: event.id, pin, drivers: list };
  } finally {
    db.close();
  }
}
