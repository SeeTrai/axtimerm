// SPDX-License-Identifier: AGPL-3.0-only

// The scoring engine (phase-04a): pure functions from runs to results.

export {
  COMBINED_CHANGED_CLASS,
  COMBINED_MISSING,
  combinedTopTimes,
  combineSegments,
} from './combined.js';
export {
  diffResults,
  PARTICIPANT_RESULT_FIELDS,
  RUN_RESULT_FIELDS,
  rescoreDrivers,
  scoreEvent,
} from './event.js';
export { summarizeParticipant } from './participant.js';
export { classGroupOf, rankClass, rankOverall, rankPax } from './rankings.js';
export { countedRuns, driverRunNumbers } from './runs.js';
export { runSnapshot } from './snapshot.js';
export { eventStats } from './stats.js';
export { formatTime, parseTime, paxTime, scoreRun } from './time.js';
