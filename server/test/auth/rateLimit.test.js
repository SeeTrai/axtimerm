// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { LOGINS_PER_MINUTE } from '../../src/auth/rateLimit.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/**
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} [env]
 */
async function setup(t, env = {}) {
  const { url, running } = await startTestServer(t, { env });
  const club = aClub(running.db, { shortName: 'home' });
  aUser(running.db, {
    clubId: club.id,
    username: 'timing',
    role: 'time_keeper',
    passwordHash: await hashPassword(PASSWORD, TEST_HASH_PARAMS),
  });
  return { url };
}

test('visitors are limited per address, staff and volunteers per session', async (t) => {
  const { url } = await setup(t, { AXTIME_RATE_LIMIT: '3', AXTIME_SESSION_RATE_LIMIT: '5' });
  const staff = apiClient(url);
  // The login is a request from someone not logged in yet, so it counts: 1 of the address's 3.
  const login = await staff.post('/auth/login', { username: 'timing', password: PASSWORD });
  assert.equal(login.status, 200);

  const visitor = apiClient(url);
  assert.equal((await visitor.get('/auth/me')).status, 200);
  const last = await visitor.get('/auth/me');
  assert.equal(last.status, 200);
  assert.match(
    last.headers.get('ratelimit') ?? '',
    /r=0/,
    'the standard header says none are left',
  );
  const refused = await visitor.get('/auth/me');
  assert.equal(refused.status, 429);
  assert.equal(refused.body.error.code, 'conflict');
  assert.match(refused.body.error.message, /Too many requests from this device/);
  assert.ok(Number(refused.headers.get('retry-after')) > 0);

  // The logged-in session on the same address has its own, separate budget.
  for (let i = 0; i < 5; i++) {
    const me = await staff.get('/auth/me');
    assert.equal(me.status, 200, `request ${i + 1}`);
    assert.equal(me.body.user.username, 'timing');
  }
  const overSession = await staff.get('/auth/me');
  assert.equal(overSession.status, 429);
  assert.match(overSession.body.error.message, /Too many requests from this device/);

  // Health is answered before any limit (monitoring and the restore wait use it).
  assert.equal((await visitor.get('/health')).status, 200);
});

test('bad bodies count against the visitor limit, and over it nothing is parsed', async (t) => {
  const { url } = await setup(t, { AXTIME_RATE_LIMIT: '2' });
  /** @param {string} body */
  const post = (body) =>
    fetch(`${url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
  assert.equal((await post('{not json')).status, 400);
  assert.equal((await post('{not json')).status, 400);
  const refused = await post('{not json');
  assert.equal(refused.status, 429, 'refused before the body is parsed');
  const body = /** @type {{ error: { message: string } }} */ (await refused.json());
  assert.match(body.error.message, /Too many requests from this device/);
});

test('logins are limited per address, the PIN login sharing the same budget', async (t) => {
  const { url } = await setup(t);
  const device = apiClient(url);
  for (let i = 0; i < LOGINS_PER_MINUTE; i++) {
    const res = await device.post('/auth/login', {
      username: 'timing',
      password: 'wrong password!',
    });
    // 401, then 429 from the per-name lockout (throttle.js), but never this limit yet.
    assert.ok(res.status === 401 || res.status === 429, String(res.status));
    assert.doesNotMatch(res.body.error.message, /from this device/);
  }
  const login = await device.post('/auth/login', { username: 'other', password: PASSWORD });
  assert.equal(login.status, 429);
  assert.equal(login.body.error.code, 'unauthorized');
  assert.match(login.body.error.message, /Too many login attempts from this device/);
  const pin = await device.post('/events/1/worker-login', { role: 'car_queuer', pin: '123456' });
  assert.equal(pin.status, 429);
  assert.match(pin.body.error.message, /Too many login attempts from this device/);
});

test('a rate limit of 0 turns every limit off', async (t) => {
  const { url } = await setup(t, { AXTIME_RATE_LIMIT: '0' });
  const device = apiClient(url);
  for (let i = 0; i < LOGINS_PER_MINUTE + 5; i++) {
    const res = await device.post('/auth/login', { username: `nobody${i}`, password: PASSWORD });
    assert.equal(res.status, 401);
  }
  const me = await device.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.headers.get('ratelimit'), null);
});
