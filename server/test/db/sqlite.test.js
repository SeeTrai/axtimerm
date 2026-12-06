// SPDX-License-Identifier: GPL-3.0-only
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
  assert.equal(pragma('synchronous'), 1); // NORMAL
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
