// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { changeLogOf } from '../../src/db/changeLog.js';
import { migrate } from '../../src/db/migrate.js';
import {
  CopyNeedsSnapshot,
  makeCopy,
  openCopy,
  promoteCopy,
  readCopyMeta,
} from '../../src/db/replicaCopy.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { replicaLogRepo } from '../../src/db/repos/replicaLog.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { createHub } from '../../src/realtime/hub.js';
import { createDemoService } from '../../src/services/demo.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { dumpTables } from '../helpers/replica.js';
import { tempDir } from '../helpers/tmp.js';

const NOW = Date.UTC(2026, 5, 13, 15);

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t, { clock: () => NOW });
  const file = path.join(tempDir(t), 'copy.db');
  const log = replicaLogRepo(db);
  /** Brings the copy up to date the way the USB writer will: everything after its seq. */
  const catchUp = (/** @type {ReturnType<typeof openCopy>} */ copy) =>
    copy.apply(log.after(copy.meta().seq, 1_000_000), { schemaVersion: schema(db) });
  return { db, file, log, catchUp };
}

/** @param {import('../../src/db/sqlite.js').Db} db */
function schema(db) {
  return Number(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v);
}

/** @param {import('node:test').TestContext} t @param {string} file */
function compareWith(t, file) {
  const copy = openDatabase(file, { copy: true });
  t.after(() => copy.close());
  return dumpTables(copy);
}

/** @param {import('../../src/db/sqlite.js').Db} db */
async function addDemo(db) {
  aUser(db, { clubId: null, username: 'owner', role: 'owner' });
  const timing = createTimingService({ db, hub: createHub(), clock: () => NOW });
  const demo = createDemoService({
    db,
    timing,
    clock: () => NOW,
    hashParams: TEST_HASH_PARAMS,
    members: 30,
    pause: async () => {},
  });
  const added = await demo.add({ today: '2026-06-13' });
  assert.ok(added.added, added.message);
  return demo;
}

test('a copy made at the start follows a whole demo season and its removal exactly', async (t) => {
  const { db, file, catchUp } = setup(t);
  const made = makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  assert.equal(made.seq, 0);
  assert.equal(made.sourceInstall, 'pi');
  const demo = await addDemo(db);

  const copy = openCopy(file, { clock: () => NOW });
  const seq = catchUp(copy);
  assert.equal(seq, replicaLogRepo(db).last()?.seq);
  copy.close();
  assert.deepEqual(compareWith(t, file), dumpTables(db));

  assert.ok(demo.remove().removed);
  const again = openCopy(file);
  catchUp(again);
  again.close();
  assert.deepEqual(compareWith(t, file), dumpTables(db));
});

test('a copy made part way starts where its snapshot ends, without the log', async (t) => {
  const { db, file, catchUp } = setup(t);
  settingsRepo(db).set('before', 1);
  settingsRepo(db).set('before2', 2);
  const made = makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  assert.equal(made.seq, 2);
  settingsRepo(db).set('after', 3);
  const copy = openCopy(file);
  // An overlapping batch (entries the copy already has) is fine.
  assert.equal(copy.apply(replicaLogRepo(db).after(0), { schemaVersion: schema(db) }), 3);
  assert.equal(catchUp(copy), 3);
  copy.close();
  const tables = compareWith(t, file);
  assert.deepEqual(tables, dumpTables(db));
  assert.deepEqual(tables.replica_log, undefined);
});

test('the snapshot is made from a read-only connection too', (t) => {
  const { db, file } = setup(t);
  settingsRepo(db).set('x', 1);
  const reader = openDatabase(db.path, { readOnly: true });
  t.after(() => reader.close());
  const made = makeCopy({ source: reader, target: file, sourceInstall: 'pi', now: NOW });
  assert.equal(made.seq, 1);
  assert.equal(readCopyMeta(file)?.seq, 1);
});

test('a copy that can no longer carry on says why, and changes nothing', (t) => {
  const { db, file } = setup(t);
  settingsRepo(db).set('a', 1);
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  settingsRepo(db).set('b', 2);
  settingsRepo(db).set('c', 3);
  const entries = replicaLogRepo(db).after(1);
  const copy = openCopy(file);
  t.after(() => copy.close());
  const reason = (/** @type {() => unknown} */ fn) => {
    try {
      fn();
    } catch (err) {
      assert.ok(err instanceof CopyNeedsSnapshot, String(err));
      return err.reason;
    }
    assert.fail('expected CopyNeedsSnapshot');
  };

  assert.equal(
    reason(() => copy.apply(entries, { schemaVersion: 99 })),
    'schema',
  );
  assert.equal(
    reason(() => copy.apply(entries.slice(1), { schemaVersion: schema(db) })),
    'gap',
  );
  const tampered = [{ ...entries[0], hash: new Uint8Array(32) }, entries[1]];
  assert.equal(
    reason(() => copy.apply(tampered, { schemaVersion: schema(db) })),
    'diverged',
  );
  // All or none: a bad second entry leaves the good first one unapplied too.
  const badSecond = [entries[0], { ...entries[1], hash: new Uint8Array(32) }];
  assert.equal(
    reason(() => copy.apply(badSecond, { schemaVersion: schema(db) })),
    'diverged',
  );
  assert.equal(copy.meta().seq, 1);
  // A batch that starts at the copy's own change must carry the same change.
  const fromCurrent = replicaLogRepo(db).after(0);
  const otherCurrent = [{ ...fromCurrent[0], hash: new Uint8Array(32) }, ...fromCurrent.slice(1)];
  assert.equal(
    reason(() => copy.apply(otherCurrent, { schemaVersion: schema(db) })),
    'diverged',
  );
  assert.equal(copy.meta().seq, 1);

  // A row changed by hand on the copy makes the change not fit.
  copy.close();
  const byHand = openDatabase(file, { copy: true });
  byHand.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('b', '0', 0)").run();
  byHand.close();
  const reopened = openCopy(file);
  t.after(() => reopened.close());
  assert.equal(
    reason(() => reopened.apply(entries, { schemaVersion: schema(db) })),
    'conflict',
  );
  assert.equal(reopened.meta().seq, 1);
});

