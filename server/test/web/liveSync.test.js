// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agoText, syncStatusText } from '../../../web/src/liveSync.js';

const base = {
  published: true,
  enabled: true,
  pending: 0,
  needsFull: false,
  liveUrl: null,
  lastSentAt: null,
  error: null,
};

test('the live sync status line says what is happening', () => {
  const now = 1_000_000;
  const cases = [
    [{ status: 'off', published: false }, /^Not on live\.axti\.me/],
    [{ status: 'paused' }, /^Paused/],
    [{ status: 'no_key' }, /club key/],
    [{ status: 'up_to_date', lastSentAt: now - 5000 }, /^Up to date, last sent 5 s ago\.$/],
    [{ status: 'waiting', pending: 1 }, /^1 change waiting/],
    [{ status: 'waiting', pending: 12 }, /^12 changes waiting/],
    [{ status: 'waiting', needsFull: true }, /whole event/],
    [{ status: 'offline', pending: 3 }, /^Offline: 3 changes waiting/],
    [{ status: 'error', error: 'Bad key.' }, /^Bad key\.$/],
  ];
  for (const [over, match] of cases) {
    const sync = /** @type {any} */ ({ ...base, ...over });
    assert.match(syncStatusText(sync, now), /** @type {RegExp} */ (match), JSON.stringify(over));
  }
});

test('ago text rounds to seconds, minutes and hours', () => {
  assert.equal(agoText(-5), '0 s ago');
  assert.equal(agoText(59_000), '59 s ago');
  assert.equal(agoText(90_000), '2 min ago');
  assert.equal(agoText(3 * 3600_000), '3 h ago');
});
