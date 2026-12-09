// SPDX-License-Identifier: AGPL-3.0-only

// Self-contained HTML results (phase 6, P6.6): one file with inline CSS, no scripts, no links to
// anything, that a club can email or put on its website. It replaces rm's "post results to
// AXti.me Cloud" until Phase 10. Only what's on a public results sheet: no member numbers or
// contact details. Pure: the caller passes the generation time as text.

import { classGroupOf } from '../scoring/rankings.js';
import { boardOrder, finishedRunsByEntry, seconds } from './results.js';

/** @typedef {import('./results.js').ExportEntry} ExportEntry */
/** @typedef {import('./results.js').ExportRun} ExportRun */
/** @typedef {import('../scoring/stats.js').EventStats} EventStats */

/** @param {unknown} value */
export const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const MARKS = Object.freeze({ '': '', dnf: 'DNF', off: 'OFF', rerun: 'RRN' });

/** @param {ExportRun} r */
const runText = (r) =>
  r.penalty
    ? `${MARKS[r.penalty]}${r.rawMs > 0 && r.penalty !== 'rerun' ? ` ${seconds(r.rawMs)}` : ''}`
    : `${seconds(r.rawMs)}${r.cones > 0 ? `+${r.cones}` : ''}`;

/** @param {number} ms */
const time = (ms) => (ms > 0 ? seconds(ms) : '—');
/** @param {number} ms */
const gap = (ms) => (ms > 0 ? `+${seconds(ms)}` : '');
/** @param {number} rank */
const place = (rank) => (rank > 0 ? String(rank) : '—');
/** @param {ExportEntry} p */
const name = (p) => `${p.firstName} ${p.lastName}`;

const STYLE = `
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;margin:1.5rem;color:#111;background:#fff;line-height:1.4}
h1{margin:0 0 .25rem;font-size:1.6rem}h2{margin:2rem 0 .5rem;font-size:1.3rem;border-bottom:2px solid #111}
h3{margin:1.25rem 0 .25rem;font-size:1.1rem}p{margin:.25rem 0}.muted{color:#555}
table{border-collapse:collapse;width:100%;margin-bottom:.5rem}th,td{padding:.2rem .4rem;border-bottom:1px solid #ccc;text-align:left;vertical-align:top}
th{border-bottom:1px solid #111}.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.runs span{display:inline-block;margin-right:.6rem;font-variant-numeric:tabular-nums;white-space:nowrap}.best{font-weight:bold;text-decoration:underline}
.ttod{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;padding:0;list-style:none}
@media print{body{margin:0}h2{break-after:avoid}tr{break-inside:avoid}}
`;

/**
 * @param {{
 *   clubName: string, eventName: string, date: string, location: string,
 *   entries: readonly ExportEntry[], runs: readonly ExportRun[], stats: EventStats | null,
 *   generated: string,
 * }} input
 * @returns {string}
 */
