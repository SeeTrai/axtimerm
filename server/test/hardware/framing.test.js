// SPDX-License-Identifier: AGPL-3.0-only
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
  return { frames: out, pending: state.pending, discarding: state.discarding };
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
  // The rest of the line is dropped until its terminator, one more overflow for every
  // MAX_FRAME + 1 bytes of it, so endless noise keeps showing as noise.
  assert.deepEqual(
    result.frames.map((f) => f.kind),
    ['overflow', 'overflow'],
  );
  assert.equal(result.pending.length, 3);
  assert.equal(result.discarding, true);
  // Its terminator ends the noisy line without a frame.
  const after = frames('jacircuits-chrono', [...noise, 10, ...JA_START]);
  assert.deepEqual(
    after.frames.map((f) => f.kind),
    ['overflow', 'overflow', 'frame'],
  );
});

test('after an overflow, a valid-looking tail of the noisy line never becomes a frame', () => {
  const noise = Array.from({ length: MAX_FRAME + 1 }, () => 65);
  const TL_START = [...ascii('A123456789'), 13];
  // JaCircuits Chrono reset finish: 0x80, six digits, CR LF.
  const JA_RESET = [0x80, ...ascii('000000'), 13, 10];
  const cases = /** @type {const} */ ([
    ['jacircuits-chrono', JA_RESET, JA_START],
    ['jacircuits-normal', JA_START, JA_START],
    ['tlink-direct', TL_START, TL_START],
  ]);
  for (const [device, tail, next] of cases) {
    // In one read, and with the tail arriving in a later read.
    for (const chunks of [
      [[...noise, ...tail, ...next]],
      [noise, tail.slice(0, 3), tail.slice(3), next],
    ]) {
      const result = frames(device, ...chunks);
      assert.deepEqual(
        result.frames.map((f) => (f.kind === 'frame' ? f.bytes : f.kind)),
        ['overflow', next],
        `${device}, ${chunks.length} reads`,
      );
    }
  }
});

test('a JaCircuits disconnect ends the dropping of an overflowed line', () => {
  const noise = Array.from({ length: MAX_FRAME + 1 }, () => 65);
  const result = frames('jacircuits-chrono', noise, [66, 67, 248], JA_START);
  assert.deepEqual(
    result.frames.map((f) => (f.kind === 'frame' ? f.bytes : f.kind)),
    ['overflow', 'disconnected', JA_START],
  );
});

test('splitFrames does not change the state it is given', () => {
  const state = { pending: [65, 49], discarding: false };
  splitFrames('jacircuits-chrono', state, [50, 13, 10]);
  assert.deepEqual(state, { pending: [65, 49], discarding: false });
});

test('a state without the discarding flag reads as not discarding', () => {
  const result = splitFrames('jacircuits-chrono', { pending: [65, 49] }, [13, 10]);
  assert.deepEqual(result.frames, [{ kind: 'frame', bytes: [65, 49, 13, 10] }]);
  assert.equal(result.state.discarding, false);
});
