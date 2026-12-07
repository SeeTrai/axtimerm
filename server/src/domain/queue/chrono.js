// SPDX-License-Identifier: GPL-3.0-only

// Cars on course (phase-04b "On-course state"): a fold over the timer events since the last
// clear, so the same code tracks the live state and rebuilds it after a restart. Starts queue up
// in order (first started, first finished); a finish takes the oldest start; reset start drops
// the newest; reset finish puts the last finished car's start back at the front.

/**
 * @typedef {{ at: number, stamp: string | null }} Start
 * @typedef {{ onCourse: Start[], finished: Start[] }} ChronoState
 * `finished` keeps the starts of the last few finished cars, newest last, for reset finish.
 * @typedef {{ kind: string, at: number, stamp?: string | null }} TimerEventLike
 */

/** How many finished starts reset finish can bring back. */
export const RESET_DEPTH = 10;

/** @returns {ChronoState} */
export const emptyChrono = () => ({ onCourse: [], finished: [] });

/**
 * @param {ChronoState} state
 * @param {TimerEventLike} event
 * @returns {ChronoState}
 */
export function applyTimerEvent(state, event) {
  switch (event.kind) {
    case 'start':
      return {
        ...state,
        onCourse: [...state.onCourse, { at: event.at, stamp: event.stamp ?? null }],
      };
    case 'reset_start':
      return { ...state, onCourse: state.onCourse.slice(0, -1) };
    case 'finish': {
      const [first, ...rest] = state.onCourse;
      if (!first) return state;
      return { onCourse: rest, finished: [...state.finished, first].slice(-RESET_DEPTH) };
    }
    case 'reset_finish': {
      const last = state.finished.at(-1);
      if (!last) return state;
      return { onCourse: [last, ...state.onCourse], finished: state.finished.slice(0, -1) };
    }
    case 'clear':
      return emptyChrono();
    default:
      return state;
  }
}

/** @param {readonly TimerEventLike[]} events */
export const chronoFrom = (events) => events.reduce(applyTimerEvent, emptyChrono());
