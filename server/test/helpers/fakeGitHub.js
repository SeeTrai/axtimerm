// SPDX-License-Identifier: AGPL-3.0-only

// A stand-in for GitHub's releases API and downloads (the update check), on a random localhost
// port. Tests add releases with files; the fake makes their SHA256SUMS. It can go away, answer
// with an error, send spoiled bytes, or stall mid-download.

import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';

/**
 * @typedef {object} FakeRelease
 * @property {string} tag
 * @property {boolean} [prerelease]
 * @property {boolean} [draft]
 * @property {string} [body]
 * @property {Record<string, Buffer>} files Asset name → bytes (SHA256SUMS is added).
 */

/** @param {import('node:test').TestContext} t */
export async function startFakeGitHub(t) {
  const state = {
    /** @type {FakeRelease[]} */
    releases: [],
    /** Every connection is dropped, as when there is no internet. */
    down: false,
    /** Answer the releases list with this status. */
    listStatus: 200,
    /** The next download sends changed bytes (`corrupt`) or stops sending halfway (`stall`). */
    spoil: /** @type {'corrupt' | 'stall' | null} */ (null),
    /** Paths asked for, in order. */
    requests: /** @type {string[]} */ ([]),
    /** Headers of the last request. */
    lastHeaders: /** @type {http.IncomingHttpHeaders} */ ({}),
  };
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();

  /** @param {FakeRelease} r */
  const sumsOf = (r) =>
    Object.entries(r.files)
      .map(([name, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`)
      .join('');

  const server = http.createServer((req, res) => {
    if (state.down) {
      req.socket.destroy();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    state.requests.push(url.pathname);
    state.lastHeaders = req.headers;
    const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
    if (/^\/repos\/[^/]+\/[^/]+\/releases$/.test(url.pathname)) {
      if (state.listStatus !== 200) {
        res.writeHead(state.listStatus).end('{"message":"nope"}');
        return;
      }
      const list = state.releases.map((r) => ({
        tag_name: r.tag,
        name: `AXti.me RM ${r.tag}`,
        body: r.body ?? `Notes for ${r.tag}`,
        draft: r.draft ?? false,
        prerelease: r.prerelease ?? false,
        published_at: '2026-12-10T12:00:00Z',
        html_url: `${base}/releases/${r.tag}`,
        assets: [
          ...Object.entries(r.files).map(([name, bytes]) => ({
            name,
            size: bytes.length,
            browser_download_url: `${base}/download/${r.tag}/${name}`,
          })),
          {
            name: 'SHA256SUMS',
            size: Buffer.byteLength(sumsOf(r)),
            browser_download_url: `${base}/download/${r.tag}/SHA256SUMS`,
          },
        ],
      }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list));
      return;
    }
    const m = /^\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const release = m && state.releases.find((r) => r.tag === m[1]);
    if (!m || !release) {
      res.writeHead(404).end();
      return;
    }
    if (m[2] === 'SHA256SUMS') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(sumsOf(release));
      return;
    }
    const bytes = release.files[m[2]];
    if (!bytes) {
      res.writeHead(404).end();
      return;
    }
    const spoil = state.spoil;
    state.spoil = null;
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': bytes.length,
    });
    if (spoil === 'corrupt') {
      const changed = Buffer.from(bytes);
      changed[0] ^= 0xff;
      res.end(changed);
    } else if (spoil === 'stall') {
      res.write(bytes.subarray(0, Math.floor(bytes.length / 2)));
      // …and never the rest.
    } else {
      res.end(bytes);
    }
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const s of sockets) s.destroy();
    server.close();
    await once(server, 'close');
  });
  const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return { url, state };
}
