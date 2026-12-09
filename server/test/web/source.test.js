// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOURCE_URL, sourceUrlFor } from '../../../web/src/source.js';

test('a built copy links to the commit it was built from, anything else to the repository', () => {
  // Releases and prereleases alike: the commit doesn't move when the branch does.
  assert.equal(sourceUrlFor({ commit: '0123456789ab' }), `${SOURCE_URL}/tree/0123456789ab`);
  assert.equal(sourceUrlFor({ commit: 'unknown' }), SOURCE_URL);
  assert.equal(sourceUrlFor(null), SOURCE_URL);
  assert.equal(sourceUrlFor(undefined), SOURCE_URL);
});
