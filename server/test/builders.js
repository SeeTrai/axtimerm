// SPDX-License-Identifier: AGPL-3.0-only

// Test data builders (AGENTS.md §9): short, readable tests with only the fields that matter.
// Names and addresses are invented; never put real people's data here.
import { clubsRepo } from '../src/db/repos/clubs.js';
import { eventsRepo } from '../src/db/repos/events.js';
import { membersRepo } from '../src/db/repos/members.js';
import { participantsRepo } from '../src/db/repos/participants.js';
import { seasonClassesRepo } from '../src/db/repos/seasonClasses.js';
import { seasonsRepo } from '../src/db/repos/seasons.js';
import { usersRepo } from '../src/db/repos/users.js';

let sequence = 0;
const next = () => ++sequence;

/**
 * Insert a club.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {Partial<{ name: string, shortName: string, uniqueNumberPerClass: boolean, defaultConePenaltyMs: number }>} [overrides]
 */
export function aClub(db, overrides = {}) {
  const n = next();
  return clubsRepo(db).create({ name: `Test Club ${n}`, shortName: `club${n}`, ...overrides });
}

/**
 * A cheap password hash for tests. Real scrypt costs ~80 ms per hash, too slow for builders;
 * tests of password.js itself use the real parameters.
 */
export const TEST_HASH_PARAMS = Object.freeze({ N: 2 ** 10, r: 8, p: 1 });

/**
 * Insert a user. Pass `passwordHash` (from `hashPassword(pw, TEST_HASH_PARAMS)`) to log in.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {Partial<{ clubId: number | null, username: string, passwordHash: string | null, role: string, displayName: string, email: string, mustChangePassword: boolean }>} [overrides]
 */
export function aUser(db, overrides = {}) {
  const n = next();
  return usersRepo(db).create({
    clubId: null,
    username: `user${n}`,
    passwordHash: null,
    role: 'club_admin',
    displayName: `Test User ${n}`,
    ...overrides,
  });
}

/**
 * Insert a season for a club.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {number} clubId
 * @param {Partial<{ year: number } & import('../src/db/repos/seasons.js').SeasonSettings>} [overrides]
 */
export function aSeason(db, clubId, overrides = {}) {
  return seasonsRepo(db).create({ clubId, year: 2000 + next(), ...overrides });
}

/**
 * Give a season a class list. Each class is `[name, paxIndexE4, extra?]`.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {number} seasonId
 * @param {[string, number, Partial<import('../src/domain/classes/validate.js').ClassDef>?][]} [classes]
 */
export function someClasses(
  db,
  seasonId,
  classes = [
    ['SS', 8570],
    ['STR', 8300],
    ['SSL', 8570, { paxClass: 'SS', isLadies: true }],
    ['FUN', 10000, { isFun: true, includeInPoints: false }],
  ],
) {
  return seasonClassesRepo(db).replaceAll(
    seasonId,
    classes.map(([name, paxIndexE4, extra = {}]) => ({
      name,
      paxIndexE4,
      paxClass: '',
      category: '',
      description: '',
      isLadies: false,
      isStock: false,
      isFun: false,
      includeInPoints: true,
      ...extra,
    })),
  );
}

/**
 * Insert a member of a club. Invented names only.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {number} clubId
 * @param {Partial<import('../src/db/repos/members.js').MemberFields>} [overrides]
 */
export function aMember(db, clubId, overrides = {}) {
  const n = next();
  return membersRepo(db).create({
    clubId,
    firstName: `Driver${n}`,
    lastName: `Tester${n}`,
    ...overrides,
  });
}

/**
 * Insert an event (with rm's seven run groups) in a season of a club.
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {{ clubId: number, seasonId: number }} owner
 * @param {import('../src/db/repos/events.js').EventSettings} [overrides]
 */
export function anEvent(db, { clubId, seasonId }, overrides = {}) {
  const n = next();
  return eventsRepo(db).create({
    clubId,
    seasonId,
    name: `Test Event ${n}`,
    date: '2026-05-01',
    conePenaltyMs: 2000,
    ...overrides,
  });
}

/**
 * Insert a bare event entry straight into the database (no registration rules).
 * @param {import('../src/db/sqlite.js').Db} db
 * @param {number} eventId
 * @param {import('../src/db/repos/participants.js').ParticipantFields} [overrides]
 * @returns {number} The participant id.
 */
export function aParticipant(db, eventId, overrides = {}) {
  const n = next();
  return participantsRepo(db).create({
    eventId,
    firstName: `Driver${n}`,
    lastName: `Tester${n}`,
    carNumber: String(n),
    className: 'SS',
    ...overrides,
  });
}

/**
 * A run as the scoring engine takes it (no database): finished, clean, 45.000 s, unless overridden.
 * Run ids and numbers default to a shared counter, so runs built in order are in run order.
 * @param {Partial<import('../src/domain/scoring/types.js').RunInput>} [overrides]
 * @returns {import('../src/domain/scoring/types.js').RunInput}
 */
export function aRun(overrides = {}) {
  const n = next();
  return {
    id: n,
    participantId: 1,
    runNumber: n,
    session: 1,
    status: 'F',
    rawMs: 45000,
    cones: 0,
    penalty: '',
    ...overrides,
  };
}

/**
 * A driver as the queue operations see them (no database). Car number = id unless overridden.
 * @param {number} id
 * @param {Partial<import('../src/domain/queue/state.js').QueueParticipant>} [overrides]
 * @returns {import('../src/domain/queue/state.js').QueueParticipant}
 */
export function aQueueDriver(id, overrides = {}) {
  return {
    id,
    carNumber: String(id),
    firstName: `Driver${id}`,
    lastName: 'Tester',
    className: 'SS',
    runGroupId: 1,
    ...overrides,
  };
}

/**
 * A run as the queue operations see it: finished, clean, 45.000 s, unless overridden.
 * @param {number} id
 * @param {number} participantId
 * @param {number} runNumber
 * @param {Partial<import('../src/domain/queue/state.js').QueueRun>} [overrides]
 * @returns {import('../src/domain/queue/state.js').QueueRun}
 */
export function aQueueRun(id, participantId, runNumber, overrides = {}) {
  const queued = overrides.status === 'Q';
  return {
    id,
    participantId,
    runNumber,
    session: 1,
    runGroupId: 1,
    status: 'F',
    rawMs: queued ? 0 : 45000,
    cones: 0,
    coneHits: [],
    penalty: '',
    splits: [],
    finishedAt: queued ? null : 1000 * runNumber,
    ...overrides,
  };
}
