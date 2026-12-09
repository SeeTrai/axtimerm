// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersRepo } from '../../../src/db/repos/users.js';
import { aClub, aUser } from '../../builders.js';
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

test('update changes only the given fields and bumps updated_at', (t) => {
  let now = 1;
  const db = testDb(t, { clock: () => now });
  const club = aClub(db);
  const users = usersRepo(db);
  const user = aUser(db, { clubId: club.id, role: 'registrar', email: 'a@example.test' });
  now = 5;
  const renamed = users.update(user.id, { displayName: 'New Name' });
  assert.equal(renamed?.displayName, 'New Name');
  assert.equal(renamed?.email, 'a@example.test');
  assert.equal(renamed?.role, 'registrar');
  assert.equal(renamed?.updatedAt, 5);
  const changed = users.update(user.id, { role: 'time_keeper', email: null, disabled: true });
  assert.equal(changed?.role, 'time_keeper');
  assert.equal(changed?.email, null);
  assert.equal(changed?.disabled, true);
  assert.equal(changed?.displayName, 'New Name');
  assert.equal(users.update(999, { displayName: 'x' }), null);
});

test('countActiveWithRole skips disabled users and other clubs; remove deletes', (t) => {
  const db = testDb(t);
  const [home, away] = [aClub(db), aClub(db)];
  const users = usersRepo(db);
  const a = aUser(db, { clubId: home.id, role: 'club_admin' });
  const b = aUser(db, { clubId: home.id, role: 'club_admin' });
  aUser(db, { clubId: away.id, role: 'club_admin' });
  aUser(db, { clubId: home.id, role: 'registrar' });
  assert.equal(users.countActiveWithRole(home.id, 'club_admin'), 2);
  users.update(b.id, { disabled: true });
  assert.equal(users.countActiveWithRole(home.id, 'club_admin'), 1);
  assert.equal(users.remove(a.id), true);
  assert.equal(users.remove(a.id), false);
  assert.equal(users.countActiveWithRole(home.id, 'club_admin'), 0);
});
