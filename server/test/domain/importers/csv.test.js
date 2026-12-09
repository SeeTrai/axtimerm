// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectSeparator, parseCsv } from '../../../src/domain/importers/csv.js';

test('parseCsv handles the RFC 4180 cases', () => {
  const cases = [
    [
      'plain',
      'a,b\n1,2',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'CRLF and a final line break',
      'a,b\r\n1,2\r\n',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'old Mac CR line ends',
      'a,b\r1,2',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    ['quoted separator', 'a,"b,c"', [['a', 'b,c']]],
    ['escaped quotes', '"say ""hi""",x', [['say "hi"', 'x']]],
    [
      'quoted line break',
      '"two\nlines",x\ny,z',
      [
        ['two\nlines', 'x'],
        ['y', 'z'],
      ],
    ],
    ['quoted CRLF', '"a\r\nb"', [['a\r\nb']]],
    ['empty cells', ',,\n', [['', '', '']]],
    ['empty quoted cell', '"",x', [['', 'x']]],
    ['blank lines dropped', 'a\n\n\nb\n', [['a'], ['b']]],
    ['byte order mark', '﻿a,b', [['a', 'b']]],
    ['quote inside an unquoted cell', 'a"b,c', [['a"b', 'c']]],
    // Malformed: Papa Parse keeps the text in one cell rather than guessing where it ends.
    ['text after a closing quote', '"a"b,c', [['a"b,c']]],
    ['unclosed quote runs to the end', '"a,b\nc', [['a,b\nc']]],
    ['empty input', '', []],
  ];
  for (const [name, input, expected] of cases) {
    assert.deepEqual(parseCsv(/** @type {string} */ (input)).rows, expected, String(name));
  }
});

test('the separator is detected from the first line, outside quotes', () => {
  assert.equal(detectSeparator('a,b,c'), ',');
  assert.equal(detectSeparator('a;b;c\n1,2'), ';');
  assert.equal(detectSeparator('First Name\tLast Name\tCar, model'), '\t');
  assert.equal(detectSeparator('"a;b;c",d'), ',');
  assert.equal(detectSeparator('single'), ',');
  assert.deepEqual(parseCsv('a;b\n"1;2";3').rows, [
    ['a', 'b'],
    ['1;2', '3'],
  ]);
  assert.equal(parseCsv('a\tb').separator, '\t');
  assert.deepEqual(parseCsv('a;b', { separator: ',' }).rows, [['a;b']]);
});

test('blank lines before the header don’t hide its separator', () => {
  assert.equal(detectSeparator('\n\r\nFirst\tLast\nJo\tSmith'), '\t');
  assert.deepEqual(parseCsv('\n\nFirst;Last\nJo;Smith\n').rows, [
    ['First', 'Last'],
    ['Jo', 'Smith'],
  ]);
});