test('only a copy opens as one', (t) => {
  const { db, file } = setup(t);
  assert.throws(
    () => openCopy(file),
    (err) => err instanceof CopyNeedsSnapshot,
  );
  assert.equal(readCopyMeta(db.path), null);
  assert.throws(
    () => openCopy(db.path),
    (err) => err instanceof CopyNeedsSnapshot,
  );
});

test('a promoted copy is an ordinary database again: triggers armed, ready to log', (t) => {
  const { db, file, catchUp } = setup(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  aParticipant(db, event.id);
  const copy = openCopy(file);
  catchUp(copy);
  copy.close();
  assert.ok(!existsSync(`${file}.tmp`));

  const triggers = (/** @type {import('../../src/db/sqlite.js').Db} */ d) =>
    d
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .all()
      .map((r) => r.name);
  const disarmed = openDatabase(file, { copy: true });
  assert.deepEqual(triggers(disarmed), []);
  disarmed.close();

  promoteCopy(file);
  assert.equal(readCopyMeta(file), null);
  const promoted = openDatabase(file, { clock: () => NOW });
  t.after(() => promoted.close());
  assert.deepEqual(triggers(promoted), triggers(db));
  migrate(promoted);
  assert.ok(changeLogOf(promoted));
  // The data_rev trigger works again: a new driver changes the event's counter.
  const events = eventsRepo(promoted);
  const before = events.dataRev(event.id);
  aParticipant(promoted, event.id);
  assert.notEqual(events.dataRev(event.id), before);
  assert.equal(replicaLogRepo(promoted).after(0).length > 0, true);
});

test('a promotion that finds broken rows leaves the copy a copy, to try again', (t) => {
  const { db, file } = setup(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  anEvent(db, { clubId: club.id, seasonId: season.id });
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  // Foreign keys are off in a copy, so a damaged one can hold a row whose parent is gone.
  const byHand = openDatabase(file, { copy: true });
  byHand.prepare('DELETE FROM seasons').run();
  byHand.close();
  assert.throws(() => promoteCopy(file), /point at rows that don't exist/);
  assert.ok(readCopyMeta(file), 'still a copy');
  const disarmed = openDatabase(file, { copy: true });
  try {
    assert.equal(
      disarmed.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").get()?.n,
      0,
    );
  } finally {
    disarmed.close();
  }
});

test('a copy left half written (a pulled stick) is rolled back and opens again', (t) => {
  const { db, file, catchUp } = setup(t);
  settingsRepo(db).set('a', 1);
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  const pulled = path.join(tempDir(t), 'pulled.db');
  // Freeze a copy in the middle of a big write: a tiny cache makes SQLite write pages to the
  // file before COMMIT, with the originals in the journal, as on a stick pulled at that moment.
  const writing = openDatabase(file, { copy: true });
  try {
    writing.raw.exec('PRAGMA cache_size = 1');
    writing.raw.exec('BEGIN IMMEDIATE');
    const insert = writing.prepare(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, 0)',
    );
    for (let i = 0; i < 300; i++) insert.run(`junk${i}`, JSON.stringify('x'.repeat(500)));
    assert.ok(existsSync(`${file}-journal`));
    copyFileSync(file, pulled);
    copyFileSync(`${file}-journal`, `${pulled}-journal`);
    writing.raw.exec('ROLLBACK');
  } finally {
    writing.close();
  }
  assert.equal(readCopyMeta(pulled), null, 'read-only, the half-written copy cannot be read');
  settingsRepo(db).set('b', 2);
  const copy = openCopy(pulled);
  try {
    assert.equal(catchUp(copy), 2);
  } finally {
    copy.close();
  }
  const reopened = openDatabase(pulled, { copy: true });
  try {
    assert.equal(
      reopened.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'junk%'").get()?.n,
      0,
    );
  } finally {
    reopened.close();
  }
});

test("a new copy in place of an old one never picks up the old one's journal", (t) => {
  const { db, file } = setup(t);
  settingsRepo(db).set('a', 1);
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  writeFileSync(`${file}-journal`, 'left from an old copy');
  settingsRepo(db).set('b', 2);
  makeCopy({ source: db, target: file, sourceInstall: 'pi', now: NOW });
  assert.ok(!existsSync(`${file}-journal`));
  assert.ok(!existsSync(`${file}.old`));
  assert.equal(readCopyMeta(file)?.seq, 2);
});
