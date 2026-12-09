// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

// The real build runs in the Executables workflow on every platform (it needs Node 26's
// --build-sea and minutes of npm install); here only its argument checks.
const script = path.join(import.meta.dirname, '../../../scripts/build-sea.js');

test('build-sea refuses an unknown target before doing any work', () => {
  const result = spawnSync(process.execPath, [script, '--target', 'plan9-mips'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown target plan9-mips/);
});
