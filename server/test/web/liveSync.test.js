// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agoText,
  linkActive,
  linkStatusText,
  syncStatusText,
  timeLeftText,
} from '../../../web/src/liveSync.js';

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
    [{ status: 'no_key' }, /connects it in the club settings/],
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

test('time left on a code reads in minutes, hours or days', () => {
  const now = 1_000_000;
  assert.equal(timeLeftText(null, now), '');
  assert.equal(timeLeftText(now - 1, now), 'The code has run out.');
  assert.equal(timeLeftText(now + 1, now), '1 minute left');
  assert.equal(timeLeftText(now + 29 * 60_000 + 1, now), '30 minutes left');
  assert.equal(timeLeftText(now + 3 * 3_600_000, now), '3 hours left');
  assert.equal(timeLeftText(now + 7 * 86_400_000, now), '7 days left');
});

test('a link under way says what it is waiting for', () => {
  const now = 1_000_000;
  /** @type {import('../../../web/src/api/sync.js').LiveLink} */
  const pairing = {
    kind: 'pairing',
    code: 'KQ7M-3XPA',
    url: 'https://live.axti.me/link/KQ7M-3XPA',
    status: 'waiting',
    message: null,
    offline: false,
    expiresAt: now + 30 * 60_000,
    startedAt: now,
  };
  assert.match(linkStatusText(pairing, now), /approve it on live\.axti\.me\. 30 minutes left/);
  assert.match(
    linkStatusText(
      { ...pairing, offline: true, message: 'RM can’t reach live.axti.me right now.' },
      now,
    ),
    /can’t reach/,
  );
  assert.match(linkStatusText({ ...pairing, status: 'review' }, now), /review/);
  assert.match(linkStatusText({ ...pairing, status: 'expired', message: null }, now), /ran out/);
  assert.match(
    linkStatusText({ ...pairing, status: 'cancelled', message: null }, now),
    /turned down/,
  );
  const code = { ...pairing, kind: /** @type {const} */ ('code'), url: null, expiresAt: null };
  assert.match(linkStatusText(code, now), /as soon as it can reach/);
  assert.equal(
    linkStatusText({ ...code, status: 'refused', message: 'No such code.' }, now),
    'No such code.',
  );
  assert.equal(linkActive(pairing), true);
  assert.equal(linkActive({ ...pairing, status: 'review' }), true);
  assert.equal(linkActive({ ...pairing, status: 'expired' }), false);
  assert.equal(linkActive(null), false);
});
