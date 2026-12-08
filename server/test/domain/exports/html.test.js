// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, resultsHtml } from '../../../src/domain/exports/html.js';
import { entries, runs } from './fixture.js';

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
