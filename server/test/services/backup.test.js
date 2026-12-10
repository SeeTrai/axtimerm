// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { listMigrations, migrate, schemaVersion } from '../../src/db/migrate.js';
import { makeCopy, readCopyMeta } from '../../src/db/replicaCopy.js';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { replicaLogRepo } from '../../src/db/repos/replicaLog.js';
import { openDatabase } from '../../src/db/sqlite.js';
import {
  backupsToPrune,
  createBackupService,
  parseBackupName,
  readBackup,
} from '../../src/services/backup.js';
import { BACKUP_FOLDER, COPY_FILE } from '../../src/usb/drives.js';
import { testDb } from '../helpers/db.js';
import { memoryLogger } from '../helpers/log.js';
import { tempDir } from '../helpers/tmp.js';

const T0 = Date.parse('2026-06-01T08:00:00Z');

/** @param {import('node:test').TestContext} t @param {Partial<Parameters<typeof createBackupService>[0]>} [over] */
function setup(t, over = {}) {
  let now = T0;
  const db = testDb(t, { clock: () => now });
  const dataDir = path.dirname(db.path);
  let restored = 0;
  /** @type {string[]} */
  const hooks = [];
  const service = createBackupService({
    db,
    dataDir,
    version: '3.0.0-test',
    log: memoryLogger(),
    clock: () => now,
    beforeSwap: () => {
      hooks.push('pause');
    },
    afterSwap: (swapped) => {
      hooks.push(swapped ? 'resume restored' : 'resume unchanged');
      if (swapped) restored++;
      assert.ok(service.restoring, 'other requests wait while the data is swapped');
    },
    ...over,
  });
  return {
    db,
    dataDir,
    service,
    clubs: clubsRepo(db),
    /** @param {number} ms */
    advance: (ms) => {
      now += ms;
    },
    restoredCount: () => restored,
    hooks,
  };
}

/** @param {string} dataDir @param {string} name */
const fileIn = (dataDir, name) => readFileSync(path.join(dataDir, 'backups', name));

test('a backup holds a manifest, the database and the uploads, with checksums', (t) => {
  const { dataDir, service, clubs } = setup(t);
  clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  mkdirSync(path.join(dataDir, 'uploads', 'events', '1'), { recursive: true });
  writeFileSync(path.join(dataDir, 'uploads', 'events', '1', 'course-map-x.png'), 'png!');

  const item = service.create('manual');
  assert.equal(item.name, 'axtime-20260601-080000-manual.axtbak');
  assert.equal(item.kind, 'manual');
  assert.deepEqual(service.list(), [item]);

  const read = readBackup(fileIn(dataDir, item.name));
  assert.ok(read.ok);
  assert.equal(read.manifest.app, '3.0.0-test');
  assert.equal(read.manifest.schemaVersion, listMigrations().at(-1)?.version);
  assert.deepEqual(read.manifest.clubs, [{ shortName: 'bay', name: 'Bay Solo' }]);
  assert.deepEqual(Object.keys(read.manifest.files).sort(), [
    'axtime.db',
    'uploads/events/1/course-map-x.png',
  ]);
  assert.equal(Buffer.from(read.files['uploads/events/1/course-map-x.png']).toString(), 'png!');
  // No working files left behind.
  assert.deepEqual(readdirSync(path.join(dataDir, 'backups')), [item.name]);
});

