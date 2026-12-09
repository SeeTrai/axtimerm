// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCapture } from '../../src/hardware/capture.js';

const header = JSON.stringify({ device: 'tlink-direct', baud: 9600, splits: 0, capturedAt: null });

test('parseCapture reads the header and base64 chunks', () => {
  const text = `${header}\n{"t":0,"b":"QQ0="}\n{"t":5,"b":""}\n`;
  const capture = parseCapture(text);
  assert.equal(capture.header.device, 'tlink-direct');
  assert.deepEqual(
    capture.chunks.map((c) => [c.t, [...c.bytes]]),
    [
      [0, [65, 13]],
      [5, []],
    ],
  );
});

test('parseCapture rejects empty files, unknown devices and bad lines', () => {
  assert.throws(() => parseCapture('\n'), /empty/);
  assert.throws(() => parseCapture('{"device":"farmtek"}'), /unknown device/);
  assert.throws(() => parseCapture(`${header}\n{"t":"x","b":"QQ=="}`), /line 2/);
  assert.throws(() => parseCapture(`${header}\n{"t":1}`), /line 2/);
});
