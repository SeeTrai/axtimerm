// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { snapshotDatabase } from '../../src/db/backup.js';
import { chainHash, changeLogOf, startChangeLog } from '../../src/db/changeLog.js';
import { migrate } from '../../src/db/migrate.js';
import { replicaLogRepo } from '../../src/db/repos/replicaLog.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { syncRepo } from '../../src/db/repos/sync.js';
import { createHub } from '../../src/realtime/hub.js';
import { createDemoService } from '../../src/services/demo.js';
import { createTimingService } from '../../src/services/timing.js';
import { aUser, TEST_HASH_PARAMS } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { dumpTables, replayInto } from '../helpers/replica.js';
import { tempDir } from '../helpers/tmp.js';

const DAY = 24 * 60 * 60 * 1000;

/** @param {import('../../src/db/sqlite.js').Db} db */
function entries(db) {
  return replicaLogRepo(db).after(0, 1_000_000);
}

/** @param {import('../../src/db/sqlite.js').Db} db */
function log(db) {
  const found = changeLogOf(db);
  assert.ok(found, 'migrate() starts the change log');
  return found;
}

test('every table of ours has a primary key, or a copy would never see its changes', (t) => {
  const db = testDb(t);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => String(row.name));
  assert.ok(tables.length > 20);
  const missing = tables.filter(
    (table) =>
      !db
        .prepare(`PRAGMA table_info("${table}")`)
        .all()
        .some((col) => Number(col.pk) > 0),
  );
  assert.deepEqual(missing, []);
});

test('migrating logs nothing, and data_rev_seq keeps its value with its new key', (t) => {
  const db = testDb(t);
  assert.deepEqual(entries(db), []);
  assert.deepEqual(
    db
      .prepare('SELECT id, n FROM data_rev_seq')
      .all()
      .map((r) => ({ ...r })),
    [{ id: 1, n: 0 }],
  );
});

test('a transaction logs one entry; a rollback or a no-op logs none', (t) => {
  const db = testDb(t);
  const settings = settingsRepo(db);
  db.transaction(() => {
    settings.set('a', 1);
    settings.set('b', 2);
  });
  assert.equal(entries(db).length, 1);

  assert.throws(() =>
    db.transaction(() => {
      settings.set('c', 3);
      throw new Error('nope');
    }),
  );
  db.transaction(() => {
    db.prepare("UPDATE settings SET value_json = value_json WHERE key = 'missing'").run();
  });
  assert.equal(entries(db).length, 1);
});

test('a savepoint rolled back inside a transaction leaves only the rest', (t) => {
  const db = testDb(t);
  const settings = settingsRepo(db);
  db.transaction(() => {
    settings.set('kept', 1);
    try {
      db.transaction(() => {
        settings.set('undone', 2);
        throw new Error('inner');
      });
    } catch {
      // The inner part is undone; the outer carries on.
    }
  });
  const file = path.join(tempDir(t), 'copy.db');
  // Replaying onto an empty migrated copy brings exactly the outer write.
  const fresh = testDb(t);
  fresh.setChangeRecorder(null);
  snapshotDatabase(fresh, file);
  const copy = replayInto(file, entries(db));
  t.after(() => copy.close());
  assert.deepEqual(
    copy
      .prepare('SELECT key FROM settings ORDER BY key')
      .all()
      .map((r) => r.key),
    ['kept'],
  );
});

test('writes outside a transaction are logged too, RETURNING ones included', (t) => {
  const db = testDb(t);
  settingsRepo(db).set('alone', true);
  assert.equal(entries(db).length, 1);
  const id = syncRepo(db).nextChangeId();
  const all = entries(db);
  assert.ok(all.length > 1);
  // sqlite_sequence isn't in the changeset (sessions skip it), so the counter travels beside it.
  assert.deepEqual(
    all.at(-1)?.counters.find((c) => c.name === 'sync_outbox'),
    { name: 'sync_outbox', seq: id },
  );
  // A counter-only entry still takes room, and the size limit counts it.
  const repo = replicaLogRepo(db);
  const before = repo.size().bytes;
  syncRepo(db).nextChangeId();
  assert.ok(repo.size().bytes > before);
});

test('VACUUM INTO still runs (it can never be inside a transaction)', (t) => {
  const db = testDb(t);
  settingsRepo(db).set('x', 1);
  const file = path.join(tempDir(t), 'snap.db');
  snapshotDatabase(db, file);
  assert.equal(entries(db).length, 1);
});

