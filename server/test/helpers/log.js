// SPDX-License-Identifier: AGPL-3.0-only
import { createLogger } from '../../src/log.js';

/**
 * A logger that keeps lines in memory instead of printing them.
 * @returns {import('../../src/log.js').Logger & { lines: string[] }}
 */
export function memoryLogger() {
  /** @type {string[]} */
  const lines = [];
  const log = createLogger({ level: 'debug', stdout: { write: (line) => lines.push(line) } });
  return Object.assign(log, { lines });
}
