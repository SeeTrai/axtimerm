// SPDX-License-Identifier: AGPL-3.0-only

// The MotorsportReg integration (phase 11): a club's login and the calls the screens use, behind
// a small interface (`listEvents`, and in P11.2 and P11.3 `fetchEntries` and `fetchMembers`) so
// another registration service could be added the same way. Off unless a club saves a login;
// nothing else in RM waits on it.

import Papa from 'papaparse';
import { msrRepo } from '../../db/repos/msr.js';
import { SecretKeyError } from '../secretBox.js';
import { MsrError } from './client.js';
import {
  ENTRY_COLUMNS,
  MEMBER_COLUMNS,
  toMsrEntries,
  toMsrEvents,
  toMsrMembers,
} from './normalize.js';

/**
 * What the club settings card shows. Never the password.
 * @typedef {object} MsrStatus
 * @property {boolean} on
 * @property {string} username
 * @property {string} organizationId
 * @property {boolean} passwordReadable False after a restore on another computer: the password
 *   was sealed with that computer's key and has to be entered again.
 * @property {string} keyProblem Why RM can't use its key for saved passwords, or ''.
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

  /**
   * Opens a sealed password; a key problem becomes an MsrError with words to act on.
   * @param {string} sealed
   */
  function open(sealed) {
    try {
      return box.open(sealed);
    } catch (err) {
      if (err instanceof SecretKeyError) throw new MsrError(err.message);
      throw err;
    }
  }

  /** @param {number} clubId @returns {import('./client.js').MsrLoginDetails} */
  function loginOf(clubId) {
    const saved = repo.get(clubId);
    if (!saved) throw new MsrError('MotorsportReg is not turned on for this club.');
    const password = open(saved.passwordSealed);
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
      if (!saved) {
        return {
          on: false,
          username: '',
          organizationId: '',
          passwordReadable: false,
          keyProblem: '',
        };
      }
      let passwordReadable = false;
      let keyProblem = '';
      try {
        passwordReadable = open(saved.passwordSealed) !== null;
      } catch (err) {
        if (!(err instanceof MsrError)) throw err;
        keyProblem = err.message;
      }
      return {
        on: true,
        username: saved.username,
        organizationId: saved.organizationId,
        passwordReadable,
        keyProblem,
      };
    },

    /**
     * Turns the integration on or changes the login. A null password keeps the saved one.
     * @param {number} clubId
     * @param {{ username: string, password: string | null, organizationId: string }} login
     * @returns {boolean} False when there is no readable password to keep. Throws MsrError when
     *   RM can't use its key.
     */
    save(clubId, { username, password, organizationId }) {
      let passwordSealed;
      if (password === null) {
        const saved = repo.get(clubId);
        if (!saved || open(saved.passwordSealed) === null) return false;
        passwordSealed = saved.passwordSealed;
      } else {
        try {
          passwordSealed = box.seal(password);
        } catch (err) {
          if (err instanceof SecretKeyError) throw new MsrError(err.message);
          throw err;
        }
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

    /**
     * An MSR event's entries as a registration file (P11.2), so they go through the same
     * preview, member matching and import as a CSV the club exported from MSR.
     * @param {number} clubId
     * @param {string} msrEventId
     * @returns {Promise<{ csv: string, entries: number, notComing: number }>}
     */
    async fetchEntries(clubId, msrEventId) {
      const login = loginOf(clubId);
      const [assignments, attendees] = await Promise.all([
        client.assignments(login, msrEventId),
        client.attendees(login, msrEventId),
      ]);
      const { entries, notComing } = toMsrEntries(assignments, attendees);
      // Read back by RM's own parser, never opened in a spreadsheet, so no formula escaping
      // (it would put an apostrophe in front of a class such as "-X").
      const csv = Papa.unparse(
        [
          ENTRY_COLUMNS.map(([, header]) => header),
          ...entries.map((e) => ENTRY_COLUMNS.map(([field]) => e[field])),
        ],
        { newline: '\r\n' },
      );
      return { csv, entries: entries.length, notComing };
    },

    /**
     * The organization's members as a member import file (P11.3), so they go through the same
     * preview, matching (MSR ID first) and import as a CSV.
     * @param {number} clubId
     * @returns {Promise<{ csv: string, members: number }>}
     */
    async fetchMembers(clubId) {
      const members = toMsrMembers(await client.members(loginOf(clubId)));
      const csv = Papa.unparse(
        [
          MEMBER_COLUMNS.map(([, header]) => header),
          ...members.map((m) => MEMBER_COLUMNS.map(([field]) => m[field])),
        ],
        { newline: '\r\n' },
      );
      return { csv, members: members.length };
    },
  };
}

/** @typedef {ReturnType<typeof createMsrIntegration>} MsrIntegration */
