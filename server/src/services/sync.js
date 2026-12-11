// SPDX-License-Identifier: AGPL-3.0-only

// Live results sync, the RM side (phase-10 P10.1). Migration 010's triggers note each change to a
// published event in the outbox, in the same transaction as the change. This service publishes
// and pauses events, turns the waiting changes into requests for the live server (per club, since
// a key belongs to one club) and, once the server has taken a request, removes what it
// covered. The sender (P10.3) does the HTTP. See conversion/sync-protocol.md.

import { randomUUID } from 'node:crypto';
import { eventStatsRepo } from '../db/repos/eventStats.js';
import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { runsRepo } from '../db/repos/runs.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { settingsRepo } from '../db/repos/settings.js';
import { syncRepo } from '../db/repos/sync.js';
import { eventData, PROTOCOL, participantData, runData } from '../domain/sync/wire.js';
import { VERSION } from '../version.js';
import { createCombiner } from './combined.js';

/** @typedef {import('../db/repos/sync.js').ChangeKind} ChangeKind */

/**
 * @typedef {object} Change
 * @property {number} id
 * @property {ChangeKind} kind
 * @property {number} rowId
 * @property {boolean} deleted
 * @property {unknown} data Null when deleted.
 */

/**
 * @typedef {object} EventChanges
 * @property {string} liveId
 * @property {boolean} full The whole event: the server drops rows that aren't in it.
 * @property {Change[]} changes
 */

/**
 * One request for the live server, and what to clear once it has been taken.
 * @typedef {object} Batch
 * @property {number} clubId
 * @property {string} key The club key.
 * @property {{ protocol: number, rmVersion: string, epoch: string, events: EventChanges[] }} body
 * @property {number[]} outboxIds Changes sent one by one.
 * @property {{ eventId: number, liveId: string, changeId: number, fullGen: number }[]} full
 *   Events sent whole, and which ask for a whole send each answers.
 * @property {Map<string, number>} eventIds liveId → local event id (absent for removed events).
 */

/**
 * What the live server answers for each event in a batch.
 * @typedef {{ liveId: string, url?: string | null, resync?: boolean }} EventReply
 */

/** Changes per request, besides whole events (which go in one piece). */
export const MAX_CHANGES = 2000;

/** The settings key of this install's sync epoch: renewed by each restore. */
export const EPOCH_KEY = 'sync.epoch';

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {() => number} [deps.clock]
 * @param {() => string} [deps.newId] Makes live ids (tests pass a counter).
 * @param {() => string} [deps.newEpoch] Makes sync epochs.
 */
