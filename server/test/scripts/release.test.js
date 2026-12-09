// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { releaseNames, startHere } from '../../../scripts/package-release.js';
import { notesFor } from '../../../scripts/release-notes.js';

const CHANGELOG = `# Changelog

## [Unreleased]
- Next thing.

## [3.0.0] - 2027-01-10
### Added
- Everything.

## [3.0.0-rc.1] - 2027-01-02
- Release candidate.
`;

test('release notes are the version’s CHANGELOG section, not its neighbours', () => {
  assert.equal(notesFor(CHANGELOG, '3.0.0'), '### Added\n- Everything.');
  assert.equal(notesFor(CHANGELOG, '3.0.0-rc.1'), '- Release candidate.');
  assert.equal(notesFor(CHANGELOG, '3.0.1'), null);
  // The repository's own CHANGELOG has a section for the package.json version, which the
  // release workflow needs. Right after a release, Unreleased may be empty.
  const own = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  assert.ok(notesFor(own, pkg.version), `CHANGELOG.md has no section for ${pkg.version}`);
});

test('release archives: zip for Windows and macOS, tar.gz for Linux, program named axtime', () => {
  assert.deepEqual(releaseNames('3.0.0', 'win-x64'), {
    folder: 'axtime-3.0.0-win-x64',
    program: 'axtime.exe',
    archive: 'axtime-3.0.0-win-x64.zip',
  });
  assert.equal(releaseNames('3.0.0', 'darwin-arm64').archive, 'axtime-3.0.0-darwin-arm64.zip');
  assert.equal(releaseNames('3.0.0', 'linux-arm64').archive, 'axtime-3.0.0-linux-arm64.tar.gz');
  assert.match(startHere('3.0.0', 'linux-arm64'), /sudo \.\/axtime install-service/);
  assert.match(startHere('3.0.0', 'win-x64'), /axtime\.exe doctor\r\n/);
  assert.match(startHere('3.0.0', 'win-x64'), /Run anyway/);
  assert.match(
    startHere('3.0.0', 'darwin-arm64'),
    /Open Anyway[\s\S]*xattr -d com\.apple\.quarantine axtime/,
  );
  assert.doesNotMatch(startHere('3.0.0', 'linux-x64'), /First start/);
});
