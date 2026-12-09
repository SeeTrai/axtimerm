// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { filesMissingHeader } from '../../../scripts/check-spdx.js';
import { tempDir } from '../helpers/tmp.js';

test('filesMissingHeader finds files without the header, including non-ASCII names', (t) => {
  const root = tempDir(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(path.join(root, 'ok.js'), '// SPDX-License-Identifier: AGPL-3.0-only\n');
  writeFileSync(path.join(root, 'plain.js'), 'export {};\n');
  writeFileSync(path.join(root, 'café.js'), 'export {};\n');
  writeFileSync(path.join(root, 'notes.txt'), 'not source\n');
  assert.deepEqual(filesMissingHeader(root).sort(), ['café.js', 'plain.js']);
});
