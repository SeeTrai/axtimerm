// SPDX-License-Identifier: AGPL-3.0-only

// Reading CSV files is a solved problem, so this uses Papa Parse (MIT, no dependencies; see
// conventions §2) and only adds what our imports need: comma, semicolon or tab separators,
// a leading byte order mark, and dropping empty lines. Pure: no I/O.

import Papa from 'papaparse';

/** @typedef {',' | ';' | '\t'} Separator */

const SEPARATORS = /** @type {Separator[]} */ ([',', ';', '\t']);

/** Blank lines before the header would hide its separator from the detection. */
const LEADING_BLANK_LINES = /^(?:[ ]*(?:\r\n|\r|\n))+/;

/**
 * Guess the separator from the first lines (Papa Parse's detection, limited to ours). Comma when
 * nothing else fits.
 * @param {string} text
 * @returns {Separator}
 */
export function detectSeparator(text) {
  const sample = text.replace(LEADING_BLANK_LINES, '');
  const { meta } = Papa.parse(sample, {
    preview: 10,
    delimitersToGuess: SEPARATORS,
    skipEmptyLines: true,
  });
  const found = /** @type {Separator} */ (meta.delimiter);
  return SEPARATORS.includes(found) ? found : ',';
}

/**
 * Parse CSV text into rows of cells (RFC 4180: quoted separators, "" for a quote, quoted line
 * breaks, any line ending). Completely empty lines are dropped.
 * @param {string} text
 * @param {{ separator?: Separator }} [options] Detected when not given.
 * @returns {{ rows: string[][], separator: Separator }}
 */
export function parseCsv(text, { separator } = {}) {
  const input = (text.startsWith('﻿') ? text.slice(1) : text).replace(LEADING_BLANK_LINES, '');
  const sep = separator ?? detectSeparator(input);
  if (input === '') return { rows: [], separator: sep };
  const { data } = Papa.parse(input, { delimiter: sep, skipEmptyLines: true });
  return { rows: /** @type {string[][]} */ (data), separator: sep };
}
