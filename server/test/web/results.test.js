// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bestRunId,
  classGroups,
  gapText,
  loadStarred,
  mergeResults,
  overallOrder,
  paxOrder,
  runGroupGroups,
  runsByDriver,
  runTimeText,
  STARRED_KEY,
  searchResults,
  starredTables,
  statCards,
  toggleStarred,
} from '../../../web/src/results.js';

/** @returns {import('../../../web/src/results.js').ResultItem} */
const driver = (/** @type {number} */ id, /** @type {object} */ more = {}) => ({
  id,
  carNumber: String(id),
  firstName: `First${id}`,
  lastName: `Last${id}`,
  className: 'SS',
  paxClass: '',
  isLadies: false,
  isFun: false,
  runGroupId: null,
  bestMs: 0,
  bestPaxMs: 0,
  totalRuns: 0,
  countedRuns: 0,
  totalCones: 0,
  rankOverall: 0,
  diffOverallMs: 0,
  diffPrevOverallMs: 0,
  rankPax: 0,
  diffPaxMs: 0,
  diffPrevPaxMs: 0,
  rankClass: 0,
  diffClassMs: 0,
  diffPrevClassMs: 0,
  ...more,
});
const ids = (/** @type {{ id: number }[]} */ list) => list.map((p) => p.id);

test('mergeResults replaces changed drivers in place and adds new ones', () => {
  const list = [driver(1), driver(2)];
  const merged = mergeResults(list, [driver(2, { bestMs: 45000 }), driver(3)]);
  assert.deepEqual(ids(merged), [1, 2, 3]);
  assert.equal(merged[1].bestMs, 45000);
  assert.equal(list[1].bestMs, 0, 'input untouched');
});

test('mergeResults merges the changed fields of a driver it holds', () => {
  const list = [driver(1, { rankOverall: 1 }), driver(2, { rankOverall: 2, bestMs: 46000 })];
  const merged = mergeResults(list, [{ id: 2, rankOverall: 3, diffOverallMs: 900 }]);
  assert.equal(merged[1].rankOverall, 3);
  assert.equal(merged[1].diffOverallMs, 900);
  assert.equal(merged[1].bestMs, 46000, 'fields not sent are kept');
  assert.equal(merged[1].carNumber, list[1].carNumber);
  assert.equal(list[1].rankOverall, 2, 'input untouched');
  assert.deepEqual(ids(mergeResults(list, [{ id: 9, rankOverall: 1 }])), [1, 2], 'no half lines');
});

test('overall and PAX order: placed drivers by place, then the rest by car number', () => {
  const list = [
    driver(10),
    driver(2, { rankOverall: 2, rankPax: 1 }),
    driver(3, { rankOverall: 1, rankPax: 0, isFun: true }),
    driver(9),
  ];
  assert.deepEqual(ids(overallOrder(list)), [3, 2, 9, 10], 'car 9 before car 10');
  assert.deepEqual(ids(paxOrder(list)), [2, 3, 9, 10], 'FUN has no PAX place');
});

test('class groups follow the scoring: PAX class when set, names without colons', () => {
  const list = [
    driver(1, { className: 'STR', rankClass: 2 }),
    driver(2, { className: 'STR', rankClass: 1 }),
    driver(3, { className: 'ST:L', rankClass: 1 }),
    driver(4, { className: 'SS', paxClass: 'PRO', rankClass: 1 }),
    driver(5, { className: 'CS', paxClass: 'PRO', rankClass: 0 }),
  ];
  const groups = classGroups(list);
  assert.deepEqual(
    groups.map((g) => [g.key, g.usesPax, ids(g.drivers)]),
    [
      ['PRO', true, [4, 5]],
      ['STL', false, [3]],
      ['STR', false, [2, 1]],
    ],
  );
});

