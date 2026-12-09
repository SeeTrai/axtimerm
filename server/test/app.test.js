// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { HttpError } from '../src/api/errors.js';
import { createApp, logPath } from '../src/app.js';
import { listen } from './helpers/http.js';
import { memoryLogger } from './helpers/log.js';
import { tempDir } from './helpers/tmp.js';

/**
 * @param {import('node:test').TestContext} t
 * @param {Partial<Parameters<typeof createApp>[0]>} [deps]
 */
async function start(t, deps = {}) {
  const log = memoryLogger();
  const app = createApp({ log, version: '9.9.9-test', webDist: tempDir(t), ...deps });
  return { base: await listen(t, app), log };
}

test('GET /api/v1/health reports status, version, uptime and db info', async (t) => {
  let now = 1_000_000;
  const { base } = await start(t, {
    clock: () => now,
    getDbInfo: () => ({ path: '/data/axtime.db', schemaVersion: 1 }),
  });
  now += 61_500;
  const res = await fetch(`${base}/api/v1/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), {
    status: 'ok',
    version: '9.9.9-test',
    node: process.version,
    // A source checkout has no build-info.json; the single executable does (smoke-sea.js).
    build: null,
    uptimeSec: 61,
    db: { path: '/data/axtime.db', schemaVersion: 1 },
  });
});

test('GET /api/v1/lan lists phone addresses (no localhost) and the axtime.local address', async (t) => {
  const { base } = await start(t, {
    getLanUrls: () => ['http://localhost:5181', 'http://192.168.4.20:5181'],
    getMdnsUrl: () => 'http://axtime.local:5181',
  });
  const res = await fetch(`${base}/api/v1/lan`);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), {
    urls: ['http://192.168.4.20:5181'],
    mdnsUrl: 'http://axtime.local:5181',
  });
  const off = await start(t);
  assert.deepEqual(await (await fetch(`${off.base}/api/v1/lan`)).json(), {
    urls: [],
    mdnsUrl: null,
  });
});

test('every response carries the security headers', async (t) => {
  const { base } = await start(t);
  const res = await fetch(`${base}/api/v1/health`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('unknown /api routes return a 404 JSON error, not the web app', async (t) => {
  const { base } = await start(t);
  for (const url of ['/api/v1/nope', '/api/other']) {
    const res = await fetch(`${base}${url}`);
    assert.equal(res.status, 404, url);
    assert.deepEqual(await res.json(), {
      error: { code: 'not_found', message: 'No such API endpoint' },
    });
  }
});

test('errors thrown by routes use the conventions §5 shape', async (t) => {
  const { base, log } = await start(t, {
    mountApi(api) {
      api.post('/conflict', () => {
        throw new HttpError('conflict', 'Car number 42 is taken', { fields: { number: 'taken' } });
      });
      api.get('/crash', async () => {
        throw new Error('secret internal detail');
      });
    },
  });

  const conflict = await fetch(`${base}/api/v1/conflict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {
    error: { code: 'conflict', message: 'Car number 42 is taken', fields: { number: 'taken' } },
  });

  const crash = await fetch(`${base}/api/v1/crash`);
  assert.equal(crash.status, 500);
  const body = await crash.json();
  assert.deepEqual(body, {
    error: { code: 'internal', message: 'Something went wrong on the server' },
  });
  assert.ok(
    log.lines.some((l) => l.includes('secret internal detail')),
    'logged, not returned',
  );
});

test('a route that fails after starting its response breaks the connection', async (t) => {
  const { base } = await start(t, {
    mountApi(api) {
      api.get('/partial', async (_req, res) => {
        res.write('first part of a long export');
        throw new Error('export failed halfway');
      });
    },
  });
  // A truncated body that ends normally would look like a complete download.
  await assert.rejects(async () => {
    const res = await fetch(`${base}/api/v1/partial`);
    await res.text();
  });
});

test('invalid and oversized JSON bodies are validation errors', async (t) => {
  const { base } = await start(t, {
    mountApi(api) {
      api.post('/echo', (req, res) => {
        res.json(req.body);
      });
    },
  });
  const headers = { 'content-type': 'application/json' };

  const bad = await fetch(`${base}/api/v1/echo`, { method: 'POST', headers, body: '{nope' });
  assert.equal(bad.status, 400);
  assert.equal(/** @type {any} */ (await bad.json()).error.code, 'validation');

  const big = JSON.stringify({ text: 'x'.repeat(1024 * 1024 + 1) });
  const tooBig = await fetch(`${base}/api/v1/echo`, { method: 'POST', headers, body: big });
  assert.equal(tooBig.status, 413);
  assert.equal(/** @type {any} */ (await tooBig.json()).error.code, 'validation');
});

test('writes without a JSON content type are refused (CSRF protection)', async (t) => {
  const { base } = await start(t, {
    mountApi(api) {
      api.post('/echo', (_req, res) => {
        res.json({ ok: true });
      });
    },
  });
  const form = await fetch(`${base}/api/v1/echo`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'a=1',
  });
  assert.equal(form.status, 415);
  assert.equal(/** @type {any} */ (await form.json()).error.code, 'validation');
  const empty = await fetch(`${base}/api/v1/echo`, { method: 'POST' });
  assert.equal(empty.status, 415);
  const json = await fetch(`${base}/api/v1/echo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
  assert.equal(json.status, 200);
});

test('serves the built web app with cache headers and an SPA fallback', async (t) => {
  const webDist = tempDir(t);
  mkdirSync(path.join(webDist, 'assets'));
  writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><title>AXti.me</title>');
  writeFileSync(path.join(webDist, 'assets', 'app-abc123.js'), 'console.log(1)');
  const { base } = await start(t, { webDist });

  const asset = await fetch(`${base}/assets/app-abc123.js`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  for (const url of ['/', '/events/12/results']) {
    const page = await fetch(`${base}${url}`);
    assert.equal(page.status, 200, url);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.match(await page.text(), /<title>AXti.me<\/title>/);
  }

  const post = await fetch(`${base}/somewhere`, { method: 'POST' });
  assert.equal(post.status, 404);
});

test('explains how to build when the web app is missing', async (t) => {
  const { base } = await start(t);
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 503);
  assert.match(await res.text(), /npm run build/);
});

test('logPath leaves search text (names, emails) out of logs', () => {
  const req = (/** @type {string} */ originalUrl) =>
    /** @type {import('express').Request} */ (/** @type {unknown} */ ({ originalUrl }));
  assert.equal(
    logPath(req('/api/v1/clubs/1/members?q=jo%40example.test')),
    '/api/v1/clubs/1/members?…',
  );
  assert.equal(logPath(req('/api/v1/health')), '/api/v1/health');
});
