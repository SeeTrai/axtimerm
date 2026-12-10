// SPDX-License-Identifier: AGPL-3.0-only

// Linking a club to live.axti.me without copying its key (phase-10 P10.7a; the pairing plan and
// conversion/sync-protocol.md "Linking an install").
//
// A. Pairing: RM's server asks live for a pairing code, the person approves it on live (in a
//    browser tab or on a phone by QR code), and RM's server polls in the background until the
//    key arrives. The poll secret never leaves RM's server; closing the browser tab changes
//    nothing.
// B. Connect code: someone types a code made on live into RM; RM trades it for the key as soon as
//    it can reach live, now or the next time it has internet.
//
// Either way the key lands where a pasted one does (`sync.setClubKey`), and the sender is kicked.
// Nothing here talks to live until someone presses a button: an RM that never links stays
// fully offline.

import { auditRepo } from '../db/repos/audit.js';
import { syncLinksRepo } from '../db/repos/syncLinks.js';
import { PROTOCOL } from '../domain/sync/wire.js';
import { VERSION } from '../version.js';
import { LiveError } from './syncSender.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

/** Live's poll interval when it names none. */
export const DEFAULT_POLL_MS = 5 * SECOND;
/** While a new club waits for live's site admin (live answers `review`). */
export const REVIEW_POLL_MS = 10 * MINUTE;
/** How long a pairing waiting for review lasts on live. */
export const REVIEW_MS = 7 * DAY;
/** How often a saved connect code is tried while live can't be reached. */
export const CODE_RETRY_MS = MINUTE;
/** The longest wait between tries after live had trouble (when live names no wait itself). */
export const MAX_WAIT_MS = 10 * MINUTE;
/** The longest `Retry-After` RM honours. */
export const MAX_SERVER_WAIT_MS = DAY;
/**
 * After this long RM stops asking about a pairing on its own: live keeps one at most 30 minutes,
 * or 7 days once approved for a club under review (and RM may have been offline to see that).
 */
export const GIVE_UP_MS = REVIEW_MS + DAY;

/** Who the audit log names for what the background poller does. */
const SYSTEM = 'system';

/**
 * A link as the club settings card shows it. The poll secret is never in it.
 * @typedef {object} LinkView
 * @property {'pairing' | 'code'} kind
 * @property {string} code
 * @property {string | null} url The page on live that approves a pairing.
 * @property {import('../db/repos/syncLinks.js').LinkStatus} status
 * @property {string | null} message
 * @property {boolean} offline
 * @property {number | null} expiresAt
 * @property {number} startedAt
 */

/** Could not start a link; the message is for the person. */
export class LiveLinkError extends Error {
  name = 'LiveLinkError';
  /** @param {string} message @param {{ offline?: boolean, status?: number }} [info] */
  constructor(message, { offline = false, status = 0 } = {}) {
    super(message);
    this.offline = offline;
    this.status = status;
  }
}

const OFFLINE = 'RM can’t reach live.axti.me right now. It keeps trying while this page is closed.';

/**
 * Connect codes as people type them: live forgives case, spaces and dashes, so RM only tidies.
 * @param {string} code
 */
export function tidyCode(code) {
  return code.toUpperCase().replace(/[\s-]+/g, '');
}

/** @param {unknown} err */
const liveErrorOf = (err) => (err instanceof LiveError ? err : null);

/**
 * How long to wait before asking again: what live asked for (`Retry-After`, up to a day), else
 * RM's own wait, at most 10 minutes.
 * @param {LiveError | null} e
 * @param {number} fallback
 */
const waitFor = (e, fallback) =>
  e?.retryAfterMs ? Math.min(e.retryAfterMs, MAX_SERVER_WAIT_MS) : Math.min(fallback, MAX_WAIT_MS);

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('./sync.js').createSync>} deps.sync
 * @param {{ kick(): void }} deps.sender
 * @param {ReturnType<typeof import('./syncSender.js').liveClient>} deps.client
 * @param {import('../install.js').Install} deps.install
 * @param {() => number} [deps.clock]
 * @param {import('../log.js').Logger} [deps.log]
 * @param {{ setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }} [deps.timers]
 */
