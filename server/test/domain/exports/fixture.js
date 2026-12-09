// SPDX-License-Identifier: AGPL-3.0-only

// A small scored event for the export tests: made-up drivers, results as the scoring would have
// cached them (checked by hand: SS on raw time, STR+SM as PAX class "X", one FUN driver, one
// driver with only a DNF, one placeholder that never ran).

/** @param {number} id @param {object} more */
export const entry = (id, more = {}) => ({
  id,
  firstName: `First${id}`,
  lastName: `Last${id}`,
  carNumber: String(id),
  carYear: null,
  carMake: '',
  carModel: '',
  carColor: '',
  className: 'SS',
  paxClass: '',
  isFun: false,
  isRookie: false,
  isPlaceholder: false,
  bestMs: 0,
  bestPaxMs: 0,
  totalRuns: 0,
  rankOverall: 0,
  diffOverallMs: 0,
  diffPrevOverallMs: 0,
  rankPax: 0,
  diffPaxMs: 0,
  diffPrevPaxMs: 0,
  rankClass: 0,
  diffClassMs: 0,
  diffPrevClassMs: 0,
  ...more,
});

let runId = 0;
/** @param {number} participantId @param {object} more */
export const run = (participantId, more = {}) => {
  runId += 1;
  return {
    id: runId,
    participantId,
    runNumber: runId,
    driverRunNumber: 1,
    session: 1,
    status: /** @type {'F'} */ ('F'),
    rawMs: 45_000,
    cones: 0,
    penalty: /** @type {import('../../../src/domain/scoring/types.js').Penalty} */ (''),
    totalMs: 45_000,
    paxMs: 36_000,
    splits: /** @type {number[]} */ ([]),
    coneHits: /** @type {{ station: number, cones: number }[]} */ ([]),
    ...more,
  };
};

export const entries = [
  entry(11, {
    firstName: 'Avery',
    lastName: 'Stone, Jr.',
    carYear: 2019,
    carMake: 'Mazda',
    carModel: 'MX-5',
    carColor: 'Red',
    isRookie: true,
    bestMs: 46_000,
    bestPaxMs: 37_950,
    totalRuns: 2,
    rankOverall: 2,
    diffOverallMs: 1_000,
    diffPrevOverallMs: 1_000,
    rankPax: 2,
    diffPaxMs: 1_450,
    diffPrevPaxMs: 1_450,
    rankClass: 1,
  }),
  entry(22, {
    firstName: 'Blake',
    lastName: 'Rivera',
    bestMs: 0,
    totalRuns: 1,
  }),
  entry(33, {
    firstName: 'Casey',
    lastName: 'Nguyen',
    className: 'STR',
    paxClass: 'X',
    bestMs: 45_000,
    bestPaxMs: 36_500,
    totalRuns: 2,
    rankOverall: 1,
    rankPax: 1,
    rankClass: 1,
  }),
  entry(44, {
    firstName: '=Drew',
    lastName: 'Patel',
    className: 'FUN',
    isFun: true,
    bestMs: 48_000,
    bestPaxMs: 48_000,
    totalRuns: 1,
    rankOverall: 3,
    diffOverallMs: 3_000,
    diffPrevOverallMs: 2_000,
    rankClass: 1,
  }),
  entry(55, { firstName: 'UNKNOWN', lastName: 'DRIVER', isPlaceholder: true }),
];

export const runs = [
  run(11, {
    rawMs: 46_500,
    cones: 1,
    totalMs: 48_500,
    paxMs: 40_012,
    coneHits: [{ station: 3, cones: 1 }],
    splits: [21_000, 33_512],
  }),
  run(33, { rawMs: 45_000, totalMs: 45_000, paxMs: 36_500 }),
  run(22, { rawMs: 47_000, penalty: 'dnf', totalMs: 0, paxMs: 0 }),
  run(11, { driverRunNumber: 2, rawMs: 46_000, totalMs: 46_000, paxMs: 37_950 }),
  run(33, {
    // Scoring gives a rerun the number of the run that replaces it.
    driverRunNumber: 2,
    rawMs: 0,
    cones: 1,
    penalty: 'rerun',
    totalMs: 0,
    paxMs: 0,
    coneHits: [{ station: 0, cones: 1 }],
  }),
  run(44, { rawMs: 48_000, totalMs: 48_000, paxMs: 48_000 }),
  run(11, { status: 'Q', driverRunNumber: 0, rawMs: 0, totalMs: 0, paxMs: 0 }),
];

export const memberNumbers = new Map([[11, 'M-1001']]);