test('a backup taken while another connection is writing holds only committed data', (t) => {
  const { db, dataDir, service, clubs } = setup(t);
  clubs.create({ name: 'Committed', shortName: 'done' });
  // Closed here, not in t.after: after hooks run in the order they were added, so the temp
  // folder would be deleted while this connection still holds the file (EPERM on Windows).
  const other = openDatabase(db.path);
  let item;
  try {
    other.exec('BEGIN IMMEDIATE');
    clubsRepo(other).create({ name: 'Half way', shortName: 'half' });
    item = service.create('manual');
    other.exec('COMMIT');
  } finally {
    other.close();
  }

  const read = readBackup(fileIn(dataDir, item.name));
  assert.ok(read.ok);
  assert.deepEqual(
    read.manifest.clubs.map((c) => c.shortName),
    ['done'],
  );
  const copy = path.join(tempDir(t), 'copy.db');
  writeFileSync(copy, read.files['axtime.db']);
  const opened = openDatabase(copy);
  try {
    assert.equal(opened.raw.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.deepEqual(
      clubsRepo(opened)
        .list()
        .map((c) => c.shortName),
      ['done'],
    );
  } finally {
    opened.close();
  }
});

test('restore round trip: data and uploads come back, the old state is kept as a backup', async (t) => {
  const { db, dataDir, service, clubs, advance, restoredCount } = setup(t);
  clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  const uploads = path.join(dataDir, 'uploads');
  mkdirSync(path.join(uploads, 'events', '1'), { recursive: true });
  writeFileSync(path.join(uploads, 'events', '1', 'map.png'), 'old map');
  const saved = service.create('manual');
  // A statement prepared before the restore keeps working after it.
  const count = db.prepare('SELECT COUNT(*) AS n FROM clubs');

  advance(60_000);
  clubs.create({ name: 'Later Club', shortName: 'later' });
  writeFileSync(path.join(uploads, 'events', '1', 'map.png'), 'new map');
  writeFileSync(path.join(uploads, 'stray.png'), 'stray');
  assert.equal(count.get()?.n, 2);

  const done = await service.restore(fileIn(dataDir, saved.name), {
    actor: 'admin',
    source: saved.name,
  });
  assert.ok(done.ok);
  assert.equal(count.get()?.n, 1);
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['bay'],
  );
  assert.equal(readFileSync(path.join(uploads, 'events', '1', 'map.png'), 'utf8'), 'old map');
  assert.ok(!existsSync(path.join(uploads, 'stray.png')));
  assert.equal(restoredCount(), 1);
  assert.ok(!service.restoring);
  assert.ok(!readdirSync(dataDir).some((n) => n.startsWith('uploads.')), 'no staging left behind');

  // What was there before is one restore away.
  assert.equal(done.before, 'axtime-20260601-080100-before-restore.axtbak');
  const before = readBackup(fileIn(dataDir, done.before));
  assert.ok(before.ok);
  assert.deepEqual(
    before.manifest.clubs.map((c) => c.shortName),
    ['bay', 'later'],
  );
  const audit = db
    .prepare("SELECT actor, detail_json FROM audit_log WHERE action = 'backup.restore'")
    .get();
  assert.equal(audit?.actor, 'admin');
  assert.match(String(audit?.detail_json), /"source":"axtime-20260601-080000-manual.axtbak"/);
});

test('restore upgrades a backup from an older version', async (t) => {
  const { db, service } = setup(t);
  const all = listMigrations();
  const oldDir = tempDir(t);
  for (const m of all.slice(0, 3)) copyFileSync(m.file, path.join(oldDir, path.basename(m.file)));
  // A backup made by an older version: its database stops at migration 3.
  const old = openDatabase(path.join(tempDir(t), 'axtime.db'));
  migrate(old, { dir: oldDir });
  const oldService = createBackupService({
    db: old,
    dataDir: tempDir(t),
    version: '3.0.0-old',
    log: memoryLogger(),
    clock: () => T0,
  });
  const made = oldService.create('manual');
  const bytes = readFileSync(path.join(oldService.dir, made.name));
  old.close();

  const done = await service.restore(bytes, { actor: null, source: 'old' });
  assert.ok(done.ok);
  assert.equal(schemaVersion(db), all.at(-1)?.version);
});

/** A backup file built by hand. @param {Record<string, unknown>} manifest @param {Record<string, Uint8Array>} files */
function handmade(manifest, files) {
  return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), ...files });
}

