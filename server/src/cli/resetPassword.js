// SPDX-License-Identifier: GPL-3.0-only

// `axtime reset-password <username> [--club <short name>]` (phase-08 P8.2): recovery for an
// admin who forgot their password. It needs a shell on the machine running AXti.me, which is the
// proof of being allowed. The user gets a temporary password to replace at the next login, and
// every session of theirs is signed out.

import path from 'node:path';
import { generateTemporaryPassword, hashPassword } from '../auth/password.js';
import { migrate } from '../db/migrate.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { sessionsRepo } from '../db/repos/sessions.js';
import { usersRepo } from '../db/repos/users.js';
import { DB_FILE_NAME, openDatabase } from '../db/sqlite.js';

/**
 * @param {object} input
 * @param {string} input.dataDir
 * @param {string} input.username
 * @param {string} [input.clubShort] Needed when clubs have users with the same name.
 * @param {object} [options]
 * @param {Parameters<typeof hashPassword>[1]} [options.hashParams] Tests use cheap ones.
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function resetPassword({ dataDir, username, clubShort }, { hashParams } = {}) {
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME));
  try {
    migrate(db);
    const clubs = clubsRepo(db);
    const users = usersRepo(db);
    let matches = users.listByUsername(username);
    if (clubShort !== undefined) {
      const club = clubs.list().find((c) => c.shortName === clubShort);
      if (!club)
        return { ok: false, message: `There is no club with the short name "${clubShort}".` };
      matches = matches.filter((u) => u.clubId === club.id);
    }
    if (matches.length === 0) {
      return {
        ok: false,
        message: `There is no user "${username}"${clubShort ? ` in ${clubShort}` : ''}.`,
      };
    }
    if (matches.length > 1) {
      const names = matches
        .map((u) => (u.clubId === null ? '(owner)' : clubs.getById(u.clubId)?.shortName))
        .join(', ');
      return {
        ok: false,
        message: `More than one club has a user "${username}" (${names}). Add --club <short name>.`,
      };
    }
    const user = matches[0];
    const password = generateTemporaryPassword();
    const hash = await hashPassword(password, hashParams);
    db.transaction(() => {
      users.setPasswordHash(user.id, hash, { mustChangePassword: true });
      sessionsRepo(db).removeForUser(user.id);
      auditRepo(db).record({
        actor: 'axtime reset-password',
        clubId: user.clubId,
        action: 'user.password.reset',
        detail: { userId: user.id, username: user.username, from: 'command line' },
      });
    });
    return {
      ok: true,
      message: `Temporary password for ${user.username}: ${password}\nThey must choose a new one when they log in. Their other sessions were signed out.`,
    };
  } finally {
    db.close();
  }
}
