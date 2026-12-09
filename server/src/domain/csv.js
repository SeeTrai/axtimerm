// SPDX-License-Identifier: AGPL-3.0-only

// Writing CSV uses Papa Parse (MIT; see conventions §2). Its escapeFormulae option defuses cells
// that start like a formula, which would run as one when the file is opened in a spreadsheet
// ("CSV injection"): a leading apostrophe makes the spreadsheet show them as text.

import Papa from 'papaparse';

/** @param {unknown} value */
const text = (value) => (value === null || value === undefined ? '' : String(value));

/**
 * One CSV cell: quoted when it holds a comma, quote or line break (RFC 4180), and defused when it
 * could be read as a spreadsheet formula.
 * @param {unknown} value
 * @returns {string}
 */
export function csvCell(value) {
  return formatCsv([[value]]).slice(0, -2);
}

/**
 * Rows to CSV text with CRLF line ends and a final CRLF (what spreadsheets expect).
 * @param {readonly (readonly unknown[])[]} rows
 * @returns {string}
 */
export function formatCsv(rows) {
  const cells = rows.map((row) => row.map(text));
  return `${Papa.unparse(cells, { newline: '\r\n', escapeFormulae: true })}\r\n`;
}
