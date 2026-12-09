// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFramer } from '../../src/hardware/framing.js';
import { decodeChunk, parseFrame } from '../../src/hardware/parsers/index.js';

const ascii = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));
/** A JaCircuits frame from a flag and six characters. */
const ja = (/** @type {number} */ flag, /** @type {string} */ six) => [flag, ...ascii(six), 13, 10];
/** A TLink frame from ten characters. */
const tl = (/** @type {string} */ ten) => [...ascii(ten), 13];

test('JaCircuits Chrono frames', () => {
  /** @type {[number[], object][]} */
  const cases = [
    [ja(65, '123456'), { kind: 'start', stamp: '123456' }],
    [ja(66, '000045'), { kind: 'finish', stamp: '000045' }],
    [ja(67, '500000'), { kind: 'split', index: 1, stamp: '500000' }],
    [ja(68, '500000'), { kind: 'split', index: 2, stamp: '500000' }],
    [ja(83, '123456'), { kind: 'resetStart' }],
    [ja(128, '321540'), { kind: 'time', ms: 45123 }],
    [ja(128, '000000'), { kind: 'resetFinish' }],
    [ja(88, '123456'), { kind: 'unknown', bytes: ja(88, '123456') }],
    [ja(65, '12x456'), { kind: 'malformed', bytes: ja(65, '12x456') }],
    [[...ascii('A12345'), 13, 10], { kind: 'malformed', bytes: [...ascii('A12345'), 13, 10] }],
    [[...ascii('A1234567'), 10], { kind: 'malformed', bytes: [...ascii('A1234567'), 10] }],
  ];
  for (const [bytes, message] of cases) {
    assert.deepEqual(parseFrame('jacircuits-chrono', { kind: 'frame', bytes }), message);
  }
});

test('JaCircuits Normal frames: times only', () => {
  /** @type {[number[], object][]} */
  const cases = [
    [ja(128, '321540'), { kind: 'time', ms: 45123 }],
    [ja(128, '999999'), { kind: 'time', ms: 999999 }],
    [ja(128, '000000'), { kind: 'resetFinish' }],
    [ja(65, '123456'), { kind: 'unknown', bytes: ja(65, '123456') }],
    [[128, 49, 50, 13, 10], { kind: 'malformed', bytes: [128, 49, 50, 13, 10] }],
  ];
  for (const [bytes, message] of cases) {
    assert.deepEqual(parseFrame('jacircuits-normal', { kind: 'frame', bytes }), message);
  }
  assert.deepEqual(parseFrame('jacircuits-normal', { kind: 'disconnected' }), {
    kind: 'disconnected',
  });
});

test('TLink Direct frames', () => {
  /** @type {[number[], object][]} */
  const cases = [
    [tl('A123456789'), { kind: 'start', stamp: '123456789' }],
    [tl('A000000001'), { kind: 'start', stamp: '000000001' }],
    [tl('B000035000'), { kind: 'finish', stamp: '000035000' }],
    [tl('A000000000'), { kind: 'invalidStart', stamp: '000000000' }],
    [tl('AE30000000'), { kind: 'error', sensor: 'A', code: 3 }],
    [tl('BE20000000'), { kind: 'error', sensor: 'B', code: 2 }],
    [tl('CE10000000'), { kind: 'error', sensor: 'C', code: 1 }],
    [
      tl('ZB99890009'),
      { kind: 'battery', levels: { A: 9, B: 9, C: 8, D: 9, E: 0, F: 0, G: 0, Z: 9 } },
    ],
    [tl('ZW9:880009'), { kind: 'integrity' }],
    [tl('A12345678x'), { kind: 'malformed', bytes: tl('A12345678x') }],
    [tl('ZB9989000x'), { kind: 'malformed', bytes: tl('ZB9989000x') }],
    [tl('C123456789'), { kind: 'unknown', bytes: tl('C123456789') }],
    [tl('A12345678'), { kind: 'malformed', bytes: tl('A12345678') }],
  ];
  for (const [bytes, message] of cases) {
    assert.deepEqual(parseFrame('tlink-direct', { kind: 'frame', bytes }), message);
  }
});

test('overflowing noise is a malformed message', () => {
  const bytes = Array.from({ length: 40 }, () => 65);
  assert.equal(parseFrame('tlink-direct', { kind: 'overflow', bytes }).kind, 'malformed');
});

test('decodeChunk frames and parses in one step, keeping the partial frame', () => {
  const frame = ja(65, '123456');
  const first = decodeChunk('jacircuits-chrono', emptyFramer(), frame.slice(0, 4));
  assert.deepEqual(first.messages, []);
  const second = decodeChunk('jacircuits-chrono', first.state, frame.slice(4));
  assert.deepEqual(second.messages, [{ kind: 'start', stamp: '123456' }]);
});
