// SPDX-License-Identifier: AGPL-3.0-only

// Browser coverage of the web app during the end-to-end tests, for Codecov (`e2e` flag).
// Off unless AXTIME_E2E_COVERAGE=1, which CI sets. The build then has source maps (vite.config.js),
// so Chromium's V8 coverage maps back to the .vue and .js files in web/src. Files no test opens
// are added at 0%, so a screen without a test lowers the number instead of disappearing from it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CoverageReport } from 'monocart-coverage-reports';

export const coverageEnabled = process.env.AXTIME_E2E_COVERAGE === '1';

const root = path.resolve(import.meta.dirname, '../../..');

/** @type {import('monocart-coverage-reports').CoverageReportOptions} */
const options = {
  name: 'AXti.me RM web (end-to-end)',
  outputDir: path.join(root, 'coverage/e2e'),
  reports: [['lcovonly', { file: 'lcov.info' }], 'console-summary'],
  // Only the app's own bundles, not the service worker or anything else the page loads.
  entryFilter: (entry) => /\/assets\/.+\.js$/.test(entry.url),
  // After the source maps: our own web files, not vue, pinia, the icons or the server modules the
  // app shares.
  sourceFilter: (sourcePath) =>
    /(^|\/)src\//.test(sourcePath) && !/node_modules|server\//.test(sourcePath),
  // Repository-relative paths (web/src/...), as in the unit test report, so Codecov merges them.
  sourcePath: (filePath) => (filePath.startsWith('src/') ? `web/${filePath}` : filePath),
  // A package's own source maps can name files that aren't ours; keep only files we have.
  outputFilter: (entry) =>
    entry.sourcePath.startsWith('web/src/') && existsSync(path.join(root, entry.sourcePath)),
  all: {
    dir: [path.join(root, 'web/src')],
    filter: (sourcePath) => /\.(vue|js)$/.test(sourcePath),
  },
  cleanCache: false,
};

/** A report that test workers add their coverage to (each `add` is saved in the cache folder). */
export function coverageReport() {
  return new CoverageReport(options);
}

/** Start of the run: clear coverage left by an earlier run. */
export async function cleanCoverage() {
  await new CoverageReport(options).cleanCache();
}

/** End of the run: write coverage/e2e/lcov.info from what every worker added. */
export async function writeCoverage() {
  await new CoverageReport(options).generate();
}
