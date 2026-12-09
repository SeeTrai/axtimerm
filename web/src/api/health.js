// SPDX-License-Identifier: AGPL-3.0-only
import { get } from './client.js';

/**
 * @typedef {object} Health
 * @property {'ok'} status
 * @property {string} version
 * @property {string} node
 * @property {number} uptimeSec
 * @property {{ path: string, schemaVersion: number } | null} db
 */

/** @returns {Promise<Health>} */
export function fetchHealth() {
  return get('/health');
}
