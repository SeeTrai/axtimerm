// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { belowTarget, parseLcov } from '../../../scripts/check-hardware-coverage.js';

const LCOV = `TN:
SF:server/src/hardware/framing.js
FN:1,splitFrames
LF:40
LH:40
BRF:20
BRH:19
end_of_record
TN:
SF:server/src/hardware/timer.js
LF:200
LH:180
BRF:0
BRH:0
end_of_record
`;

test('parseLcov reads line and branch coverage per file', () => {
  assert.deepEqual(parseLcov(LCOV), [
    { file: 'server/src/hardware/framing.js', lines: 100, branches: 95 },
    { file: 'server/src/hardware/timer.js', lines: 90, branches: 100 },
  ]);
});

test('belowTarget checks every file on its own, not the total', () => {
  assert.deepEqual(
    belowTarget(parseLcov(LCOV)).map((f) => f.file),
    ['server/src/hardware/timer.js'],
  );
  assert.deepEqual(belowTarget(parseLcov(LCOV), 96).length, 2);
});
