// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeClass,
  normalizeClassList,
  validateClasses,
} from '../../../src/domain/classes/validate.js';

/** @param {Array<Partial<import('../../../src/domain/classes/validate.js').ClassDef> & { name: string }>} list */
const classes = (list) => list.map(normalizeClass);

test('normalizeClass fills defaults, trims text and does not change its input', () => {
  const input = Object.freeze({ name: ' SS ', paxClass: ' ', paxIndexE4: 8400 });
  assert.deepEqual(normalizeClass(input), {
    name: 'SS',
    paxClass: '',
    paxIndexE4: 8400,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    isFun: false,
    includeInPoints: true,
  });
});

test('validateClasses accepts a valid list with a PAX grouping', () => {
  const list = classes([
    { name: 'STR', paxIndexE4: 8350 },
    { name: 'STR-L', paxClass: 'STR', paxIndexE4: 8350, isLadies: true },
    { name: 'FUN', isFun: true },
  ]);
  assert.deepEqual(validateClasses(list), []);
});

test('validateClasses reports each problem with its row and field', () => {
  const cases = [
    { list: [{ name: '' }], want: [{ index: 0, field: 'name', message: 'is required' }] },
    {
      list: [{ name: 'X'.repeat(21) }],
      want: [{ index: 0, field: 'name', message: 'must be at most 20 characters' }],
    },
    {
      list: [{ name: 'SS' }, { name: 'ss' }],
      want: [{ index: 1, field: 'name', message: 'duplicates row 1' }],
    },
    ...[4999, 15001, 8400.5].map((paxIndexE4) => ({
      list: [{ name: 'SS', paxIndexE4 }],
      want: [{ index: 0, field: 'paxIndexE4', message: 'must be between 0.5000 and 1.5000' }],
    })),
    {
      list: [{ name: 'SS', paxClass: 'NOPE' }],
      want: [
        {
          index: 0,
          field: 'paxClass',
          message: 'must be the name of a class in this list (no class "NOPE")',
        },
      ],
    },
  ];
  for (const { list, want } of cases) {
    assert.deepEqual(
      validateClasses(classes(/** @type {any} */ (list))),
      want,
      JSON.stringify(list),
    );
  }
});

test('the index limits themselves are allowed', () => {
  const list = classes([
    { name: 'A', paxIndexE4: 5000 },
    { name: 'B', paxIndexE4: 15000 },
  ]);
  assert.deepEqual(validateClasses(list), []);
});

test('normalizeClassList spells PAX references like the class they name', () => {
  const input = [
    { name: 'STR', paxIndexE4: 8300 },
    { name: 'STRL', paxClass: 'str', paxIndexE4: 8300 },
    { name: 'SS', paxClass: ' ss ', paxIndexE4: 8570 },
    { name: 'X', paxClass: 'nope', paxIndexE4: 9000 },
  ];
  const list = normalizeClassList(input);
  assert.deepEqual(
    list.map((c) => c.paxClass),
    ['', 'STR', 'SS', 'nope'],
  );
  assert.equal(input[1].paxClass, 'str', 'input unchanged');
  assert.equal(validateClasses(list).length, 1, 'the unknown reference is still reported');
});
