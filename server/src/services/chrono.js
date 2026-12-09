// SPDX-License-Identifier: AGPL-3.0-only

// On-course state per event (phase-04b P4B.2). Every start, finish and reset is stored in
// `timer_events`, and the state is the fold of those since the last clear (domain/queue/chrono.js),
// so a restart mid-event rebuilds exactly what was on course.

import { timerEventsRepo } from '../db/repos/timerEvents.js';
import { applyTimerEvent, chronoFrom } from '../domain/queue/chrono.js';

/** @typedef {import('../domain/queue/chrono.js').ChronoState} ChronoState */
/** @typedef {import('../db/repos/timerEvents.js').TimerEvent} TimerEvent */

/**
 * @param {{ db: import('../db/sqlite.js').Db }} deps
 */
export function createChrono({ db }) {
  const timerEvents = timerEventsRepo(db);
  /** @type {Map<number, ChronoState>} */
  const states = new Map();

  return {
    /**
     * The event's on-course state, rebuilt from the database the first time it is asked for.
     * @param {number} eventId
     * @returns {ChronoState}
     */
    get(eventId) {
      let state = states.get(eventId);
      if (!state) {
        state = chronoFrom(timerEvents.sinceLastClear(eventId));
        states.set(eventId, state);
      }
      return state;
    },

    /**
     * Stores a timer event and applies it. Call inside the caller's transaction, so the stored
     * event and the state can't disagree; `forget` undoes the in-memory part if it rolls back.
     * @param {Omit<TimerEvent, 'id' | 'rawMs' | 'stamp' | 'runId' | 'startId'> & Partial<Pick<TimerEvent, 'rawMs' | 'stamp' | 'runId' | 'startId'>>} event
     * @returns {number} The timer event's id.
     */
    record(event) {
      const before = this.get(event.eventId);
      const id = timerEvents.record(event);
      states.set(event.eventId, applyTimerEvent(before, { ...event, id }));
      return id;
    },

    /**
     * The runs that left the course (Time Keeper "Left course"), so reset finish skips them.
     * @param {number} eventId
     * @returns {number[]}
     */
    leftCourseRunIds(eventId) {
      return timerEvents.leftCourseRunIds(eventId);
    },

    /** Drops the cached state so the next `get` rebuilds it (after a rolled-back transaction). */
    /** @param {number} eventId */
    forget(eventId) {
      states.delete(eventId);
    },

    /** Drops every event's cached state (after a backup was restored). */
    forgetAll() {
      states.clear();
    },
  };
}
