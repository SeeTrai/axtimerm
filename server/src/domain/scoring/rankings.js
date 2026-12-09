// SPDX-License-Identifier: AGPL-3.0-only

// Overall, PAX and class rankings with points (phase-04a P4A.3). Each function returns new
// participant objects, in the order given, with its ranking fields added.
//
// Ties: drivers with the same best time are separated by their next-best counted times (2nd,
// then 3rd, …), as in SCCA Solo rules; a driver with another time beats one without. Only drivers
// whose counted times are all equal share a place (1, 2, 2, 4) and its points. rm gave tied drivers
// consecutive places in whatever order its sort left them (rm-findings.md §2).

/** @typedef {import('./types.js').RankInput} RankInput */
/** @typedef {import('./types.js').SeasonRules} SeasonRules */

/**
 * Orders two lists of times, fastest first: negative when `a` is ahead.
 * @param {readonly number[]} a
 * @param {readonly number[]} b
 */
function compareTimes(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === undefined) return 1;
    if (b[i] === undefined) return -1;
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Car numbers in number order when both are numbers ("4" before "30"), else as text.
 * @param {string} a
 * @param {string} b
 */
const compareCarNumbers = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/**
 * Places for the drivers with a time, fastest first.
 * @template {RankInput} P
 * @param {readonly P[]} drivers
 * @param {(p: P) => readonly number[]} timesOf Fastest first; empty means no time.
 * @returns {{ driver: P, rank: number, diffMs: number, diffPrevMs: number }[]}
 */
function placings(drivers, timesOf) {
  const timed = drivers
    .filter((p) => timesOf(p).length > 0)
    .sort(
      (a, b) =>
        compareTimes(timesOf(a), timesOf(b)) ||
        compareCarNumbers(a.carNumber, b.carNumber) ||
        String(a.id).localeCompare(String(b.id)),
    );
  /** @type {{ driver: P, rank: number, diffMs: number, diffPrevMs: number }[]} */
  const out = [];
  timed.forEach((driver, i) => {
    const best = timesOf(driver)[0];
    const prev = i > 0 ? out[i - 1] : null;
    const tied = prev !== null && compareTimes(timesOf(prev.driver), timesOf(driver)) === 0;
    out.push({
      driver,
      rank: tied && prev ? prev.rank : i + 1,
      diffMs: best - timesOf(timed[0])[0],
      diffPrevMs: prev ? best - timesOf(prev.driver)[0] : 0,
    });
  });
  return out;
}

/**
 * Points for a place from a points table, or the minimum past its end, × 1000.
 * @param {readonly number[]} table
 * @param {number} minimum
 * @param {number} rank
 */
export const tablePointsE3 = (table, minimum, rank) =>
  Math.round((table[rank - 1] ?? minimum) * 1000);

/**
 * Overall ranking on best total time, every driver included (FUN too).
 * @template {RankInput} P
 * @param {readonly P[]} participants
 * @returns {(P & { rankOverall: number, diffOverallMs: number, diffPrevOverallMs: number })[]}
 */
export function rankOverall(participants) {
  const byDriver = new Map(placings(participants, (p) => p.timesMs).map((x) => [x.driver, x]));
  return participants.map((p) => {
    const x = byDriver.get(p);
    return {
      ...p,
      rankOverall: x?.rank ?? 0,
      diffOverallMs: x?.diffMs ?? 0,
      diffPrevOverallMs: x?.diffPrevMs ?? 0,
    };
  });
}

/**
 * PAX ranking on best PAX time, without FUN drivers, with PAX points.
 * @template {RankInput} P
 * @param {readonly P[]} participants
 * @param {SeasonRules} season
 * @returns {(P & { rankPax: number, diffPaxMs: number, diffPrevPaxMs: number, paxPointsE3: number })[]}
 */
export function rankPax(participants, season) {
  const ranked = placings(
    participants.filter((p) => !p.isFun),
    (p) => p.paxTimesMs,
  );
  const byDriver = new Map(ranked.map((x) => [x.driver, x]));
  return participants.map((p) => {
    const x = byDriver.get(p);
    return {
      ...p,
      rankPax: x?.rank ?? 0,
      diffPaxMs: x?.diffMs ?? 0,
      diffPrevPaxMs: x?.diffPrevMs ?? 0,
      paxPointsE3: x ? tablePointsE3(season.paxPoints, season.minPaxPoints, x.rank) : 0,
    };
  });
}

/**
 * The group a driver is ranked in for class results: their PAX class when the class has one,
 * else the class name without `:` (as rm, which used `:` in names like `ST:L`).
 * @param {{ className: string, paxClass: string }} p
 */
export const classGroupOf = (p) => p.paxClass || p.className.replaceAll(':', '');

/**
 * Class ranking within each class group, with class points. A group ranks on PAX time when it is
 * a PAX class, else on total time.
 * @template {RankInput} P
 * @param {readonly P[]} participants
 * @param {SeasonRules} season
 * @returns {(P & { rankClass: number, diffClassMs: number, diffPrevClassMs: number, classPointsE3: number })[]}
 */
export function rankClass(participants, season) {
  /** @type {Map<string, P[]>} */
  const groups = new Map();
  for (const p of participants) {
    const key = classGroupOf(p);
    const members = groups.get(key);
    if (members) members.push(p);
    else groups.set(key, [p]);
  }
  /** @type {Map<P, { rank: number, diffMs: number, diffPrevMs: number, pointsE3: number }>} */
  const byDriver = new Map();
  for (const members of groups.values()) {
    const usePax = members.some((p) => p.paxClass !== '');
    const ranked = placings(members, (p) => (usePax ? p.paxTimesMs : p.timesMs));
    /** @param {P} p */
    const bestOf = (p) => (usePax ? p.bestPaxMs : p.bestMs);
    for (const x of ranked) {
      const classBest = bestOf(ranked[0].driver);
      const time = bestOf(x.driver);
      const pointsE3 =
        season.classMethod === 'besttimediffpct'
          ? // class best ÷ time × 1000, kept to 3 decimals and truncated as rm did. A time of 0
            // (a 1 ms run truncates to 0 PAX ms) can only be the class best: full points.
            time === 0
            ? 1_000_000
            : Math.floor((classBest * 1_000_000) / time)
          : tablePointsE3(season.classPoints, season.minClassPoints, x.rank);
      byDriver.set(x.driver, {
        rank: x.rank,
        diffMs: x.diffMs,
        diffPrevMs: x.diffPrevMs,
        pointsE3,
      });
    }
  }
  return participants.map((p) => {
    const x = byDriver.get(p);
    return {
      ...p,
      rankClass: x?.rank ?? 0,
      diffClassMs: x?.diffMs ?? 0,
      diffPrevClassMs: x?.diffPrevMs ?? 0,
      classPointsE3: x?.pointsE3 ?? 0,
    };
  });
}
