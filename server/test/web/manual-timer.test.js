// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  elapsedMs,
  finishBody,
  keepSplits,
  LOG_SIZE,
  logLine,
  nextToSplit,
  startKey,
} from '../../../web/src/manualTimer.js';

/** @typedef {import('../../../web/src/manualTimer.js').Start} Start */

/** @param {number} at @param {string | null} [stamp] @returns {Start} */
const start = (at, stamp = null) => ({ at, stamp });

test('elapsedMs uses this device’s clock for its own starts and the server’s for others', () => {
  const mine = new Set(['1000']);
  // This device: pressed at 1000 on its own clock, now 46123 → 45.123 s whatever the server says.
  assert.equal(elapsedMs(start(999_999, '1000'), { now: 46_123, offset: 5_000_000, mine }), 45_123);
  // Another device's start: server time now = 46123 + 4000 = 50123, started at 10000.
  assert.equal(elapsedMs(start(10_000, '77'), { now: 46_123, offset: 4_000, mine }), 40_123);
  assert.equal(elapsedMs(start(10_000), { now: 46_123, offset: 4_000, mine }), 40_123);
  // A start the server saw a little later than now (clock skew) never shows a negative time.
  assert.equal(elapsedMs(start(60_000), { now: 46_123, offset: 4_000, mine }), 0);
});

test('nextToSplit takes the oldest car on course that has a split left', () => {
  const onCourse = [start(1), start(2), start(3)];
  assert.equal(nextToSplit(onCourse, new Map(), 1), onCourse[0]);
  assert.equal(nextToSplit(onCourse, new Map([['1', [500]]]), 1), onCourse[1]);
  assert.equal(nextToSplit(onCourse, new Map([['1', [500]]]), 2), onCourse[0]);
  assert.equal(
    nextToSplit(
      onCourse,
      new Map([
        ['1', [1]],
        ['2', [2]],
        ['3', [3]],
      ]),
      1,
    ),
    null,
  );
  assert.equal(nextToSplit([], new Map(), 1), null);
});

test('finishBody times this device’s own car locally and leaves others to the server', () => {
  const mine = new Set(['1000']);
  const clock = { now: 46_123, offset: 0, mine };
  assert.equal(finishBody([], new Map(), clock), null);

  const own = finishBody([start(5, '1000'), start(9)], new Map([['5', [20_000]]]), clock);
  assert.deepEqual(own, {
    key: '5',
    localMs: 45_123,
    body: { rawMs: 45_123, splits: [20_000], stamp: '46123' },
  });

  const other = finishBody([start(5, '2000')], new Map(), clock);
  assert.deepEqual(other?.body, { stamp: '46123' });
});

test('finishBody lets the server time a car past the ten-minute guard', () => {
  const clock = { now: 11 * 60_000, offset: 0, mine: new Set(['0']) };
  assert.deepEqual(finishBody([start(0, '0')], new Map(), clock)?.body, { stamp: '660000' });
  // A split taken past ten minutes is left out too, or the server would refuse the finish.
  const late = new Map([['0', [30_000, 605_000]]]);
  assert.deepEqual(finishBody([start(0, '0')], late, clock)?.body, {
    splits: [30_000],
    stamp: '660000',
  });
});

test('keepSplits keeps cars on course and the last finished ones', () => {
  const splits = new Map([
    ['1', [1]],
    ['2', [2]],
    ['3', [3]],
  ]);
  assert.deepEqual([...keepSplits(splits, [start(3)], ['1']).keys()], ['1', '3']);
  assert.deepEqual([...keepSplits(splits, [], []).keys()], []);
  assert.equal(startKey(start(42, 'x')), '42');
});

test('logLine adds new lines first, updates by id and keeps the last LOG_SIZE', () => {
  /** @type {import('../../../web/src/manualTimer.js').LogLine[]} */
  let log = [];
  log = logLine(log, { id: 1, action: 'Start', state: 'sending', text: '' });
  log = logLine(log, { id: 2, action: 'Finish', state: 'sending', text: '' });
  log = logLine(log, { id: 1, action: 'Start', state: 'ok', text: 'On course' });
  assert.deepEqual(
    log.map((l) => [l.id, l.state]),
    [
      [2, 'sending'],
      [1, 'ok'],
    ],
  );
  for (let i = 3; i < 100; i++) log = logLine(log, { id: i, action: 'x', state: 'ok', text: '' });
  assert.equal(log.length, LOG_SIZE);
  assert.equal(log[0].id, 99);
});
