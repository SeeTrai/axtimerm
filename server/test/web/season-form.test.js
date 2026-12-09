// SPDX-License-Identifier: AGPL-3.0-only
// The season screens' conversions (web/src/seasonForm.js) are plain functions, tested with Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blankClassRow,
  formatPaxIndex,
  fromClassRows,
  fromSettingsForm,
  parsePastedClasses,
  parsePaxIndex,
  splitPastedLine,
  toSettingsForm,
} from '../../../web/src/seasonForm.js';

test('parsePaxIndex reads decimals exactly, without floating-point error', () => {
  const cases = [
    ['0.840', 8400],
    ['0.84', 8400],
    ['.857', 8570],
    ['0,8357', 8357],
    ['0.83575', 8358],
    ['1', 10000],
    [' 1.000 ', 10000],
    ['', null],
    ['abc', null],
    ['0.8.4', null],
    ['-0.8', null],
  ];
  for (const [text, want] of cases) assert.equal(parsePaxIndex(String(text)), want, String(text));
});

test('formatPaxIndex shows at least three decimals', () => {
  assert.equal(formatPaxIndex(8400), '0.840');
  assert.equal(formatPaxIndex(8357), '0.8357');
  assert.equal(formatPaxIndex(10000), '1.000');
  assert.equal(formatPaxIndex(9930), '0.993');
  for (const e4 of [5000, 8357, 8400, 10000, 14999]) {
    assert.equal(parsePaxIndex(formatPaxIndex(e4)), e4);
  }
});

test('fromClassRows converts indexes and flags the bad ones by row', () => {
  const rows = [
    { ...blankClassRow(), name: 'SS', paxIndexText: '0.840' },
    { ...blankClassRow(), name: 'XX', paxIndexText: 'oops' },
  ];
  const { classes, fields } = fromClassRows(rows);
  assert.equal(classes[0].paxIndexE4, 8400);
  assert.equal('paxIndexText' in classes[0], false);
  assert.deepEqual(fields, { 'classes.1.paxIndexE4': 'Enter a number like 0.840' });
});

test('parsePastedClasses reads spreadsheet rows and skips headers and blanks', () => {
  const text = 'Class\tIndex\tPAX class\nSS\t0.840\t\tStreet\r\n\nSTR-L\t.835\tSTR\nFun Class\t1\n';
  const rows = parsePastedClasses(text);
  assert.deepEqual(
    rows.map((r) => [r.name, r.paxIndexText, r.paxClass, r.category, r.isFun]),
    [
      ['SS', '0.840', '', 'Street', false],
      ['STR-L', '0.835', 'STR', '', false],
      ['Fun Class', '1.000', '', '', true],
    ],
  );
  assert.deepEqual(
    parsePastedClasses('AS,0.830').map((r) => r.name),
    ['AS'],
  );
});

test('splitPastedLine handles quoted cells, escaped quotes and tabs', () => {
  assert.deepEqual(splitPastedLine('SS,"0.840","Street, modified","Say ""hi"""'), [
    'SS',
    '0.840',
    'Street, modified',
    'Say "hi"',
  ]);
  assert.deepEqual(splitPastedLine('SS\t"0,840"\t\t"a\tb"'), ['SS', '0,840', '', 'a\tb']);
  assert.deepEqual(splitPastedLine('AS , 0.83 ,'), ['AS', '0.83', '']);
  assert.deepEqual(splitPastedLine('6" lift,1'), ['6" lift', '1']);
});

test('parsePastedClasses keeps malformed rows so the editor flags them', () => {
  const rows = parsePastedClasses('Class,Index\nSS,"0.840"\nBS,oops\n,0.8\n');
  assert.deepEqual(
    rows.map((r) => [r.name, r.paxIndexText]),
    [
      ['SS', '0.840'],
      ['BS', 'oops'],
      ['', '0.800'],
    ],
  );
  assert.deepEqual(fromClassRows(rows).fields, {
    'classes.1.paxIndexE4': 'Enter a number like 0.840',
  });
  // Only the first line can be a header.
  assert.deepEqual(
    parsePastedClasses('SS,0.84\nName,Index').map((r) => r.paxIndexText),
    ['0.840', 'Index'],
  );
});

test('season settings form round-trips and reports bad numbers', () => {
  const season = {
    id: 1,
    clubId: 1,
    year: 2026,
    conePenaltyMs: 2000,
    totalEvents: 8,
    classMaxEvents: 6,
    paxMaxEvents: 6,
    eventsToQualify: 4,
    classPointsMethod: /** @type {const} */ ('table'),
    timeCalcMethod: /** @type {const} */ ('best'),
    minClassPoints: 0,
    minPaxPoints: 0,
    standingsTieRule: /** @type {const} */ ('finishes'),
  };
  const form = toSettingsForm(season);
  assert.equal(form.conePenaltySeconds, '2');
  const { body, fields } = fromSettingsForm(form);
  assert.deepEqual(fields, {});
  const { id: _id, clubId: _clubId, year: _year, ...settings } = season;
  assert.deepEqual(body, settings);

  const bad = fromSettingsForm({ ...form, conePenaltySeconds: 'x', totalEvents: '1.5' });
  assert.deepEqual(Object.keys(bad.fields).sort(), ['conePenaltyMs', 'totalEvents']);
  assert.equal(fromSettingsForm({ ...form, conePenaltySeconds: '1,5' }).body.conePenaltyMs, 1500);
});
