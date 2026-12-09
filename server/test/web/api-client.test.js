// SPDX-License-Identifier: AGPL-3.0-only
// The web app's API client has no browser-only dependencies, so it is tested here with Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, request } from '../../../web/src/api/client.js';

/**
 * A fetch stand-in that returns a reply with this body.
 * @param {number} status
 * @param {() => Promise<string>} readText
 * @returns {typeof fetch}
 */
function fakeFetch(status, readText) {
  return /** @type {any} */ (
    async () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
      text: readText,
    })
  );
}

test('request returns parsed JSON on success', async () => {
  const fetch = fakeFetch(200, async () => '{"ok":true}');
  assert.deepEqual(await request('GET', '/health', undefined, { fetch }), { ok: true });
});

test('request turns an API error body into an ApiError', async () => {
  const body = JSON.stringify({
    error: { code: 'validation', message: 'Bad', fields: { a: 'x' } },
  });
  const fetch = fakeFetch(400, async () => body);
  await assert.rejects(request('POST', '/x', {}, { fetch }), {
    name: 'ApiError',
    status: 400,
    code: 'validation',
    fields: { a: 'x' },
  });
});

test('request rejects a successful reply whose JSON cannot be parsed', async () => {
  const fetch = fakeFetch(200, async () => '{"ok":');
  await assert.rejects(request('GET', '/health', undefined, { fetch }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'internal');
    return true;
  });
});

test('request maps a dropped connection while reading the body to a network error', async () => {
  const fetch = fakeFetch(200, async () => {
    throw new TypeError('network error');
  });
  await assert.rejects(request('GET', '/health', undefined, { fetch }), {
    status: 0,
    code: 'network',
  });
});

test('request passes an abort while reading the body through', async () => {
  const fetch = fakeFetch(200, async () => {
    throw new DOMException('aborted', 'AbortError');
  });
  await assert.rejects(request('GET', '/health', undefined, { fetch }), { name: 'AbortError' });
});