test('restore refuses files that are not backups, damaged, from a newer version or unsafe', async (t) => {
  const { dataDir, service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  const good = unzipSync(fileIn(dataDir, service.create('manual').name));
  const manifest = JSON.parse(Buffer.from(good['manifest.json']).toString());
  const db = good['axtime.db'];
  const who = { actor: null, source: 'test' };

  /** @param {Uint8Array} bytes */
  const problem = async (bytes) => {
    const done = await service.restore(bytes, who);
    assert.equal(done.ok, false);
    return 'problem' in done ? done.problem : '';
  };
  assert.match(await problem(strToU8('hello')), /not an AXti.me backup/);
  assert.match(await problem(handmade({ format: 'other' }, {})), /not an AXti.me backup/);
  assert.match(
    await problem(handmade({ ...manifest, schemaVersion: 999, app: '9.0.0' }, { 'axtime.db': db })),
    /newer version of AXti.me RM \(9\.0\.0\)/,
  );
  const tampered = new Uint8Array(db);
  tampered[200] ^= 1;
  assert.match(await problem(handmade(manifest, { 'axtime.db': tampered })), /damaged: axtime.db/);
  const evil = strToU8('x');
  assert.match(
    await problem(
      handmade(
        {
          ...manifest,
          files: { ...manifest.files, 'uploads/../../evil.js': { bytes: 1, sha256: '' } },
        },
        { 'axtime.db': db, 'uploads/../../evil.js': evil },
      ),
    ),
    /unexpected file: uploads\/\.\.\/\.\.\/evil\.js/,
  );
  const files = { ...manifest.files };
  // Every file in the zip must be listed and checked.
  assert.match(
    await problem(handmade(manifest, { 'axtime.db': db, 'uploads/extra.png': evil })),
    /unexpected file: uploads\/extra\.png/,
  );
  // A manifest of the wrong shape is refused before anything is used.
  assert.match(
    await problem(
      handmade({ ...manifest, files: { ...files, 'uploads/x.png': null } }, { 'axtime.db': db }),
    ),
    /manifest is not valid/,
  );
  const { clubs: _clubs, ...noClubs } = manifest;
  assert.match(await problem(handmade(noClubs, { 'axtime.db': db })), /manifest is not valid/);
  // A file and a folder of the same name can't both be unpacked.
  const one = strToU8('1');
  const digest = { bytes: 1, sha256: createHash('sha256').update(one).digest('hex') };
  assert.match(
    await problem(
      handmade(
        { ...manifest, files: { ...files, 'uploads/a': digest, 'uploads/a/b': digest } },
        { 'axtime.db': db, 'uploads/a': one, 'uploads/a/b': one },
      ),
    ),
    /unexpected file: uploads\/a$/,
  );
  // A small file that unpacks to something huge is refused from the zip's directory.
  const bomb = zipSync({
    'manifest.json': strToU8('{}'),
    'axtime.db': new Uint8Array(64 * 2 ** 20),
  });
  assert.ok(bomb.length < 2 ** 20);
  assert.match(await problem(bomb), /unpacks to far more than its size/);
  // Nothing was changed by the refusals, and nothing was paused.
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['bay'],
  );
  assert.equal(service.list().length, 1);
  assert.deepEqual(hooks, []);
});

