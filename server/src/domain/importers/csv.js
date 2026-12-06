// SPDX-License-Identifier: GPL-3.0-only

// A small RFC 4180 CSV reader: quoted fields with embedded separators, quotes ("") and line
// breaks, any line ending, a leading byte order mark, and comma, semicolon or tab separators.
// rm split the file into lines first, so a quoted line break broke the row (phase-02 P2.6).

const SEPARATORS = /** @type {const} */ ([',', ';', '\t']);

/**
 * Guess the separator from the first non-blank line: the one that appears most often outside quotes.
 * Ties go to comma, then semicolon.
 * @param {string} text
 * @returns {',' | ';' | '\t'}
 */
export function detectSeparator(text) {
  /** @type {Record<string, number>} */
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  // Blank lines before the header are dropped by the parser, so skip them here too.
  for (const char of text.replace(/^(?:[ ]*(?:\r\n|\r|\n))+/, '')) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && char in counts) counts[char] += 1;
  }
  /** @type {',' | ';' | '\t'} */
  let best = SEPARATORS[0];
  for (const sep of SEPARATORS) if (counts[sep] > counts[best]) best = sep;
  return best;
}

/**
 * Parse CSV text into rows of cells. Completely empty lines are dropped. A quote inside an
 * unquoted cell is kept as text, as spreadsheets do.
 * @param {string} text
 * @param {{ separator?: ',' | ';' | '\t' }} [options] Detected when not given.
 * @returns {{ rows: string[][], separator: ',' | ';' | '\t' }}
 */
export function parseCsv(text, { separator } = {}) {
  const input = text.startsWith('﻿') ? text.slice(1) : text;
  const sep = separator ?? detectSeparator(input);
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = '';
  let quoted = false;
  let i = 0;

  const endCell = () => {
    row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  while (i < input.length) {
    const char = input[i];
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        cell += char;
      }
      i += 1;
      continue;
    }
    if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === sep) {
      endCell();
    } else if (char === '\r' || char === '\n') {
      endRow();
      if (char === '\r' && input[i + 1] === '\n') i += 1;
    } else {
      cell += char;
    }
    i += 1;
  }
  if (cell !== '' || row.length > 0) endRow();
  return { rows, separator: sep };
}
