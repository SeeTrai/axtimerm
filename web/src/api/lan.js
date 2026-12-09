// SPDX-License-Identifier: AGPL-3.0-only
import { get } from './client.js';

/**
 * @typedef {object} LanInfo
 * @property {string[]} urls Network addresses of the server, best first for phones.
 * @property {string | null} mdnsUrl `http://axtime.local:<port>` when the server answers for it.
 */

/** @returns {Promise<LanInfo>} */
export function fetchLan() {
  return get('/lan');
}
