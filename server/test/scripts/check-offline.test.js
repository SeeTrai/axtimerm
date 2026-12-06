// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { findExternalUrls } from '../../../scripts/check-offline.js';
import { tempDir } from '../helpers/tmp.js';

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
