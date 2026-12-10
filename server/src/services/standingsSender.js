// SPDX-License-Identifier: AGPL-3.0-only

// Sends season standings to the live server (live L14; conversion/sync-protocol.md "Season
// standings"). Every half minute it works out the standings of each season that has a published
// event, for each club with a key, and sends a season whole when its body differs from the last
// one live took. The comparison is a hash of the key and the body (which carries the sync
// epoch), so a new key or a restore (which renews the epoch) sends every season again. A season
// that no longer has a published event is taken off live. Like the results sender, it runs
// outside any transaction and a failure only waits for the next try.

import { createHash } from 'node:crypto';
import { seasonsRepo } from '../db/repos/seasons.js';
import { settingsRepo } from '../db/repos/settings.js';
import { syncRepo } from '../db/repos/sync.js';
import { syncStandingsRepo } from '../db/repos/syncStandings.js';
import { standingsBody } from '../domain/sync/standings.js';
import { PROTOCOL } from '../domain/sync/wire.js';
import { VERSION } from '../version.js';
import { createPointsService } from './points.js';
import { LiveError } from './syncSender.js';

/** Standings change once a run finishes; a season page a little behind is fine. */
export const STANDINGS_EVERY_MS = 30_000;
/** First wait after a failure; it doubles up to `STANDINGS_MAX_BACKOFF_MS`. */
export const STANDINGS_FIRST_BACKOFF_MS = 30_000;
export const STANDINGS_MAX_BACKOFF_MS = 5 * 60_000;
/** The settings key of what live last took, per club and year. */
export const STANDINGS_SENT_KEY = 'sync.standings';
/** The settings key of the highest seq this install sent, so a restart never goes back. */
export const STANDINGS_SEQ_KEY = 'sync.standingsSeq';

/**
 * What live last took for a club's season: the hash of the key and body, and which key it went
 * with (so a removal never goes to another key).
 * @typedef {Record<string, { hash: string, keyTag: string }>} SentMap
 */

/**
 * One request to make.
 * @typedef {{ kind: 'post', clubId: number, key: string, year: number, hash: string,
 *   body: import('../domain/sync/standings.js').StandingsBody }
 *   | { kind: 'delete', clubId: number, key: string, year: number }} StandingsSend
 */

/** @param {string} text */
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** @param {string} key */
const keyTagOf = (key) => sha256(key).slice(0, 16);
/** @param {number} clubId @param {number} year */
const slot = (clubId, year) => `${clubId}:${year}`;

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {{ epoch: () => string }} deps.sync The results sync, for the epoch.
 * @param {Pick<ReturnType<typeof import('./syncSender.js').liveClient>, 'postStandings' | 'deleteStandings'>} deps.client
 * @param {() => number} [deps.clock]
 * @param {import('../log.js').Logger} [deps.log]
 * @param {{ setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }} [deps.timers]
 */
