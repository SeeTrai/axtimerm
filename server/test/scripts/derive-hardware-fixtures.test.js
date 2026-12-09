// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  captureText,
  clockStamp,
  DERIVED_PREFIX,
  derivedFilesOnDisk,
  FIXTURE_DIR,
  jaFrame,
  jaTimeFrame,
  main,
  renderAll,
  stepChunks,
  tlinkFrame,
} from '../../../scripts/derive-hardware-fixtures.js';
import { SCENARIOS, TRUTH_TYPES, WARNING_CODES } from '../fixtures/hardware/scenarios.js';
import { tempDir } from '../helpers/tmp.js';

const bytes = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));

test('JaCircuits frames are flag, six ASCII digits, CR, LF', () => {
  assert.deepEqual(jaFrame(65, '123456'), [65, ...bytes('123456'), 13, 10]);
  assert.throws(() => jaFrame(65, '12345'));
  assert.throws(() => jaFrame(65, '12a456'));
});

test('JaCircuits time frames carry the ms reversed, and 000000 for reset finish', () => {
  assert.deepEqual(jaTimeFrame(45123), [128, ...bytes('321540'), 13, 10]);
  assert.deepEqual(jaTimeFrame(0), [128, ...bytes('000000'), 13, 10]);
  assert.throws(() => jaTimeFrame(1000000));
});

test('TLink frames are ten characters and CR', () => {
  assert.deepEqual(tlinkFrame('A123456789'), [...bytes('A123456789'), 13]);
  assert.throws(() => tlinkFrame('A12345678'));
});

test('device clocks wrap at 10^digits and keep leading zeros', () => {
  const chrono = { ...SCENARIOS[0], device: 'jacircuits-chrono', clockStart: 980000 };
  assert.equal(clockStamp(/** @type {any} */ (chrono), 45678), '025678');
  const tlink = { ...SCENARIOS[0], device: 'tlink-direct', clockStart: 999990000 };
  assert.equal(clockStamp(/** @type {any} */ (tlink), 45000), '000035000');
});

test('a Chrono finish sends its time frame just after, and cut splits the first frame', () => {
  const scenario = /** @type {any} */ ({ device: 'jacircuits-chrono', clockStart: 100000 });
  const chunks = stepChunks(scenario, { t: 1000, send: 'finish', displayMs: 45000, cut: [2] });
  assert.deepEqual(chunks, [
    { t: 1000, bytes: [66, ...bytes('1')] },
    { t: 1000, bytes: [...bytes('01000'), 13, 10] },
    { t: 1005, bytes: [128, ...bytes('000540'), 13, 10] },
  ]);
});

test('TLink battery, integrity and error frames', () => {
  const scenario = /** @type {any} */ ({ device: 'tlink-direct', clockStart: 0 });
  assert.deepEqual(stepChunks(scenario, { t: 0, send: 'battery', levels: '99890009' })[0].bytes, [
    ...bytes('ZB99890009'),
    13,
  ]);
  assert.deepEqual(stepChunks(scenario, { t: 0, send: 'error', sensor: 'A', code: 3 })[0].bytes, [
    ...bytes('AE30000000'),
    13,
  ]);
});

test('every scenario is marked derived and uses only known truth events', () => {
  for (const scenario of SCENARIOS) {
    const [headerLine] = captureText(scenario).split('\n');
    const header = JSON.parse(headerLine);
    assert.equal(header.derived, true, scenario.name);
    assert.equal(header.capturedAt, null, scenario.name);
    assert.match(header.source, /Not captured/);
    for (const event of scenario.truth) {
      assert.ok(TRUTH_TYPES.includes(event.type), `${scenario.name}: ${event.type}`);
      if (event.type === 'warning') {
        assert.ok(WARNING_CODES.includes(event.code), `${scenario.name}: ${event.code}`);
      }
    }
    const times = scenario.steps.map((step) => step.t);
    assert.deepEqual(
      times,
      [...times].sort((a, b) => a - b),
      `${scenario.name}: steps in order`,
    );
  }
});

test('the committed fixtures match the scenarios (run the script after changing one)', () => {
  const files = renderAll();
  assert.deepEqual(derivedFilesOnDisk().sort(), [...files.keys()].sort());
  for (const [name, text] of files) {
    assert.equal(readFileSync(path.join(FIXTURE_DIR, name), 'utf8'), text, name);
  }
});

test('main rewrites derived files and leaves real captures alone', (t) => {
  const dir = tempDir(t);
  main(dir);
  const real = path.join(dir, 'tlink-direct', 'club-event.axtcap');
  const stale = path.join(dir, 'tlink-direct', `${DERIVED_PREFIX}gone.axtcap`);
  writeFileSync(real, '{}\n');
  writeFileSync(stale, '{}\n');
  main(dir);
  assert.ok(existsSync(real));
  assert.ok(!existsSync(stale));
});
