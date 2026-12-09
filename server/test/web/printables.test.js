// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelLines, labelUrl, pages, sortForPrint } from '../../../web/src/printables.js';

/** @param {Partial<import('../../../web/src/api/participants.js').Participant>} fields */
const entry = (fields) =>
  /** @type {import('../../../web/src/api/participants.js').Participant} */ ({
    id: 1,
    firstName: 'Ada',
    lastName: 'Tester',
    carNumber: '1',
    className: 'SS',
    ...fields,
  });

test('sortForPrint by name or by car number, without changing the list', () => {
  const list = [
    entry({ id: 1, firstName: 'Bo', lastName: 'adams', carNumber: '30' }),
    entry({ id: 2, firstName: 'Al', lastName: 'Adams', carNumber: '4' }),
    entry({ id: 3, firstName: 'Cy', lastName: 'Zane', carNumber: '12' }),
  ];
  assert.deepEqual(
    sortForPrint(list, 'name').map((p) => p.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    sortForPrint(list, 'number').map((p) => p.id),
    [2, 3, 1],
  );
  assert.deepEqual(
    list.map((p) => p.id),
    [1, 2, 3],
  );
});

test('labelLines: driver, class and number, club and date', () => {
  assert.deepEqual(
    labelLines(entry({ carNumber: '77', className: 'STR' }), { clubShort: 'scca', date: 'May 1' }),
    ['Ada Tester', 'STR 77', 'SCCA May 1'],
  );
});

test('pages splits labels into sheets', () => {
  const items = Array.from({ length: 65 }, (_, i) => i);
  assert.deepEqual(
    pages(items, 30).map((p) => p.length),
    [30, 30, 5],
  );
  assert.deepEqual(pages([], 30), []);
});

test('labelUrl prints one driver’s label at once', () => {
  assert.equal(labelUrl('home', 4, 9), '/c/home/events/4/print?kind=labels&entry=9&auto=1');
});
