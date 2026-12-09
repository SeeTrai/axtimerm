// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubsRepo } from '../../../src/db/repos/clubs.js';
import { testDb } from '../../helpers/db.js';

test('create, get by id and short name, list and count', (t) => {
  const clubs = clubsRepo(testDb(t, { clock: () => 500 }));
  const b = clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  const a = clubs.create({
    name: 'alpine Autocross',
    shortName: 'alpine',
    defaultConePenaltyMs: 1000,
    uniqueNumberPerClass: true,
  });
  assert.deepEqual(b, {
    id: b.id,
    name: 'Bay Solo',
    shortName: 'bay',
    uniqueNumberPerClass: false,
    defaultConePenaltyMs: 2000,
    settings: {},
    createdAt: 500,
    updatedAt: 500,
  });
  assert.equal(a.uniqueNumberPerClass, true);
  assert.deepEqual(clubs.getById(a.id), a);
  assert.deepEqual(clubs.getByShortName('bay'), b);
  assert.equal(clubs.getByShortName('nope'), null);
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['alpine', 'bay'],
  );
  assert.equal(clubs.count(), 2);
});

test('short names are unique', (t) => {
  const clubs = clubsRepo(testDb(t));
  clubs.create({ name: 'One', shortName: 'dup' });
  assert.throws(() => clubs.create({ name: 'Two', shortName: 'dup' }), /UNIQUE/);
});

test('update changes only the given fields', (t) => {
  let now = 1;
  const db = testDb(t, { clock: () => now });
  const clubs = clubsRepo(db);
  const club = clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  now = 9;
  const updated = clubs.update(club.id, { defaultConePenaltyMs: 1000 });
  assert.equal(updated?.defaultConePenaltyMs, 1000);
  assert.equal(updated?.name, 'Bay Solo');
  assert.equal(updated?.updatedAt, 9);
  const renamed = clubs.update(club.id, {
    name: 'Bay Area',
    shortName: 'bay-area',
    uniqueNumberPerClass: true,
  });
  assert.equal(renamed?.shortName, 'bay-area');
  assert.equal(renamed?.uniqueNumberPerClass, true);
  assert.equal(renamed?.defaultConePenaltyMs, 1000);
  assert.equal(clubs.update(999, { name: 'x' }), null);
});
