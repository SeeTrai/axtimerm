// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyTimerEvent,
  chronoFrom,
  emptyChrono,
  RESET_DEPTH,
} from '../../../src/domain/queue/chrono.js';

const ev = (/** @type {string} */ kind, at = 0) => ({ kind, at });
const starts = (/** @type {import('../../../src/domain/queue/chrono.js').ChronoState} */ s) =>
  s.onCourse.map((x) => x.at);

test('starts queue up; a finish takes the oldest start', () => {
  const s = chronoFrom([ev('start', 1), ev('start', 2), ev('start', 3), ev('finish', 4)]);
  assert.deepEqual(starts(s), [2, 3]);
});

test('reset start drops the newest start', () => {
  assert.deepEqual(starts(chronoFrom([ev('start', 1), ev('start', 2), ev('reset_start')])), [1]);
  assert.deepEqual(chronoFrom([ev('reset_start')]), emptyChrono());
});

test('reset finish puts the last finished car back at the front, several times over', () => {
  const s = chronoFrom([
    ev('start', 1),
    ev('start', 2),
    ev('start', 3),
    ev('finish'),
    ev('finish'),
    ev('reset_finish'),
  ]);
  assert.deepEqual(starts(s), [2, 3]);
  assert.deepEqual(starts(applyTimerEvent(s, ev('reset_finish'))), [1, 2, 3]);
  // Nothing more to bring back.
  const back = applyTimerEvent(applyTimerEvent(s, ev('reset_finish')), ev('reset_finish'));
  assert.deepEqual(starts(back), [1, 2, 3]);
});

test('a finish with nobody on course changes nothing (a finish-only timer)', () => {
  assert.deepEqual(chronoFrom([ev('finish'), ev('finish')]), emptyChrono());
});

test('clear empties everything; other kinds are ignored', () => {
  assert.deepEqual(chronoFrom([ev('start', 1), ev('finish'), ev('clear')]), emptyChrono());
  assert.deepEqual(starts(chronoFrom([ev('start', 1), ev('split', 2)])), [1]);
});

test('only the last few finished starts are kept', () => {
  const many = [];
  for (let i = 0; i < RESET_DEPTH + 5; i++) many.push(ev('start', i), ev('finish'));
  assert.equal(chronoFrom(many).finished.length, RESET_DEPTH);
});

test('the fold does not change its input', () => {
  const s = chronoFrom([ev('start', 1)]);
  const copy = structuredClone(s);
  applyTimerEvent(s, ev('finish'));
  applyTimerEvent(s, ev('start', 2));
  assert.deepEqual(s, copy);
});

test('remove start takes out the named start only, and a restart fold does the same', () => {
  const events = [
    { kind: 'start', at: 1, id: 1 },
    { kind: 'start', at: 2, id: 2 },
    { kind: 'start', at: 3, id: 3 },
    { kind: 'remove_start', at: 4, startId: 2 },
  ];
  const s = chronoFrom(events);
  assert.deepEqual(starts(s), [1, 3]);
  assert.deepEqual(s.finished, [], 'reset finish cannot bring a car that left back');
  assert.deepEqual(starts(applyTimerEvent(s, { kind: 'remove_start', at: 5, startId: 9 })), [1, 3]);
  assert.deepEqual(starts(applyTimerEvent(s, ev('finish', 6))), [3]);
});
