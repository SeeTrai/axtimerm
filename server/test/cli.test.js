// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { verifyPassword } from '../src/auth/password.js';
import { resetPassword } from '../src/cli/resetPassword.js';
import { HELP, runCli } from '../src/cli.js';
import { migrate } from '../src/db/migrate.js';
import { makeCopy } from '../src/db/replicaCopy.js';
import { clubsRepo } from '../src/db/repos/clubs.js';
import { sessionsRepo } from '../src/db/repos/sessions.js';
import { usersRepo } from '../src/db/repos/users.js';
import { DB_FILE_NAME, openDatabase } from '../src/db/sqlite.js';
import { BACKUP_FOLDER, COPY_FILE } from '../src/usb/drives.js';
import { VERSION } from '../src/version.js';
import { aClub, aUser, TEST_HASH_PARAMS } from './builders.js';
import { aSmallRmBackup, rmBackupZip } from './helpers/rmBackup.js';

/** @param {import('node:test').TestContext} t */
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axtime-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Runs the CLI and collects what it prints. @param {string[]} argv @param {string} [dataDir] */
async function run(argv, dataDir) {
  let out = '';
  let err = '';
  const code = await runCli(argv, {
    env: dataDir ? { AXTIME_DATA_DIR: dataDir } : {},
    cwd: tmpdir(),
    out: (text) => {
      out += `${text}\n`;
    },
    err: (text) => {
      err += `${text}\n`;
    },
  });
  return { code, out, err };
}

/** @param {string} dir @param {(db: import('../src/db/sqlite.js').Db) => void} fn */
function withDb(dir, fn) {
  const db = openDatabase(path.join(dir, DB_FILE_NAME));
  try {
    migrate(db);
    fn(db);
  } finally {
    db.close();
  }
}

test('--version, --help and unknown commands', async () => {
  assert.deepEqual(await run(['--version']), {
    code: 0,
    out: `${VERSION}\n`,
    err: '',
  });
  assert.equal((await run(['--help'])).out, `${HELP}\n`);
  assert.equal((await run(['help'])).code, 0);
  const unknown = await run(['fly']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /Unknown command "fly"/);
  assert.equal((await run(['--nope'])).code, 2);
  assert.equal((await run(['reset-password'])).code, 2);
  assert.equal((await run(['start', 'now'])).code, 2);
  // A mistaken path must not run against the default data folder.
  assert.equal((await run(['demo', '/other/install'])).code, 2);
  assert.equal((await run(['doctor', 'extra'])).code, 2);
  assert.equal((await run(['reset-password', 'chief', '--owner', '--club', 'home'])).code, 2);
});

