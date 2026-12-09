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
  const hash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  const keeper = aUser(db, {
    clubId: club.id,
    username: 'timing',
    role: 'time_keeper',
    passwordHash: hash,
  });
  return { url, db, club, keeper, hash };
}

test('login sets the cookie and returns me; me and logout follow the session', async (t) => {
  const { url, club, keeper } = await setup(t);
  const api = apiClient(url);
  assert.deepEqual((await api.get('/auth/me')).body, { user: null });

  const login = await api.post('/auth/login', { username: 'TIMING', password: PASSWORD });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, keeper.id);
  assert.equal(login.body.role, 'time_keeper');
  assert.equal(login.body.clubId, club.id);
  assert.ok(login.body.permissions.includes('timing.manage'));
  assert.ok(!login.body.permissions.includes('club.manage'));
  assert.equal(typeof login.body.csrfToken, 'string');
  assert.equal(JSON.stringify(login.body).includes('scrypt'), false, 'never returns the hash');

  assert.equal((await api.get('/auth/me')).body.user.username, 'timing');
  const logout = await api.post('/auth/logout');
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.deepEqual((await api.get('/auth/me')).body, { user: null });
});

test('wrong password, unknown user and disabled user all get the same 401', async (t) => {
  const { url, db, club, hash } = await setup(t);
  aUser(db, { clubId: club.id, username: 'gone', passwordHash: hash, role: 'registrar' });
  db.prepare("UPDATE users SET disabled = 1 WHERE username = 'gone'").run();
  for (const body of [
    { username: 'timing', password: 'wrong password!' },
    { username: 'nobody', password: PASSWORD },
    { username: 'gone', password: PASSWORD },
  ]) {
    const res = await apiClient(url).post('/auth/login', body);
    assert.equal(res.status, 401, body.username);
    assert.deepEqual(res.body, {
      error: { code: 'unauthorized', message: 'Wrong username or password' },
    });
  }
});

test('login validates its body', async (t) => {
  const { url } = await setup(t);
  const res = await apiClient(url).post('/auth/login', { username: '' });
  assert.equal(res.status, 400);
  assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['password', 'username']);
});

test('five failures lock the username for this address', async (t) => {
  const { url } = await setup(t);
  const api = apiClient(url);
  for (let i = 0; i < 5; i++) {
    assert.equal(
      (await api.post('/auth/login', { username: 'timing', password: 'nope' })).status,
      401,
    );
  }
  const locked = await api.post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get('retry-after'), '30');
});