export function createSync({ db, clock = Date.now, newId = randomUUID, newEpoch = randomUUID }) {
  const sync = syncRepo(db);
  const events = eventsRepo(db);
  const seasons = seasonsRepo(db);
  const runGroups = runGroupsRepo(db);
  const participants = participantsRepo(db);
  const runs = runsRepo(db);
  const stats = eventStatsRepo(db);
  const settings = settingsRepo(db);
  const multiDay = multiDayRepo(db);
  const combiner = createCombiner({ db });

  /** This install's epoch, made on first use. @returns {string} */
  function currentEpoch() {
    const epoch = settings.get(EPOCH_KEY, null);
    if (typeof epoch === 'string') return epoch;
    const made = newEpoch();
    settings.set(EPOCH_KEY, made);
    return made;
  }

  /** @param {import('../db/repos/events.js').Event} event */
  function eventPayload(event) {
    const group = event.multiDayId === null ? null : multiDay.getById(event.multiDayId);
    return eventData(event, {
      seasonName: String(seasons.getById(event.seasonId)?.year ?? ''),
      runGroups: runGroups.list(event.id),
      multiDay: group && {
        name: group.name,
        dayNumber: event.dayNumber,
        pointsFrom: group.pointsFrom,
        missingDay: group.missingDay,
        days: group.days.map((d) => {
          const state = sync.state(d.eventId);
          return { liveId: state?.enabled ? state.liveId : null, date: d.date, name: d.name };
        }),
      },
    });
  }

  /**
   * Each entry's combined results and day bests, on day 2 or later of a multi-day event; null
   * otherwise (phase-14 P14.7).
   * @param {number} eventId
   * @returns {Map<number, import('../domain/sync/wire.js').WireCombinedInput> | null}
   */
  function combinedOf(eventId) {
    const event = events.getById(eventId);
    if (!event || event.multiDayId === null || event.dayNumber < 2) return null;
    const stored = participants.combinedByEvent(eventId);
    const bests = combiner.dayBests(event);
    return new Map([...stored].map(([id, c]) => [id, { ...c, ...bests.get(id) }]));
  }

  /**
   * Reads an event's rows lazily, once per batch.
   * @param {number} eventId
   */
  function eventReader(eventId) {
    /** @type {Map<number, object> | null} */
    let drivers = null;
    /** @type {Map<number, object> | null} */
    let runRows = null;
    return {
      event: () => {
        const event = events.getById(eventId);
        return event ? eventPayload(event) : null;
      },
      participant(/** @type {number} */ id) {
        if (!drivers) {
          const results = participants.resultsByEvent(eventId);
          const combined = combinedOf(eventId);
          drivers = new Map(
            participants
              .listByEvent(eventId)
              .map((p) => [
                p.id,
                participantData(p, results.get(p.id), combined && (combined.get(p.id) ?? {})),
              ]),
          );
        }
        return drivers.get(id) ?? null;
      },
      run(/** @type {number} */ id) {
        if (!runRows) runRows = new Map(runs.listByEvent(eventId).map((r) => [r.id, runData(r)]));
        return runRows.get(id) ?? null;
      },
      stats: () => stats.get(eventId),
    };
  }

  /**
   * The whole event, every row carrying the same fresh change id.
   * @param {number} eventId
   * @param {number} changeId
   * @returns {Change[]}
   */
  function fullChanges(eventId, changeId) {
    const event = events.getById(eventId);
    if (!event) return [];
    const results = participants.resultsByEvent(eventId);
    const combined = combinedOf(eventId);
    /** @type {Change[]} */
    const changes = [
      { id: changeId, kind: 'event', rowId: 0, deleted: false, data: eventPayload(event) },
    ];
    for (const p of participants.listByEvent(eventId)) {
      const data = participantData(p, results.get(p.id), combined && (combined.get(p.id) ?? {}));
      changes.push({ id: changeId, kind: 'participant', rowId: p.id, deleted: false, data });
    }
    for (const r of runs.listByEvent(eventId)) {
      changes.push({ id: changeId, kind: 'run', rowId: r.id, deleted: false, data: runData(r) });
    }
    const s = stats.get(eventId);
    if (s) changes.push({ id: changeId, kind: 'stats', rowId: 0, deleted: false, data: s });
    return changes;
  }

  return {
    /**
     * Publishes an event to the live server (or turns a paused one back on). The first time it
     * gets its live id. The whole event goes with the next send.
     * @param {number} eventId
     * @returns {import('../db/repos/sync.js').SyncState | null} Null when there is no such event.
     */
    publish(eventId) {
      return db.transaction(() => {
        const event = events.getById(eventId);
        if (!event) return null;
        const liveId = sync.state(eventId)?.liveId ?? newId();
        sync.publish({ eventId, clubId: event.clubId, liveId });
        return sync.state(eventId);
      });
    },

    /** Stops sending an event's changes. It stays on the live server. @param {number} eventId */
    pause(eventId) {
      db.transaction(() => sync.pause(eventId));
    },

    /**
     * The event as a whole send would carry it, by `kind:rowId` (what the live server should
     * show once it is up to date).
     * @param {number} eventId
     * @returns {Record<string, unknown>}
     */
    snapshot(eventId) {
      return Object.fromEntries(
        fullChanges(eventId, 0).map((c) => [`${c.kind}:${c.rowId}`, c.data]),
      );
    },

    /** This install's sync epoch (made on first use); a restore renews it. */
    epoch: currentEpoch,

    /** Sends an event whole next time (the Resync button). @param {number} eventId */
    resync(eventId) {
      sync.needFull(eventId);
    },

    /**
     * After a restore: change ids may have gone back, so every published event goes whole.
     */
    afterRestore() {
      db.transaction(() => {
        // The restored outbox may hand out change ids the server has already seen. A new epoch
        // tells it to take the next whole sends as the truth and drop deltas from before.
        settings.set(EPOCH_KEY, newEpoch());
        sync.needFull();
      });
    },

    /**
     * The requests to send now, per club that has a key: each event that goes whole in a request
     * of its own (so one big event can't push a request past the server's size limit), then one
     * request with that club's waiting changes. Each club's changes are read on their own, so a
     * club whose key the server refuses can't hold up the others. Changes of clubs without a key
     * wait; those of clubs that no longer exist are dropped.
     * @param {{ maxChanges?: number }} [options]
     * @returns {Batch[]}
     */
    takeBatches({ maxChanges = MAX_CHANGES } = {}) {
      return db.transaction(() => {
        sync.dropOrphans();
        const epoch = currentEpoch();
        /** @param {number} clubId @param {string} key @returns {Batch} */
        const newBatch = (clubId, key) => ({
          clubId,
          key,
          body: { protocol: PROTOCOL, rmVersion: VERSION, epoch, events: [] },
          outboxIds: [],
          full: [],
          eventIds: new Map(),
        });
        /** @type {Batch[]} */
        const batches = [];
        const states = sync.states();

        for (const { clubId, key } of sync.keyedClubs()) {
          // Whole events first; their waiting changes are covered by them.
          /** @type {Set<string>} */
          const sentWhole = new Set();
          for (const state of states) {
            if (state.clubId !== clubId || !state.enabled || !state.needsFull) continue;
            const changeId = sync.nextChangeId();
            const changes = fullChanges(state.eventId, changeId);
            // The server refuses a whole send without its `event` row (and the whole request with
            // it). The event is gone; its removal goes as a single change instead.
            if (changes.length === 0) continue;
            const batch = newBatch(clubId, key);
            batch.body.events.push({ liveId: state.liveId, full: true, changes });
            batch.full.push({
              eventId: state.eventId,
              liveId: state.liveId,
              changeId,
              fullGen: state.fullGen,
            });
            batch.eventIds.set(state.liveId, state.eventId);
            sentWhole.add(state.liveId);
            batches.push(batch);
          }

          const batch = newBatch(clubId, key);
          /** @type {Map<string, EventChanges>} */
          const byLiveId = new Map();
          /** @type {Map<number, ReturnType<typeof eventReader>>} */
          const readers = new Map();
          for (const row of sync.pending({ limit: maxChanges, clubId })) {
            if (sentWhole.has(row.liveId)) continue;
            let reader = readers.get(row.eventId);
            if (!reader) {
              reader = eventReader(row.eventId);
              readers.set(row.eventId, reader);
            }
            /** @type {unknown} */
            let data = null;
            if (!row.deleted) {
              if (row.kind === 'event') data = reader.event();
              else if (row.kind === 'participant') data = reader.participant(row.rowId);
              else if (row.kind === 'run') data = reader.run(row.rowId);
              else data = reader.stats();
            }
            let entry = byLiveId.get(row.liveId);
            if (!entry) {
              entry = { liveId: row.liveId, full: false, changes: [] };
              byLiveId.set(row.liveId, entry);
              batch.body.events.push(entry);
              // A removed event has no state any more; its id may already belong to a new event.
              if (sync.state(row.eventId)?.liveId === row.liveId) {
                batch.eventIds.set(row.liveId, row.eventId);
              }
            }
            // A row that is gone is sent as removed, whatever the note said.
            entry.changes.push({
              id: row.id,
              kind: row.kind,
              rowId: row.rowId,
              deleted: data === null,
              data,
            });
            batch.outboxIds.push(row.id);
          }
          if (batch.body.events.length > 0) batches.push(batch);
        }
        return batches;
      });
    },

    /**
     * The live server took a batch: clear what it covered and note what it said.
     * @param {Batch} batch
     * @param {{ events?: EventReply[] }} reply
     */
    ack(batch, reply) {
      const at = clock();
      db.transaction(() => {
        sync.removeSent(batch.outboxIds);
        for (const f of batch.full) sync.removeCoveredBy(f.liveId, f.changeId);
        const fullGens = new Map(batch.full.map((f) => [f.liveId, f.fullGen]));
        const replies = new Map((reply.events ?? []).map((e) => [e.liveId, e]));
        for (const liveId of batch.eventIds.keys()) {
          const r = replies.get(liveId);
          sync.recordSend(liveId, { at, url: r?.url ?? null, fullGen: fullGens.get(liveId) });
          // By live id: the local event id may belong to another event by now.
          const state = sync.stateByLiveId(liveId);
          if (r?.resync && state) sync.needFull(state.eventId);
        }
      });
    },

    /**
     * A send failed: note why on each event in it. The changes stay and go again.
     * @param {Batch} batch
     * @param {string} error
     * @param {{ offline?: boolean }} [options] `offline`: the server could not be reached at all.
     */
    failed(batch, error, { offline = false } = {}) {
      const at = clock();
      db.transaction(() => {
        for (const liveId of batch.eventIds.keys()) {
          sync.recordSend(liveId, { at, error, offline });
        }
      });
    },

    /** @param {number} eventId */
    state: (eventId) => sync.state(eventId),
    pendingCounts: () => sync.pendingCounts(),
    /** @param {number} clubId */
    clubKey: (clubId) => sync.clubKey(clubId),
    /** @param {number} clubId */
    liveClub: (clubId) => sync.liveClub(clubId),
    /** @param {number} clubId @param {import('../db/repos/sync.js').LiveClub} liveClub */
    setLiveClub: (clubId, liveClub) => sync.setLiveClub(clubId, liveClub),
    /**
     * @param {number} clubId
     * @param {string | null} key
     * @param {import('../db/repos/sync.js').LiveClub | null} [liveClub] Which club on live it is.
     */
    setClubKey(clubId, key, liveClub = null) {
      db.transaction(() => {
        sync.setClubKey(clubId, key, liveClub);
        // A new key may be another club on the live server: send its events whole.
        if (key) for (const s of sync.states()) if (s.clubId === clubId) sync.needFull(s.eventId);
      });
    },
  };
}
