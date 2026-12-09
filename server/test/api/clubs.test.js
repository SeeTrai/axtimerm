// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home' });
  const other = aClub(db, { name: 'Away Solo', shortName: 'away' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'boss', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  aUser(db, { clubId: club.id, username: 'timing', role: 'time_keeper', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, club, other, loginAs };
}

test('GET /clubs is public and returns only id, name and short name, sorted by name', async (t) => {
  const { url, club, other } = await setup(t);
  const res = await apiClient(url).get('/clubs');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    items: [
      { id: other.id, name: 'Away Solo', shortName: 'away' },
      { id: club.id, name: 'Home Solo', shortName: 'home' },
    ],
  });
});

test('only the owner creates clubs', async (t) => {
  const { url, db, loginAs } = await setup(t);
  const body = { name: 'New Club', shortName: 'New-Club' };
  assert.equal((await apiClient(url).post('/clubs', body)).status, 401);
  assert.equal((await (await loginAs('admin')).post('/clubs', body)).status, 403);

  const owner = await loginAs('boss');
  const created = await owner.post('/clubs', body);
  assert.equal(created.status, 201);
  assert.equal(created.body.club.shortName, 'new-club', 'short names are lowercased');
  assert.equal(created.body.club.defaultConePenaltyMs, 2000);
  assert.equal(created.body.club.uniqueNumberPerClass, false);
  const audit = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'club.create'");
  assert.equal(audit.get()?.n, 1);

  const dup = await owner.post('/clubs', { name: 'Again', shortName: 'home' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.fields.shortName, 'Another club already uses this short name');

  const bad = await owner.post('/clubs', {
    name: '',
    shortName: 'has space',
    defaultConePenaltyMs: 1.5,
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), [
    'defaultConePenaltyMs',
    'name',
    'shortName',
  ]);
});

test('club admins read and change their own club settings only', async (t) => {
  const { db, club, other, loginAs } = await setup(t);
  const admin = await loginAs('admin');

  const read = await admin.get(`/clubs/${club.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.club.name, 'Home Solo');

  const changed = await admin.patch(`/clubs/${club.id}`, {
    name: 'Home Solo Club',
    shortName: 'home-solo',
    defaultConePenaltyMs: 1000,
    uniqueNumberPerClass: true,
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(
    {
      name: changed.body.club.name,
      shortName: changed.body.club.shortName,
      defaultConePenaltyMs: changed.body.club.defaultConePenaltyMs,
      uniqueNumberPerClass: changed.body.club.uniqueNumberPerClass,
    },
    {
      name: 'Home Solo Club',
      shortName: 'home-solo',
      defaultConePenaltyMs: 1000,
      uniqueNumberPerClass: true,
    },
  );
  const partial = await admin.patch(`/clubs/${club.id}`, { uniqueNumberPerClass: false });
  assert.equal(partial.body.club.name, 'Home Solo Club', 'other fields are kept');
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'club.update'").get()?.n,
    2,
  );

  // Keeping its own short name is fine; taking another club's isn't.
  assert.equal((await admin.patch(`/clubs/${club.id}`, { shortName: 'home-solo' })).status, 200);
  assert.equal((await admin.patch(`/clubs/${club.id}`, { shortName: 'away' })).status, 409);
  assert.equal((await admin.patch(`/clubs/${club.id}`, {})).status, 400);
  assert.equal(
    (await admin.patch(`/clubs/${club.id}`, { defaultConePenaltyMs: 20_000 })).status,
    400,
  );

  assert.equal((await admin.get(`/clubs/${other.id}`)).status, 403);
  assert.equal((await admin.patch(`/clubs/${other.id}`, { name: 'Mine now' })).status, 403);
});

test('club settings need club.manage; the owner can reach any club', async (t) => {
  const { url, club, other, loginAs } = await setup(t);
  const keeper = await loginAs('timing');
  assert.equal((await keeper.get(`/clubs/${club.id}`)).status, 403);
  assert.equal((await keeper.patch(`/clubs/${club.id}`, { name: 'Nope' })).status, 403);
  assert.equal((await apiClient(url).patch(`/clubs/${club.id}`, { name: 'Nope' })).status, 401);

  const owner = await loginAs('boss');
  assert.equal((await owner.patch(`/clubs/${other.id}`, { name: 'Away Club' })).status, 200);
  assert.equal((await owner.get('/clubs/999')).status, 404);
  assert.equal((await owner.patch('/clubs/999', { name: 'Ghost' })).status, 404);
});
