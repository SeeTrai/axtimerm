// SPDX-License-Identifier: AGPL-3.0-only

// This computer's identity for live.axti.me (phase-10 P10.7a): a random id made once and kept in
// the data folder beside secret.key, and the computer's name. The id is not in the database, so a
// backup restored on a second computer doesn't pose as the first one on the club's list of
// computers (conversion/sync-protocol.md "Linking an install").

import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';

/** The id file's name in the data folder. */
export const INSTALL_ID_FILE = 'install.id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * @typedef {{ id: string, name: string }} Install
 */

/**
 * The computer's name as live shows it: at most 60 characters, never empty.
 * @param {string} name
 */
export function installName(name) {
  const clean = name
    .replace(/\.local$/i, '')
    .replace(/[\p{C}]/gu, '')
    .trim()
    .slice(0, 60)
    .trim();
  return clean || 'AXti.me RM';
}

/**
 * Reads this install's id from the data folder, making it on first use. A damaged file is made
 * again: the id only names the computer on live's list.
 * @param {string} dataDir
 * @param {{ name?: string }} [options]
 * @returns {Install}
 */
export function loadInstall(dataDir, { name = hostname() } = {}) {
  const file = path.join(dataDir, INSTALL_ID_FILE);
  let id = '';
  try {
    id = readFileSync(file, 'utf8').trim().toLowerCase();
  } catch {
    // Not made yet.
  }
  if (!UUID.test(id)) {
    id = randomUUID();
    writeFileSync(file, `${id}\n`);
  }
  return { id, name: installName(name) };
}
