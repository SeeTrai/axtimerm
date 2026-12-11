// SPDX-License-Identifier: AGPL-3.0-only
import { cleanCoverage, coverageEnabled } from './coverage.js';

/** Clear browser coverage left by an earlier run, if coverage is on (coverage.js). */
export default async function globalSetup() {
  if (coverageEnabled) await cleanCoverage();
}
