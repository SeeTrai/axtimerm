// SPDX-License-Identifier: AGPL-3.0-only

// Links under way between a club and live.axti.me (phase-10 P10.7a, migration 012): a pairing RM
// started, or a connect code someone typed in, and the RM 2.3 cloud key a pairing sends along
// (P10.7c). See conversion/sync-protocol.md "Linking an install".

/**
 * @typedef {'waiting' | 'review' | 'expired' | 'cancelled' | 'refused'} LinkStatus
 *
 * @typedef {object} SyncLink
 * @property {number} clubId
 * @property {'pairing' | 'code'} kind
 * @property {string} code The pairing code RM shows, or the connect code someone typed.
 * @property {string | null} pollSecret Pairing only; never leaves RM's server.
 * @property {string | null} url Pairing only: the page on live that approves it.
 * @property {string | null} installId Pairing only: the computer that started it.
 * @property {LinkStatus} status
 * @property {string | null} message What went wrong, in words for the person.
 * @property {boolean} offline The last try couldn't reach live.
 * @property {number} intervalMs
 * @property {number} nextAt When to ask live next.
 * @property {number | null} expiresAt
 * @property {number} startedAt
 */

const COLUMNS = `club_id, kind, code, poll_secret, url, install_id, status, message, offline,
  interval_ms, next_at, expires_at, started_at`;

/** @param {Record<string, unknown> | undefined} row @returns {SyncLink | null} */
const toLink = (row) =>
  row
    ? {
        clubId: Number(row.club_id),
        kind: /** @type {'pairing' | 'code'} */ (row.kind),
        code: String(row.code),
        pollSecret: row.poll_secret === null ? null : String(row.poll_secret),
        url: row.url === null ? null : String(row.url),
        installId: row.install_id === null ? null : String(row.install_id),
        status: /** @type {LinkStatus} */ (row.status),
        message: row.message === null ? null : String(row.message),
        offline: row.offline === 1,
        intervalMs: Number(row.interval_ms),
        nextAt: Number(row.next_at),
        expiresAt: row.expires_at === null ? null : Number(row.expires_at),
        startedAt: Number(row.started_at),
      }
    : null;

/** @param {import('../sqlite.js').Db} db */
export function syncLinksRepo(db) {
  return {
    /** @param {number} clubId */
    get: (clubId) =>
      toLink(db.prepare(`SELECT ${COLUMNS} FROM sync_links WHERE club_id = ?`).get(clubId)),

    /** Links live should be asked about now. @param {number} now @returns {SyncLink[]} */
    due(now) {
      return db
        .prepare(
          `SELECT ${COLUMNS} FROM sync_links
           WHERE status IN ('waiting', 'review') AND next_at <= ? ORDER BY next_at, club_id`,
        )
        .all(now)
        .map((row) => /** @type {SyncLink} */ (toLink(row)));
    },

    /** When the next waiting link is due, or null. @returns {number | null} */
    nextDue() {
      const row = db
        .prepare(`SELECT min(next_at) AS at FROM sync_links WHERE status IN ('waiting', 'review')`)
        .get();
      return row?.at === null || row?.at === undefined ? null : Number(row.at);
    },

    /**
     * Starts a link for a club, replacing any other.
     * @param {Omit<SyncLink, 'status' | 'message' | 'offline'>} link
     */
    put(link) {
      db.prepare(
        `INSERT OR REPLACE INTO sync_links (${COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, 'waiting', NULL, 0, ?, ?, ?, ?)`,
      ).run(
        link.clubId,
        link.kind,
        link.code,
        link.pollSecret,
        link.url,
        link.installId,
        link.intervalMs,
        link.nextAt,
        link.expiresAt,
        link.startedAt,
      );
    },

    /**
     * Records what live answered (or that it couldn't be reached).
     * @param {number} clubId
     * @param {{ status: LinkStatus, message?: string | null, offline?: boolean, intervalMs: number,
     *   nextAt: number, expiresAt?: number | null }} change `expiresAt` undefined keeps it.
     */
    update(clubId, change) {
      db.prepare(
        `UPDATE sync_links SET status = ?, message = ?, offline = ?, interval_ms = ?, next_at = ?,
           expires_at = CASE WHEN ? THEN ? ELSE expires_at END,
           poll_secret = CASE WHEN ? IN ('expired', 'cancelled', 'refused') THEN NULL
             ELSE poll_secret END
         WHERE club_id = ?`,
      ).run(
        change.status,
        change.message ?? null,
        change.offline ? 1 : 0,
        change.intervalMs,
        change.nextAt,
        change.expiresAt === undefined ? 0 : 1,
        change.expiresAt ?? null,
        change.status,
        clubId,
      );
    },

    /** The club's RM 2.3 cloud key from an import, or null. @param {number} clubId @returns {string | null} */
    rm2Key(clubId) {
      const row = db.prepare('SELECT cloud_key FROM sync_rm2_keys WHERE club_id = ?').get(clubId);
      return row ? String(row.cloud_key) : null;
    },

    /** @param {number} clubId @param {string} key */
    setRm2Key(clubId, key) {
      db.prepare(
        `INSERT INTO sync_rm2_keys (club_id, cloud_key, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (club_id) DO UPDATE SET cloud_key = excluded.cloud_key,
           updated_at = excluded.updated_at`,
      ).run(clubId, key, db.clock());
    },

    /**
     * Drops pairings another computer started (a database restored from its backup).
     * @param {string} installId This computer's.
     * @returns {number} How many went.
     */
    dropOtherInstalls(installId) {
      return Number(
        db
          .prepare(
            `DELETE FROM sync_links WHERE kind = 'pairing'
             AND (install_id IS NULL OR install_id <> ?)`,
          )
          .run(installId).changes,
      );
    },

    /** @param {number} clubId @returns {boolean} */
    remove: (clubId) =>
      Number(db.prepare('DELETE FROM sync_links WHERE club_id = ?').run(clubId).changes) > 0,
  };
}
