// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classPreset, listClassPresets } from '../../../src/domain/classes/presets.js';
import { validateClasses } from '../../../src/domain/classes/validate.js';

test('every preset is a valid class list', () => {
  for (const { id, classCount } of listClassPresets()) {
    const classes = classPreset(id);
    assert.ok(classes, id);
    assert.equal(classes.length, classCount);
    assert.deepEqual(validateClasses(classes), [], id);
  }
});

test('the SCCA 2026 preset has the published indexes', () => {
  const classes = classPreset('scca-2026');
  const index = Object.fromEntries((classes ?? []).map((c) => [c.name, c.paxIndexE4]));
  // Spot checks against the 2026 SCCA index.
  assert.equal(index.SS, 8400);
  assert.equal(index.FSP, 8330);
  assert.equal(index.AM, 10000);
  assert.equal(index.HS, 7800);
});

test('classPreset returns copies and null for unknown ids', () => {
  const a = classPreset('scca-2026');
  assert.ok(a);
  a[0].paxIndexE4 = 1;
  assert.notEqual(classPreset('scca-2026')?.[0].paxIndexE4, 1);
  assert.equal(classPreset('nope'), null);
});
