// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell, formatCsv } from '../../src/domain/csv.js';

test('csvCell quotes and defuses where needed', () => {
  const cases = [
    [null, ''],
    [undefined, ''],
    [42, '42'],
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    // Defused cells are also quoted (Papa Parse); spreadsheets read them the same.
    ['=SUM(A1)', `"'=SUM(A1)"`],
    ['+1', `"'+1"`],
    ['-1', `"'-1"`],
    ['@cmd', `"'@cmd"`],
    ['=a,b', `"'=a,b"`],
  ];
  for (const [input, expected] of cases) assert.equal(csvCell(input), expected, String(input));
});

test('formatCsv joins rows with CRLF and ends with one', () => {
  assert.equal(
    formatCsv([
      ['a', 'b'],
      [1, 'x,y'],
    ]),
    'a,b\r\n1,"x,y"\r\n',
  );
});