test('starred tables: per class group on the Class tab, ranked like the full group', () => {
  const list = [
    driver(1, { className: 'STR', rankClass: 1, rankOverall: 2, rankPax: 3 }),
    driver(2, { className: 'SS', paxClass: 'PRO', rankClass: 2, rankOverall: 1, rankPax: 1 }),
    driver(3, { className: 'CS', paxClass: 'PRO', rankClass: 1, rankOverall: 3, rankPax: 2 }),
    driver(4, { className: 'STR', rankClass: 2 }),
  ];
  const starred = new Set(['1', '2', '3']);
  assert.deepEqual(
    starredTables(list, starred, 'class').map((t) => [t.key, t.rank, ids(t.drivers)]),
    [
      ['PRO', 'classPax', [3, 2]],
      ['STR', 'class', [1]],
    ],
  );
  assert.deepEqual(
    starredTables(list, starred, 'pax').map((t) => [t.rank, ids(t.drivers)]),
    [['pax', [2, 3, 1]]],
  );
  assert.deepEqual(
    starredTables(list, starred, 'overall').map((t) => [t.rank, ids(t.drivers)]),
    [['overall', [2, 1, 3]]],
  );
  assert.deepEqual(starredTables(list, new Set(), 'class'), []);
  assert.deepEqual(starredTables(list, new Set(), 'group'), []);
});

test('run group groups keep the event order, drop empty ones and gather the rest', () => {
  const runGroups = [
    { id: 7, name: 'Red' },
    { id: 8, name: 'Blue' },
    { id: 9, name: 'Green' },
  ];
  const list = [
    driver(1, { runGroupId: 8, rankOverall: 2 }),
    driver(2, { runGroupId: 7 }),
    driver(3, { runGroupId: 8, rankOverall: 1 }),
    driver(4, { runGroupId: null }),
    driver(5, { runGroupId: 99 }),
  ];
  assert.deepEqual(
    runGroupGroups(list, runGroups).map((g) => [g.label, ids(g.drivers)]),
    [
      ['Red', [2]],
      ['Blue', [3, 1]],
      ['No run group', [4, 5]],
    ],
  );
});

test('search matches car number, name and class, ignoring case and accents', () => {
  const list = [
    driver(1, { firstName: 'Zoë', lastName: 'Brown', carNumber: '41' }),
    driver(2, { className: 'STR', carNumber: '7' }),
  ];
  assert.deepEqual(ids(searchResults(list, 'zoe')), [1]);
  assert.deepEqual(ids(searchResults(list, 'str')), [2]);
  assert.deepEqual(ids(searchResults(list, '41 brown')), [1]);
  assert.deepEqual(ids(searchResults(list, '  ')), [1, 2]);
});

test('run times: cones, penalty marks and missing times', () => {
  assert.equal(runTimeText({ rawMs: 45123, cones: 0, penalty: '' }), '45.123');
  assert.equal(runTimeText({ rawMs: 45123, cones: 2, penalty: '' }), '45.123+2');
  assert.equal(runTimeText({ rawMs: 45123, cones: 1, penalty: 'dnf' }), 'DNF 45.123+1');
  assert.equal(runTimeText({ rawMs: 0, cones: 0, penalty: 'off' }), 'OFF');
  assert.equal(runTimeText({ rawMs: 0, cones: 0, penalty: 'rerun' }), 'RRN');
  assert.equal(runTimeText({ rawMs: 0, cones: 0, penalty: '' }), '—');
  assert.equal(runTimeText({ rawMs: 62500, cones: 0, penalty: '' }), '1:02.500');
  assert.equal(gapText(512), '+0.512');
  assert.equal(gapText(0), '');
});

test('the best run is the earliest clean finished run with the best total', () => {
  /** @param {number} id @param {object} more */
  const run = (id, more) => ({
    id,
    participantId: 1,
    runNumber: id,
    driverRunNumber: id,
    status: /** @type {'F'} */ ('F'),
    rawMs: 45000,
    cones: 0,
    penalty: /** @type {import('../../../web/src/timeKeeper.js').Penalty} */ (''),
    totalMs: 45000,
    paxMs: 0,
    ...more,
  });
  const runs = [run(3, {}), run(1, { penalty: 'dnf' }), run(2, {}), run(4, { totalMs: 47000 })];
  assert.equal(bestRunId(runs, 45000), 2);
  assert.equal(bestRunId(runs, 0), null);
  const byDriver = runsByDriver([...runs, run(5, { status: 'Q' }), run(6, { participantId: 2 })]);
  assert.deepEqual(
    byDriver.get(1)?.map((r) => r.id),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    byDriver.get(2)?.map((r) => r.id),
    [6],
  );
});