export function createLiveLink({
  db,
  sync,
  sender,
  client,
  install,
  clock = Date.now,
  log,
  timers = { setTimeout, clearTimeout },
}) {
  const links = syncLinksRepo(db);
  const audit = auditRepo(db);
  let running = false;
  let resumeAfterPause = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {Promise<void> | null} */
  let busy = null;
  /**
   * A count per club, raised by every start, cancel, code and disconnect: an answer from live
   * that arrives after another of those is dropped rather than undoing it.
   * @type {Map<number, number>}
   */
  const generations = new Map();
  /** @param {number} clubId */
  const bump = (clubId) => {
    const next = (generations.get(clubId) ?? 0) + 1;
    generations.set(clubId, next);
    return next;
  };

  /** @param {import('../db/repos/syncLinks.js').SyncLink | null} link @returns {LinkView | null} */
  const viewOf = (link) =>
    link && {
      kind: link.kind,
      code: link.code,
      url: link.url,
      status: link.status,
      message: link.message,
      offline: link.offline,
      expiresAt: link.expiresAt,
      startedAt: link.startedAt,
    };

  /**
   * The link is still the one we asked about (nobody cancelled or restarted it meanwhile).
   * @param {import('../db/repos/syncLinks.js').SyncLink} link
   */
  function stillSame(link) {
    const now = links.get(link.clubId);
    return now !== null && now.code === link.code && now.startedAt === link.startedAt;
  }

  /**
   * Saves the key that arrived and ends the link.
   * @param {number} clubId
   * @param {{ key: string, club: { name: string, url: string } }} got
   * @param {{ how: 'pairing' | 'code', actor: string }} info
   */
  function linked(clubId, got, { how, actor }) {
    // One transaction: if saving the key fails, the link stays and is tried again.
    db.transaction(() => {
      links.remove(clubId);
      sync.setClubKey(clubId, got.key, { name: got.club.name, url: got.club.url });
      audit.record({
        actor,
        clubId,
        action: 'sync.key.linked',
        detail: { how, liveClub: got.club.name },
      });
    });
    sender.kick();
    log?.info('Linked to live.axti.me', { clubId, how });
  }

  /**
   * Asks live about one pairing.
   * @param {import('../db/repos/syncLinks.js').SyncLink} link
   */
  async function pollPairing(link) {
    // Live decides when a pairing ends (an Admin may have approved it for a week's review while
    // RM was offline); RM only stops asking once no pairing could still be alive.
    const now = clock();
    if (now - link.startedAt >= GIVE_UP_MS) {
      links.update(link.clubId, {
        status: 'expired',
        message: 'The pairing code ran out. Start again.',
        intervalMs: link.intervalMs,
        nextAt: now,
      });
      return;
    }
    /** @type {import('./syncSender.js').LinkPollReply} */
    let reply;
    try {
      reply = await client.linkPoll(/** @type {string} */ (link.pollSecret));
    } catch (err) {
      if (!stillSame(link)) return;
      const e = liveErrorOf(err);
      if (e?.status === 401) {
        links.update(link.clubId, {
          status: 'expired',
          message: 'live.axti.me no longer knows this pairing. Start again.',
          intervalMs: link.intervalMs,
          nextAt: clock(),
        });
        return;
      }
      const fallback = e?.offline ? link.intervalMs : Math.max(link.intervalMs, 30 * SECOND);
      links.update(link.clubId, {
        status: link.status,
        message: e?.offline
          ? OFFLINE
          : e?.status === 429
            ? link.message
            : (e?.message ?? 'Asking live.axti.me failed.'),
        offline: e?.offline ?? false,
        intervalMs: link.intervalMs,
        nextAt: clock() + waitFor(e, fallback),
      });
      if (!e) log?.warn('Pairing poll failed', { err });
      return;
    }
    if (!stillSame(link)) return;
    const at = clock();
    if (reply.status === 'linked') {
      linked(link.clubId, reply, { how: 'pairing', actor: SYSTEM });
      return;
    }
    if (reply.status === 'waiting' || reply.status === 'review') {
      const review = reply.status === 'review';
      const intervalMs = reply.interval
        ? reply.interval * SECOND
        : review
          ? REVIEW_POLL_MS
          : DEFAULT_POLL_MS;
      links.update(link.clubId, {
        status: reply.status,
        message: null,
        intervalMs,
        nextAt: at + intervalMs,
        // Live keeps a pairing for a club under review for a week.
        expiresAt: review && link.status !== 'review' ? at + REVIEW_MS : undefined,
      });
      return;
    }
    links.update(link.clubId, {
      status: reply.status === 'cancelled' ? 'cancelled' : 'expired',
      message:
        reply.status === 'cancelled'
          ? 'The pairing was turned down on live.axti.me.'
          : 'The pairing code ran out. Start again.',
      intervalMs: link.intervalMs,
      nextAt: at,
    });
  }

  /**
   * Tries a saved connect code.
   * @param {import('../db/repos/syncLinks.js').SyncLink} link
   * @param {string} actor
   */
  async function redeem(link, actor) {
    /** @type {{ key: string, club: { name: string, slug: string, url: string } }} */
    let got;
    try {
      got = await client.linkRedeem({
        protocol: PROTOCOL,
        rmVersion: VERSION,
        code: link.code,
        install,
      });
    } catch (err) {
      if (!stillSame(link)) return;
      const e = liveErrorOf(err);
      const refused = {
        404: 'live.axti.me doesn’t know that connect code, or it was already used. Make a new one on the club’s admin page there.',
        410: 'That connect code ran out. Make a new one on the club’s admin page on live.axti.me.',
        403: 'The club isn’t active on live.axti.me yet. Its admin can check the club there, then make a new code.',
        400: 'live.axti.me refused the code. Check it and type it again.',
      }[e?.status ?? 0];
      if (refused) {
        links.update(link.clubId, {
          status: 'refused',
          message: refused,
          intervalMs: link.intervalMs,
          nextAt: clock(),
        });
        return;
      }
      links.update(link.clubId, {
        status: 'waiting',
        message: e?.offline
          ? 'RM can’t reach live.axti.me right now. It uses the code as soon as it can.'
          : (e?.message ?? 'Using the code failed. RM tries again in a minute.'),
        offline: e?.offline ?? false,
        intervalMs: link.intervalMs,
        nextAt: clock() + waitFor(e, CODE_RETRY_MS),
      });
      if (!e) log?.warn('Connect code failed', { err });
      return;
    }
    if (!stillSame(link)) return;
    linked(link.clubId, got, { how: 'code', actor });
  }

  /** Asks live about every link that is due. */
  async function pass() {
    for (const link of links.due(clock())) {
      if (link.kind === 'pairing' && link.installId !== install.id) {
        links.dropOtherInstalls(install.id);
        continue;
      }
      try {
        if (link.kind === 'pairing') await pollPairing(link);
        else await redeem(link, SYSTEM);
      } catch (err) {
        // A database problem: try that link again later.
        log?.error('Live link failed', { err });
        if (stillSame(link)) {
          links.update(link.clubId, {
            status: link.status,
            message: link.message,
            intervalMs: link.intervalMs,
            nextAt: clock() + MINUTE,
          });
        }
      }
    }
  }

  /** One pass, never two at once. */
  function passNow() {
    busy ??= pass().finally(() => {
      busy = null;
    });
    return busy;
  }

  function schedule() {
    if (!running) return;
    if (timer) timers.clearTimeout(timer);
    timer = null;
    const next = links.nextDue();
    if (next === null) return;
    timer = timers.setTimeout(tick, Math.max(0, next - clock()));
    timer.unref?.();
  }

  async function tick() {
    timer = null;
    try {
      await passNow();
    } catch (err) {
      log?.error('Live link failed', { err });
    }
    schedule();
  }

  /** Starts polling in the background (only while a link is under way). */
  function start() {
    if (running) return;
    running = true;
    // Pairings in a database restored from another computer belong to that computer.
    links.dropOtherInstalls(install.id);
    schedule();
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
    /** Stops for a restore; `resume` starts again. */
    async pause() {
      resumeAfterPause ||= running;
      await stop();
    },
    resume() {
      if (!resumeAfterPause) return;
      resumeAfterPause = false;
      start();
    },
    /** One pass now (tests, and after a change). */
    passNow,

    /** @param {number} clubId @returns {LinkView | null} */
    view(clubId) {
      const link = links.get(clubId);
      // Another computer's pairing (a restored backup) is not this one's to show or poll.
      if (link?.kind === 'pairing' && link.installId !== install.id) {
        links.dropOtherInstalls(install.id);
        return null;
      }
      return viewOf(link);
    },

    /**
     * Starts a pairing: asks live for a code, then polls in the background.
     * @param {number} clubId
     * @param {{ club: { name: string, shortName: string }, contact?: { name: string, email: string } }} prefill
     *   Fills in live's forms once the person gets there.
     * @returns {Promise<LinkView>}
     */
    async startPairing(clubId, { club, contact }) {
      const rm2Key = links.rm2Key(clubId);
      const generation = bump(clubId);
      /** @type {Awaited<ReturnType<typeof client.linkStart>>} */
      let started;
      try {
        started = await client.linkStart({
          protocol: PROTOCOL,
          rmVersion: VERSION,
          install,
          club,
          ...(contact ? { contact } : {}),
          // From an RM 2.3 import: approving the pairing also claims the club's old backups.
          ...(rm2Key ? { rm2CloudKey: rm2Key } : {}),
        });
      } catch (err) {
        const e = liveErrorOf(err);
        if (!e) throw err;
        throw new LiveLinkError(
          e.offline
            ? 'RM can’t reach live.axti.me. Connect this computer to the internet, or make a connect code on live.axti.me and type it in here.'
            : e.status === 429
              ? 'live.axti.me asked to slow down. Try again in a few minutes.'
              : e.message,
          { offline: e.offline, status: e.status },
        );
      }
      // Cancelled, or started again, while live was answering: this pairing is not wanted.
      if (generations.get(clubId) !== generation) {
        throw new LiveLinkError('That pairing was cancelled while it started.');
      }
      const now = clock();
      const intervalMs = Math.max(SECOND, (started.interval || 5) * SECOND);
      links.put({
        clubId,
        kind: 'pairing',
        code: started.code,
        pollSecret: started.pollSecret,
        url: started.url,
        installId: install.id,
        intervalMs,
        nextAt: now + intervalMs,
        expiresAt: now + started.expiresIn * SECOND,
        startedAt: now,
      });
      schedule();
      return /** @type {LinkView} */ (viewOf(links.get(clubId)));
    },

    /**
     * Saves a connect code from live and tries it at once; if live can't be reached, it is
     * tried again until it can.
     * @param {number} clubId
     * @param {string} code
     * @param {string} actor Who typed it, for the audit log.
     * @returns {Promise<{ linked: boolean, link: LinkView | null }>}
     */
    async saveCode(clubId, code, actor) {
      bump(clubId);
      const now = clock();
      links.put({
        clubId,
        kind: 'code',
        code: tidyCode(code),
        pollSecret: null,
        url: null,
        installId: null,
        intervalMs: CODE_RETRY_MS,
        nextAt: now + CODE_RETRY_MS,
        expiresAt: null,
        startedAt: now,
      });
      const link = /** @type {import('../db/repos/syncLinks.js').SyncLink} */ (links.get(clubId));
      await redeem(link, actor);
      schedule();
      const left = viewOf(links.get(clubId));
      return { linked: left === null && sync.clubKey(clubId) !== null, link: left };
    },

    /** Forgets a link under way (the pairing on live just runs out). @param {number} clubId */
    cancel(clubId) {
      bump(clubId);
      const removed = links.remove(clubId);
      schedule();
      return removed;
    },

    /**
     * Forgets the club's key here and takes this computer off the club's list on live. The key
     * keeps working on the club's other computers. If live can't be reached, the key is still
     * forgotten here.
     * @param {number} clubId
     * @returns {Promise<{ toldLive: boolean }>}
     */
    async disconnect(clubId) {
      bump(clubId);
      links.remove(clubId);
      const key = sync.clubKey(clubId);
      let toldLive = false;
      if (key) {
        try {
          await client.unlinkInstall(key, install.id);
          toldLive = true;
        } catch (err) {
          // A key live no longer takes is no longer on its list either.
          toldLive = liveErrorOf(err)?.status === 401;
        }
      }
      links.remove(clubId);
      sync.setClubKey(clubId, null);
      schedule();
      return { toldLive };
    },
  };
}
