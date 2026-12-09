// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { usersRepo } from '../../src/db/repos/users.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  /** @param {Parameters<typeof aUser>[1]} overrides */
  const user = (overrides) => aUser(db, { passwordHash, ...overrides });
  const admin = user({ clubId: club.id, username: 'admin', role: 'club_admin' });
  const keeper = user({ clubId: club.id, username: 'timing', role: 'time_keeper' });
  /** @param {string} username @param {string} [clubShort] */
  const loginAs = async (username, clubShort) => {
    const api = apiClient(url);
    const res = await api.post('/auth/login', { username, password: PASSWORD, clubShort });
    assert.equal(res.status, 200, `login as ${username}`);
    return api;
  };
  return { url, db, club, other, admin, keeper, user, loginAs };
}

test('a club admin lists and creates users; a generated password is returned once', async (t) => {
  const { db, club, loginAs, url } = await setup(t);
  const api = await loginAs('admin');

  const list = await api.get(`/clubs/${club.id}/users`);
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ u) => u.username),
    ['admin', 'timing'],
  );
  assert.equal(JSON.stringify(list.body).includes('scrypt'), false, 'never returns hashes');

  const created = await api.post(`/clubs/${club.id}/users`, {
    username: 'cones',
    role: 'cone_counter',
    displayName: 'Cone Counter Station 3',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.role, 'cone_counter');
  assert.equal(created.body.user.clubId, club.id);
  assert.equal(created.body.user.mustChangePassword, true);
  assert.match(created.body.temporaryPassword, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);

  // The new user can log in with it and is asked to change it.
  const login = await apiClient(url).post('/auth/login', {
    username: 'cones',
    password: created.body.temporaryPassword,
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePassword, true);

  // With a chosen password nothing is returned and the flag follows the request.
  const chosen = await api.post(`/clubs/${club.id}/users`, {
    username: 'queue',
    role: 'car_queuer',
    password: 'another long password',
    mustChangePassword: false,
  });
  assert.equal(chosen.status, 201);
  assert.equal(chosen.body.temporaryPassword, undefined);
  assert.equal(chosen.body.user.mustChangePassword, false);

  const audit = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'user.create'");
  assert.equal(audit.get()?.n, 2);
});