export function resultsHtml({
  clubName,
  eventName,
  date,
  location,
  entries,
  runs,
  stats,
  generated,
}) {
  const runsByEntry = finishedRunsByEntry(runs);
  const list = entries.filter((p) => !p.isPlaceholder || runsByEntry.has(p.id));
  const byId = new Map(list.map((p) => [p.id, p]));
  const out = [];
  out.push(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(`${eventName} results`)}</title><style>${STYLE}</style></head><body>`,
  );
  out.push(`<h1>${escapeHtml(eventName)}</h1>`);
  out.push(
    `<p class="muted">${escapeHtml([clubName, date, location].filter(Boolean).join(' · '))}</p>`,
  );

  // Top times of the day.
  if (stats) {
    /** @type {[string, { participantId: number | string | null, ms?: number, count?: number }][]} */
    const cards = [
      ['TTOD', stats.ttod],
      ['PAX', stats.pax],
      ['Ladies’', stats.womens],
      ['Men’s', stats.mens],
      ['FUN', stats.fun],
      ['Cone killer', stats.coneKiller],
    ];
    const items = cards
      .map(([label, s]) => {
        const p = s.participantId === null ? undefined : byId.get(Number(s.participantId));
        if (!p) return '';
        const value = s.ms !== undefined ? seconds(s.ms) : `${s.count} cones`;
        return `<li><strong>${escapeHtml(label)}:</strong> #${escapeHtml(p.carNumber)} ${escapeHtml(name(p))} ${escapeHtml(value)}</li>`;
      })
      .filter(Boolean);
    if (items.length > 0) out.push(`<ul class="ttod">${items.join('')}</ul>`);
  }

  // Class results with every run.
  out.push('<h2>Class results</h2>');
  // null matches no key: a placeholder driver with no class has the group key ''.
  /** @type {string | null} */
  let group = null;
  let open = false;
  // A group ranks on PAX time when anyone in it runs on PAX, so every Best in it is a PAX time,
  // including a driver entered straight into the class that others share as their PAX class.
  let pax = false;
  for (const p of boardOrder(list, 'class')) {
    const key = classGroupOf(p);
    if (key !== group) {
      if (open) out.push('</tbody></table>');
      group = key;
      open = true;
      pax = list.some((x) => classGroupOf(x) === key && x.paxClass !== '');
      out.push(
        `<h3>${escapeHtml(key)}${pax ? ' <span class="muted">(PAX times)</span>' : ''}</h3><table><thead><tr><th class="num">Place</th><th>Car</th><th>Driver</th><th>Runs</th><th class="num">Best</th><th class="num">Diff</th><th class="num">Diff prev.</th></tr></thead><tbody>`,
      );
    }
    const own = runsByEntry.get(p.id) ?? [];
    const best = pax ? p.bestPaxMs : p.bestMs;
    // The best run is the first clean run with the best raw + cones total.
    const bestRun = own.find((r) => !r.penalty && r.totalMs === p.bestMs && p.bestMs > 0);
    const runCells = own
      .map((r) => `<span${r === bestRun ? ' class="best"' : ''}>${escapeHtml(runText(r))}</span>`)
      .join('');
    out.push(
      `<tr><td class="num">${place(p.rankClass)}</td><td>#${escapeHtml(p.carNumber)}</td><td>${escapeHtml(name(p))}${p.paxClass ? ` <span class="muted">${escapeHtml(p.className)}</span>` : ''}</td><td class="runs">${runCells}</td><td class="num">${time(best)}</td><td class="num">${gap(p.diffClassMs)}</td><td class="num">${gap(p.diffPrevClassMs)}</td></tr>`,
    );
  }
  if (open) out.push('</tbody></table>');

  // PAX.
  out.push(
    '<h2>PAX</h2><table><thead><tr><th class="num">Place</th><th>Car</th><th>Driver</th><th>Class</th><th class="num">PAX time</th><th class="num">Diff</th></tr></thead><tbody>',
  );
  for (const p of boardOrder(list, 'pax').filter((x) => x.rankPax > 0)) {
    out.push(
      `<tr><td class="num">${place(p.rankPax)}</td><td>#${escapeHtml(p.carNumber)}</td><td>${escapeHtml(name(p))}</td><td>${escapeHtml(p.className)}</td><td class="num">${time(p.bestPaxMs)}</td><td class="num">${gap(p.diffPaxMs)}</td></tr>`,
    );
  }
  out.push('</tbody></table>');

  // Overall.
  out.push(
    '<h2>Overall</h2><table><thead><tr><th class="num">Place</th><th>Car</th><th>Driver</th><th>Class</th><th class="num">Best</th><th class="num">Diff</th></tr></thead><tbody>',
  );
  for (const p of boardOrder(list, 'overall')) {
    out.push(
      `<tr><td class="num">${place(p.rankOverall)}</td><td>#${escapeHtml(p.carNumber)}</td><td>${escapeHtml(name(p))}</td><td>${escapeHtml(p.className)}</td><td class="num">${time(p.bestMs)}</td><td class="num">${gap(p.diffOverallMs)}</td></tr>`,
    );
  }
  out.push('</tbody></table>');
  out.push(`<p class="muted">Generated ${escapeHtml(generated)} by AXti.me RM.</p></body></html>`);
  return out.join('\n');
}
