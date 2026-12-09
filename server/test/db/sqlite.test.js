// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDb } from '../helpers/db.js';

/** @param {import('../../src/db/sqlite.js').Db} db */
function names(db) {
  return db
    .prepare('SELECT name FROM t ORDER BY id')
    .all()
    .map((r) => r.name);
}

/** @param {import('node:test').TestContext} t */
function dbWithTable(t) {
  const db = testDb(t, { migrated: false });
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  return db;
}

test('applies the connection pragmas', (t) => {
  const db = testDb(t, { migrated: false });
  const pragma = (/** @type {string} */ name) =>
    Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0];
  assert.equal(pragma('journal_mode'), 'wal');
  assert.equal(pragma('synchronous'), 2); // FULL: a committed finish survives a power cut
  assert.equal(pragma('foreign_keys'), 1);
  assert.equal(pragma('busy_timeout'), 5000);
});

test('prepare caches statements by SQL text', (t) => {
  const db = testDb(t, { migrated: false });
  assert.equal(db.prepare('SELECT 1'), db.prepare('SELECT 1'));
});

test('transaction commits and returns the callback result', (t) => {
  const db = dbWithTable(t);
  const result = db.transaction(() => {
    db.prepare('INSERT INTO t (name) VALUES (?)').run('a');
    return 'done';
  });
  assert.equal(result, 'done');
  assert.deepEqual(names(db), ['a']);
  assert.equal(db.raw.isTransaction, false);
});

test('transaction rolls back and rethrows when the callback throws', (t) => {
  const db = dbWithTable(t);
  assert.throws(
    () =>
      db.transaction(() => {
        db.prepare('INSERT INTO t (name) VALUES (?)').run('a');
        throw new Error('nope');
      }),
    /nope/,
  );
  assert.deepEqual(names(db), []);
  assert.equal(db.raw.isTransaction, false);
});

test('nested transactions commit together', (t) => {
  const db = dbWithTable(t);
  db.transaction(() => {
    db.prepare('INSERT INTO t (name) VALUES (?)').run('outer');
    db.transaction(() => db.prepare('INSERT INTO t (name) VALUES (?)').run('inner'));
  });
  assert.deepEqual(names(db), ['outer', 'inner']);
});

test('a failing inner transaction rolls back only its own work when caught', (t) => {
  const db = dbWithTable(t);
  db.transaction(() => {
    db.prepare('INSERT INTO t (name) VALUES (?)').run('outer');
    assert.throws(() =>
      db.transaction(() => {
        db.prepare('INSERT INTO t (name) VALUES (?)').run('inner');
        throw new Error('inner failed');
      }),
    );
    db.prepare('INSERT INTO t (name) VALUES (?)').run('after');
  });
  assert.deepEqual(names(db), ['outer', 'after']);
});

test('an uncaught inner failure rolls back the whole transaction', (t) => {
  const db = dbWithTable(t);
  assert.throws(() =>
    db.transaction(() => {
      db.prepare('INSERT INTO t (name) VALUES (?)').run('outer');
      db.transaction(() => {
        throw new Error('inner failed');
      });
    }),
  );
  assert.deepEqual(names(db), []);
  assert.equal(db.raw.isTransaction, false);
});

test('async callbacks are refused and rolled back', (t) => {
  const db = dbWithTable(t);
  assert.throws(
    () =>
      db.transaction(async () => {
        db.prepare('INSERT INTO t (name) VALUES (?)').run('a');
      }),
    /must be synchronous/,
  );
  assert.deepEqual(names(db), []);
});

test('an async callback that writes after await is refused before it runs', async (t) => {
  const db = dbWithTable(t);
  let started = false;
  assert.throws(
    () =>
      db.transaction(async () => {
        started = true;
        await Promise.resolve();
        db.prepare('INSERT INTO t (name) VALUES (?)').run('late');
      }),
    /must be synchronous/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, false);
  assert.deepEqual(names(db), []);
});

test('a plain function returning a rejected promise is refused without an unhandled rejection', async (t) => {
  const db = dbWithTable(t);
  let unhandled = 0;
  const onUnhandled = () => unhandled++;
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  assert.throws(
    () => db.transaction(() => Promise.reject(new Error('nope'))),
    /must be synchronous/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(unhandled, 0);
});

test('a failing COMMIT rethrows the real error and leaves the connection usable', (t) => {
  const db = testDb(t, { migrated: false });
  db.exec(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (id INTEGER PRIMARY KEY,
      parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)`);
  // A deferred foreign key is only checked at COMMIT.
  assert.throws(
    () => db.transaction(() => db.prepare('INSERT INTO child (parent_id) VALUES (99)').run()),
    /FOREIGN KEY constraint failed/,
  );
  assert.equal(db.raw.isTransaction, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM child').get()?.n, 0);

  db.transaction(() => {
    db.prepare('INSERT INTO parent (id) VALUES (1)').run();
    db.prepare('INSERT INTO child (parent_id) VALUES (1)').run();
  });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM child').get()?.n, 1);
});

test('withFastWrites skips the per-commit flush while it runs, then restores FULL', async (t) => {
  const db = dbWithTable(t);
  const synchronous = () => db.prepare('PRAGMA synchronous').get()?.synchronous;

  const result = await db.withFastWrites(async () => {
    assert.equal(synchronous(), 1); // NORMAL
    // Overlapping callers: FULL comes back only when the last one is done.
    await db.withFastWrites(async () => {
      db.transaction(() => db.prepare("INSERT INTO t (name) VALUES ('a')").run());
    });
    assert.equal(synchronous(), 1);
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(synchronous(), 2); // FULL
  assert.deepEqual(names(db), ['a']);

  await assert.rejects(
    db.withFastWrites(async () => {
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(synchronous(), 2);
});

test('withFastWrites that cannot start leaves later calls working', async (t) => {
  const db = dbWithTable(t);
  const synchronous = () => db.prepare('PRAGMA synchronous').get()?.synchronous;
  // SQLite refuses to change the flush level inside a transaction.
  db.exec('BEGIN');
  await assert.rejects(db.withFastWrites(async () => 'never'));
  db.exec('ROLLBACK');
  assert.equal(synchronous(), 2);
  await db.withFastWrites(async () => {
    assert.equal(synchronous(), 1);
  });
  assert.equal(synchronous(), 2);
});
