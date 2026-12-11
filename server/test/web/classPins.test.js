// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  loadStarredClasses,
  pickedClassOf,
  pinStarred,
  starredClassesKey,
  toggleStarredClass,
} from '../../../web/src/classPins.js';

/** A Storage stand-in. @param {Record<string, string>} [init] */
function memoryStorage(init = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (/** @type {string} */ k) => data.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => void data.set(k, v),
  };
}

test('starred classes are kept per club on this device', () => {
  const storage = memoryStorage();
  let starred = loadStarredClasses(storage, 'demo');
  assert.deepEqual(starred, []);
  starred = toggleStarredClass(starred, 'STR', storage, 'demo');
  starred = toggleStarredClass(starred, 'AS', storage, 'demo');
  assert.deepEqual(starred, ['STR', 'AS']);
  assert.deepEqual(loadStarredClasses(storage, 'demo'), ['STR', 'AS']);
  assert.deepEqual(loadStarredClasses(storage, 'other'), []);
  assert.equal(storage.data.get(starredClassesKey('demo')), '["STR","AS"]');
  starred = toggleStarredClass(starred, 'STR', storage, 'demo');
  assert.deepEqual(loadStarredClasses(storage, 'demo'), ['AS']);
});

test('loadStarredClasses ignores broken or odd stored values', () => {
  const cases = [
    ['not json', []],
    ['{"a":1}', []],
    ['["SS", 3, "", null, "SS", "CS"]', ['SS', 'CS']],
  ];
  for (const [stored, expected] of cases) {
    const storage = memoryStorage({ [starredClassesKey('c')]: /** @type {string} */ (stored) });
    assert.deepEqual(loadStarredClasses(storage, 'c'), expected, String(stored));
  }
  assert.deepEqual(loadStarredClasses(null, 'c'), []);
});

test('a storage that refuses writes still toggles the star for the page', () => {
  const storage = {
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(toggleStarredClass([], 'SS', storage, 'c'), ['SS']);
});

test('pinStarred puts starred classes first in starred order and keeps the rest in place', () => {
  const groups = ['AS', 'BS', 'CS', 'SS', 'STR'].map((key) => ({ key }));
  const keys = (/** @type {{ key: string }[]} */ list) => list.map((g) => g.key);
  assert.deepEqual(keys(pinStarred(groups, [])), ['AS', 'BS', 'CS', 'SS', 'STR']);
  assert.deepEqual(keys(pinStarred(groups, ['STR', 'BS'])), ['STR', 'BS', 'AS', 'CS', 'SS']);
  // A starred class this board doesn't have changes nothing.
  assert.deepEqual(keys(pinStarred(groups, ['XP', 'CS'])), ['CS', 'AS', 'BS', 'SS', 'STR']);
  assert.deepEqual(keys(groups), ['AS', 'BS', 'CS', 'SS', 'STR'], 'input untouched');
});

test('pickedClassOf accepts only a class the board has', () => {
  const keys = ['SS', 'STR'];
  assert.equal(pickedClassOf('SS', keys), 'SS');
  assert.equal(pickedClassOf('XP', keys), '');
  assert.equal(pickedClassOf(['SS'], keys), '');
  assert.equal(pickedClassOf(undefined, keys), '');
});
