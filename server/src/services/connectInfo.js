// SPDX-License-Identifier: AGPL-3.0-only

// What a device learns the moment it connects to RM (iOS plan, chunk A2): which RM this is, what
// it can do, and the live event with whether its results go to live.axti.me. The AXti.me app
// uses it to hide features an older RM doesn't have, and to decide whether a followed car's
// notifications come from live.axti.me or straight from RM's own streams. Public: everything in
// it is on the event home page or the public results anyway.

import { syncStatusOf } from '../api/sync.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';

/**
 * What this RM offers to apps. Add a name when an app-visible feature lands; never rename or
 * remove one while apps may still look for it.
 */
export const CAPABILITIES = Object.freeze([
  'worker-pin-login',
  'streams:queue',
  'streams:runs',
  'streams:results',
  'cones',
  'queue',
  'tech',
  'live-status',
  'entry-codes',
]);

/**
 * The live sync status as a phone may see it: the status word and, once published, the
 * event's live.axti.me page. Never the error text, which can name the club's setup.
 * @typedef {object} PublicLiveSync
 * @property {'off' | 'paused' | 'no_key' | 'up_to_date' | 'waiting' | 'offline' | 'error'} status
 * @property {string | null} liveUrl
 */

/**
 * @typedef {object} ConnectEvent
 * @property {number} id
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {{ id: number, name: string, shortName: string } | null} club
 * @property {number} sessions
 * @property {number} currentSession
 * @property {{ id: number, name: string, color: string } | null} currentRunGroup
 * @property {PublicLiveSync} liveSync
 */

/**
 * @typedef {object} ConnectInfo
 * @property {'axtime-rm'} app
 * @property {string} version
 * @property {string} api The API's base path.
 * @property {readonly string[]} capabilities
 * @property {ConnectEvent | null} liveEvent
 */

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {string} deps.version
 * @param {ReturnType<typeof import('./sync.js').createSync>} [deps.sync]
 * @param {boolean} [deps.liveEnabled] False when live.axti.me is turned off on this computer.
 * @returns {() => ConnectInfo}
 */
export function createConnectInfo({ db, version, sync, liveEnabled = true }) {
  const events = eventsRepo(db);
  const clubs = clubsRepo(db);
  const runGroups = runGroupsRepo(db);

  /** @param {number} eventId @param {number} clubId @returns {PublicLiveSync} */
  function liveSyncOf(eventId, clubId) {
    if (!sync || !liveEnabled) return { status: 'off', liveUrl: null };
    const { status, liveUrl, published } = syncStatusOf({
      state: sync.state(eventId),
      pending: sync.pendingCounts().get(eventId) ?? 0,
      hasKey: sync.clubKey(clubId) !== null,
    });
    return {
      status: /** @type {PublicLiveSync['status']} */ (status),
      liveUrl: published ? liveUrl : null,
    };
  }

  return () => {
    const live = events.getLive();
    let liveEvent = null;
    if (live) {
      const club = clubs.getById(live.clubId);
      const group =
        live.currentRunGroupId === null
          ? undefined
          : runGroups.list(live.id).find((g) => g.id === live.currentRunGroupId);
      liveEvent = {
        id: live.id,
        name: live.name,
        date: live.date,
        club: club ? { id: club.id, name: club.name, shortName: club.shortName } : null,
        sessions: live.sessions,
        currentSession: live.currentSession,
        currentRunGroup: group ? { id: group.id, name: group.name, color: group.color } : null,
        liveSync: liveSyncOf(live.id, live.clubId),
      };
    }
    return {
      app: 'axtime-rm',
      version,
      api: '/api/v1',
      capabilities: CAPABILITIES,
      liveEvent,
    };
  };
}
