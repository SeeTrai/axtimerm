// SPDX-License-Identifier: AGPL-3.0-only

// Release notes for a version, from CHANGELOG.md (phase-08 P8.6). The release workflow calls
// it with the tag; it fails when the tag and package.json disagree or the CHANGELOG has no
// section for the version, so a release can't go out without its notes.
//
//   node scripts/release-notes.js v3.0.0 > notes.md

import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The body of `## [version]` in a Keep a Changelog file, without its heading.
 * @param {string} changelog
 * @param {string} version
 * @returns {string | null}
 */
export function notesFor(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
  const body = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim();
  return body || null;
}

if (import.meta.main) {
  const tag = process.argv[2] ?? '';
  const version = tag.replace(/^v/, '');
  const root = path.resolve(import.meta.dirname, '..');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (version !== pkg.version) {
    console.error(`Tag ${tag} doesn't match package.json version ${pkg.version}.`);
    process.exit(1);
  }
  const notes = notesFor(readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), version);
  if (!notes) {
    console.error(
      `CHANGELOG.md has no "## [${version}]" section. Move the Unreleased notes there.`,
    );
    process.exit(1);
  }
  console.log(notes);
}
