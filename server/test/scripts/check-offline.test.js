// SPDX-License-Identifier: AGPL-3.0-only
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

test('findExternalUrls reports protocol-relative URLs in markup and CSS', (t) => {
  const dist = tempDir(t);
  writeFileSync(
    path.join(dist, 'index.html'),
    '<script src="//cdn.example.net/a.js"></script><img srcset=//img.example.org/b.png>',
  );
  writeFileSync(
    path.join(dist, 'app.css'),
    '@import "//fonts.example.com/c.css";body{background:url( "//img.example.org/d.png")}',
  );
  assert.deepEqual(
    findExternalUrls(dist)
      .map(({ url }) => url)
      .sort(),
    [
      '//cdn.example.net/a.js',
      '//fonts.example.com/c.css',
      '//img.example.org/b.png',
      '//img.example.org/d.png',
    ],
  );
});

test('findExternalUrls ignores // in JavaScript and local paths', (t) => {
  const dist = tempDir(t);
  writeFileSync(path.join(dist, 'app.js'), '// a comment\nconst re = /a\\/\\/b/; const s = "//x";');
  writeFileSync(path.join(dist, 'index.html'), '<script src="/assets/app.js"></script>');
  assert.deepEqual(findExternalUrls(dist), []);
});
