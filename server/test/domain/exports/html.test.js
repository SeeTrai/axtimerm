// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, resultsHtml } from '../../../src/domain/exports/html.js';
import { entries, entry, run, runs } from './fixture.js';

const stats = {
  ttod: { participantId: 33, ms: 45_000 },
  pax: { participantId: 33, ms: 36_500 },
  mens: { participantId: 33, ms: 45_000 },
  womens: { participantId: null, ms: 0 },
  fun: { participantId: 44, ms: 48_000 },
  coneKiller: { participantId: 11, count: 1 },
  mostDnfs: { participantId: 22, count: 1 },
  mostReruns: { participantId: 33, count: 1 },
};

const html = resultsHtml({
  clubName: 'Test <Club>',
  eventName: 'Round 3 & Finale',
  date: '2026-05-01',
  location: 'Test Lot',
  entries,
  runs,
  stats,
  generated: '2026-05-01 17:00',
});

test('escapeHtml escapes markup characters', () => {
  assert.equal(
    escapeHtml(`<a href="x">'&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
  );
});

test('the HTML export is self-contained: no scripts, no outside URLs, no links', () => {
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /\b(?:src|href)=/i);
  assert.doesNotMatch(html, /@import|url\(/i);
});

test('the HTML export escapes names and has every board', () => {
  assert.match(html, /<title>Round 3 &amp; Finale results<\/title>/);
  assert.match(html, /Test &lt;Club&gt;/);
  assert.match(html, /Stone, Jr\./);
  for (const heading of ['Class results', 'PAX', 'Overall']) {
    assert.match(html, new RegExp(`<h2>${heading}</h2>`));
  }
  assert.match(html, /<strong>TTOD:<\/strong> #33 Casey Nguyen 45\.000/);
  assert.doesNotMatch(html, /Ladies’/, 'an empty card is left out');
  // Avery's runs, best marked; the queued run is not shown.
  assert.match(html, /<span>46\.500\+1<\/span><span class="best">46\.000<\/span><\/td>/);
  assert.match(html, /DNF 47\.000/);
  assert.match(html, /RRN/);
  assert.doesNotMatch(html, /UNKNOWN/, 'the placeholder that never ran is left out');
  assert.doesNotMatch(html, /M-1001/, 'no member numbers');
  assert.match(html, /Generated 2026-05-01 17:00/);
});

test('a group on PAX shows PAX times for everyone; a class-less placeholder gets a table', () => {
  const out = resultsHtml({
    clubName: 'Club',
    eventName: 'Event',
    date: '2026-05-01',
    location: '',
    entries: [
      // PRO is a class of its own here and also the PAX class of SS: one group, on PAX time.
      entry(1, { className: 'PRO', bestMs: 40_000, bestPaxMs: 34_000, rankClass: 2, totalRuns: 1 }),
      entry(2, { paxClass: 'PRO', bestMs: 42_000, bestPaxMs: 33_000, rankClass: 1, totalRuns: 1 }),
      entry(3, {
        className: '',
        isPlaceholder: true,
        bestMs: 50_000,
        bestPaxMs: 50_000,
        totalRuns: 1,
      }),
    ],
    runs: [
      run(1, { rawMs: 40_000, totalMs: 40_000, paxMs: 34_000 }),
      run(2, { rawMs: 42_000, totalMs: 42_000, paxMs: 33_000 }),
      run(3, { rawMs: 50_000, totalMs: 50_000, paxMs: 50_000 }),
    ],
    stats,
    generated: '2026-05-01 17:00',
  });
  const classPart = out.slice(out.indexOf('<h2>Class results</h2>'), out.indexOf('<h2>PAX</h2>'));
  assert.match(classPart, /#1<\/td>.*?<td class="num">34\.000<\/td>/, 'PAX time, not 40.000');
  assert.doesNotMatch(classPart, /<td class="num">40\.000<\/td>/);
  // Every row sits inside a table: as many <table> as </table>, and a row never follows a heading.
  assert.equal(classPart.split('<table>').length, classPart.split('</table>').length);
  assert.doesNotMatch(classPart, /<\/h3><tr>|<\/tbody><\/table><tr>/);
  assert.match(classPart, /#3<\/td>/);
});
