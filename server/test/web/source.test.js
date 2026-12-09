// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOURCE_URL, sourceUrlFor } from '../../../web/src/source.js';

test('a released version links to its tag, anything else to the repository', () => {
  assert.equal(sourceUrlFor('3.0.0'), `${SOURCE_URL}/tree/v3.0.0`);
  assert.equal(sourceUrlFor('3.0.0-alpha.0'), SOURCE_URL);
  assert.equal(sourceUrlFor(null), SOURCE_URL);
});
