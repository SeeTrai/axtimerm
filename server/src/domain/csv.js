// SPDX-License-Identifier: GPL-3.0-only

// Cells that start like a formula would run as one when the file is opened in a spreadsheet
// ("CSV injection"); a leading apostrophe makes the spreadsheet show them as text.
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell: quoted when it holds a comma, quote or line break (RFC 4180), and defused when it
 * could be read as a spreadsheet formula.
 * @param {unknown} value
 * @returns {string}
 */
export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Rows to CSV text with CRLF line ends (what spreadsheets expect).
 * @param {readonly (readonly unknown[])[]} rows
 * @returns {string}
 */
export function formatCsv(rows) {
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