test('a username used in two clubs needs the club short name', async (t) => {
  const { url, db, hash } = await setup(t);
  const away = aClub(db, { shortName: 'away' });
  const awayUser = aUser(db, {
    clubId: away.id,
    username: 'timing',
    role: 'registrar',
    passwordHash: hash,
  });
  const api = apiClient(url);
  const ambiguous = await api.post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.equal(ambiguous.status, 400);
  assert.ok(ambiguous.body.error.fields.clubShort);
  const ok = await api.post('/auth/login', {
    username: 'timing',
    password: PASSWORD,
    clubShort: 'AWAY',
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.id, awayUser.id);
});

test('login upgrades a hash made with weaker parameters', async (t) => {
  const { url, db, keeper } = await setup(t);
  assert.match(usersRepo(db).getPasswordHash(keeper.id) ?? '', /^scrypt\$1024\$/);
  await apiClient(url).post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.match(usersRepo(db).getPasswordHash(keeper.id) ?? '', /^scrypt\$32768\$/);
});

test('change password: needs login, checks the current one, logs out other sessions', async (t) => {
  const { url } = await setup(t);
  const anonymous = await apiClient(url).post('/auth/password', {
    currentPassword: PASSWORD,
    newPassword: 'a brand new password',
  });
  assert.equal(anonymous.status, 401);

  const laptop = apiClient(url);
  const phone = apiClient(url);
  await laptop.post('/auth/login', { username: 'timing', password: PASSWORD });
  await phone.post('/auth/login', { username: 'timing', password: PASSWORD });

  const wrong = await laptop.post('/auth/password', {
    currentPassword: 'nope',
    newPassword: 'a brand new password',
  });
  assert.equal(wrong.status, 400);
  assert.ok(wrong.body.error.fields.currentPassword);
  const short = await laptop.post('/auth/password', {
    currentPassword: PASSWORD,
    newPassword: 'short',
  });
  assert.equal(short.status, 400);
  assert.ok(short.body.error.fields.newPassword);

  const ok = await laptop.post('/auth/password', {
    currentPassword: PASSWORD,
    newPassword: 'a brand new password',
  });
  assert.equal(ok.status, 200);
  assert.equal(
    (await laptop.get('/auth/me')).body.user.username,
    'timing',
    'this browser stays in',
  );
  assert.deepEqual((await phone.get('/auth/me')).body, { user: null }, 'others are logged out');

  const fresh = apiClient(url);
  assert.equal(
    (await fresh.post('/auth/login', { username: 'timing', password: PASSWORD })).status,
    401,
  );
  assert.equal(
    (await fresh.post('/auth/login', { username: 'timing', password: 'a brand new password' }))
      .status,
    200,
  );
});

test('the owner and a club user can share a username; the password decides', async (t) => {
  const { url, db, keeper } = await setup(t);
  const ownerHash = await hashPassword('the owner’s own password', TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'timing', role: 'owner', passwordHash: ownerHash });
  const asKeeper = await apiClient(url).post('/auth/login', {
    username: 'timing',
    password: PASSWORD,
  });
  assert.equal(asKeeper.status, 200);
  assert.equal(asKeeper.body.user.id, keeper.id);
  const asOwner = await apiClient(url).post('/auth/login', {
    username: 'timing',
    password: 'the owner’s own password',
  });
  assert.equal(asOwner.status, 200);
  assert.equal(asOwner.body.role, 'owner');
});

test('parallel guesses can’t get past the failure limit', async (t) => {
  const { url } = await setup(t);
  const tries = await Promise.all(
    Array.from({ length: 12 }, () =>
      apiClient(url).post('/auth/login', { username: 'timing', password: 'wrong password!' }),
    ),
  );
  const checked = tries.filter((r) => r.status === 401).length;
  assert.ok(checked <= 5, `${checked} passwords were checked`);
  assert.equal(checked + tries.filter((r) => r.status === 429).length, 12);
});

test('a login racing a password change never brings the old password back', async (t) => {
  const { url, db, keeper } = await setup(t);
  const users = usersRepo(db);
  let password = PASSWORD;
  for (let round = 0; round < 3; round++) {
    // A weak stored hash makes the login rehash, which is the slow step that used to race.
    users.setPasswordHash(keeper.id, await hashPassword(password, TEST_HASH_PARAMS));
    const laptop = apiClient(url);
    assert.equal((await laptop.post('/auth/login', { username: 'timing', password })).status, 200);
    users.setPasswordHash(keeper.id, await hashPassword(password, TEST_HASH_PARAMS));
    const next = `new password number ${round}`;
    const [, change] = await Promise.all([
      apiClient(url).post('/auth/login', { username: 'timing', password }),
      laptop.post('/auth/password', { currentPassword: password, newPassword: next }),
    ]);
    if (change.status === 200) password = next;
    else assert.equal(change.status, 409);
    const check = await apiClient(url).post('/auth/login', { username: 'timing', password });
    assert.equal(check.status, 200, `round ${round}: the winning password works`);
  }
});

test('two password changes at once: one wins, the other is told to log in again', async (t) => {
  const { url } = await setup(t);
  const laptop = apiClient(url);
  const phone = apiClient(url);
  await laptop.post('/auth/login', { username: 'timing', password: PASSWORD });
  await phone.post('/auth/login', { username: 'timing', password: PASSWORD });
  const results = await Promise.all([
    laptop.post('/auth/password', { currentPassword: PASSWORD, newPassword: 'laptop password!' }),
    phone.post('/auth/password', { currentPassword: PASSWORD, newPassword: 'phone password!!' }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = results[0].status === 200 ? 'laptop password!' : 'phone password!!';
  const check = await apiClient(url).post('/auth/login', { username: 'timing', password: winner });
  assert.equal(check.status, 200);
});
