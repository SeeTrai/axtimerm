// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReplayPort } from '../../src/hardware/replay.js';

const capture = {
  header: { device: 'tlink-direct', baud: 9600, splits: 0, capturedAt: null },
  chunks: [
    { t: 1000, bytes: new Uint8Array([65]) },
    { t: 6000, bytes: new Uint8Array([66]) },
  ],
};

/** Plays a capture with timers fired by hand, returning each wait and what was sent. */
async function play(speed) {
  /** @type {{ fn: () => void, ms: number }[]} */
  const timers = [];
  const port = createReplayPort(/** @type {any} */ (capture), {
    speed,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
  });
  /** @type {any[]} */
  const seen = [];
  port.on('data', (chunk) => seen.push([...chunk]));
  port.on('close', () => seen.push('close'));
  port.start();
  const waits = [];
  while (timers.length > 0) {
    const next = timers.shift();
    waits.push(next.ms);
    next.fn();
  }
  await port.done;
  return { waits, seen };
}

test('replay keeps the recorded gaps, scaled by speed', async () => {
  assert.deepEqual((await play(1)).waits, [1000, 5000, 0]);
  assert.deepEqual((await play(5)).waits, [200, 1000, 0]);
  assert.deepEqual((await play('instant')).waits, [0, 0, 0]);
  assert.deepEqual((await play(1)).seen, [[65], [66], 'close']);
});

test('closing a replay stops it and closes once', async () => {
  /** @type {(() => void)[]} */
  const timers = [];
  let cleared = 0;
  const port = createReplayPort(/** @type {any} */ (capture), {
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {
      cleared++;
    },
  });
  let closes = 0;
  port.on('close', () => closes++);
  port.start();
  await port.close();
  await port.close();
  await port.done;
  assert.equal(closes, 1);
  assert.equal(cleared, 1);
});