test('stat cards look up drivers and leave out empty categories', () => {
  const list = [driver(1, { firstName: 'Ada' }), driver(2)];
  const cards = statCards(
    {
      ttod: { participantId: 1, ms: 45123 },
      pax: { participantId: 2, ms: 38000 },
      mens: { participantId: 1, ms: 45123 },
      womens: { participantId: null, ms: 0 },
      fun: { participantId: 99, ms: 50000 },
      coneKiller: { participantId: 2, count: 3 },
      mostDnfs: { participantId: 1, count: 1 },
      mostReruns: { participantId: null, count: 0 },
    },
    list,
  );
  assert.deepEqual(
    cards.map((c) => [c.key, c.driver?.id, c.text]),
    [
      ['ttod', 1, '45.123'],
      ['pax', 2, '38.000'],
      ['mens', 1, '45.123'],
      ['coneKiller', 2, '3 cones'],
      ['mostDnfs', 1, '1 DNF'],
    ],
  );
  assert.deepEqual(statCards(null, list), []);
});

test('starred cars are kept on the device and survive bad stored values', () => {
  /** @type {Map<string, string>} */
  const store = new Map();
  const storage = {
    getItem: (/** @type {string} */ k) => store.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      store.set(k, v);
    },
  };
  let starred = loadStarred(storage);
  assert.equal(starred.size, 0);
  starred = toggleStarred(starred, '41', storage);
  starred = toggleStarred(starred, '7', storage);
  starred = toggleStarred(starred, '41', storage);
  assert.deepEqual([...loadStarred(storage)], ['7']);
  store.set(STARRED_KEY, '{not json');
  assert.equal(loadStarred(storage).size, 0);
  store.set(STARRED_KEY, '[1, "8"]');
  assert.deepEqual([...loadStarred(storage)], ['8']);
  assert.equal(loadStarred(null).size, 0);
  const failing = {
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.deepEqual([...toggleStarred(new Set(), '3', failing)], ['3']);
});

test('the results tab comes from the address, class by default', async () => {
  const { tabOf, updatedText } = await import('../../../web/src/results.js');
  assert.equal(tabOf('pax'), 'pax');
  assert.equal(tabOf(['group']), 'group');
  assert.equal(tabOf('nonsense'), 'class');
  assert.equal(tabOf(undefined), 'class');
  assert.equal(updatedText(null, 0), 'Waiting for results…');
  assert.equal(updatedText(10_000, 12_000), 'Updated just now');
  assert.equal(updatedText(10_000, 23_000), 'Updated 13 s ago');
  assert.equal(updatedText(0, 125_000), 'Updated 2 min ago');
  assert.equal(updatedText(0, 4_000_000), 'Updated over an hour ago');
});

test('results cache: keeps the last event only, ignores junk and full storage', async () => {
  const { loadResultsCache, saveResultsCache, RESULTS_CACHE_KEY } = await import(
    '../../../web/src/results.js'
  );
  /** @type {Map<string, string>} */
  const store = new Map();
  const storage = {
    getItem: (/** @type {string} */ k) => store.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => void store.set(k, v),
  };
  assert.equal(loadResultsCache(storage, 1), null);
  saveResultsCache(storage, { eventId: 1, items: [], stats: null, at: 5 });
  assert.deepEqual(loadResultsCache(storage, 1), { eventId: 1, items: [], stats: null, at: 5 });
  assert.equal(loadResultsCache(storage, 2), null, 'another event');
  store.set(RESULTS_CACHE_KEY, '{not json');
  assert.equal(loadResultsCache(storage, 1), null);
  assert.equal(loadResultsCache(null, 1), null);
  const full = {
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.doesNotThrow(() => saveResultsCache(full, { eventId: 1, items: [], stats: null, at: 1 }));
});
