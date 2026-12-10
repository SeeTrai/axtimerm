// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { BACKUP_FOLDER, COPY_FILE } from '../../src/usb/drives.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';
import { tempDir } from '../helpers/tmp.js';

const PASSWORD = 'a long test password';

/** @param {() => Promise<boolean>} ready @param {string} what */
async function until(ready, what) {
  const deadline = Date.now() + 10_000;
  while (!(await ready())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const root = tempDir(t);
  const stick = path.join(root, 'SANDISK');
  mkdirSync(stick);
  const { url, running } = await startTestServer(t, { env: { AXTIME_USB_ROOTS: root } });
  const { db } = running;
  const club = aClub(db);
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'keeper', role: 'time_keeper', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, stick, loginAs };
}

test('USB backup: anyone signed in sees the status; only the owner chooses a drive', async (t) => {
  const { url, db, stick, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get('/usb-backup')).status, 401);
  const keeper = await loginAs('keeper');
  const seen = await keeper.get('/usb-backup');
  assert.equal(seen.status, 200);
  assert.equal(seen.body.status.state, 'off');
  assert.equal((await keeper.get('/usb-backup/drives')).status, 403);
  assert.equal((await keeper.put('/usb-backup', { drive: stick })).status, 403);
  assert.equal((await keeper.post('/usb-backup/remove', {})).status, 403);
  assert.equal((await keeper.del('/usb-backup')).status, 403);

  const owner = await loginAs('owner');
  const drives = await owner.get('/usb-backup/drives');
  // The computer's own mounts may be listed too; the test drive must be.
  assert.ok(drives.body.drives.some((/** @type {{ path: string }} */ d) => d.path === stick));
  assert.equal((await owner.put('/usb-backup', {})).status, 400);
  assert.equal((await owner.put('/usb-backup', { drive: stick, extra: 1 })).status, 400);
  const elsewhere = await owner.put('/usb-backup', { drive: '/etc' });
  assert.equal(elsewhere.status, 400);
  assert.ok(elsewhere.body.error.fields.drive);

  const chosen = await owner.put('/usb-backup', { drive: stick });
  assert.equal(chosen.status, 200);
  assert.equal(chosen.body.status.enabled, true);
  await until(
    async () => (await keeper.get('/usb-backup')).body.status.state === 'ok',
    'the first copy',
  );
  assert.ok(existsSync(path.join(stick, BACKUP_FOLDER, COPY_FILE)));

  const removed = await owner.post('/usb-backup/remove', {});
  assert.equal(removed.body.status.state, 'removed-safely');
  assert.equal((await owner.post('/usb-backup/remove', { x: 1 })).status, 400);
  const off = await owner.del('/usb-backup');
  assert.equal(off.body.status.state, 'off');
  const actions = db
    .prepare("SELECT action FROM audit_log WHERE action LIKE 'usb_backup.%' ORDER BY action")
    .all()
    .map((row) => row.action);
  assert.deepEqual(actions, ['usb_backup.choose', 'usb_backup.off', 'usb_backup.remove']);
});
