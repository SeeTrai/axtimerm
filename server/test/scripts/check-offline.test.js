// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { findExternalUrls } from '../../../scripts/check-offline.js';
import { tempDir } from '../helpers/tmp.js';

test('findExternalUrls reports outside URLs and ignores allowed ones', (t) => {
  const dist = tempDir(t);
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(
    path.join(dist, 'index.html'),
    '<link href="https://fonts.example.com/x.css"><svg xmlns="http://www.w3.org/2000/svg"></svg>',
  );
  writeFileSync(
    path.join(dist, 'assets', 'app.js'),
    'fetch("http://localhost:3000/api");const u=`https://cdn.example.net/lib.js`;',
  );
  writeFileSync(path.join(dist, 'assets', 'logo.png'), 'https://ignored.example/binary');
  assert.deepEqual(findExternalUrls(dist), [
    { file: path.join('assets', 'app.js'), url: 'https://cdn.example.net/lib.js' },
    { file: 'index.html', url: 'https://fonts.example.com/x.css' },
  ]);
});
