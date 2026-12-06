// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersRepo } from '../../../src/db/repos/users.js';
import { aClub } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

test('create returns the user without the password hash', (t) => {
  const db = testDb(t, { clock: () => 42 });
  const club = aClub(db);
  const users = usersRepo(db);
  const user = users.create({
    clubId: club.id,
    username: 'Timing',
    passwordHash: 'scrypt$hash',
    role: 'time_keeper',
    displayName: 'Timing Laptop',
  });
  assert.deepEqual(user, {
    id: user.id,
    clubId: club.id,
    username: 'Timing',
    displayName: 'Timing Laptop',
    email: null,
    role: 'time_keeper',
    mustChangePassword: false,
    disabled: false,
    createdAt: 42,
    updatedAt: 42,
  });
  assert.equal(users.getPasswordHash(user.id), 'scrypt$hash');
});

test('usernames are case-insensitive and unique per club, and among owners', (t) => {
  const db = testDb(t);
  const [a, b] = [aClub(db), aClub(db)];
  const users = usersRepo(db);
  const base = { passwordHash: null, role: 'registrar' };
  users.create({ ...base, clubId: a.id, username: 'reg' });
  users.create({ ...base, clubId: b.id, username: 'reg' });
  assert.throws(() => users.create({ ...base, clubId: a.id, username: 'REG' }), /UNIQUE/);
  users.create({ ...base, clubId: null, username: 'admin', role: 'owner' });
  assert.throws(
    () => users.create({ ...base, clubId: null, username: 'Admin', role: 'owner' }),
    /UNIQUE/,
  );

  assert.equal(users.findByUsername(a.id, 'Reg')?.clubId, a.id);
  assert.equal(users.findByUsername(null, 'ADMIN')?.role, 'owner');
  assert.equal(users.findByUsername(a.id, 'admin'), null);
  assert.deepEqual(
    users.listByUsername('reg').map((u) => u.clubId),
    [a.id, b.id],
  );
  assert.deepEqual(
    users.listForClub(a.id).map((u) => u.username),
    ['reg'],
  );
  assert.equal(users.count(), 3);
});

test('setPasswordHash updates the hash and the must-change flag', (t) => {
  let now = 1;
  const db = testDb(t, { clock: () => now });
  const users = usersRepo(db);
  const user = users.create({ clubId: null, username: 'o', passwordHash: null, role: 'owner' });
  now = 2;
  users.setPasswordHash(user.id, 'scrypt$new', { mustChangePassword: true });
  assert.equal(users.getPasswordHash(user.id), 'scrypt$new');
  assert.equal(users.getById(user.id)?.mustChangePassword, true);
  assert.equal(users.getById(user.id)?.updatedAt, 2);
});

test('deleting a club deletes its users', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const users = usersRepo(db);
  users.create({ clubId: club.id, username: 'x', passwordHash: null, role: 'registrar' });
  db.prepare('DELETE FROM clubs WHERE id = ?').run(club.id);
  assert.equal(users.count(), 0);
});
