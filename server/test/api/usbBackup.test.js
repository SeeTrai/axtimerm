// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { makeCopy, readCopyMeta } from '../../src/db/replicaCopy.js';
import { BACKUP_FOLDER, COPY_FILE } from '../../src/usb/drives.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { testDb } from '../helpers/db.js';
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

/**
 * Another computer's USB backup on a stick under `root` (P12.5): a club 'stick' and an owner
 * 'stickowner' who signs in after the restore.
 * @param {import('node:test').TestContext} t @param {string} root
 */
async function aStickWithBackup(t, root) {
  const other = testDb(t);
  aClub(other, { name: 'Stick Club', shortName: 'stick' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(other, { clubId: null, username: 'stickowner', role: 'owner', passwordHash });
  const drive = path.join(root, 'OLDSTICK');
  const folder = path.join(drive, BACKUP_FOLDER);
  mkdirSync(folder, { recursive: true });
  makeCopy({
    source: other,
    target: path.join(folder, COPY_FILE),
    sourceInstall: 'club-laptop-id',
    now: Date.parse('2026-06-13T15:00:00Z'),
  });
  writeFileSync(
    path.join(folder, 'manifest.json'),
    JSON.stringify({ installId: 'club-laptop-id', computer: 'club-laptop', clubs: ['stick'] }),
  );
  return { drive, dbFile: path.join(folder, COPY_FILE) };
}

test('USB restore from the Backups page: owner only, a listed drive with a backup', async (t) => {
  const { url, db, stick, loginAs } = await setup(t);
  const root = path.dirname(stick);
  const { drive, dbFile } = await aStickWithBackup(t, root);
  const keeper = await loginAs('keeper');
  assert.equal((await keeper.post('/usb-backup/restore', { drive })).status, 403);
  assert.equal((await apiClient(url).post('/usb-backup/restore', { drive })).status, 401);

  const owner = await loginAs('owner');
  const listed = await owner.get('/usb-backup/drives');
  const found = listed.body.drives.find((/** @type {{ path: string }} */ d) => d.path === drive);
  assert.equal(found.backup.computer, 'club-laptop');
  assert.deepEqual(found.backup.clubs, ['stick']);
  assert.equal(typeof listed.body.lastChangeAt, 'number', 'when the data here last changed');
  assert.equal((await owner.post('/usb-backup/restore', {})).status, 400);
  assert.equal((await owner.post('/usb-backup/restore', { drive, x: 1 })).status, 400);
  assert.equal((await owner.post('/usb-backup/restore', { drive: '/etc' })).status, 400);
  const empty = await owner.post('/usb-backup/restore', { drive: stick });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error.fields.drive, /USB backup/);

  const done = await owner.post('/usb-backup/restore', { drive });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.restored.app, 'USB backup from club-laptop');
  assert.deepEqual(
    done.body.restored.clubs.map((/** @type {{ shortName: string }} */ c) => c.shortName),
    ['stick'],
  );
  assert.match(done.body.before, /before-restore/);
  // The stick carries on as this computer's live backup, with a fresh copy of the restored data.
  assert.equal(done.body.status.folder, path.join(drive, BACKUP_FOLDER));
  assert.ok(
    db.prepare("SELECT 1 FROM clubs WHERE short_name = 'stick'").get(),
    'the restored data is in use',
  );
  // The restored database has its own accounts: the owner from the stick signs in.
  const stickOwner = apiClient(url);
  const login = await stickOwner.post('/auth/login', {
    username: 'stickowner',
    password: PASSWORD,
  });
  assert.equal(login.status, 200);
  await until(
    async () => (await stickOwner.get('/usb-backup')).body.status.state === 'ok',
    'the fresh copy',
  );
  assert.notEqual(readCopyMeta(dbFile)?.sourceInstall, 'club-laptop-id');
  const again = await stickOwner.post('/usb-backup/restore', { drive });
  assert.equal(again.status, 409, 'the stick in use already holds this data');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'backup.restore'").get());
});

test('setup wizard: a fresh install offers and restores a USB backup, once', async (t) => {
  const root = tempDir(t);
  mkdirSync(path.join(root, 'SANDISK'));
  const { drive } = await aStickWithBackup(t, root);
  const { url } = await startTestServer(t, { env: { AXTIME_USB_ROOTS: root } });
  const api = apiClient(url);

  const offered = await api.get('/setup/usb-backups');
  assert.equal(offered.status, 200);
  const mine = offered.body.backups.filter((/** @type {{ drive: string }} */ b) =>
    b.drive.startsWith(root),
  );
  assert.deepEqual(
    mine.map((/** @type {{ label: string }} */ b) => b.label),
    ['OLDSTICK'],
  );
  assert.equal(mine[0].backup.computer, 'club-laptop');
  assert.equal((await api.post('/setup/usb-restore', {})).status, 400);
  assert.equal(
    (await api.post('/setup/usb-restore', { drive: path.join(root, 'SANDISK') })).status,
    400,
  );

  const done = await api.post('/setup/usb-restore', { drive });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await api.get('/setup/status')).body.needsSetup, false);
  assert.equal((await api.get('/setup/usb-backups')).status, 409);
  assert.equal((await api.post('/setup/usb-restore', { drive })).status, 409);
  const login = await api.post('/auth/login', { username: 'stickowner', password: PASSWORD });
  assert.equal(login.status, 200);
});
