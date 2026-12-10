// SPDX-License-Identifier: AGPL-3.0-only

// Sends the sync outbox to the live server (phase-10 P10.3): every couple of seconds while there
// is something to send, gzip'd requests per club, and waits longer after each failure (2 s up
// to a minute) so a dead hotspot costs nothing. Nothing here can slow timing down: the requests
// run outside any transaction, and a failure only leaves the changes waiting for the next try.
// See conversion/sync-protocol.md.

import { gzipSync } from 'node:zlib';

/** @typedef {ReturnType<typeof import('./sync.js').createSync>} Sync */
/** @typedef {import('./sync.js').Batch} Batch */

/**
 * How the sender is doing, for the status line.
 * - `idle`: nothing has been tried yet, or there is nothing to send.
 * - `ok`: the last request went through.
 * - `offline`: the live server could not be reached (no internet, DNS, timeout).
 * - `error`: the server answered with an error (bad key, refused data, server trouble).
 * @typedef {{
 *   state: 'idle' | 'ok' | 'offline' | 'error',
 *   message: string | null,
 *   lastOkAt: number | null,
 *   nextTryAt: number | null,
 * }} SenderStatus
 */

/** Wait between sends while things go well. */
export const SEND_EVERY_MS = 2000;
/** First wait after a failure; it doubles up to `MAX_BACKOFF_MS`. */
export const FIRST_BACKOFF_MS = 2000;
export const MAX_BACKOFF_MS = 60_000;
/** The longest wait RM takes from a server's Retry-After. */
export const MAX_SERVER_WAIT_MS = 10 * 60_000;
/** A request that takes longer than this is given up (and tried again later). */
export const REQUEST_TIMEOUT_MS = 30_000;
/** Backups are bigger, and a club's hotspot can be slow. */
export const BACKUP_TIMEOUT_MS = 15 * 60_000;

/**
 * A backup kept on the live server (P10.6). `rm2` ones came from RM 2.3's old cloud.
 * @typedef {{ id: string, label: string, format: 'axtbak' | 'rm2', createdAt: string, size: number, sha256: string }} CloudBackup
 */

/**
 * @typedef {{ name: string, slug: string, url: string }} LiveClubInfo
 * @typedef {{ status: 'waiting' | 'review', interval?: number }
 *   | { status: 'linked', key: string, club: LiveClubInfo }
 *   | { status: 'expired' | 'cancelled' }} LinkPollReply
 * @typedef {{
 *   protocol: number,
 *   rmVersion: string,
 *   install: import('../install.js').Install,
 *   club?: { name: string, shortName: string },
 *   contact?: { name: string, email: string },
 *   rm2CloudKey?: string,
 * }} LinkStartBody
 */

/** @param {unknown} body @returns {RequestInit} */
const jsonPost = (body) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** The fewest single changes per request after the server said a request was too large. */
export const MIN_CHANGES = 50;

/** An answer from the live server that isn't a success. */
export class LiveError extends Error {
  /** @param {string} message @param {{ status?: number, offline?: boolean, retryAfterMs?: number | null }} info */
  constructor(message, { status = 0, offline = false, retryAfterMs = null }) {
    super(message);
    this.status = status;
    this.offline = offline;
    this.retryAfterMs = retryAfterMs;
  }
}

/** @param {number} status */
function messageFor(status) {
  if (status === 401) {
    return 'The live server did not accept the club key. Check it in the club settings.';
  }
  // The key is right, but the club isn't active on the live server (not verified yet, or
  // suspended): nothing to fix in RM.
  if (status === 403) {
    return 'The club is not active on live.axti.me yet. Its admin can check the club there.';
  }
  if (status === 400) return 'The live server refused the data. Updating AXti.me RM may help.';
  if (status === 404) return 'The live server has no such backup for this club.';
  if (status === 413) return 'The live server said that was too large.';
  if (status === 429) return 'The live server asked to slow down.';
  return `The live server had a problem (HTTP ${status}).`;
}

