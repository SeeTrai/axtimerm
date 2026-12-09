// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseCapture } from '../../src/hardware/capture.js';
import { createRecorder, recordingName } from '../../src/hardware/recorder.js';
import { tempDir } from '../helpers/tmp.js';

test('recordings are .axtcap files a replay can read', (t) => {
  const dir = tempDir(t);
  let now = Date.UTC(2026, 4, 1, 9, 30, 0);
  const recorder = createRecorder({ dir, device: 'tlink-direct', clock: () => now });
  recorder.write(Buffer.from('A000001000\r'));
  now += 45000;
  recorder.write(Buffer.from('B000046000\r'));
  assert.equal(path.basename(recorder.file), 'hw-20260501-093000-tlink-direct.axtcap');
  const capture = parseCapture(readFileSync(recorder.file, 'utf8'));
  assert.equal(capture.header.device, 'tlink-direct');
  assert.equal(capture.header.capturedAt, '2026-05-01T09:30:00.000Z');
  assert.deepEqual(
    capture.chunks.map((c) => [c.t, Buffer.from(c.bytes).toString()]),
    [
      [0, 'A000001000\r'],
      [45000, 'B000046000\r'],
    ],
  );
});

test('recordings rotate at the size limit and only the newest are kept', (t) => {
  const dir = tempDir(t);
  let now = Date.UTC(2026, 4, 1, 9, 0, 0);
  const recorder = createRecorder({
    dir,
    device: 'jacircuits-chrono',
    maxBytes: 300,
    maxFiles: 2,
    clock: () => now,
  });
  for (let i = 0; i < 40; i++) {
    now += 1000;
    recorder.write(Buffer.from('A123456\r\n'));
  }
  const files = readdirSync(dir).sort();
  assert.equal(files.length, 2);
  assert.equal(files.at(-1), path.basename(recorder.file));
  for (const file of files) {
    assert.ok(parseCapture(readFileSync(path.join(dir, file), 'utf8')).chunks.length > 0);
  }
});

test('rotating within one second keeps the newest files and the one being written', (t) => {
  const dir = tempDir(t);
  const recorder = createRecorder({
    dir,
    device: 'jacircuits-chrono',
    maxBytes: 200,
    maxFiles: 2,
    clock: () => Date.UTC(2026, 4, 1, 9, 0, 0),
  });
  for (let i = 0; i < 40; i++) recorder.write(Buffer.from('A123456\r\n'));
  const files = readdirSync(dir);
  assert.equal(files.length, 2);
  assert.ok(files.includes(path.basename(recorder.file)), 'the file being written is kept');
  for (const file of files) {
    assert.ok(parseCapture(readFileSync(path.join(dir, file), 'utf8')).chunks.length > 0);
  }
  const suffixes = files
    .map((f) => Number(/-(\d+)\.axtcap$/.exec(f)?.[1] ?? 1))
    .sort((a, b) => a - b);
  assert.equal(suffixes[1] - suffixes[0], 1, 'the two newest');
});

test('two recordings in the same second get different names', (t) => {
  const dir = tempDir(t);
  const clock = () => Date.UTC(2026, 4, 1);
  const a = createRecorder({ dir, device: 'jacircuits-normal', clock });
  const b = createRecorder({ dir, device: 'jacircuits-normal', clock });
  assert.notEqual(a.file, b.file);
  assert.equal(recordingName(clock(), 'x'), 'hw-20260501-000000-x.axtcap');
});
