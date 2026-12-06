// SPDX-License-Identifier: GPL-3.0-only

// Conversions between what people type on the season screens and what the API stores. PAX indexes
// are typed as decimals (0.840) and stored as integer ten-thousandths (8400); penalties are typed
// in seconds and stored in milliseconds (AGENTS.md rule 3).

/**
 * '0.840' → 8400. Accepts a comma as the decimal mark. Returns null when it isn't a number.
 * @param {string} text
 * @returns {number | null}
 */
export function parsePaxIndex(text) {
  const clean = text.trim().replace(',', '.');
  if (!/^\d*\.?\d+$/.test(clean)) return null;
  // Work on the digits to avoid floating-point error: 0.8357 must be exactly 8357.
  const [whole, frac = ''] = clean.split('.');
  return (
    Number(whole || '0') * 10000 +
    Number(`${frac}0000`.slice(0, 4)) +
    (Number(frac[4] ?? 0) >= 5 ? 1 : 0)
  );
}

/**
 * 8400 → '0.840', 8357 → '0.8357', 10000 → '1.000'. At least three decimals, like SCCA's list.
 * @param {number} e4
 * @returns {string}
 */
export function formatPaxIndex(e4) {
  const whole = Math.floor(e4 / 10000);
  const frac = String(e4 % 10000).padStart(4, '0');
  return `${whole}.${frac.endsWith('0') ? frac.slice(0, 3) : frac}`;
}

/** @typedef {import('./api/seasons.js').SeasonClass & { paxIndexText: string }} ClassRow */

/** @param {import('./api/seasons.js').SeasonClass} cls @returns {ClassRow} */
export function toClassRow(cls) {
  return { ...cls, paxIndexText: formatPaxIndex(cls.paxIndexE4) };
}

/** @returns {ClassRow} */
export function blankClassRow() {
  return toClassRow({
    name: '',
    paxClass: '',
    paxIndexE4: 10000,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    isFun: false,
    includeInPoints: true,
  });
}

/**
 * Rows → the API body, plus field errors for indexes that aren't numbers (keyed like the API's
 * `classes.N.paxIndexE4`, so one error display handles both).
 * @param {ClassRow[]} rows
 * @returns {{ classes: import('./api/seasons.js').SeasonClass[], fields: Record<string, string> }}
 */
export function fromClassRows(rows) {
  /** @type {Record<string, string>} */
  const fields = {};
  const classes = rows.map(({ paxIndexText, ...cls }, i) => {
    const e4 = parsePaxIndex(paxIndexText);
    if (e4 === null) fields[`classes.${i}.paxIndexE4`] = 'Enter a number like 0.840';
    return { ...cls, paxIndexE4: e4 ?? 0 };
  });
  return { classes, fields };
}

/**
 * Splits one pasted line into trimmed cells. Spreadsheets copy as tab-separated text; a line with
 * no tab is read as CSV. Either way a cell may be quoted ("Street, modified"), with "" for a quote.
 * @param {string} line
 * @returns {string[]}
 */
export function splitPastedLine(line) {
  const sep = line.includes('\t') ? '\t' : ',';
  /** @type {string[]} */
  const cells = [];
  let cell = '';
  let quoted = false;
  let atStart = true;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === sep) {
      cells.push(cell.trim());
      cell = '';
      atStart = true;
    } else if (ch === '"' && atStart && cell.trim() === '') {
      quoted = true;
      cell = '';
      atStart = false;
    } else {
      cell += ch;
      if (ch.trim() !== '') atStart = false;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * Rows pasted from a spreadsheet: tab-separated (or comma-separated) columns
 * `name, index, PAX class, category, description`. Blank lines are skipped, and so is a first
 * line whose index column isn't a number (a header). Any other row is kept even when its index is
 * wrong, so the editor flags it instead of silently dropping a class. Fun classes are marked when
 * the name contains "fun", as rm did.
 * @param {string} text
 * @returns {ClassRow[]}
 */
export function parsePastedClasses(text) {
  const lines = text
    .split(/\r?\n/)
    .map(splitPastedLine)
    .filter((cells) => cells.some((cell) => cell !== ''));
  if (lines.length > 0 && parsePaxIndex(lines[0][1] ?? '') === null) lines.shift();
  return lines.map(([name = '', index = '', paxClass = '', category = '', description = '']) => {
    const e4 = parsePaxIndex(index);
    return {
      ...blankClassRow(),
      name,
      paxIndexText: e4 === null ? index : formatPaxIndex(e4),
      paxClass,
      category,
      description,
      isFun: /fun/i.test(name),
    };
  });
}

/** A common points-by-position table, offered as a starting point. */
export const USUAL_POINTS = Object.freeze([20, 17, 15, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);

/**
 * @typedef {object} SeasonSettingsForm
 * @property {string} conePenaltySeconds
 * @property {string} totalEvents
 * @property {string} classMaxEvents
 * @property {string} paxMaxEvents
 * @property {string} eventsToQualify
 * @property {string} classPointsMethod
 * @property {string} timeCalcMethod
 * @property {string} minClassPoints
 * @property {string} minPaxPoints
 */

const COUNTS = /** @type {const} */ ([
  'totalEvents',
  'classMaxEvents',
  'paxMaxEvents',
  'eventsToQualify',
  'minClassPoints',
  'minPaxPoints',
]);

/** @param {import('./api/seasons.js').Season} season @returns {SeasonSettingsForm} */
export function toSettingsForm(season) {
  return {
    conePenaltySeconds: String(season.conePenaltyMs / 1000),
    totalEvents: String(season.totalEvents),
    classMaxEvents: String(season.classMaxEvents),
    paxMaxEvents: String(season.paxMaxEvents),
    eventsToQualify: String(season.eventsToQualify),
    classPointsMethod: season.classPointsMethod,
    timeCalcMethod: season.timeCalcMethod,
    minClassPoints: String(season.minClassPoints),
    minPaxPoints: String(season.minPaxPoints),
  };
}

/**
 * @param {SeasonSettingsForm} form
 * @returns {{ body: Record<string, unknown>, fields: Record<string, string> }}
 */
export function fromSettingsForm(form) {
  /** @type {Record<string, string>} */
  const fields = {};
  /** @type {Record<string, unknown>} */
  const body = {
    classPointsMethod: form.classPointsMethod,
    timeCalcMethod: form.timeCalcMethod,
  };
  const seconds = Number(form.conePenaltySeconds.trim().replace(',', '.'));
  if (form.conePenaltySeconds.trim() === '' || !Number.isFinite(seconds)) {
    fields.conePenaltyMs = 'Enter a number of seconds, for example 2';
  } else {
    body.conePenaltyMs = Math.round(seconds * 1000);
  }
  for (const key of COUNTS) {
    const text = form[key].trim();
    if (!/^\d+$/.test(text)) fields[key] = 'Enter a whole number (0 for none)';
    else body[key] = Number(text);
  }
  return { body, fields };
}