/** @param {string | null} header @param {number} now */
function retryAfterMs(header, now) {
  if (!header) return null;
  if (/^\d+$/.test(header.trim())) return Number(header) * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * Talks to the live server.
 * @param {object} deps
 * @param {string} deps.baseUrl e.g. `https://live.axti.me`
 * @param {typeof globalThis.fetch} [deps.fetch]
 * @param {() => number} [deps.clock]
 * @param {string} [deps.installId] Sent as `X-RM-Install` with the key, so live knows which of
 *   the club's computers is talking.
 */
export function liveClient({
  baseUrl,
  fetch: doFetch = globalThis.fetch,
  clock = Date.now,
  installId,
}) {
  const base = baseUrl.replace(/\/+$/, '');

  /**
   * @param {string} path
   * @param {string | null} key The club key (or a pairing's poll secret); null sends none.
   * @param {RequestInit} [init]
   * @param {{ timeoutMs?: number, raw?: boolean }} [options] `raw` returns the body's bytes.
   * @returns {Promise<any>}
   */
  async function call(path, key, init = {}, { timeoutMs = REQUEST_TIMEOUT_MS, raw = false } = {}) {
    /** @type {Response} */
    let res;
    try {
      res = await doFetch(`${base}${path}`, {
        ...init,
        headers: {
          ...(key === null ? {} : { authorization: `Bearer ${key}` }),
          ...(key !== null && installId ? { 'x-rm-install': installId } : {}),
          ...init.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new LiveError('The live server could not be reached.', { offline: true });
    }
    if (!res.ok) {
      // The error body is the server's to word; RM shows its own message.
      // Read the short error body to the end rather than cancelling it: cancelling tears down the
      // keep-alive connection while the pool may still hand it to the next request, which then
      // fails as "could not be reached" (seen on Windows CI, PR 113).
      await res.arrayBuffer().catch(() => {});
      throw new LiveError(messageFor(res.status), {
        status: res.status,
        retryAfterMs: retryAfterMs(res.headers.get('retry-after'), clock()),
      });
    }
    try {
      return raw ? new Uint8Array(await res.arrayBuffer()) : await res.json();
    } catch {
      // A body cut off halfway (the connection dropped) ends up here too.
      throw new LiveError('The answer from the live server was cut off or unreadable.', {
        status: res.status,
        offline: raw,
      });
    }
  }

  return {
    /** @param {Batch} batch */
    ingest: (batch) =>
      call('/api/v1/ingest', batch.key, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        body: gzipSync(JSON.stringify(batch.body)),
      }),

    /**
     * A season's standings, whole (live L14).
     * @param {string} key
     * @param {import('../domain/sync/standings.js').StandingsBody & { seq: number }} body
     * @returns {Promise<{ ok: boolean, applied: boolean, url?: string }>}
     */
    postStandings: (key, body) =>
      call('/api/v1/standings', key, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        body: gzipSync(JSON.stringify(body)),
      }),

    /**
     * Takes a season's standings off live.
     * @param {string} key
     * @param {number} year
     * @param {{ protocol: number, epoch: string, seq: number }} body
     * @returns {Promise<{ ok: boolean, applied: boolean }>}
     */
    deleteStandings: (key, year, body) =>
      call(`/api/v1/standings/${year}`, key, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),

    /**
     * Which club a key belongs to.
     * @param {string} key
     * @returns {Promise<{ protocol: number, club: { name: string, slug: string, url: string }, install?: { name: string } | null }>}
     *   `install` names this computer when it is on the club's list on live.
     */
    hello: (key) => call('/api/v1/hello', key),

    /**
     * The club's cloud backups (P10.6).
     * @param {string} key
     * @returns {Promise<{ items: CloudBackup[] }>}
     */
    listBackups: (key) => call('/api/v1/backups', key),

    /**
     * @param {string} key
     * @param {Uint8Array} bytes An `.axtbak` file.
     * @param {string} label
     * @returns {Promise<{ item: CloudBackup }>}
     */
    uploadBackup: (key, bytes, label) =>
      call(
        '/api/v1/backups',
        key,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/octet-stream',
            // Header values must be plain ASCII.
            'x-backup-label': encodeURIComponent(label),
            'x-backup-format': 'axtbak',
          },
          body: bytes,
        },
        { timeoutMs: BACKUP_TIMEOUT_MS },
      ),

    /** @param {string} key @param {string} id @returns {Promise<Uint8Array>} */
    downloadBackup: (key, id) =>
      call(
        `/api/v1/backups/${encodeURIComponent(id)}`,
        key,
        {},
        {
          timeoutMs: BACKUP_TIMEOUT_MS,
          raw: true,
        },
      ),

    /** @param {string} key @param {string} id */
    deleteBackup: (key, id) =>
      call(`/api/v1/backups/${encodeURIComponent(id)}`, key, { method: 'DELETE' }),

    /**
     * Starts a pairing (P10.7a).
     * @param {LinkStartBody} body
     * @returns {Promise<{ code: string, pollSecret: string, url: string, interval: number, expiresIn: number }>}
     */
    linkStart: (body) => call('/api/v1/link/start', null, jsonPost(body)),

    /**
     * Asks whether a pairing was approved.
     * @param {string} pollSecret
     * @returns {Promise<LinkPollReply>}
     */
    linkPoll: (pollSecret) => call('/api/v1/link/poll', pollSecret, { method: 'POST' }),

    /**
     * Trades a connect code for the club's key.
     * @param {{ protocol: number, rmVersion: string, code: string, install: import('../install.js').Install }} body
     * @returns {Promise<{ key: string, club: LiveClubInfo }>}
     */
    linkRedeem: (body) => call('/api/v1/link/redeem', null, jsonPost(body)),

    /**
     * Takes this computer off the club's list on live.
     * @param {string} key
     * @param {string} id This install's id.
     */
    unlinkInstall: (key, id) =>
      call('/api/v1/link/install', key, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ installId: id }),
      }),
  };
}

