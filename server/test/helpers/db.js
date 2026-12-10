// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrate } from '../../src/db/migrate.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { removeWhenFree } from './tmp.js';

/**
 * A migrated database in a temp folder, closed and deleted when the test ends. Never touches a
 * developer's real data folder.
 *
 * @param {import('node:test').TestContext} t
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @param {boolean} [options.migrated] Set false for an empty database.
 * @returns {import('../../src/db/sqlite.js').Db}
 */
export function testDb(t, { clock = () => 1_750_000_000_000, migrated = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axtime-db-'));
  const db = openDatabase(path.join(dir, 'axtime.db'), { clock });
  t.after(() => {
    // Close before deleting: Windows can't remove an open file.
    db.close();
    // Another connection the test closes in a later hook may still hold it on Windows.
    removeWhenFree(dir);
  });
  if (migrated) migrate(db);
  return db;
}
