// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from 'node:crypto';
import { sessionsRepo } from '../db/repos/sessions.js';

export const SESSION_COOKIE = 'axt_sid';
export const USER_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** `last_seen_at` is written at most this often per session, to keep writes low. */
export const TOUCH_INTERVAL_MS = 60 * 1000;

/**
 * @typedef {object} Session
 * @property {string} id Hash of the token, safe to log.
 * @property {number | null} userId
 * @property {number | null} workerPinId
 * @property {number | null} clubId
 * @property {number | null} eventId
 * @property {string} role
 * @property {number} expiresAt
 * @property {boolean} [renewed] Set by `load` when the expiry just slid forward.
 */

/**
 * The cookie holds a random token; the database holds only its SHA-256, so a copied database
 * (a backup handed to someone) can't be used to take over a session.
 * @param {string} token
 */
export function tokenToId(token) {
  return createHash('sha256').update(token).digest('base64url');
}

/**
 * Session handling on top of the sessions repo.
 * @param {import('../db/sqlite.js').Db} db
 */
export function sessionStore(db) {
  const repo = sessionsRepo(db);
  return {
    /**
     * Start a session. Returns the token for the cookie; it isn't stored anywhere.
     * @param {object} s
     * @param {number | null} s.userId
     * @param {string} s.role
     * @param {number | null} s.clubId
     * @param {number | null} [s.eventId]
     * @param {number | null} [s.workerPinId]
     * @param {number} [s.expiresAt] Fixed end (event worker sessions); default sliding 14 days.
     * @param {string | null} [s.userAgent]
     * @returns {{ token: string, session: Session }}
     */
    create({
      userId,
      role,
      clubId,
      eventId = null,
      workerPinId = null,
      expiresAt,
      userAgent = null,
    }) {
      const token = randomBytes(32).toString('base64url');
      const id = tokenToId(token);
      const end = expiresAt ?? db.clock() + USER_SESSION_TTL_MS;
      repo.insert({ id, userId, workerPinId, clubId, eventId, role, expiresAt: end, userAgent });
      return { token, session: { id, userId, workerPinId, clubId, eventId, role, expiresAt: end } };
    },

    /**
     * Look up a session by cookie token. Expired sessions are deleted and return null. User
     * sessions slide: each use (at most once a minute) pushes the expiry out 14 days again.
     * `touch: false` only checks (for socket broadcasts, which aren't the user doing anything and
     * so must not keep an idle session alive).
     * @param {string | null | undefined} token
     * @param {{ touch?: boolean }} [options]
     * @returns {Session | null}
     */
    load(token, { touch = true } = {}) {
      if (!token) return null;
      const row = repo.get(tokenToId(token));
      if (!row) return null;
      const now = db.clock();
      if (row.expiresAt <= now) {
        repo.remove(row.id);
        return null;
      }
      let { expiresAt } = row;
      let renewed = false;
      if (touch && now - row.lastSeenAt >= TOUCH_INTERVAL_MS) {
        // Worker sessions end with the event day; only user sessions slide.
        if (row.workerPinId == null) {
          expiresAt = now + USER_SESSION_TTL_MS;
          renewed = true;
        }
        repo.touch(row.id, now, expiresAt);
      }
      const { lastSeenAt: _seen, createdAt: _created, ...session } = row;
      return renewed ? { ...session, expiresAt, renewed } : { ...session, expiresAt };
    },

    /** @param {string} id Session id (not the token). */
    destroy(id) {
      repo.remove(id);
    },

    /** @param {number} userId @returns {number} */
    destroyForUser(userId) {
      return repo.removeForUser(userId);
    },

    /**
     * Log a user out everywhere except the given session (after a password change).
     * @param {number} userId
     * @param {string} keepId
     * @returns {number}
     */
    destroyOthersForUser(userId, keepId) {
      return repo.removeForUserExcept(userId, keepId);
    },

    /** @returns {number} Expired sessions removed. */
    purgeExpired() {
      return repo.removeExpired(db.clock());
    },
  };
}

/**
 * `Set-Cookie` value for a session. HttpOnly so scripts can't read it; SameSite=Lax against
 * cross-site posts; no Secure flag because the app is plain HTTP on a LAN (phase-01).
 * @param {string} token
 * @param {number} maxAgeMs
 */
export function sessionCookie(token, maxAgeMs) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

/** `Set-Cookie` value that removes the session cookie. */
export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/**
 * Per-session token for multipart uploads (sent back as `X-AXT-CSRF`). Derived from the session
 * id, which only the server knows, so nothing extra is stored.
 * @param {string} sessionId
 */
export function csrfTokenFor(sessionId) {
  return createHash('sha256').update(`csrf|${sessionId}`).digest('base64url');
}
