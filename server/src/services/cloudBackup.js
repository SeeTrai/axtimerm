// SPDX-License-Identifier: AGPL-3.0-only

// Cloud backups (phase-10 P10.6): a club keeps copies of its RM data on the live server and can
// restore one inside RM, for example onto a new laptop. Only the data goes up (a normal
// `.axtbak` backup from Phase 8), never program files. A restore goes through the same checks
// as a local one (backup.js); the download is checked against the size and SHA-256 the live
// server lists before anything is touched, so a cut-off download changes nothing.
//
// A backup holds every club on this computer, but a club key covers one club, so a backup only
// goes up when this club is the only one here (the demo club aside, which is made-up data).

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { clubsRepo } from '../db/repos/clubs.js';

/** @typedef {import('./syncSender.js').CloudBackup} CloudBackup */

/**
 * @typedef {{ ok: false, code: 'conflict' | 'not_found' | 'validation' | 'unavailable', problem: string }} CloudProblem
 */

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('./backup.js').createBackupService>} deps.backups
 * @param {ReturnType<typeof import('./sync.js').createSync>} deps.sync
 * @param {ReturnType<typeof import('./syncSender.js').liveClient>} deps.client
 * @param {() => number | null} [deps.demoClubId]
 */
export function createCloudBackups({ db, backups, sync, client, demoClubId = () => null }) {
  const clubs = clubsRepo(db);

  /**
   * The club's key, or why there is none.
   * @param {number} clubId
   * @returns {{ ok: true, key: string } | CloudProblem}
   */
  function keyOf(clubId) {
    if (!clubs.getById(clubId)) return { ok: false, code: 'not_found', problem: 'Club not found' };
    const key = sync.clubKey(clubId);
    if (!key) {
      return {
        ok: false,
        code: 'conflict',
        problem: 'Save the club key in the club settings first.',
      };
    }
    return { ok: true, key };
  }

  /**
   * Why this club's backups can't go up from here, or null.
   * @param {number} clubId
   */
  function uploadProblem(clubId) {
    const demo = demoClubId();
    const others = clubs.list().filter((c) => c.id !== clubId && c.id !== demo);
    if (others.length === 0) return null;
    return `A backup holds every club on this computer, and ${others.map((c) => c.name).join(', ')} ${others.length === 1 ? 'is' : 'are'} here too. Cloud backups only go up from a computer that holds just this club.`;
  }

  /**
   * Runs a live server call, turning its failures into a problem.
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<{ ok: true, value: T } | CloudProblem>}
   */
  async function live(fn) {
    try {
      return { ok: true, value: await fn() };
    } catch (err) {
      const status = /** @type {{ status?: number }} */ (err).status;
      return {
        ok: false,
        code: status === 404 ? 'not_found' : 'unavailable',
        problem: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Downloads one backup and checks it against the list.
   * @param {string} key
   * @param {string} id
   * @returns {Promise<{ ok: true, item: CloudBackup, bytes: Uint8Array } | CloudProblem>}
   */
  async function fetchChecked(key, id) {
    const listed = await live(() => client.listBackups(key));
    if ('problem' in listed) return listed;
    const item = listed.value.items.find((b) => b.id === id);
    if (!item) {
      return { ok: false, code: 'not_found', problem: 'There is no such backup for this club.' };
    }
    const got = await live(() => client.downloadBackup(key, id));
    if ('problem' in got) return got;
    if (got.value.length !== item.size || sha256(got.value) !== item.sha256) {
      return {
        ok: false,
        code: 'unavailable',
        problem: 'The download was cut off or damaged. Nothing was changed; try again.',
      };
    }
    return { ok: true, item, bytes: got.value };
  }

  return {
    uploadProblem,

    /**
     * @param {number} clubId
     * @returns {Promise<{ ok: true, items: CloudBackup[] } | CloudProblem>}
     */
    async list(clubId) {
      const k = keyOf(clubId);
      if ('problem' in k) return k;
      const listed = await live(() => client.listBackups(k.key));
      if ('problem' in listed) return listed;
      const items = [...listed.value.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { ok: true, items };
    },

    /**
     * Makes a backup here (kept like any you make) and sends it up.
     * @param {number} clubId
     * @param {{ label: string }} options
     * @returns {Promise<{ ok: true, item: CloudBackup, local: string } | CloudProblem>}
     */
    async upload(clubId, { label }) {
      const k = keyOf(clubId);
      if ('problem' in k) return k;
      const problem = uploadProblem(clubId);
      if (problem) return { ok: false, code: 'conflict', problem };
      const local = backups.create('manual');
      const file = /** @type {string} */ (backups.fileOf(local.name));
      const sent = await live(() => client.uploadBackup(k.key, readFileSync(file), label));
      if ('problem' in sent) return sent;
      return { ok: true, item: sent.value.item, local: local.name };
    },

    /**
     * One backup's bytes, checked, for a download (RM 2.3 ones go to Import from RM 2).
     * @param {number} clubId
     * @param {string} id
     */
    async download(clubId, id) {
      const k = keyOf(clubId);
      if ('problem' in k) return k;
      return fetchChecked(k.key, id);
    },

    /**
     * Restores a cloud backup over this computer's data, like a local restore.
     * @param {number} clubId
     * @param {string} id
     * @param {{ actor: string | null }} who
     */
    async restore(clubId, id, { actor }) {
      const k = keyOf(clubId);
      if ('problem' in k) return k;
      const got = await fetchChecked(k.key, id);
      if ('problem' in got) return got;
      if (got.item.format !== 'axtbak') {
        return /** @type {CloudProblem} */ ({
          ok: false,
          code: 'conflict',
          problem:
            'This is an RM 2.3 backup. Download it and bring it in on the Import from RM 2 page.',
        });
      }
      return backups.restore(got.bytes, { actor, source: `cloud backup ${got.item.label}` });
    },

    /** @param {number} clubId @param {string} id */
    async remove(clubId, id) {
      const k = keyOf(clubId);
      if ('problem' in k) return k;
      const done = await live(() => client.deleteBackup(k.key, id));
      return 'problem' in done ? done : { ok: true };
    },
  };
}