test('reset-password gives a temporary password, signs the user out and audits it', async (t) => {
  const dir = tempDir(t);
  /** @type {number} */
  let userId = 0;
  withDb(dir, (db) => {
    const club = aClub(db, { shortName: 'home' });
    userId = aUser(db, { clubId: club.id, username: 'chief' }).id;
    sessionsRepo(db).insert({
      id: 'sid-1',
      userId,
      clubId: club.id,
      eventId: null,
      role: 'club_admin',
      workerPinId: null,
      expiresAt: Date.now() + 1e9,
    });
  });
  const done = await resetPassword(
    { dataDir: dir, username: 'chief' },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.equal(done.ok, true);
  const password = done.message.match(/: (\S+)\n/)?.[1] ?? '';
  assert.match(password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  withDb(dir, (db) => {
    const users = usersRepo(db);
    assert.equal(users.getById(userId)?.mustChangePassword, true);
    assert.equal(sessionsRepo(db).get('sid-1'), null);
    const audit = db
      .prepare("SELECT actor FROM audit_log WHERE action = 'user.password.reset'")
      .get();
    assert.equal(audit?.actor, 'axtime reset-password');
  });
  assert.equal(await verifyPassword(password, (await passwordHashOf(dir, userId)) ?? ''), true);

  const missing = await run(['reset-password', 'nobody'], dir);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /no user "nobody"/);
});

test('reset-password asks for --club when two clubs share a username', async (t) => {
  const dir = tempDir(t);
  withDb(dir, (db) => {
    for (const shortName of ['home', 'away']) {
      aUser(db, { clubId: aClub(db, { shortName }).id, username: 'chief' });
    }
  });
  const both = await resetPassword(
    { dataDir: dir, username: 'chief' },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.equal(both.ok, false);
  assert.match(both.message, /\(home, away\)\. Add --club/);
  const one = await resetPassword(
    { dataDir: dir, username: 'chief', clubShort: 'away' },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.equal(one.ok, true);
  const bad = await resetPassword(
    { dataDir: dir, username: 'chief', clubShort: 'gone' },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.match(bad.message, /no club with the short name "gone"/);
});

test('reset-password --owner picks the install owner when a club user has the same name', async (t) => {
  const dir = tempDir(t);
  /** @type {number} */
  let ownerId = 0;
  withDb(dir, (db) => {
    ownerId = aUser(db, { clubId: null, username: 'chief', role: 'owner' }).id;
    aUser(db, { clubId: aClub(db, { shortName: 'home' }).id, username: 'chief' });
  });
  const both = await resetPassword(
    { dataDir: dir, username: 'chief' },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.equal(both.ok, false);
  assert.match(both.message, /\(\(owner\), home\)\. .*--owner/);
  const owner = await resetPassword(
    { dataDir: dir, username: 'chief', owner: true },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.equal(owner.ok, true);
  withDb(dir, (db) => assert.equal(usersRepo(db).getById(ownerId)?.mustChangePassword, true));
  const noOwner = await resetPassword(
    { dataDir: dir, username: 'nobody', owner: true },
    { hashParams: TEST_HASH_PARAMS },
  );
  assert.match(noOwner.message, /no owner "nobody"/);
});

test('demo needs the setup wizard, then adds the demo club once; demo remove takes it away', async (t) => {
  const dir = tempDir(t);
  const before = await run(['demo'], dir);
  assert.equal(before.code, 1);
  assert.match(before.err, /Finish the setup wizard first/);
  withDb(dir, (db) => {
    aUser(db, { username: 'owner' });
  });
  const first = await run(['demo'], dir);
  assert.equal(first.code, 0);
  assert.match(first.out, /Added "Demo Autocross Club" \(\/c\/demo\): 150 members, 8 events/);
  assert.match(first.out, /demo-admin/);
  assert.match((await run(['demo'], dir)).out, /already a demo club/);
  assert.equal((await run(['demo', 'nonsense'], dir)).code, 2);
  const removed = await run(['demo', 'remove'], dir);
  assert.equal(removed.code, 0);
  assert.match(removed.out, /Removed the demo club/);
  assert.match((await run(['demo', 'remove'], dir)).out, /no demo club/);
  withDb(dir, (db) => {
    assert.equal(clubsRepo(db).count(), 0);
  });
});

/** @param {string} dir @param {number} id */
async function passwordHashOf(dir, id) {
  /** @type {string | null} */
  let hash = null;
  withDb(dir, (db) => {
    hash = usersRepo(db).getPasswordHash(id);
  });
  return hash;
}

test('backup and restore from the command line', async (t) => {
  const dir = tempDir(t);
  // Port 0: the "is AXti.me running?" check finds it free whatever runs on this machine.
  writeFileSync(path.join(dir, 'axtime.config.json'), JSON.stringify({ port: 0 }));
  assert.match((await run(['backup'], dir)).err, /No database/);
  withDb(dir, (db) => {
    aClub(db, { shortName: 'home' });
  });
  const out = path.join(tempDir(t), 'copy.axtbak');
  const made = await run(['backup', '--out', out], dir);
  assert.equal(made.code, 0, made.err);
  assert.match(made.out, /Backup written to .*copy\.axtbak/);
  assert.ok(existsSync(out));

  withDb(dir, (db) => {
    aClub(db, { shortName: 'later' });
  });
  const restored = await run(['restore', out], dir);
  assert.equal(restored.code, 0, restored.err);
  assert.match(restored.out, /Restored the backup made .* by AXti\.me/);
  withDb(dir, (db) => {
    assert.deepEqual(
      clubsRepo(db)
        .list()
        .map((c) => c.shortName),
      ['home'],
    );
  });
  assert.equal((await run(['restore'], dir)).code, 2);
  assert.match((await run(['restore', 'nope.axtbak'], dir)).err, /No such file/);
});

test('restore takes a USB live backup: the drive, its folder or the .db', async (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'axtime.config.json'), JSON.stringify({ port: 0 }));
  withDb(dir, (db) => {
    aClub(db, { shortName: 'here' });
  });
  const drive = tempDir(t);
  const folder = path.join(drive, BACKUP_FOLDER);
  mkdirSync(folder);
  const source = openDatabase(path.join(tempDir(t), 'other.db'));
  try {
    migrate(source);
    aClub(source, { shortName: 'stick' });
    makeCopy({ source, target: path.join(folder, COPY_FILE), sourceInstall: 'x', now: 0 });
  } finally {
    source.close();
  }
  writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ computer: 'club-laptop' }));
  for (const [i, where] of [drive, folder, path.join(folder, COPY_FILE)].entries()) {
    withDb(dir, (db) => {
      aClub(db, { shortName: `between${i}` });
    });
    const restored = await run(['restore', where], dir);
    assert.equal(restored.code, 0, restored.err);
    assert.match(restored.out, /Restored the USB backup from club-laptop, last written/);
    withDb(dir, (db) => {
      assert.deepEqual(
        clubsRepo(db)
          .list()
          .map((c) => c.shortName),
        ['stick'],
      );
    });
  }
  assert.match((await run(['restore', tempDir(t)], dir)).err, /no AXti.me USB backup/);
});

test('import-rm: a dry run shows the backup; then it imports, into a chosen club if asked', async (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'axtime.config.json'), JSON.stringify({ port: 0 }));
  const zip = path.join(tempDir(t), 'axtime-backup_Round_1.zip');
  writeFileSync(zip, rmBackupZip(aSmallRmBackup().docs));

  const dry = await run(['import-rm', zip, '--dry-run'], dir);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /RM 2\.3\.6 backup \(database 1\.0\.2\)/);
  assert.match(
    dry.out,
    /Sample Valley Autocross: 3 members, 1 events \(2015-07-01 to 2015-07-01\), 4 runs\./,
  );
  assert.match(dry.out, /Dry run: nothing was imported/);
  withDb(dir, (db) => assert.equal(clubsRepo(db).count(), 0));

  withDb(dir, (db) => {
    aClub(db, { shortName: 'mine' });
  });
  assert.match(
    (await run(['import-rm', zip, '--club', 'nope'], dir)).err,
    /No club with the short name "nope"/,
  );
  assert.match(
    (await run(['import-rm', zip, '--cone-penalty', 'x'], dir)).err,
    /--cone-penalty must be/,
  );

  const done = await run(['import-rm', zip, '--club', 'mine'], dir);
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /Backup made first: .*before-import\.axtbak/);
  assert.match(
    done.out,
    /Imported Sample Valley Autocross into \/c\/mine: 3 members, 1 seasons, 1 events, 3 entries, 4 runs\./,
  );
  assert.match(done.out, /Results compared with RM 2: 0 of 1 events match exactly/);
  assert.match(done.out, /Report: .*imports.rm-import-\d{8}-\d{6}\.html/);
  withDb(dir, (db) => assert.equal(clubsRepo(db).count(), 1));

  // Again: the same club is found by its rm id and updated.
  const again = await run(['import-rm', zip], dir);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /Imported before as \/c\/mine; importing again updates it\./);
  withDb(dir, (db) => assert.equal(clubsRepo(db).count(), 1));

  assert.equal((await run(['import-rm'], dir)).code, 2);
  assert.match((await run(['import-rm', 'nope.zip'], dir)).err, /No such file or folder/);
});
