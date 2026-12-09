// SPDX-License-Identifier: AGPL-3.0-only

// The MotorsportReg integration (phase 11): a club's login and the calls the screens use, behind
// a small interface (`listEvents`, and in P11.2 and P11.3 `fetchEntries` and `fetchMembers`) so
// another registration service could be added the same way. Off unless a club saves a login;
// nothing else in RM waits on it.

import { msrRepo } from '../../db/repos/msr.js';
import { MsrError } from './client.js';
import { toMsrEvents } from './normalize.js';

/**
 * What the club settings card shows. Never the password.
 * @typedef {object} MsrStatus
 * @property {boolean} on
 * @property {string} username
 * @property {string} organizationId
 * @property {boolean} passwordReadable False after a restore on another computer: the password
 *   was sealed with that computer's key and has to be entered again.
 */

/** @param {number} ms */
function localDate(ms) {
  const d = new Date(ms);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * @param {object} deps
 * @param {import('../../db/sqlite.js').Db} deps.db
 * @param {import('./client.js').MsrClient} deps.client
 * @param {import('../secretBox.js').SecretBox} deps.box
 * @param {() => number} [deps.clock]
 */
export function createMsrIntegration({ db, client, box, clock = Date.now }) {
  const repo = msrRepo(db);

  /** @param {number} clubId @returns {import('./client.js').MsrLoginDetails} */
  function loginOf(clubId) {
    const saved = repo.get(clubId);
    if (!saved) throw new MsrError('MotorsportReg is not turned on for this club.');
    const password = box.open(saved.passwordSealed);
    if (password === null) {
      throw new MsrError(
        'The saved MotorsportReg password can’t be read on this computer. Enter it again in club settings.',
      );
    }
    return { username: saved.username, password, organizationId: saved.organizationId };
  }

  return {
    /** @param {number} clubId @returns {MsrStatus} */
    status(clubId) {
      const saved = repo.get(clubId);
      if (!saved) return { on: false, username: '', organizationId: '', passwordReadable: false };
      return {
        on: true,
        username: saved.username,
        organizationId: saved.organizationId,
        passwordReadable: box.open(saved.passwordSealed) !== null,
      };
    },

    /**
     * Turns the integration on or changes the login. A null password keeps the saved one.
     * @param {number} clubId
     * @param {{ username: string, password: string | null, organizationId: string }} login
     * @returns {boolean} False when there is no readable password to keep.
     */
    save(clubId, { username, password, organizationId }) {
      let passwordSealed;
      if (password === null) {
        const saved = repo.get(clubId);
        if (!saved || box.open(saved.passwordSealed) === null) return false;
        passwordSealed = saved.passwordSealed;
      } else {
        passwordSealed = box.seal(password);
      }
      repo.set(clubId, { username, passwordSealed, organizationId });
      return true;
    },

    /** Turns it off and forgets the login. @param {number} clubId */
    turnOff(clubId) {
      return repo.remove(clubId);
    },

    /**
     * The organization's events, upcoming first.
     * @param {number} clubId
     */
    async listEvents(clubId) {
      const raw = await client.events(loginOf(clubId));
      return toMsrEvents(raw, localDate(clock()));
    },
  };
}

/** @typedef {ReturnType<typeof createMsrIntegration>} MsrIntegration */