/**
 * @param {object} deps
 * @param {Sync} deps.sync
 * @param {ReturnType<typeof liveClient>} deps.client
 * @param {() => number} [deps.clock]
 * @param {import('../log.js').Logger} [deps.log]
 * @param {{ setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }} [deps.timers]
 */
export function createSyncSender({
  sync,
  client,
  clock = Date.now,
  log,
  timers = { setTimeout, clearTimeout },
}) {
  /** @type {SenderStatus} */
  let status = { state: 'idle', message: null, lastOkAt: null, nextTryAt: null };
  let backoffMs = 0;
  /** How long the server asked us to wait (429 Retry-After), for the next schedule only. */
  let serverWaitMs = 0;
  /** Single changes per request: halved each time the server says a request is too large. */
  let maxChanges = /** @type {number | undefined} */ (undefined);
  /** Paused for a restore while it was running: start again afterwards. */
  let resumeAfterPause = false;
  let running = false;
  /** @type {Promise<boolean> | null} */
  let busy = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;

  /**
   * Sends everything waiting, club by club. True when every request went through.
   * @returns {Promise<boolean>}
   */
  async function sendPass() {
    const batches = sync.takeBatches({ maxChanges });
    if (batches.length === 0) return true;
    /** @type {Pick<SenderStatus, 'state' | 'message'> | null} */
    let failure = null;
    /** Clubs the server refused this pass: their other requests wait for the next. */
    const refused = new Set();
    for (const batch of batches) {
      if (refused.has(batch.clubId)) continue;
      try {
        const reply = await client.ingest(batch);
        sync.ack(batch, reply ?? {});
        status = { ...status, lastOkAt: clock() };
      } catch (err) {
        const e = err instanceof LiveError ? err : null;
        const message = e?.message ?? 'Sending to the live server failed.';
        const offline = e?.offline ?? false;
        sync.failed(batch, message, { offline });
        failure = { state: offline ? 'offline' : 'error', message };
        if (e?.retryAfterMs) serverWaitMs = Math.max(serverWaitMs, e.retryAfterMs);
        // Too large: send fewer single changes at a time from now on. (A whole event goes in a
        // request of its own and can't be split; that one keeps failing with this message.)
        if (e?.status === 413 && !batch.full.length) {
          maxChanges = Math.max(MIN_CHANGES, Math.floor(batch.outboxIds.length / 2));
        }
        if (!e) log?.warn('Live sync failed', { err });
        // Offline means every club fails the same way: stop for now.
        if (offline) break;
        refused.add(batch.clubId);
      }
    }
    // One club's trouble shows even when another club's changes went through.
    status = { ...status, ...(failure ?? { state: 'ok', message: null }) };
    return failure === null;
  }

  /** One pass, never two at once. */
  function sendNow() {
    busy ??= sendPass().finally(() => {
      busy = null;
    });
    return busy;
  }

  /** @param {number} ms */
  function schedule(ms) {
    if (!running) return;
    if (timer) timers.clearTimeout(timer);
    status = { ...status, nextTryAt: clock() + ms };
    timer = timers.setTimeout(tick, ms);
    timer.unref?.();
  }

  async function tick() {
    timer = null;
    let ok = false;
    try {
      ok = await sendNow();
    } catch (err) {
      // A database problem, not the network; try again later like any failure.
      log?.error('Live sync failed', { err });
    }
    backoffMs = ok ? 0 : Math.min(MAX_BACKOFF_MS, Math.max(FIRST_BACKOFF_MS, backoffMs * 2));
    // A wait the server asked for counts even beyond our own longest wait.
    const wait = ok
      ? SEND_EVERY_MS
      : Math.max(backoffMs, Math.min(serverWaitMs, MAX_SERVER_WAIT_MS));
    serverWaitMs = 0;
    schedule(wait);
  }

  /** Starts sending in the background. */
  function start() {
    if (running) return;
    running = true;
    schedule(0);
  }

  /** Stops after the request under way, if any. */
  async function stop() {
    running = false;
    if (timer) timers.clearTimeout(timer);
    timer = null;
    await busy?.catch(() => {});
  }

  return {
    start,
    stop,

    /** Stops for a restore, finishing the request under way; `resume` starts it again. */
    async pause() {
      resumeAfterPause ||= running;
      await stop();
    },

    /** After a restore (done or rolled back): runs again if it ran before `pause`. */
    resume() {
      if (!resumeAfterPause) return;
      resumeAfterPause = false;
      start();
    },

    /** Try now, without waiting out a backoff (a person pressed Resync or saved a key). */
    kick() {
      backoffMs = 0;
      schedule(0);
    },

    sendNow,

    /** @returns {SenderStatus} */
    status: () => status,
  };
}
