// SPDX-License-Identifier: AGPL-3.0-only

// Every timer fixture decodes to the same messages however the serial reads are split
// (phase 5, P5.2), and to the messages its scenario sent.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCapture } from '../../src/hardware/capture.js';
import { emptyFramer } from '../../src/hardware/framing.js';
import { decodeChunk } from '../../src/hardware/parsers/index.js';
import { SCENARIOS } from '../fixtures/hardware/scenarios.js';

const DIR = fileURLToPath(new URL('../fixtures/hardware/', import.meta.url));
const captures = ['jacircuits-chrono', 'jacircuits-normal', 'tlink-direct'].flatMap((device) =>
  readdirSync(path.join(DIR, device))
    .filter((name) => name.endsWith('.axtcap'))
    .map((name) => ({ device, name, file: path.join(DIR, device, name) })),
);

/** Small seeded generator so a failure can be repeated. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {string} device @param {ArrayLike<number>[]} chunks */
function decodeAll(device, chunks) {
  let state = emptyFramer();
  const messages = [];
  for (const chunk of chunks) {
    const result = decodeChunk(/** @type {any} */ (device), state, chunk);
    state = result.state;
    messages.push(...result.messages);
  }
  assert.deepEqual(state.pending, [], 'no bytes left over');
  return messages;
}

/** @param {Uint8Array} bytes @param {() => number} next @param {number} max */
function randomChunks(bytes, next, max) {
  const chunks = [];
  for (let i = 0; i < bytes.length; ) {
    const size = 1 + Math.floor(next() * max);
    chunks.push(bytes.subarray(i, i + size));
    i += size;
  }
  return chunks;
}

// What raw-byte steps (noise and broken frames) decode to.
const RAW_STEP_KINDS = {
  'jacircuits-chrono/noise-and-malformed@0': ['malformed'],
  'jacircuits-chrono/noise-and-malformed@60000': ['malformed'],
  'jacircuits-chrono/noise-and-malformed@62000': ['unknown'],
  'jacircuits-chrono/noise-and-malformed@63000': ['malformed'],
  'jacircuits-normal/times-and-resets@200000': ['disconnected'],
  'jacircuits-normal/times-and-resets@210000': ['malformed'],
};

/** The message kinds a scenario's steps send, in order. */
function expectedKinds(scenario) {
  return scenario.steps.flatMap((step) => {
    if (step.bytes) {
      const kinds = RAW_STEP_KINDS[`${scenario.device}/${scenario.name}@${step.t}`];
      assert.ok(kinds, `say what ${scenario.name}@${step.t} decodes to`);
      return kinds;
    }
    if (step.send === 'disconnect') return ['disconnected'];
    if (step.send === 'finish' && step.displayMs !== undefined) return ['finish', 'time'];
    if (step.send === 'start' && step.stamp && Number(step.stamp) === 0) return ['invalidStart'];
    return [step.send];
  });
}

test('there are fixtures for every device', () => {
  assert.deepEqual(new Set(captures.map((c) => c.device)).size, 3);
});

for (const { device, name, file } of captures) {
  test(`${device}/${name} decodes the same in any read sizes`, () => {
    const capture = parseCapture(readFileSync(file, 'utf8'));
    assert.equal(capture.header.device, device);
    const recorded = decodeAll(
      device,
      capture.chunks.map((c) => c.bytes),
    );
    const all = Buffer.concat(capture.chunks.map((c) => c.bytes));
    assert.deepEqual(decodeAll(device, [all]), recorded, 'whole file at once');
    assert.deepEqual(
      decodeAll(
        device,
        randomChunks(all, () => 0, 1),
      ),
      recorded,
      'byte by byte',
    );
    for (const seed of [1, 2, 3, 4, 5]) {
      const chunks = randomChunks(all, random(seed), 1 + seed * 7);
      assert.deepEqual(decodeAll(device, chunks), recorded, `random chunks, seed ${seed}`);
    }

    const scenarioName = name.replace(/^derived-/, '').replace(/\.axtcap$/, '');
    const scenario = SCENARIOS.find((s) => s.device === device && s.name === scenarioName);
    if (scenario) {
      assert.deepEqual(
        recorded.map((m) => m.kind),
        expectedKinds(scenario),
      );
    }
  });
}
