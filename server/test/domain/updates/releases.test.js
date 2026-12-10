// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareVersions,
  newerReleases,
  parseChecksums,
  parseVersion,
  releaseArchiveName,
  releasesFromGitHub,
  releaseTarget,
} from '../../../src/domain/updates/releases.js';

/** @param {string} a @param {string} b */
const cmp = (a, b) =>
  Math.sign(
    compareVersions(/** @type {any} */ (parseVersion(a)), /** @type {any} */ (parseVersion(b))),
  );

test('versions compare as semantic versions', () => {
  const cases = [
    ['3.0.0', '3.0.0', 0],
    ['v3.0.1', '3.0.0', 1],
    ['3.1.0', '3.0.9', 1],
    ['10.0.0', '9.9.9', 1],
    ['3.0.0-alpha.2', '3.0.0', -1],
    ['3.0.0-alpha.2', '3.0.0-alpha.10', -1],
    ['3.0.0-alpha.2', '3.0.0-beta.1', -1],
    ['3.0.0-rc.1', '3.0.0-beta.9', 1],
    ['3.0.0-alpha', '3.0.0-alpha.1', -1],
    ['3.0.0-1', '3.0.0-alpha', -1],
    ['3.0.0+build.5', '3.0.0', 0],
  ];
  for (const [a, b, expected] of cases)
    assert.equal(cmp(String(a), String(b)), expected, `${a} vs ${b}`);
});

test('anything that is not a version is refused', () => {
  for (const text of ['', 'latest', '3.0', '3.0.0.1', 'v3.0.0-', 'nightly-2026-12-10']) {
    assert.equal(parseVersion(text), null, text);
  }
  assert.deepEqual(parseVersion('3.0.0-alpha.2'), {
    major: 3,
    minor: 0,
    patch: 0,
    pre: ['alpha', 2],
  });
});

test('the release target and archive for each computer', () => {
  assert.equal(releaseTarget('linux', 'arm64'), 'linux-arm64');
  assert.equal(releaseTarget('win32', 'x64'), 'win-x64');
  assert.equal(releaseTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(releaseTarget('win32', 'arm64'), null);
  assert.equal(releaseTarget('freebsd', 'x64'), null);
  assert.equal(releaseArchiveName('3.0.1', 'linux-arm64'), 'axtime-3.0.1-linux-arm64.tar.gz');
  assert.equal(releaseArchiveName('3.0.1', 'win-x64'), 'axtime-3.0.1-win-x64.zip');
  assert.equal(releaseArchiveName('3.0.1', 'darwin-x64'), 'axtime-3.0.1-darwin-x64.zip');
});

test("GitHub's list is checked field by field; drafts and odd tags are left out", () => {
  const list = releasesFromGitHub([
    {
      tag_name: 'v3.0.1',
      name: 'AXti.me RM 3.0.1',
      body: 'Fixes',
      prerelease: false,
      published_at: '2026-12-10T00:00:00Z',
      html_url: 'https://example.test/r',
      assets: [
        { name: 'a.zip', size: 10, browser_download_url: 'https://example.test/a.zip' },
        { name: 'bad', size: '10', browser_download_url: 'https://example.test/b' },
        { name: 'local', size: 1, browser_download_url: 'file:///etc/passwd' },
      ],
    },
    { tag_name: 'v3.0.2', draft: true, assets: [] },
    { tag_name: 'nightly', assets: [] },
    null,
    'text',
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].version, '3.0.1');
  assert.deepEqual(list[0].assets, [
    { name: 'a.zip', size: 10, url: 'https://example.test/a.zip' },
  ]);
  assert.deepEqual(releasesFromGitHub({ message: 'rate limited' }), []);
});

test('the newest release, with or without pre-releases, and every newer one', () => {
  const releases = releasesFromGitHub(
    ['v3.0.0-alpha.1', 'v3.0.0-alpha.2', 'v3.0.0', 'v3.0.1', 'v3.1.0-beta.1'].map((tag) => ({
      tag_name: tag,
      prerelease: tag.includes('-'),
      assets: [],
    })),
  );
  const stable = newerReleases(releases, '3.0.0', { includePrereleases: false });
  assert.equal(stable.latest?.version, '3.0.1');
  assert.deepEqual(
    stable.newer.map((r) => r.version),
    ['3.0.1'],
  );
  const all = newerReleases(releases, '3.0.0-alpha.2', { includePrereleases: true });
  assert.equal(all.latest?.version, '3.1.0-beta.1');
  assert.deepEqual(
    all.newer.map((r) => r.version),
    ['3.1.0-beta.1', '3.0.1', '3.0.0'],
  );
  const upToDate = newerReleases(releases, '3.1.0-beta.1', { includePrereleases: true });
  assert.deepEqual(upToDate.newer, []);
  assert.deepEqual(newerReleases([], '3.0.0', { includePrereleases: true }), {
    latest: null,
    newer: [],
  });
});

test('SHA256SUMS lines as sha256sum writes them', () => {
  const hex = 'ab'.repeat(32);
  const sums = parseChecksums(
    `${hex}  axtime-3.0.1-win-x64.zip\r\n${'CD'.repeat(32)} *b.tar.gz\njunk\n\n`,
  );
  assert.equal(sums.get('axtime-3.0.1-win-x64.zip'), hex);
  assert.equal(sums.get('b.tar.gz'), 'cd'.repeat(32));
  assert.equal(sums.size, 2);
});