test('a restore waits for changes already under way, and new ones are turned away meanwhile', async (t) => {
  const { dataDir, service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  const saved = service.create('manual');
  const release = service.holdRequest();
  const restoring = service.restore(fileIn(dataDir, saved.name), { actor: null, source: 'x' });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(service.restoring);
  assert.deepEqual(hooks, [], 'nothing swapped while a change is still running');
  release();
  release(); // twice is harmless
  const done = await restoring;
  assert.ok(done.ok);
  assert.deepEqual(hooks, ['pause', 'resume restored']);
});

test('a failed upgrade after the swap puts the old database back and resumes unchanged', async (t) => {
  const { db, dataDir, service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Bay Solo', shortName: 'bay' });
  const saved = service.create('manual');
  clubs.create({ name: 'Later Club', shortName: 'later' });
  const uploads = path.join(dataDir, 'uploads');
  mkdirSync(uploads, { recursive: true });
  writeFileSync(path.join(uploads, 'keep.png'), 'keep');
  // A migrations folder whose next migration fails.
  const broken = tempDir(t);
  for (const m of listMigrations()) copyFileSync(m.file, path.join(broken, path.basename(m.file)));
  const next = (listMigrations().at(-1)?.version ?? 0) + 1;
  writeFileSync(path.join(broken, `${String(next).padStart(3, '0')}_broken.sql`), 'NOT SQL;');
  const failing = createBackupService({
    db,
    dataDir,
    version: '3.0.0-test',
    log: memoryLogger(),
    migrationsDir: broken,
    beforeSwap: () => {
      hooks.push('pause');
    },
    afterSwap: (swapped) => {
      hooks.push(swapped ? 'resume restored' : 'resume unchanged');
    },
  });
  await assert.rejects(failing.restore(fileIn(dataDir, saved.name), { actor: null, source: 'x' }));
  assert.deepEqual(hooks, ['pause', 'resume unchanged']);
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['bay', 'later'],
  );
  assert.equal(readFileSync(path.join(uploads, 'keep.png'), 'utf8'), 'keep');
  assert.ok(!failing.restoring);
  // The change log carries on: later writes are still recorded.
  const before = replicaLogRepo(db).last()?.seq ?? 0;
  clubs.create({ name: 'After Club', shortName: 'after' });
  assert.ok(
    (replicaLogRepo(db).last()?.seq ?? 0) > before,
    'writes after the failed restore are logged',
  );
});

test('two backups made in the same second by two processes get their own names', (t) => {
  const { db, dataDir, service } = setup(t);
  const other = createBackupService({
    db,
    dataDir,
    version: '3.0.0-test',
    log: memoryLogger(),
    clock: () => T0,
  });
  const a = service.create('manual');
  const b = other.create('manual');
  assert.notEqual(a.name, b.name);
  assert.equal(service.list().length, 2);
});

test('automatic backups are kept 14 deep; ones people made are never removed', () => {
  /** @type {import('../../src/services/backup.js').BackupInfo[]} */
  const backups = [];
  for (let day = 1; day <= 16; day++) {
    const d = String(day).padStart(2, '0');
    backups.push({
      name: `axtime-202606${d}-020000-daily.axtbak`,
      kind: 'daily',
      bytes: 1,
      createdAt: day,
    });
  }
  backups.push({
    name: 'axtime-20260101-020000-manual.axtbak',
    kind: 'manual',
    bytes: 1,
    createdAt: 0,
  });
  assert.deepEqual(backupsToPrune(backups), [
    'axtime-20260602-020000-daily.axtbak',
    'axtime-20260601-020000-daily.axtbak',
  ]);
});

test('backup names carry their kind and time', () => {
  assert.deepEqual(parseBackupName('axtime-20260601-080000-2-before-upgrade.axtbak'), {
    kind: 'before-upgrade',
    createdAt: T0,
  });
  assert.equal(parseBackupName('../axtime-20260601-080000-manual.axtbak'), null);
  assert.equal(parseBackupName('axtime-20260601-080000-manual.axtbak.partial'), null);
});

test('the daily backup runs when the newest backup is a day old', (t) => {
  const { service, advance } = setup(t);
  assert.equal(service.dailyIfDue()?.kind, 'daily');
  advance(23 * 60 * 60 * 1000);
  assert.equal(service.dailyIfDue(), null);
  advance(60 * 60 * 1000);
  assert.equal(service.dailyIfDue()?.name, 'axtime-20260602-080000-daily.axtbak');
  // Two in the same second get distinct names.
  assert.equal(service.create('manual').name, 'axtime-20260602-080000-manual.axtbak');
  assert.equal(service.create('manual').name, 'axtime-20260602-080000-2-manual.axtbak');
});

/**
 * A USB live backup as the writer leaves it on a stick (P12.5): the copy, its manifest and the
 * uploads, made from another computer's database.
 * @param {import('node:test').TestContext} t
 */
function aUsbBackup(t) {
  const other = testDb(t, { clock: () => T0 });
  clubsRepo(other).create({ name: 'Stick Club', shortName: 'stick' });
  const drive = tempDir(t);
  const folder = path.join(drive, BACKUP_FOLDER);
  mkdirSync(path.join(folder, 'uploads', 'events', '1'), { recursive: true });
  makeCopy({
    source: other,
    target: path.join(folder, COPY_FILE),
    sourceInstall: 'club-laptop-id',
    now: T0 + 5_000,
  });
  writeFileSync(
    path.join(folder, 'manifest.json'),
    JSON.stringify({ installId: 'club-laptop-id', computer: 'club-laptop', clubs: ['stick'] }),
  );
  writeFileSync(path.join(folder, 'uploads', 'events', '1', 'map.png'), 'stick map');
  return { other, drive, folder, dbFile: path.join(folder, COPY_FILE) };
}

test('a USB backup restores from its folder: data, uploads, a before-restore backup', async (t) => {
  const { db, dataDir, service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Here Club', shortName: 'here' });
  const uploads = path.join(dataDir, 'uploads');
  mkdirSync(uploads, { recursive: true });
  writeFileSync(path.join(uploads, 'stray.png'), 'stray');
  const { folder } = aUsbBackup(t);

  const done = await service.restoreUsb(folder, { actor: 'admin', source: 'USB SANDISK' });
  assert.ok(done.ok, 'problem' in done ? done.problem : '');
  assert.equal(done.manifest.app, 'USB backup from club-laptop');
  assert.equal(done.manifest.createdAt, new Date(T0 + 5_000).toISOString());
  assert.deepEqual(
    done.manifest.clubs.map((c) => c.shortName),
    ['stick'],
  );
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['stick'],
  );
  assert.equal(readFileSync(path.join(uploads, 'events', '1', 'map.png'), 'utf8'), 'stick map');
  assert.ok(!existsSync(path.join(uploads, 'stray.png')));
  assert.deepEqual(hooks, ['pause', 'resume restored']);
  // The restored database is a live one again: its triggers work and it is no copy.
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'replica_meta'").get()?.n,
    0,
  );
  const before = readBackup(fileIn(dataDir, done.before));
  assert.ok(before.ok);
  assert.deepEqual(
    before.manifest.clubs.map((c) => c.shortName),
    ['here'],
  );
  const audit = db
    .prepare("SELECT actor, detail_json FROM audit_log WHERE action = 'backup.restore'")
    .get();
  assert.equal(audit?.actor, 'admin');
  assert.match(String(audit?.detail_json), /"source":"USB SANDISK"/);
});

