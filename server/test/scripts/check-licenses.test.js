// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  isAllowedLicense,
  licenseText,
  productionPackages,
} from '../../../scripts/check-licenses.js';
import { tempDir } from '../helpers/tmp.js';

test('isAllowedLicense accepts AGPL-3.0-compatible SPDX expressions only', () => {
  const cases = [
    ['MIT', true],
    ['ISC', true],
    ['Apache-2.0', true],
    ['GPL-3.0-only', true],
    ['AGPL-3.0-only', true],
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
    '(MIT) OR (Apache-2.0)',
  );
  // Legacy entries are alternatives: one compatible choice is enough.
  assert.equal(
    isAllowedLicense(licenseText({ licenses: [{ type: 'MIT' }, { type: 'GPL-2.0-only' }] })),
    true,
  );
  assert.equal(
    isAllowedLicense(licenseText({ licenses: [{ type: 'SSPL-1.0' }, { type: 'GPL-2.0-only' }] })),
    false,
  );
  assert.equal(licenseText({}), '');
});

/**
 * @param {string} dir
 * @param {Record<string, unknown>} pkg
 */
function writePackage(dir, pkg) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
}

test('productionPackages follows required peers and skips missing optional peers', (t) => {
  const root = tempDir(t);
  writePackage(path.join(root, 'app'), { name: 'app', dependencies: { plugin: '1' } });
  writePackage(path.join(root, 'node_modules', 'plugin'), {
    name: 'plugin',
    license: 'MIT',
    peerDependencies: { host: '1', extra: '1' },
    peerDependenciesMeta: { extra: { optional: true } },
  });
  writePackage(path.join(root, 'node_modules', 'host'), {
    name: 'host',
    license: 'GPL-2.0-only',
  });
  const names = productionPackages(root, ['app']).map((pkg) => pkg.name);
  assert.deepEqual(names.sort(), ['host', 'plugin']);
});
