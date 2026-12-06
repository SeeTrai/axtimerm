// SPDX-License-Identifier: GPL-3.0-only

// Test data builders (AGENTS.md §9): short, readable tests with only the fields that matter.
// Names and addresses are invented; never put real people's data here.
import { clubsRepo } from '../src/db/repos/clubs.js';
import { membersRepo } from '../src/db/repos/members.js';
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
