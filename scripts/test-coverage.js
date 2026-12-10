// SPDX-License-Identifier: AGPL-3.0-only

// Runs the unit and integration tests with Node's built-in coverage and writes
// coverage/lcov.info, which CI uploads to Codecov. Tests themselves are left out of the report.
// The 95% gate on the timer files is separate: npm run test:hardware-coverage.
// Usage: npm run test:coverage
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
mkdirSync(new URL('../coverage', import.meta.url), { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--experimental-test-coverage',
    '--test-coverage-exclude=server/test/**',
    '--test-reporter=spec',
    '--test-reporter-destination=stdout',
    '--test-reporter=lcov',
    '--test-reporter-destination=coverage/lcov.info',
    'server/test/**/*.test.js',
  ],
  { cwd: root, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