export function createStandingsSender({
  db,
  sync,
  client,
  clock = Date.now,
  log,
  timers = { setTimeout, clearTimeout },
}) {
  const repo = syncStandingsRepo(db);
  const keys = syncRepo(db);
  const settings = settingsRepo(db);
  const seasons = seasonsRepo(db);
  const points = createPointsService({ db });

  /** @type {{ state: 'idle' | 'ok' | 'offline' | 'error', message: string | null, lastOkAt: number | null }} */
  let status = { state: 'idle', message: null, lastOkAt: null };
  let backoffMs = 0;
  let running = false;
  let resumeAfterPause = false;
  /** @type {Promise<boolean> | null} */
  let busy = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;

  /** @returns {SentMap} */
  const sentMap = () => /** @type {SentMap} */ (settings.get(STANDINGS_SENT_KEY, {}));
  /** @param {(map: SentMap) => void} change */
  function updateSent(change) {
    db.transaction(() => {
      const map = sentMap();
      change(map);
      settings.set(STANDINGS_SENT_KEY, map);
    });
  }

  /** What to send now: changed seasons, then removals. @returns {StandingsSend[]} */
  function takeSends() {
    const epoch = sync.epoch();
    const clubKeys = new Map(keys.keyedClubs().map((c) => [c.clubId, c.key]));
    const sent = sentMap();
    /** @type {StandingsSend[]} */
    const sends = [];
    /** Club seasons that belong on live. */
    const wanted = new Set();
    for (const { seasonId, clubId, year } of repo.publishedSeasons()) {
      const key = clubKeys.get(clubId);
      const season = seasons.getById(seasonId);
      const standings = points.standings(seasonId);
      if (!key || !season || !standings) continue;
      wanted.add(slot(clubId, year));
      const extra = repo.seasonEvents(seasonId);
      const events = points.events(seasonId).map((e) => ({
        ...e,
        eventNumber: extra.get(e.id)?.eventNumber ?? 0,
        liveId: extra.get(e.id)?.liveId ?? null,
      }));
      const body = standingsBody({ rmVersion: VERSION, epoch, season, events, standings });
      const hash = sha256(JSON.stringify([key, body]));
      if (sent[slot(clubId, year)]?.hash === hash) continue;
      sends.push({ kind: 'post', clubId, key, year, hash, body });
    }
    /** @type {string[]} */
    const forget = [];
    for (const [name, entry] of Object.entries(sent)) {
      if (wanted.has(name)) continue;
      const [clubId, year] = name.split(':').map(Number);
      const key = clubKeys.get(clubId);
      if (key && keyTagOf(key) === entry.keyTag) {
        sends.push({ kind: 'delete', clubId, key, year });
      } else {
        // The club has no key now, or another one: the removal can't go with the old key.
        forget.push(name);
      }
    }
    if (forget.length > 0) {
      updateSent((map) => {
        for (const name of forget) delete map[name];
      });
    }
    return sends;
  }

  /**
   * A seq higher than any this install sent, even if the clock steps back across a restart
   * (live would take a lower one as stale). Saved before the request goes.
   */
  function nextSeq() {
    const last = Number(settings.get(STANDINGS_SEQ_KEY, 0)) || 0;
    const seq = Math.max(clock(), last + 1);
    settings.set(STANDINGS_SEQ_KEY, seq);
    return seq;
  }

  /** @param {StandingsSend} send */
  function accepted(send) {
    const name = slot(send.clubId, send.year);
    updateSent((map) => {
      if (send.kind === 'post') map[name] = { hash: send.hash, keyTag: keyTagOf(send.key) };
      else delete map[name];
    });
  }

  /**
   * Sends every changed season. True when every request went through (a refused body counts:
   * sending it again would only be refused again).
   * @returns {Promise<boolean>}
   */
  async function sendPass() {
    const sends = takeSends();
    /** @type {{ state: 'offline' | 'error', message: string } | null} */
    let failure = null;
    /** Clubs whose key the server refused this pass. */
    const refusedClubs = new Set();
    for (const send of sends) {
      if (refusedClubs.has(send.clubId)) continue;
      try {
        if (send.kind === 'post') {
          await client.postStandings(send.key, { ...send.body, seq: nextSeq() });
        } else {
          await client.deleteStandings(send.key, send.year, {
            protocol: PROTOCOL,
            epoch: sync.epoch(),
            seq: nextSeq(),
          });
        }
        // `applied: false` means live holds a newer send (another of the club's computers):
        // nothing to send again either way.
        accepted(send);
        status = { ...status, lastOkAt: clock() };
      } catch (err) {
        const e = err instanceof LiveError ? err : null;
        if (e && (e.status === 400 || e.status === 413)) {
          // RM built a body live can't take: say so, and don't send that body again. A change
          // to the season makes a new body, which is tried.
          log?.warn('Live refused season standings', {
            clubId: send.clubId,
            year: send.year,
            status: e.status,
          });
          accepted(send);
          continue;
        }
        const message = e?.message ?? 'Sending season standings to the live server failed.';
        // Nothing on screen shows this sender yet, so the log is where a failure shows. Once per
        // run of the same failure, not every 30 s while offline.
        if (status.message !== message) {
          log?.warn('Live standings sync failed', {
            clubId: send.clubId,
            year: send.year,
            status: e?.status ?? null,
            message,
            ...(e ? {} : { err }),
          });
        }
        failure = { state: e?.offline ? 'offline' : 'error', message };
        if (e?.offline) break;
        refusedClubs.add(send.clubId);
      }
    }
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
    timer = timers.setTimeout(tick, ms);
    timer.unref?.();
  }

  async function tick() {
    timer = null;
    let ok = false;
    try {
      ok = await sendNow();
    } catch (err) {
      log?.error('Live standings sync failed', { err });
    }
    backoffMs = ok
      ? 0
      : Math.min(STANDINGS_MAX_BACKOFF_MS, Math.max(STANDINGS_FIRST_BACKOFF_MS, backoffMs * 2));
    schedule(ok ? STANDINGS_EVERY_MS : backoffMs);
  }

  function start() {
    if (running) return;
    running = true;
    schedule(0);
  }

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
    /** After a restore: runs again if it ran before `pause`. */
    resume() {
      if (!resumeAfterPause) return;
      resumeAfterPause = false;
      start();
    },
    /** Try now (a key was saved, an event published). */
    kick() {
      backoffMs = 0;
      schedule(0);
    },
    takeSends,
    sendNow,
    status: () => status,
  };
}
