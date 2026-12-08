// SPDX-License-Identifier: GPL-3.0-only

// Loads an RM 2.x backup from disk or from uploaded bytes and reads it (conversion/
// phase-09-rm-import.md, P9.1). rm wrote a zip; clubs often kept the unzipped folder, so both work.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { RM_BACKUP_FILES, readRmBackup } from '../domain/importers/rm/read.js';

/** A zip may unpack to this many times its size (JSON compresses about 10:1) plus slack. */
const EXPANSION_ALLOWED = 40;
const EXPANSION_SLACK = 16 * 1024 * 1024;
/** No real club comes near this: a 2-season backup with 18,000 runs was 29 MB unpacked. */
export const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;

const WANTED = new Set(/** @type {readonly string[]} */ (RM_BACKUP_FILES));
const NOT_A_BACKUP =
  'This file is not an RM 2.x backup (a zip with versions.json, events.json and runs.json).';

/**
 * Unpacks the backup files from a zip. Only the files the reader uses are unpacked, and they may
 * sit in one folder inside the zip (a zipped backup folder) as well as at the top.
 * @param {Uint8Array} bytes
 * @returns {{ ok: true, files: Record<string, string> } | { ok: false, problem: string }}
 */
export function rmBackupFilesFromZip(bytes) {
  /** @type {string | null} */
  let refused = null;
  /** @type {string | null} folder the backup files are in ('' = top level) */
  let folder = null;
  let expanded = 0;
  const allowed = Math.min(MAX_UNPACKED_BYTES, bytes.length * EXPANSION_ALLOWED + EXPANSION_SLACK);
  /** @type {Record<string, Uint8Array>} */
  let unpacked;
  try {
    unpacked = unzipSync(bytes, {
      filter: (entry) => {
        if (refused) return false;
        const name = entry.name.replaceAll('\\', '/');
        if (name.startsWith('__MACOSX/') || name.endsWith('/')) return false;
        const base = path.posix.basename(name);
        if (!WANTED.has(base)) return false;
        const dir = path.posix.dirname(name);
        const at = dir === '.' ? '' : dir;
        if (at.split('/').length > 1) return false;
        if (folder === null) folder = at;
        else if (folder !== at) {
          refused = 'The zip holds more than one backup. Zip one backup at a time.';
          return false;
        }
        expanded += entry.originalSize;
        if (expanded > allowed) {
          refused = 'The zip unpacks to far more than its size: it is damaged or not a backup.';
          return false;
        }
        return true;
      },
    });
  } catch {
    return { ok: false, problem: NOT_A_BACKUP };
  }
  if (refused) return { ok: false, problem: refused };
  /** @type {Record<string, string>} */
  const files = {};
  for (const [name, data] of Object.entries(unpacked)) {
    files[path.posix.basename(name.replaceAll('\\', '/'))] = Buffer.from(data).toString('utf8');
  }
  if (!files['versions.json']) return { ok: false, problem: NOT_A_BACKUP };
  return { ok: true, files };
}

/**
 * Reads the backup files from an unzipped backup folder.
 * @param {string} dir
 * @returns {{ ok: true, files: Record<string, string> } | { ok: false, problem: string }}
 */
export function rmBackupFilesFromFolder(dir) {
  /** @type {Record<string, string>} */
  const files = {};
  let total = 0;
  for (const name of readdirSync(dir)) {
    if (!WANTED.has(name)) continue;
    const file = path.join(dir, name);
    const st = statSync(file);
    if (!st.isFile()) continue;
    total += st.size;
    if (total > MAX_UNPACKED_BYTES)
      return { ok: false, problem: 'The backup folder is too large.' };
    files[name] = readFileSync(file, 'utf8');
  }
  if (!files['versions.json']) return { ok: false, problem: NOT_A_BACKUP };
  return { ok: true, files };
}

/**
 * Reads an RM 2.x backup from a zip file or an unzipped backup folder.
 * @param {string} source
 * @returns {import('../domain/importers/rm/read.js').RmReadResult}
 */
export function readRmBackupFrom(source) {
  const loaded = statSync(source).isDirectory()
    ? rmBackupFilesFromFolder(source)
    : rmBackupFilesFromZip(readFileSync(source));
  if ('problem' in loaded) return { ok: false, problem: loaded.problem };
  return readRmBackup(loaded.files);
}