test('entries chain by hash', (t) => {
  const db = testDb(t);
  const settings = settingsRepo(db);
  for (let i = 0; i < 4; i++) settings.set(`k${i}`, i);
  const all = entries(db);
  assert.deepEqual(
    all.map((e) => e.seq),
    [1, 2, 3, 4],
  );
  /** @type {Uint8Array} */
  let previous = new Uint8Array(32);
  for (const entry of all) {
    const expected = chainHash(previous, entry.changeset, JSON.stringify(entry.counters));
    assert.deepEqual(new Uint8Array(entry.hash), expected);
    previous = expected;
  }
});

test('listeners hear about committed entries only, after the commit', async (t) => {
  const db = testDb(t);
  /** @type {number[]} */
  const heard = [];
  log(db).onAppend((seq) => heard.push(seq));
  settingsRepo(db).set('a', 1);
  assert.deepEqual(heard, []); // not inside the write
  await Promise.resolve();
  assert.deepEqual(heard, [1]);
  assert.throws(() =>
    db.transaction(() => {
      settingsRepo(db).set('b', 2);
      throw new Error('nope');
    }),
  );
  await Promise.resolve();
  assert.deepEqual(heard, [1]);
});

test('a COMMIT that fails is never announced, even when the next write reuses its number', async (t) => {
  const db = testDb(t);
  db.exec(`CREATE TABLE p (id INTEGER PRIMARY KEY);
    CREATE TABLE c (id INTEGER PRIMARY KEY, p INTEGER REFERENCES p (id) DEFERRABLE INITIALLY DEFERRED)`);
  /** @type {number[]} */
  const heard = [];
  log(db).onAppend((seq) => heard.push(seq));
  // The foreign key is only checked at COMMIT, after the entry was written: COMMIT fails.
  assert.throws(() => db.transaction(() => db.prepare('INSERT INTO c (p) VALUES (99)').run()));
  settingsRepo(db).set('a', 1); // gets the same seq, in the same tick
  await Promise.resolve();
  assert.deepEqual(heard, [1]);
});

test('starting the change log again replaces it and keeps recording', (t) => {
  const db = testDb(t);
  const first = log(db);
  const second = startChangeLog(db);
  assert.notEqual(first, second);
  assert.equal(changeLogOf(db), second);
  settingsRepo(db).set('a', 1);
  assert.equal(replicaLogRepo(db).last()?.seq, 1);
});

test('pruning keeps a day, what a copy needs for a week, and at most maxBytes', (t) => {
  let now = 0;
  const db = testDb(t, { clock: () => now });
  const settings = settingsRepo(db);
  const write = (/** @type {number} */ at) => {
    now = at;
    settings.set(`k${at}`, 'x'.repeat(100));
  };
  write(0); // seq 1
  write(3 * DAY); // seq 2
  write(8 * DAY); // seq 3
  write(9 * DAY); // seq 4
  write(9 * DAY + 1); // seq 5
  const seqs = () => entries(db).map((e) => e.seq);

  // A copy needs everything from 2: the week-old entry 1 goes anyway, 2 stays (within a week).
  assert.equal(log(db).prune({ keepFromSeq: 2, now: 9 * DAY + 1 }), 1);
  assert.deepEqual(seqs(), [2, 3, 4, 5]);
  // With no copy, everything older than a day goes; the newest always stays.
  log(db).prune({ now: 9 * DAY + 1 });
  assert.deepEqual(seqs(), [4, 5]);
  // A byte cap smaller than one entry still keeps the newest.
  log(db).prune({ now: 9 * DAY + 1, limits: { maxBytes: 1 } });
  assert.deepEqual(seqs(), [5]);
  // Pruning is not itself logged.
  assert.equal(replicaLogRepo(db).last()?.seq, 5);
});

test('no write escapes: replaying the log rebuilds the database exactly', async (t) => {
  const NOW = Date.UTC(2026, 5, 13, 15);
  const db = testDb(t, { clock: () => NOW });
  const dir = tempDir(t);
  const start = path.join(dir, 'start.db');
  snapshotDatabase(db, start);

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

  const all = entries(db);
  assert.ok(all.length > 100, `${all.length} entries`);
  const copy = replayInto(start, all);
  t.after(() => copy.close());
  assert.deepEqual(dumpTables(copy), dumpTables(db));

  // Deleting the club cascades through every table; the copy follows.
  const before = all.at(-1)?.seq ?? 0;
  assert.ok(demo.remove().removed);
  const more = replicaLogRepo(db).after(before, 1_000_000);
  const copy2 = replayInto(start, [...all, ...more]);
  t.after(() => copy2.close());
  assert.deepEqual(dumpTables(copy2), dumpTables(db));
});

test('a database migrated again keeps logging (restore path)', (t) => {
  const db = testDb(t);
  migrate(db);
  settingsRepo(db).set('after', 1);
  assert.equal(entries(db).length, 1);
});
