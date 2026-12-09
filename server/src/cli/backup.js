// SPDX-License-Identifier: AGPL-3.0-only

// `axtime backup` and `axtime restore <file>` (phase-08 P8.5): the same backups as the web
// page, for a computer whose server won't start or that has no browser at hand.

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { DB_FILE_NAME, openDatabase } from '../db/sqlite.js';
import { createLogger } from '../log.js';
import { createBackupService } from '../services/backup.js';
import { VERSION } from '../version.js';
import { portState } from './doctor.js';

/**
 * @param {{ env: Record<string, string | undefined>, cwd: string, out?: string }} input
 * @returns {{ ok: boolean, message: string }}
 */
export function backupNow({ env, cwd, out }) {
  const config = loadConfig({ env, cwd });
  const dbPath = path.join(config.dataDir, DB_FILE_NAME);
  if (!existsSync(dbPath)) return { ok: false, message: `No database in ${config.dataDir} yet.` };
  // A second connection is fine while the server runs: the snapshot is consistent either way.
  const db = openDatabase(dbPath);
  try {
    const service = createBackupService({
      db,
      dataDir: config.dataDir,
      version: VERSION,
      log: quiet(),
    });
    const item = service.create('manual');
    const file = path.join(service.dir, item.name);
    if (out) {
      const target = path.resolve(cwd, out);
      copyFileSync(file, target);
      return { ok: true, message: `Backup written to ${target} (also kept as ${file})` };
    }
    return { ok: true, message: `Backup written to ${file}` };
  } finally {
    db.close();
  }
}

/**
 * @param {{ env: Record<string, string | undefined>, cwd: string, file: string }} input
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function restoreFile({ env, cwd, file }) {
  const config = loadConfig({ env, cwd });
  const source = path.resolve(cwd, file);
  if (!existsSync(source)) return { ok: false, message: `No such file: ${source}` };
  // The running server keeps the data in memory too; it restores through its Backup page.
  if ((await portState(config.host, config.port)) === 'axtime') {
    return {
      ok: false,
      message: `AXti.me is running on port ${config.port}. Stop it first, or restore from its Backups page.`,
    };
  }
  const db = openDatabase(path.join(config.dataDir, DB_FILE_NAME));
  try {
    const service = createBackupService({
      db,
      dataDir: config.dataDir,
      version: VERSION,
      log: quiet(),
    });
    const done = await service.restore(readFileSync(source), {
      actor: 'axtime restore',
      source: path.basename(source),
    });
    if ('problem' in done) return { ok: false, message: done.problem };
    const clubs = done.manifest.clubs.map((c) => c.name).join(', ') || 'no clubs';
    return {
      ok: true,
      message: `Restored the backup made ${done.manifest.createdAt} by AXti.me ${done.manifest.app} (${clubs}).\nWhat was here before is kept as ${path.join(service.dir, done.before)}.`,
    };
  } finally {
    db.close();
  }
}

function quiet() {
  return createLogger({ level: 'warn', stdout: null });
}
