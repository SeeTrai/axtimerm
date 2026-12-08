// SPDX-License-Identifier: GPL-3.0-only

// Smoke test of a built single executable (phase-08 P8.1), run in CI on every platform:
// start it on a fresh data folder, wait for /api/v1/health, check the version and commit, load
// the web app and one of its scripts, stop it, and check it stopped cleanly. Prints cold start
// and resident memory for ADR 001's budget (cold start under 2 s, idle RSS under 120 MB).
//
//   node scripts/smoke-sea.js dist/release/axtime-<version>-<target>[.exe]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const exe = path.resolve(process.argv[2] ?? '');
const port = 4600 + Math.floor(Math.random() * 300);
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(path.join(tmpdir(), 'axtime-smoke-'));
const version = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'),
).version;
/** @type {string[]} */
const failures = [];

/** @param {string} label @param {unknown} value */
const report = (label, value) => console.log(`${label.padEnd(34)} ${value}`);
/** @param {boolean} ok @param {string} what */
const check = (ok, what) => {
  if (!ok) failures.push(what);
};

report('executable size', `${(statSync(exe).size / 2 ** 20).toFixed(1)} MB`);

let log = '';
const started = performance.now();
const server = spawn(exe, [], {
  env: {
    ...process.env,
    AXTIME_DATA_DIR: dataDir,
    AXTIME_PORT: String(port),
    AXTIME_HOST: '127.0.0.1',
  },
});
server.stdout.on('data', (d) => {
  log += d;
});
server.stderr.on('data', (d) => {
  log += d;
});
const exited = new Promise((resolve) =>
  server.once('exit', (code, signal) => resolve({ code, signal })),
);

try {
  let health;
  for (let i = 0; i < 500 && !health; i++) {
    try {
      const res = await fetch(`${base}/api/v1/health`);
      if (res.ok) health = await res.json();
    } catch {
      await sleep(20);
    }
  }
  if (!health) throw new Error(`the server did not start:\n${log}`);
  report('cold start to first health answer', `${(performance.now() - started).toFixed(0)} ms`);
  report(
    'health',
    JSON.stringify({ version: health.version, build: health.build, db: health.db?.schemaVersion }),
  );
  check(health.version === version, `version ${health.version}, expected ${version}`);
  check(typeof health.build?.commit === 'string' && health.build.commit !== '', 'no build commit');
  check(health.db?.schemaVersion > 0, 'database not migrated');

  const page = await fetch(`${base}/`);
  const html = await page.text();
  check(page.status === 200 && html.includes('<div id="app">'), 'index.html not served');
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  // The app falls back to index.html for unknown paths, so a missing bundle would still be 200.
  const js = asset ? await fetch(`${base}${asset}`) : null;
  const jsType = js?.headers.get('content-type') ?? '';
  report('web app script', js ? `${js.status} ${jsType}` : 'missing');
  check(js?.status === 200 && jsType.includes('javascript'), 'web app script not served');

  await sleep(2000);
  if (process.platform !== 'win32') {
    const rss = await rssMb(server.pid);
    if (rss !== null) report('idle RSS', `${rss.toFixed(1)} MB`);
  }
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
} finally {
  server.kill('SIGTERM');
}

const { code, signal } = /** @type {{ code: number | null, signal: string | null }} */ (
  await Promise.race([exited, sleep(10_000).then(() => ({ code: null, signal: 'timeout' }))])
);
report('stopped', code === null ? `signal ${signal}` : `exit ${code}`);
// Windows has no SIGTERM: kill() ends the process, which is fine there.
if (process.platform !== 'win32') check(code === 0, `did not stop cleanly (${code ?? signal})`);
if (signal === 'timeout') server.kill('SIGKILL');

rmSync(dataDir, { recursive: true, force: true });
if (failures.length > 0) {
  console.error(`\nFAILED:\n- ${failures.join('\n- ')}\n\nServer log:\n${log}`);
  process.exitCode = 1;
} else console.log('\nSmoke test passed.');

/**
 * Resident memory of a process in MB, from ps (macOS and Linux), or null.
 * @param {number | undefined} pid
 */
async function rssMb(pid) {
  if (!pid) return null;
  const { execFileSync } = await import('node:child_process');
  try {
    return (
      Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024
    );
  } catch {
    return null;
  }
}