test('a USB backup is found from the drive or its database file too; the stick is only read', async (t) => {
  const { service, clubs } = setup(t);
  const { drive, dbFile } = aUsbBackup(t);
  const bytes = readFileSync(dbFile);
  const who = { actor: null, source: 'test' };
  assert.ok((await service.restoreUsb(drive, who)).ok);
  clubs.create({ name: 'Between', shortName: 'between' });
  assert.ok((await service.restoreUsb(dbFile, who)).ok);
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['stick'],
  );
  assert.deepEqual(readFileSync(dbFile), bytes, 'the copy on the stick is unchanged');
  assert.ok(readCopyMeta(dbFile), 'and still a copy');
});

test('a USB backup left half written by a pulled stick is rolled back, the stick untouched', async (t) => {
  const { db, service, clubs } = setup(t);
  const { dbFile } = aUsbBackup(t);
  // As in replicaCopy.test.js: a tiny cache writes pages before COMMIT, the originals sit in
  // the journal; the "pulled" files are copied in that state.
  const pulledDir = path.join(tempDir(t), BACKUP_FOLDER);
  mkdirSync(pulledDir);
  const pulled = path.join(pulledDir, COPY_FILE);
  const writing = openDatabase(dbFile, { copy: true });
  try {
    writing.raw.exec('PRAGMA cache_size = 1');
    writing.raw.exec('BEGIN IMMEDIATE');
    const insert = writing.prepare(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, 0)',
    );
    for (let i = 0; i < 300; i++) insert.run(`junk${i}`, JSON.stringify('x'.repeat(500)));
    copyFileSync(dbFile, pulled);
    copyFileSync(`${dbFile}-journal`, `${pulled}-journal`);
    writing.raw.exec('ROLLBACK');
  } finally {
    writing.close();
  }
  const journal = readFileSync(`${pulled}-journal`);

  const done = await service.restoreUsb(pulledDir, { actor: null, source: 'test' });
  assert.ok(done.ok, 'problem' in done ? done.problem : '');
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['stick'],
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'junk%'").get()?.n, 0);
  assert.deepEqual(readFileSync(`${pulled}-journal`), journal, 'the journal on the stick stays');
});

test('a USB restore refuses what is not a USB backup, or one from a newer version', async (t) => {
  const { service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Here Club', shortName: 'here' });
  const who = { actor: null, source: 'test' };
  /** @param {string} location */
  const problem = async (location) => {
    const done = await service.restoreUsb(location, who);
    assert.equal(done.ok, false);
    return 'problem' in done ? done.problem : '';
  };
  const empty = tempDir(t);
  assert.match(await problem(empty), /no AXti.me USB backup/);
  assert.match(await problem(path.join(empty, 'nothing')), /Nothing at/);
  // A live database (no copy marks) is not a USB backup.
  const live = path.join(tempDir(t), COPY_FILE);
  const liveDb = openDatabase(live);
  migrate(liveDb);
  liveDb.close();
  assert.match(await problem(live), /no AXti.me USB backup/);

  const { dbFile } = aUsbBackup(t);
  const newer = openDatabase(dbFile, { copy: true });
  try {
    newer.raw.exec(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, 'x', 0)",
    );
  } finally {
    newer.close();
  }
  assert.match(await problem(dbFile), /newer version of AXti.me RM/);
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['here'],
  );
  assert.deepEqual(hooks, [], 'nothing was paused for a refused restore');
});

test('a USB restore asked again just before the swap is refused when no longer allowed', async (t) => {
  const { service, clubs, hooks } = setup(t);
  clubs.create({ name: 'Here Club', shortName: 'here' });
  const { folder } = aUsbBackup(t);
  const done = await service.restoreUsb(folder, {
    actor: null,
    source: 'test',
    stillAllowed: () => 'This install is already set up',
  });
  assert.deepEqual(done, {
    ok: false,
    code: 'conflict',
    problem: 'This install is already set up',
  });
  assert.deepEqual(
    clubs.list().map((c) => c.shortName),
    ['here'],
  );
  assert.deepEqual(hooks, []);
  assert.ok(!service.restoring);
});
