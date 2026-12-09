// SPDX-License-Identifier: AGPL-3.0-only

// Runs the spike executable through its paces and prints the numbers for the P0.7 ADRs:
// cold start, idle RSS, RSS with 30 socket clients, health and web app responses, SQLite speed
// and serial port listing. Usage: node scripts/spike/smoke.js <path to executable>
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const exe = path.resolve(process.argv[2] ?? '');
const port = 4600;
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(path.join(tmpdir(), 'axtime-spike-'));
let failed = false;

/** @param {string} label @param {unknown} value */
const report = (label, value) => console.log(`${label.padEnd(34)} ${value}`);

report('executable size', `${(statSync(exe).size / 2 ** 20).toFixed(1)} MB`);

let log = '';
const started = performance.now();
const server = spawn(exe, ['serve'], {
  env: {
    ...process.env,
    AXTIME_DATA_DIR: dataDir,
    AXTIME_PORT: String(port),
    AXTIME_HOST: '127.0.0.1',
    AXTIME_SPIKE_RSS_EVERY_MS: '1000',
  },
});
server.stdout.on('data', (d) => {
  log += d;
});
server.stderr.on('data', (d) => {
  log += d;
});

/** @returns {number | null} */
const lastRss = () => {
  const matches = [...log.matchAll(/\[spike\] rss ([\d.]+) MB/g)];
  return matches.length ? Number(matches.at(-1)?.[1]) : null;
};

try {
  let health;
  for (let i = 0; i < 300 && !health; i++) {
    try {
      const res = await fetch(`${base}/api/v1/health`);
      if (res.ok) health = await res.json();
    } catch {
      await sleep(20);
    }
  }
  if (!health) throw new Error(`server did not start:\n${log}`);
  report('cold start to first health answer', `${(performance.now() - started).toFixed(0)} ms`);
  report('self-reported ready', `${log.match(/ready (\d+) ms/)?.[1]} ms`);
  report('health', JSON.stringify({ node: health.node, db: health.db?.schemaVersion }));

  const page = await fetch(`${base}/`);
  const html = await page.text();
  report(
    'web app index.html',
    `${page.status} ${html.includes('<div id="app">') ? 'ok' : 'WRONG'}`,
  );
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  const js = asset ? await fetch(`${base}${asset}`) : null;
  // The app falls back to index.html for unknown paths, so a missing bundle would still be 200.
  const jsType = js?.headers.get('content-type') ?? '';
  report(
    'web app script',
    js ? `${js.status} ${jsType} ${js.headers.get('cache-control')}` : 'missing',
  );
  if (!asset || js?.status !== 200 || !jsType.includes('javascript')) failed = true;
  if (!html.includes('<div id="app">')) failed = true;

  await sleep(2500);
  report('idle RSS', `${lastRss()} MB`);

  const clients = spawn(exe, ['clients', base, '30']);
  try {
    let clientLog = '';
    clients.stdout.on('data', (d) => {
      clientLog += d;
    });
    for (let i = 0; i < 200 && !clientLog.includes('30 clients connected'); i++) await sleep(50);
    const connected = clientLog.includes('30 clients connected');
    report('30 socket clients', connected ? 'connected' : 'FAILED');
    if (!connected) failed = true;
    for (let i = 0; i < 100; i++) await fetch(`${base}/api/v1/health`).then((r) => r.arrayBuffer());
    await sleep(2500);
    report('RSS with 30 clients + 100 requests', `${lastRss()} MB`);
  } finally {
    // Otherwise a failed request leaves the clients reconnecting and the script never exits.
    clients.kill();
  }
} catch (err) {
  console.error(err);
  failed = true;
} finally {
  server.kill();
  await sleep(500);
}

for (const command of ['bench', 'ports']) {
  const result = spawnSync(exe, [command], { encoding: 'utf8', timeout: 60_000 });
  console.log(`\n$ ${path.basename(exe)} ${command} (exit ${result.status})`);
  console.log((result.stdout + result.stderr).trim());
  if (result.status !== 0) failed = true;
}

rmSync(dataDir, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
