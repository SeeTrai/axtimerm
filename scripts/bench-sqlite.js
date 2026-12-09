// SPDX-License-Identifier: AGPL-3.0-only

// Quick node:sqlite speed check for the Phase 0 spike (P0.3 / P0.7). Run it on the target machine:
//   node scripts/bench-sqlite.js
// It uses a throwaway database with the app's real pragmas (WAL, synchronous=FULL) in the current
// folder: run it on the disk the real data lives on. Not the OS temp folder, which is often in
// memory (tmpfs) and makes every fsync free, so writes look far faster than they are. This is a
// measuring tool, not app code, so its SQL lives here rather than in a repo.
import { mkdtempSync, rmSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/src/db/sqlite.js';

const ROWS = 10_000;
const READS = 200;

const dir = mkdtempSync(path.join(process.cwd(), '.axtime-bench-'));
const db = openDatabase(path.join(dir, 'bench.db'));
try {
  db.exec(`CREATE TABLE runs (
    id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL, participant_id INTEGER NOT NULL,
    run_number INTEGER NOT NULL, raw_ms INTEGER, cones INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  db.exec('CREATE INDEX runs_event ON runs(event_id, run_number)');

  const insert = db.prepare(
    'INSERT INTO runs (event_id, participant_id, run_number, raw_ms, cones, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  let start = performance.now();
  db.transaction(() => {
    for (let i = 0; i < ROWS; i++) {
      insert.run(1 + (i % 10), i % 150, i, 40_000 + (i % 20_000), i % 3, 'F', i);
    }
  });
  const insertMs = performance.now() - start;

  const select = db.prepare('SELECT * FROM runs WHERE event_id = ? ORDER BY run_number LIMIT 1000');
  select.all(1); // warm up
  start = performance.now();
  for (let i = 0; i < READS; i++) select.all(1 + (i % 10));
  const selectMs = (performance.now() - start) / READS;

  start = performance.now();
  for (let i = 0; i < 1000; i++) {
    db.transaction(() => insert.run(1, 1, ROWS + i, 45_000, 0, 'F', i));
  }
  const singleMs = (performance.now() - start) / 1000;

  console.log(
    `node ${process.version} on ${platform()} ${arch()}, ${cpus()[0]?.model ?? '?'}, ${Math.round(totalmem() / 2 ** 30)} GB`,
  );
  console.log(`database in ${dir}`);
  console.log(`insert ${ROWS} rows in one transaction: ${insertMs.toFixed(1)} ms`);
  console.log(`select 1000 rows (avg of ${READS}): ${selectMs.toFixed(2)} ms`);
  console.log(`single-row write transaction (avg of 1000): ${singleMs.toFixed(3)} ms`);
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
