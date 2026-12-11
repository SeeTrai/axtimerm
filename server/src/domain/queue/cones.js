// SPDX-License-Identifier: AGPL-3.0-only

// Cone counts (phase-04b P4B.1; rm `conesAdvanced`, `conesBasic`). Works on queued and finished
// runs: a cone counter often calls cones before the finish time arrives.

import { isPenalty } from './finish.js';
import { coneTotal, refuse, withRun } from './state.js';

/** @typedef {import('./state.js').EventState} EventState */
/** @typedef {import('./state.js').ConeHit} ConeHit */
/** @typedef {import('./state.js').QueueRun} QueueRun */
/** @typedef {import('./state.js').Refusal} Refusal */
/** @typedef {import('../scoring/types.js').Penalty} Penalty */

/** @param {unknown} n */
const isCount = (n) => Number.isInteger(n) && /** @type {number} */ (n) >= 0;

/**
 * Advanced mode: the count at one station replaces what that station said before (0 removes it).
 * @param {readonly ConeHit[]} hits
 * @param {number} station
 * @param {number} cones
 */
function setStation(hits, station, cones) {
  const others = hits.filter((h) => h.station !== station);
  const next = cones === 0 ? others : [...others, { station, cones }];
  return next.sort((a, b) => a.station - b.station);
}

/**
 * Basic mode: +1 / −1 on the car. Adds go on station 0 (no station given); removals come off
 * station 0 first, then the highest station, and the total never goes below 0.
 * @param {readonly ConeHit[]} hits
 * @param {number} delta
 */
function addCones(hits, delta) {
  const counts = new Map(hits.map((h) => [h.station, h.cones]));
  if (delta > 0) counts.set(0, (counts.get(0) ?? 0) + delta);
  let left = -delta;
  const order = [...counts.keys()].sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : b - a));
  for (const station of order) {
    if (left <= 0) break;
    const take = Math.min(left, counts.get(station) ?? 0);
    counts.set(station, (counts.get(station) ?? 0) - take);
    left -= take;
  }
  return [...counts]
    .filter(([, cones]) => cones > 0)
    .map(([station, cones]) => ({ station, cones }))
    .sort((a, b) => a.station - b.station);
}

/**
 * Sets cones on a run: `{ station, cones, penalty? }` from an advanced cone counter, or
 * `{ delta }` from a basic one. `{ penalty }` alone marks a DNF or off course without touching the
 * cones, so it can't undo a cone another counter added at the same moment (the AXti.me app).
 * @param {EventState} state
 * @param {{ runId: number, station: number, cones: number, penalty?: Penalty } | { runId: number, delta: number } | { runId: number, penalty: Penalty }} args
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function setCones(state, args) {
  const run = state.runs.find((r) => r.id === args.runId);
  if (!run) return refuse('not_found', 'That run no longer exists.');
  /** @type {ConeHit[]} */
  let hits;
  /** @type {Penalty} */
  let penalty = run.penalty;
  if ('delta' in args) {
    if (!Number.isInteger(args.delta) || args.delta === 0) {
      return refuse('validation', 'Cone change must be a whole number other than 0.');
    }
    hits = addCones(run.coneHits, args.delta);
  } else if (!('station' in args)) {
    if (!isPenalty(args.penalty))
      return refuse('validation', 'Penalty must be empty, dnf, off or rerun.');
    hits = [...run.coneHits];
    penalty = args.penalty;
  } else {
    if (!isCount(args.station)) return refuse('validation', 'Station must be a whole number.');
    if (!isCount(args.cones))
      return refuse('validation', 'Cones must be a whole number, 0 or more.');
    if (args.penalty !== undefined && !isPenalty(args.penalty)) {
      return refuse('validation', 'Penalty must be empty, dnf, off or rerun.');
    }
    hits = setStation(run.coneHits, args.station, args.cones);
    penalty = args.penalty ?? run.penalty;
  }
  /** @type {QueueRun} */
  const changed = { ...run, coneHits: hits, cones: coneTotal(hits), penalty };
  return {
    ok: true,
    state: { participants: state.participants, runs: withRun(state.runs, changed) },
  };
}
