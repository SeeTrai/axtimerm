// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { replaceDatabase, snapshotDatabase } from '../../src/db/backup.js';
import { resumeChangeLog } from '../../src/db/migrate.js';
import { makeCopy, readCopyMeta } from '../../src/db/replicaCopy.js';
import { replicaLogRepo } from '../../src/db/repos/replicaLog.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { openDatabase } from '../../src/db/sqlite.js';
import {
  BEHIND_AFTER_MS,
  createUsbBackupService,
  STUCK_AFTER_MS,
} from '../../src/services/usbBackup.js';
import { BACKUP_FOLDER, COPY_FILE, listDrives } from '../../src/usb/drives.js';
import { testDb } from '../helpers/db.js';
import { dumpTables } from '../helpers/replica.js';
import { tempDir } from '../helpers/tmp.js';

const INSTALL = { id: 'this-computer', name: 'Timing laptop' };

/**
 * Waits for the real writer (a few milliseconds normally).
 * @param {() => boolean} ready
 * @param {string} what
 */
async function until(ready, what) {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** @param {import('node:test').TestContext} t @param {object} [options] */
function setup(t, options = {}) {
  const db = testDb(t);
  const root = tempDir(t);
  const dataDir = tempDir(t);
  const stick = path.join(root, 'SANDISK');
  mkdirSync(stick);
  const usb = createUsbBackupService({
    db,
    dataDir,
    install: INSTALL,
    listDrives: () => listDrives({ env: {}, extraRoots: [root], systemMounts: false }),
    ...options,
  });
  t.after(() => usb.stop());
  const folder = path.join(stick, BACKUP_FOLDER);
  const copyFile = path.join(folder, COPY_FILE);
  const upToDate = () => usb.status().state === 'ok' && usb.status().seq === usb.status().latestSeq;
  return { db, root, dataDir, stick, folder, copyFile, usb, upToDate };
}

/** @param {string} file */
function copyTables(file) {
  const copy = openDatabase(file, { copy: true });
  try {
    return dumpTables(copy);
  } finally {
    copy.close();
  }
}

test('off until a drive is chosen; only a listed drive can be', async (t) => {
  const { usb, root } = setup(t);
  usb.start();
  assert.equal(usb.status().state, 'off');
  assert.equal(usb.status().warning, false);
  assert.deepEqual(
    (await usb.drives()).map((d) => d.label),
    ['SANDISK'],
  );
  assert.equal(await usb.choose(path.join(root, 'not-a-drive')), false);
  assert.equal(await usb.choose('/etc'), false);
  assert.equal(usb.status().state, 'off');
});

test('a chosen drive gets a copy that follows every write', async (t) => {
  const { db, usb, stick, folder, copyFile, dataDir, upToDate } = setup(t);
  settingsRepo(db).set('before', 1);
  mkdirSync(path.join(dataDir, 'uploads', 'events', '7'), { recursive: true });
  writeFileSync(path.join(dataDir, 'uploads', 'map.png'), 'png');
  // Course maps live in a folder per event.
  writeFileSync(path.join(dataDir, 'uploads', 'events', '7', 'course-map-1.png'), 'map');
  usb.start();
  assert.equal(await usb.choose(stick), true);
  await until(upToDate, 'the first copy');
  assert.equal(readCopyMeta(copyFile)?.sourceInstall, INSTALL.id);
  assert.match(readFileSync(path.join(folder, 'README.txt'), 'utf8'), /live copy of AXti\.me/);
  assert.equal(
    JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8')).computer,
    'Timing laptop',
  );
  assert.equal(readFileSync(path.join(folder, 'uploads', 'map.png'), 'utf8'), 'png');
  assert.equal(
    readFileSync(path.join(folder, 'uploads', 'events', '7', 'course-map-1.png'), 'utf8'),
    'map',
  );

  for (let i = 0; i < 20; i++) settingsRepo(db).set(`k${i}`, i);
  await until(upToDate, 'the new changes');
  assert.deepEqual(copyTables(copyFile), dumpTables(db));
  assert.equal(usb.status().warning, false);
  assert.ok((usb.status().bytes ?? 0) > 0, 'says how big the copy is');
  // The log keeps what the drive hasn't got yet.
  assert.equal(usb.keepFromSeq(), (replicaLogRepo(db).last()?.seq ?? 0) + 1);
});

test('a pulled drive raises the warning; plugged back in, it catches up', async (t) => {
  // Pulled out is "the folder isn't there". Windows can't delete a folder with an open file, so
  // the test says it is gone instead of deleting it (the e2e spec moves a real one away).
  let pulled = false;
  const { db, usb, stick, copyFile, upToDate } = setup(t, {
    exists: (/** @type {string} */ dir) => !pulled && existsSync(dir),
  });
  usb.start();
  await usb.choose(stick);
  await until(upToDate, 'the first copy');

  pulled = true;
  settingsRepo(db).set('while-away', 1);
  await usb.check();
  await until(() => usb.status().state === 'problem', 'the warning');
  assert.equal(usb.status().warning, true);
  assert.match(usb.status().message, /removed/);

  pulled = false;
  await usb.check();
  await until(upToDate, 'catching up');
  assert.equal(usb.status().warning, false);
  assert.deepEqual(copyTables(copyFile), dumpTables(db));
});

test('removed safely: everything written, then it waits for the drive to come back', async (t) => {
  const { db, usb, stick, copyFile, upToDate } = setup(t);
  usb.start();
  await usb.choose(stick);
  await until(upToDate, 'the first copy');
  settingsRepo(db).set('last', 1);
  await usb.removeSafely();
  assert.equal(usb.status().state, 'removed-safely');
  assert.equal(usb.status().warning, false);
  assert.equal(readCopyMeta(copyFile)?.seq, replicaLogRepo(db).last()?.seq);

  // Pulled out, then plugged in again later: it carries on by itself.
  rmSync(stick, { recursive: true, force: true });
  await usb.check();
  mkdirSync(path.join(stick, BACKUP_FOLDER), { recursive: true });
  await usb.check();
  await until(upToDate, 'carrying on');
});

test('a backup another computer left on the drive is kept until someone says replace', async (t) => {
  const { usb, stick, folder, copyFile, upToDate } = setup(t);
  const other = testDb(t);
  mkdirSync(folder);
  makeCopy({ source: other, target: copyFile, sourceInstall: 'another-computer', now: 1 });
  usb.start();
  await usb.choose(stick);
  await until(() => usb.status().problem?.code === 'foreign', 'the refusal');
  assert.equal(readCopyMeta(copyFile)?.sourceInstall, 'another-computer');
  assert.equal(usb.status().warning, true);

  await usb.choose(stick, { replace: true });
  await until(upToDate, 'the replacement');
  assert.equal(readCopyMeta(copyFile)?.sourceInstall, INSTALL.id);
});

test('a writer that stops answering is reported and replaced', async (t) => {
  let now = 1_000_000;
  /** @type {any[]} */
  const workers = [];
  const { usb, stick } = setup(t, {
    clock: () => now,
    createWorker: () => {
      const fake = Object.assign(new EventEmitter(), {
        postMessage(/** @type {{ type: string }} */ m) {
          if (m.type === 'stop') fake.emit('exit');
        },
        async terminate() {
          fake.emit('exit');
          return 0;
        },
      });
      workers.push(fake);
      return fake;
    },
  });
  usb.start();
  await usb.choose(stick);
  assert.equal(workers.length, 1);
  now += STUCK_AFTER_MS + 1;
  await usb.check();
  assert.equal(usb.status().problem?.code, 'stuck');
  assert.equal(usb.status().warning, true);
  await usb.check();
  assert.equal(workers.length, 2);
});

test('falling behind turns the warning on after a while', async (t) => {
  let now = 1_000_000;
  /** @type {any} */
  let fake;
  const { db, usb, stick } = setup(t, {
    clock: () => now,
    createWorker: () => {
      fake = Object.assign(new EventEmitter(), {
        postMessage(/** @type {{ type: string }} */ m) {
          if (m.type === 'stop') fake.emit('exit');
        },
        async terminate() {},
      });
      return fake;
    },
  });
  usb.start();
  await usb.choose(stick);
  settingsRepo(db).set('a', 1);
  fake.emit('message', { type: 'status', seq: 0, copiedAt: now, snapshotted: true });
  assert.equal(usb.status().state, 'copying');
  assert.equal(usb.status().warning, false);
  now += BEHIND_AFTER_MS + 1;
  fake.emit('message', { type: 'heartbeat' });
  assert.equal(usb.status().warning, true);
  assert.match(usb.status().message, /changes behind/);
});

test('turned off, the drive is left as it is', async (t) => {
  const { usb, stick, copyFile, upToDate } = setup(t);
  usb.start();
  await usb.choose(stick);
  await until(upToDate, 'the first copy');
  await usb.turnOff();
  assert.equal(usb.status().state, 'off');
  assert.ok(existsSync(copyFile));
  assert.equal(usb.keepFromSeq(), Number.POSITIVE_INFINITY);
});

test('a drive that stops answering is reported, and the server never waits for it', async (t) => {
  let now = 1_000_000;
  /** @type {(value: boolean) => void} */
  let answer = () => {};
  let hang = false;
  const { usb, stick, upToDate } = setup(t, {
    clock: () => now,
    exists: (/** @type {string} */ dir) =>
      hang
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(existsSync(dir)),
  });
  usb.start();
  await usb.choose(stick);
  await until(upToDate, 'the first copy');
  hang = true;
  const first = usb.check(); // asks, and the drive doesn't answer
  now += STUCK_AFTER_MS + 1;
  await usb.check(); // still no answer: stuck
  assert.equal(usb.status().problem?.code, 'stuck');
  assert.equal(usb.status().warning, true);
  answer(true);
  await first;
});

test('removing safely is only called safe when everything reached the drive', async (t) => {
  /** @type {EventEmitter & { postMessage: (m: { type: string }) => void, terminate: () => Promise<void>, once: any }} */
  let fake = /** @type {any} */ (null);
  const { db, usb, stick } = setup(t, {
    createWorker: () => {
      fake = Object.assign(new EventEmitter(), {
        postMessage(/** @type {{ type: string }} */ m) {
          if (m.type === 'stop') {
            fake.emit('message', { type: 'stopped', ok: false, message: 'the drive is full' });
          }
        },
        async terminate() {},
      });
      return fake;
    },
  });
  usb.start();
  await usb.choose(stick);
  settingsRepo(db).set('a', 1);
  assert.equal(await usb.removeSafely(), false);
  assert.notEqual(usb.status().state, 'removed-safely');
  assert.equal(usb.status().warning, true);
  assert.match(usb.status().message, /Not everything reached the USB drive: the drive is full/);
});

test('a copy ahead of the database (an older backup restored here) starts again', async (t) => {
  const { db, usb, stick, copyFile } = setup(t);
  settingsRepo(db).set('a', 1);
  const older = path.join(tempDir(t), 'older.db');
  snapshotDatabase(db, older);
  usb.start();
  await usb.choose(stick);
  for (let i = 0; i < 5; i++) settingsRepo(db).set(`later${i}`, i);
  await until(
    () => readCopyMeta(copyFile)?.seq === replicaLogRepo(db).last()?.seq,
    'the copy of the newer data',
  );
  await replaceDatabase(db, older);
  resumeChangeLog(db);
  settingsRepo(db).set('after-restore', 1);
  await until(() => {
    try {
      return JSON.stringify(copyTables(copyFile)) === JSON.stringify(dumpTables(db));
    } catch {
      return false;
    }
  }, 'a fresh copy of the restored data');
});