test('creating a user validates the body and rejects duplicate usernames', async (t) => {
  const { club, loginAs } = await setup(t);
  const api = await loginAs('admin');

  const bad = await api.post(`/clubs/${club.id}/users`, {
    username: 'no spaces',
    role: 'owner',
    email: 'not-an-email',
    password: 'short',
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), [
    'email',
    'password',
    'role',
    'username',
  ]);

  const dup = await api.post(`/clubs/${club.id}/users`, { username: 'TIMING', role: 'registrar' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.fields.username, 'That username is already taken');

  const missing = await api.post('/clubs/999/users', { username: 'x1', role: 'registrar' });
  assert.equal(missing.status, 403, 'a club admin has no rights in another club');
});

test('a user without club.manage gets 403 on every route, and 401 when logged out', async (t) => {
  const { club, keeper, loginAs, url } = await setup(t);
  const api = await loginAs('timing');
  const anonymous = apiClient(url);
  const calls = [
    (/** @type {any} */ c) => c.get(`/clubs/${club.id}/users`),
    (/** @type {any} */ c) =>
      c.post(`/clubs/${club.id}/users`, { username: 'x1', role: 'registrar' }),
    (/** @type {any} */ c) => c.patch(`/users/${keeper.id}`, { displayName: 'New' }),
    (/** @type {any} */ c) => c.post(`/users/${keeper.id}/reset-password`),
    (/** @type {any} */ c) => c.del(`/users/${keeper.id}`),
  ];
  for (const call of calls) {
    assert.equal((await call(api)).status, 403);
    assert.equal((await call(anonymous)).status, 401);
  }
});

test('a club admin cannot manage users of another club', async (t) => {
  const { other, user, loginAs } = await setup(t);
  const stranger = user({ clubId: other.id, username: 'theirs', role: 'registrar' });
  const api = await loginAs('admin');
  assert.equal((await api.get(`/clubs/${other.id}/users`)).status, 403);
  assert.equal((await api.patch(`/users/${stranger.id}`, { displayName: 'x' })).status, 403);
  assert.equal((await api.del(`/users/${stranger.id}`)).status, 403);
});

test('the owner manages any club but the owner account itself is off limits', async (t) => {
  const { other, user, loginAs } = await setup(t);
  const owner = user({ clubId: null, username: 'boss', role: 'owner' });
  const api = await loginAs('boss');
  const created = await api.post(`/clubs/${other.id}/users`, { username: 'x1', role: 'registrar' });
  assert.equal(created.status, 201);
  assert.equal((await api.get('/clubs/999/users')).status, 404);
  assert.equal((await api.patch(`/users/${owner.id}`, { role: 'registrar' })).status, 403);
  assert.equal((await api.get(`/users/${owner.id}`)).status, 404, 'no such GET route');
});

test('PATCH changes role, name and email; a role change or disable ends their sessions', async (t) => {
  const { db, keeper, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const keeperApi = await loginAs('timing');

  const named = await admin.patch(`/users/${keeper.id}`, {
    displayName: 'Head Timer',
    email: 'timer@example.test',
  });
  assert.equal(named.status, 200);
  assert.equal(named.body.user.displayName, 'Head Timer');
  assert.equal(named.body.user.email, 'timer@example.test');
  assert.equal((await keeperApi.get('/auth/me')).body.user.username, 'timing', 'still logged in');

  const cleared = await admin.patch(`/users/${keeper.id}`, { email: '' });
  assert.equal(cleared.body.user.email, null);
  assert.equal(cleared.body.user.displayName, 'Head Timer', 'other fields are kept');

  const promoted = await admin.patch(`/users/${keeper.id}`, { role: 'event_admin' });
  assert.equal(promoted.body.user.role, 'event_admin');
  assert.deepEqual((await keeperApi.get('/auth/me')).body, { user: null });

  const again = await loginAs('timing');
  const disabled = await admin.patch(`/users/${keeper.id}`, { disabled: true });
  assert.equal(disabled.body.user.disabled, true);
  assert.deepEqual((await again.get('/auth/me')).body, { user: null });
  const n = db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(keeper.id)?.n;
  assert.equal(n, 0);

  assert.equal((await admin.patch(`/users/${keeper.id}`, {})).status, 400, 'nothing to change');
  assert.equal((await admin.patch(`/users/${keeper.id}`, { role: 'owner' })).status, 400);
  assert.equal((await admin.patch('/users/999', { displayName: 'x' })).status, 404);
});

test('a disabled user cannot log in', async (t) => {
  const { keeper, loginAs, url } = await setup(t);
  const admin = await loginAs('admin');
  await admin.patch(`/users/${keeper.id}`, { disabled: true });
  const res = await apiClient(url).post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.equal(res.status, 401);
});

test('the last enabled Club Admin cannot be demoted, disabled or deleted', async (t) => {
  const { db, admin, user, loginAs } = await setup(t);
  const owner = await (async () => {
    user({ clubId: null, username: 'boss', role: 'owner' });
    return loginAs('boss');
  })();

  for (const res of [
    await owner.patch(`/users/${admin.id}`, { role: 'registrar' }),
    await owner.patch(`/users/${admin.id}`, { disabled: true }),
    await owner.del(`/users/${admin.id}`),
  ]) {
    assert.equal(res.status, 409);
    assert.equal(res.body.error.message, 'A club needs at least one enabled Club Admin');
  }

  // A disabled second admin doesn't count; an enabled one does.
  const second = user({ clubId: admin.clubId, username: 'admin2', role: 'club_admin' });
  usersRepo(db).update(second.id, { disabled: true });
  assert.equal((await owner.del(`/users/${admin.id}`)).status, 409);
  usersRepo(db).update(second.id, { disabled: false });
  assert.equal((await owner.del(`/users/${admin.id}`)).status, 204);
  assert.equal(usersRepo(db).getById(admin.id), null);
});

test('admins cannot change their own role, disable, reset or delete themselves', async (t) => {
  const { admin, user, loginAs } = await setup(t);
  user({ clubId: admin.clubId, username: 'admin2', role: 'club_admin' });
  const api = await loginAs('admin');
  assert.equal((await api.patch(`/users/${admin.id}`, { role: 'registrar' })).status, 409);
  assert.equal((await api.patch(`/users/${admin.id}`, { disabled: true })).status, 409);
  assert.equal((await api.post(`/users/${admin.id}/reset-password`)).status, 409);
  assert.equal((await api.del(`/users/${admin.id}`)).status, 409);
  assert.equal((await api.patch(`/users/${admin.id}`, { displayName: 'Me' })).status, 200);
});

test('reset password sets a temporary password, forces a change and ends sessions', async (t) => {
  const { keeper, loginAs, url } = await setup(t);
  const admin = await loginAs('admin');
  const keeperApi = await loginAs('timing');

  const reset = await admin.post(`/users/${keeper.id}/reset-password`);
  assert.equal(reset.status, 200);
  assert.match(reset.body.temporaryPassword, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.deepEqual((await keeperApi.get('/auth/me')).body, { user: null });

  const old = await apiClient(url).post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.equal(old.status, 401);
  const fresh = await apiClient(url).post('/auth/login', {
    username: 'timing',
    password: reset.body.temporaryPassword,
  });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.user.mustChangePassword, true);
});

test('deleting a user removes them and their sessions', async (t) => {
  const { db, keeper, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const keeperApi = await loginAs('timing');
  assert.equal((await admin.del(`/users/${keeper.id}`)).status, 204);
  assert.equal(usersRepo(db).getById(keeper.id), null);
  assert.deepEqual((await keeperApi.get('/auth/me')).body, { user: null });
  assert.equal((await admin.del(`/users/${keeper.id}`)).status, 404);
  const audit = db.prepare("SELECT detail_json FROM audit_log WHERE action = 'user.delete'").get();
  assert.equal(JSON.parse(String(audit?.detail_json)).username, 'timing');
});

test('reset password and delete take no fields: an invalid body is a 400', async (t) => {
  const { keeper, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  for (const body of [[], { extra: 1 }, 'text']) {
    assert.equal((await admin.post(`/users/${keeper.id}/reset-password`, body)).status, 400);
    assert.equal((await admin.del(`/users/${keeper.id}`, body)).status, 400);
  }
  assert.equal((await admin.post(`/users/${keeper.id}/reset-password`, {})).status, 200);
});

test('a reset racing a delete never touches another account', async (t) => {
  const { db, other, keeper, user, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const repo = usersRepo(db);
  const [reset] = await Promise.all([
    admin.post(`/users/${keeper.id}/reset-password`),
    (async () => {
      // While the reset hashes, the account goes and a new one (maybe with the same id) arrives.
      repo.remove(keeper.id);
      return user({ clubId: other.id, username: 'newcomer', role: 'club_admin' });
    })(),
  ]);
  // 404: the account is gone. 403: the id now belongs to an account in another club.
  assert.ok([403, 404, 409].includes(reset.status), `got ${reset.status}`);
  const newcomer = repo.listByUsername('newcomer')[0];
  assert.equal(newcomer.mustChangePassword, false, 'the newcomer’s password was not reset');
});
