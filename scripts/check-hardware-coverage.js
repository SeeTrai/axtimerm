// SPDX-License-Identifier: AGPL-3.0-only

// Coverage gate for the pure timer layers (phase 5, P5.8): runs the hardware tests with coverage
// and fails if framing.js, any parser or timer.js has under 95% of its lines or branches covered.
// Node's own --test-coverage-lines/branches only check the total, so one weak file could hide
// behind the others; this checks each file.
// Usage: npm run test:hardware-coverage
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGET = 95;
export const INCLUDE = [
  'server/src/hardware/framing.js',
  'server/src/hardware/parsers/*.js',
  'server/src/hardware/timer.js',
];

/**
 * Per-file line and branch coverage from an lcov report.
 * @param {string} text
 * @returns {{ file: string, lines: number, branches: number }[]}
 */
export function parseLcov(text) {
  const files = [];
  /** @type {Record<string, number>} */
  let counts = {};
  let file = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      file = line.slice(3);
      counts = {};
    } else if (/^(LF|LH|BRF|BRH):/.test(line)) {
      const [key, value] = line.split(':');
      counts[key] = Number(value);
    } else if (line === 'end_of_record') {
      const pct = (/** @type {number} */ hit, /** @type {number} */ found) =>
        found ? (100 * hit) / found : 100;
      files.push({
        file,
        lines: pct(counts.LH ?? 0, counts.LF ?? 0),
        branches: pct(counts.BRH ?? 0, counts.BRF ?? 0),
      });
    }
  }
  return files;
}

/**
 * The files under the target, with what they miss.
 * @param {{ file: string, lines: number, branches: number }[]} files
 * @param {number} [target]
 */
export function belowTarget(files, target = TARGET) {
  return files.filter((f) => f.lines < target || f.branches < target);
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const lcov = path.join(tmpdir(), `axtime-hardware-${process.pid}.lcov`);
  const result = spawnSync(
    process.execPath,
    [
      '--test',
      '--experimental-test-coverage',
      ...INCLUDE.map((glob) => `--test-coverage-include=${glob}`),
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      '--test-reporter=lcov',
      `--test-reporter-destination=${lcov}`,
      'server/test/hardware/*.test.js',
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
  const files = parseLcov(readFileSync(lcov, 'utf8'));
  if (files.length === 0) {
    console.error('No coverage was reported for the timer files.');
    process.exit(1);
  }
  for (const f of files) {
    console.log(`${f.file}: lines ${f.lines.toFixed(2)}%, branches ${f.branches.toFixed(2)}%`);
  }
  const low = belowTarget(files);
  if (low.length > 0) {
    console.error(`These files are under ${TARGET}% line or branch coverage:`);
    for (const f of low) console.error(`  ${f.file}`);
    process.exit(1);
  }
  console.log(`Hardware coverage check passed (every file at ${TARGET}% or more).`);
}
