// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowedLicense, licenseText } from '../../../scripts/check-licenses.js';

test('isAllowedLicense accepts GPL-3.0-compatible SPDX expressions only', () => {
  const cases = [
    ['MIT', true],
    ['ISC', true],
    ['Apache-2.0', true],
    ['GPL-3.0-only', true],
    ['LGPL-3.0+', true],
    ['MIT OR Apache-2.0', true],
    ['(MIT OR GPL-2.0-only)', true],
    ['MIT AND BSD-3-Clause', true],
    ['MIT AND GPL-2.0-only', false],
    ['(MIT AND CC-BY-NC-4.0) OR ISC', true],
    ['GPL-2.0-only', false],
    ['SSPL-1.0', false],
    ['UNLICENSED', false],
    ['', false],
  ];
  for (const [expr, expected] of /** @type {[string, boolean][]} */ (cases)) {
    assert.equal(isAllowedLicense(expr), expected, expr);
  }
});

test('licenseText reads the modern and legacy package.json forms', () => {
  assert.equal(licenseText({ license: 'MIT' }), 'MIT');
  assert.equal(licenseText({ license: { type: 'ISC' } }), 'ISC');
  assert.equal(
    licenseText({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }),
    '(MIT) AND (Apache-2.0)',
  );
  assert.equal(licenseText({}), '');
});
