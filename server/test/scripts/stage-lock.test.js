// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stageLock } from '../../../scripts/lib/stage-lock.js';

const lock = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'root' },
    server: { name: 'server', dependencies: { a: '1.0.0', s: '1.0.0' } },
    'node_modules/a': { version: '1.0.0', dependencies: { b: '^2' } },
    'node_modules/b': { version: '2.1.0', dev: true },
    'node_modules/a/node_modules/c': { version: '3.0.0' },
    'node_modules/c': { version: '4.0.0' },
    'server/node_modules/s': { version: '1.0.0', optionalDependencies: { gone: '1' } },
    'node_modules/unused': { version: '9.9.9' },
  },
};

test('stageLock keeps only the workspace’s production tree, resolved as Node would', () => {
  lock.packages['node_modules/a'].dependencies = { b: '^2', c: '^3' };
  const staged = stageLock(lock, {
    name: 'axtime',
    version: '3.0.0',
    dependencies: { a: '1.0.0', s: '1.0.0' },
    workspace: 'server',
  });
  assert.deepEqual(Object.keys(staged.packages).sort(), [
    '',
    'node_modules/a',
    'node_modules/a/node_modules/c',
    'node_modules/b',
    'node_modules/s',
  ]);
  // Dev flags of the whole workspace don't apply to the staged app.
  assert.deepEqual(staged.packages['node_modules/b'], { version: '2.1.0' });
});

test('stageLock refuses a dependency missing from the lockfile', () => {
  assert.throws(
    () =>
      stageLock(lock, {
        name: 'x',
        version: '1',
        dependencies: { nope: '1' },
        workspace: 'server',
      }),
    /nope .* is not in package-lock.json/,
  );
});

test('the repository lockfile stages the server’s tree with the ws override', () => {
  const root = JSON.parse(
    readFileSync(new URL('../../../package-lock.json', import.meta.url), 'utf8'),
  );
  const server = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const staged = stageLock(root, {
    name: 'axtime',
    version: '0',
    dependencies: server.dependencies,
    workspace: 'server',
  });
  assert.equal(
    staged.packages['node_modules/ws']?.version,
    root.packages['node_modules/ws'].version,
  );
  assert.ok(staged.packages['node_modules/serialport']);
  assert.ok(!staged.packages['node_modules/vite'], 'no web or dev packages');
});
