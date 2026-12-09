// SPDX-License-Identifier: AGPL-3.0-only

// How long one finish takes through the whole timing service (phase-04b P4B.2): the transaction,
// checking the event in memory is current, rescoring the touched driver and placing everyone,
// writing what changed and building the live messages. This
// is the server's share of "finish line to screen"; the Wi-Fi hop to phones comes on top.
// Run it on the target machine:
//   node scripts/bench-timing.js [drivers] [runs] [--sync]
// --sync publishes the event to the live server first (phase 10), so every change is also noted
// in the sync outbox, which nothing empties during the run (as when the internet is down).
import { mkdtempSync, rmSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import path from 'node:path';
import { migrate } from '../server/src/db/migrate.js';
import { clubsRepo } from '../server/src/db/repos/clubs.js';
import { eventsRepo } from '../server/src/db/repos/events.js';
import { participantsRepo } from '../server/src/db/repos/participants.js';
import { seasonsRepo } from '../server/src/db/repos/seasons.js';
import { openDatabase } from '../server/src/db/sqlite.js';
import { createHub } from '../server/src/realtime/hub.js';
import { createSync } from '../server/src/services/sync.js';
import { createTimingService } from '../server/src/services/timing.js';

const args = process.argv.slice(2).filter((a) => a !== '--sync');
const SYNC = process.argv.includes('--sync');
const DRIVERS = Number(args[0] ?? 300);
const RUNS = Number(args[1] ?? 3000);
const SAMPLES = 50;
const TARGET_MS = 50;
const CLASSES = ['SS', 'AS', 'BS', 'CS', 'DS', 'ES', 'GS', 'STR', 'STU', 'STX', 'CSP', 'FUN'];

// In the current folder, not the system temp folder: that can be a RAM disk (tmpfs), where the
// flush each commit makes (synchronous = FULL) costs nothing. Run it from the disk the data
// folder will be on (SD card or SSD) to measure that flush too.
const dir = mkdtempSync(path.join(process.cwd(), '.axtime-bench-'));
const db = openDatabase(path.join(dir, 'axtime.db'));
try {
  migrate(db);
  const club = clubsRepo(db).create({ name: 'Bench Club', shortName: 'bench' });
  const season = seasonsRepo(db).create({ clubId: club.id, year: 2026 });
  const event = eventsRepo(db).create({
    clubId: club.id,
    seasonId: season.id,
    name: 'Bench',
    date: '2026-05-01',
    conePenaltyMs: 2000,
  });
  const participants = participantsRepo(db);
  for (let i = 1; i <= DRIVERS; i++) {
    const className = CLASSES[i % CLASSES.length];
    participants.create({
      eventId: event.id,
      firstName: `Driver${i}`,
      lastName: 'Bench',
      carNumber: String(i),
      className,
      paxClass: i % 3 === 0 ? 'Street' : '',
      paxIndexE4: 7800 + ((i * 37) % 1700),
      isFun: className === 'FUN',
    });
  }
  if (SYNC) createSync({ db }).publish(event.id);
  // The hub builds every message as it would for connected phones.
  const timing = createTimingService({ db, hub: createHub() });
  const who = { actor: 'bench' };
  let car = 0;
  /** Queue the next driver and finish them; returns the finish's duration in ms. */
  const lap = () => {
    car = (car % DRIVERS) + 1;
    timing.apply(event.id, 'queueAdd', { carNumber: String(car), session: 1 }, who);
    const rawMs = 40000 + ((car * 7919) % 15000);
    const start = performance.now();
    const done = timing.apply(event.id, 'finishNext', { rawMs }, who);
    const ms = performance.now() - start;
    if (!done.ok) throw new Error(JSON.stringify(done));
    return ms;
  };
  process.stdout.write(`Filling ${RUNS} runs…\n`);
  for (let i = 0; i < RUNS - SAMPLES; i++) lap();
  const times = Array.from({ length: SAMPLES }, lap).sort((a, b) => a - b);
  const median = times[Math.floor(SAMPLES / 2)];
  const p95 = times[Math.floor(SAMPLES * 0.95)];
  console.log(
    `${platform()} ${arch()} ${cpus()[0]?.model ?? ''} · Node ${process.versions.node}\n` +
      `One finish through the timing service, ${DRIVERS} drivers, ${RUNS} runs` +
      `${SYNC ? ', live sync on' : ''}: ` +
      `median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (target < ${TARGET_MS} ms)`,
  );
  if (median > TARGET_MS) process.exitCode = 1;
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
