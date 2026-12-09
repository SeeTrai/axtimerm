// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const VALID = {
  club: { name: 'Example Solo Club', shortName: 'ExSolo' },
  admin: { username: 'chief', password: 'long enough password', displayName: 'Chief Steward' },
};

test('a fresh install needs setup; setup creates the club and owner and logs in', async (t) => {
  const { url, running } = await startTestServer(t);
  const api = apiClient(url);
  assert.deepEqual((await api.get('/setup/status')).body, { needsSetup: true });

  const res = await api.post('/setup', VALID);
  assert.equal(res.status, 201);
  assert.match(
    res.headers.get('set-cookie') ?? '',
    /^axt_sid=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600$/,
  );
  assert.equal(res.body.me.role, 'owner');
  assert.equal(res.body.me.user.username, 'chief');
  assert.equal(res.body.me.user.displayName, 'Chief Steward');
  assert.ok(res.body.me.permissions.includes('club.manage'));
  assert.equal(res.body.club.shortName, 'exsolo', 'short names are lowercased');
  assert.ok(Array.isArray(res.body.urls) && res.body.urls.length > 0);

  assert.deepEqual((await api.get('/setup/status')).body, { needsSetup: false });
  assert.equal((await api.get('/auth/me')).body.user.username, 'chief');
  const audit = running.db
    .prepare("SELECT action FROM audit_log WHERE action = 'setup.complete'")
    .get();
  assert.ok(audit, 'setup is audited');
});

test('setup can only happen once', async (t) => {
  const { url } = await startTestServer(t);
  assert.equal((await apiClient(url).post('/setup', VALID)).status, 201);
  const again = await apiClient(url).post('/setup', {
    ...VALID,
    club: { name: 'Another', shortName: 'other' },
  });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'conflict');
});

test('setup validates every field', async (t) => {
  const { url } = await startTestServer(t);
  const res = await apiClient(url).post('/setup', {
    club: { name: '', shortName: 'has spaces' },
    admin: { username: 'x', password: 'short', email: 'not-an-email' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'validation');
  assert.deepEqual(Object.keys(res.body.error.fields).sort(), [
    'admin.email',
    'admin.password',
    'admin.username',
    'club.name',
    'club.shortName',
  ]);
  assert.deepEqual((await apiClient(url).get('/setup/status')).body, { needsSetup: true });
});
