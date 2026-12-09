// SPDX-License-Identifier: AGPL-3.0-only

// The Cone Counter screen's logic (phase-04b P4B.6): which cars get a box, in what order, and
// what each station already has. Pure, so it is tested without a browser.

/**
 * @typedef {{ station: number, cones: number }} ConeHit Station 0 = not given ("??").
 * @typedef {object} ConeRun A queued or finished run, as the `queue` and `runs` streams send it.
 * @property {number} id
 * @property {number} participantId
 * @property {number} runNumber
 * @property {'Q' | 'F'} status
 * @property {number} rawMs
 * @property {number} cones
 * @property {ConeHit[]} [coneHits]
 * @property {'' | 'dnf' | 'off' | 'rerun'} penalty
 * @property {number | null} [finishedAt] Epoch ms; the queue has none.
 */

/** How many finished runs stay on screen above the queue, like rm's cone counter. */
export const KEEP_FINISHED = 3;

/** The most cones one station can call on one run (rm's pad went 0–7). */
export const MAX_STATION_CONES = 7;

/**
 * The stations a cone call can name: 0 for "??" (not given) and course stations 1–12. The club's
 * worker stations name the same "Course #1"–"Course #12" posts (P3.7).
 */
export const STATIONS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

/** @param {number} station */
export const stationLabel = (station) => (station === 0 ? '??' : `#${station}`);

/**
 * The cars to show, in run order: the last few cars to finish, and the queue. Run order is the
 * order cars pass a station, and a car keeps its place when it moves from the queue to finished,
 * so the boxes don't jump while a counter is looking at them. "Last to finish" goes by finish time,
 * so a car the Time Keeper finished out of turn still gets its box for a late cone call.
 * @template {ConeRun} T
 * @param {readonly T[]} finished Finished runs, any order.
 * @param {readonly T[]} queued Queued runs, any order.
 * @param {number} [keep]
 * @returns {T[]}
 */
export function coneBoxes(finished, queued, keep = KEEP_FINISHED) {
  const byRun = (/** @type {T} */ a, /** @type {T} */ b) => a.runNumber - b.runNumber;
  const byFinish = (/** @type {T} */ a, /** @type {T} */ b) =>
    (a.finishedAt ?? 0) - (b.finishedAt ?? 0) || byRun(a, b);
  const queuedIds = new Set(queued.map((r) => r.id));
  const lastFinished = finished
    .filter((r) => !queuedIds.has(r.id))
    .sort(byFinish)
    .slice(-keep);
  return [...lastFinished, ...queued].sort(byRun);
}

/**
 * Cones a run already has at one station (to start the picker from).
 * @param {readonly ConeHit[] | undefined} hits
 * @param {number} station
 */
export const stationCones = (hits, station) =>
  (hits ?? []).find((h) => h.station === station)?.cones ?? 0;

/**
 * "#3: 1 · #7: 2" for a box; empty when the run has no cones.
 * @param {readonly ConeHit[] | undefined} hits
 */
export const hitsText = (hits) =>
  (hits ?? [])
    .filter((h) => h.cones > 0)
    .map((h) => `${stationLabel(h.station)}: ${h.cones}`)
    .join(' · ');

/** @typedef {'done' | 'course' | 'next' | 'queued'} BoxState */

/**
 * Where each car is (UI redesign, step 3): finished, on course, next to start or waiting. Cars on
 * course are the first ones in the queue (the Time Keeper finishes them in that order), so the
 * chrono stream's on-course count is enough; a manual-timing event has no starts, and then the
 * first queued car is simply next.
 * @param {readonly { id: number, status: 'Q' | 'F' }[]} boxes
 * @param {readonly { id: number }[]} queue Queued runs in queue order.
 * @param {number} onCourseCount
 * @returns {Map<number, BoxState>}
 */
export function boxStates(boxes, queue, onCourseCount) {
  /** @type {Map<number, BoxState>} */
  const byQueue = new Map();
  queue.forEach((r, i) => {
    byQueue.set(r.id, i < onCourseCount ? 'course' : i === onCourseCount ? 'next' : 'queued');
  });
  return new Map(
    boxes.map((r) => [r.id, r.status === 'F' ? 'done' : (byQueue.get(r.id) ?? 'queued')]),
  );
}
