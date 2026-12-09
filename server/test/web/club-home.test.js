// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { featuredEvent, screenCards } from '../../../web/src/clubHome.js';

const ev = (/** @type {number} */ id, /** @type {string} */ date, isLive = false) => ({
  id,
  date,
  isLive,
});

test('featuredEvent: live first, then today, then the next one, then the last one held', () => {
  const past = ev(1, '2026-11-24');
  const today = ev(2, '2026-12-08');
  const next = ev(3, '2026-12-22');
  assert.deepEqual(featuredEvent([past, today, next], '2026-12-08'), {
    event: today,
    kind: 'today',
  });
  assert.deepEqual(featuredEvent([past, next], '2026-12-08'), { event: next, kind: 'next' });
  assert.deepEqual(featuredEvent([past], '2026-12-08'), { event: past, kind: 'last' });
  const livePast = ev(4, '2026-11-10', true);
  assert.deepEqual(featuredEvent([past, today, livePast], '2026-12-08'), {
    event: livePast,
    kind: 'live',
  });
  assert.equal(featuredEvent([], '2026-12-08'), null);
});

test('screenCards: the screens this login may open, then the public ones', () => {
  const club = { id: 7, shortName: 'abc' };
  const nobody = screenCards(club, 5, () => false);
  assert.deepEqual(
    nobody.map((s) => s.label),
    ['Results', 'Announcer', 'On course', 'Leaderboard'],
  );
  assert.ok(nobody.every((s) => !s.staff && s.text && s.to.startsWith('/c/abc/events/5/')));
  /** @type {unknown[]} */
  const asked = [];
  const coneCounter = screenCards(club, 5, (permission, scope) => {
    asked.push(scope);
    return permission === 'cones.enter';
  });
  assert.deepEqual(
    coneCounter.map((s) => [s.label, s.staff]),
    [
      ['Cone Counter', true],
      ['Results', false],
      ['Announcer', false],
      ['On course', false],
      ['Leaderboard', false],
    ],
  );
  assert.deepEqual(asked[0], { clubId: 7, eventId: 5 });
});
