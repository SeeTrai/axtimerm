// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFramer, MAX_FRAME, splitFrames } from '../../src/hardware/framing.js';

const ascii = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));
const JA_START = [...ascii('A123456'), 13, 10];

/** Feed chunks in order and collect every frame. */
function frames(device, ...chunks) {
  let state = emptyFramer();
  const out = [];
  for (const chunk of chunks) {
    const result = splitFrames(device, state, chunk);
    state = result.state;
    out.push(...result.frames);
  }
  return { frames: out, pending: state.pending };
}

test('JaCircuits frames end at LF, however the reads are split', () => {
  for (const cut of [1, 3, 8]) {
    const result = frames('jacircuits-chrono', JA_START.slice(0, cut), JA_START.slice(cut));
    assert.deepEqual(result.frames, [{ kind: 'frame', bytes: JA_START }], `cut at ${cut}`);
    assert.deepEqual(result.pending, []);
  }
  assert.deepEqual(frames('jacircuits-normal', [...JA_START, ...JA_START]).frames.length, 2);
});

test('JaCircuits 248 is a frame of its own and drops a partial frame', () => {
  const result = frames('jacircuits-chrono', [65, 49, 50, 248], JA_START);
  assert.deepEqual(result.frames, [{ kind: 'disconnected' }, { kind: 'frame', bytes: JA_START }]);
});

test('an unfinished frame waits for the next read', () => {
  const result = frames('jacircuits-chrono', JA_START.slice(0, 4));
  assert.deepEqual(result.frames, []);
  assert.deepEqual(result.pending, JA_START.slice(0, 4));
});

test('TLink frames end at CR; an LF after the CR is skipped', () => {
  const start = [...ascii('A123456789'), 13];
  assert.deepEqual(frames('tlink-direct', [...start, 10, ...start]).frames, [
    { kind: 'frame', bytes: start },
    { kind: 'frame', bytes: start },
  ]);
  // 248 means nothing special to TLink.
  assert.deepEqual(frames('tlink-direct', [248, 13]).frames, [{ kind: 'frame', bytes: [248, 13] }]);
});

test('noise with no terminator is cut off instead of growing forever', () => {
  const noise = Array.from({ length: MAX_FRAME * 2 + 5 }, () => 65);
  const result = frames('jacircuits-chrono', noise);
  assert.deepEqual(
    result.frames.map((f) => f.kind),
    ['overflow', 'overflow'],
  );
  assert.ok(result.pending.length <= MAX_FRAME);
});

test('splitFrames does not change the state it is given', () => {
  const state = { pending: [65, 49] };
  splitFrames('jacircuits-chrono', state, [50, 13, 10]);
  assert.deepEqual(state, { pending: [65, 49] });
});
