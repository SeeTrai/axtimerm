// SPDX-License-Identifier: AGPL-3.0-only

// A stand-in for the live results server (phase 10), on a random localhost port. It follows
// conversion/sync-protocol.md: change ids compare only within an epoch; a change is applied only
// when its id is higher than the row's mark (removals keep theirs); a whole event applies only if
// it is at least as new as everything the event holds, and marks the rows it leaves out as
// removed; a whole event from a new epoch starts the event over, and deltas from another epoch
// are ignored (with a resync asked). Tests can make it go away, fail with a status, or take a
// batch and then drop the connection before answering.

import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';

/**
 * @typedef {{ id: number, data: unknown }} StoredRow
 * @typedef {{ epoch: string | null, rows: Map<string, StoredRow>, removedAt: number }} StoredEvent
 */

/**
 * @param {import('node:test').TestContext} t
 * @param {{ keys?: Record<string, string> }} [options] key → club slug
 */
export async function startFakeLive(t, { keys = { 'test-club-key-0001': 'club' } } = {}) {
  /** @type {Map<string, StoredEvent>} */
  const events = new Map();
  const state = {
    /** Every connection is dropped at once, as when the internet is gone. */
    down: false,
    /** Statuses to answer the next ingest requests with, in order. */
    failWith: /** @type {{ status: number, retryAfter?: string }[]} */ ([]),
    /** Take the next batches, then drop the connection without answering. */
    dropReplies: 0,
    /** liveIds to ask a whole send for, once each. */
    askResync: /** @type {Set<string>} */ (new Set()),
    requests: /** @type {{ path: string, key: string | null, body: any }[]} */ ([]),
    /** Cloud backups by club slug (P10.6). */
    backups:
      /** @type {Map<string, { id: string, label: string, format: string, createdAt: string, size: number, sha256: string, bytes: Buffer }[]>} */ (
        new Map()
      ),
    /** The next download sends changed bytes (`corrupt`) or stops halfway (`cut`). */
    spoilDownload: /** @type {'corrupt' | 'cut' | null} */ (null),
  };
  let backupCount = 0;

  /** Adds a backup as if a club had sent it (or the old RM 2.3 cloud had). */
  function addBackup(
    /** @type {string} */ slug,
    /** @type {Buffer} */ bytes,
    /** @type {{ label?: string, format?: string }} */ { label = '', format = 'axtbak' } = {},
  ) {
    const item = {
      id: randomUUID(),
      label,
      format,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, ++backupCount)).toISOString(),
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes,
    };
    const list = state.backups.get(slug) ?? [];
    list.push(item);
    state.backups.set(slug, list);
    return item;
  }
  /** @param {any} item */
  const listed = ({ bytes, ...rest }) => rest;

  /**
   * Applies a request; returns the liveIds to ask a whole send for.
   * @param {any} body
   * @returns {Set<string>}
   */
  function apply(body) {
    /** @type {Set<string>} */
    const resync = new Set();
    for (const ev of body.events) {
      let stored = events.get(ev.liveId);
      if (!stored) {
        stored = { epoch: null, rows: new Map(), removedAt: 0 };
        events.set(ev.liveId, stored);
      }
      if (ev.full) {
        const id = ev.changes[0]?.id ?? 0;
        if (stored.epoch !== body.epoch) {
          // A restore on the RM side: ids from before mean nothing now.
          stored.epoch = body.epoch;
          stored.rows = new Map();
          stored.removedAt = 0;
        } else {
          // A late copy of an older whole send must not undo newer changes.
          const newest = Math.max(stored.removedAt, ...[...stored.rows.values()].map((r) => r.id));
          if (id < newest) continue;
        }
        const keep = new Set();
        for (const c of ev.changes) {
          const k = `${c.kind}:${c.rowId}`;
          keep.add(k);
          stored.rows.set(k, { id, data: c.data });
        }
        for (const k of stored.rows.keys()) {
          if (!keep.has(k)) stored.rows.set(k, { id, data: null });
        }
        continue;
      }
      if (stored.epoch !== body.epoch) {
        resync.add(ev.liveId);
        continue;
      }
      for (const c of ev.changes) {
        if (c.id <= stored.removedAt) continue;
        const k = `${c.kind}:${c.rowId}`;
        const old = stored.rows.get(k);
        if (old && old.id >= c.id) continue;
        if (c.kind === 'event' && c.deleted) {
          stored.rows = new Map();
          stored.removedAt = c.id;
        } else {
          stored.rows.set(k, { id: c.id, data: c.deleted ? null : c.data });
        }
      }
    }
    return resync;
  }

  const server = http.createServer(async (req, res) => {
    if (state.down) {
      req.socket.destroy();
      return;
    }
    const auth = req.headers.authorization ?? '';
    const key = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    /** @param {number} status @param {unknown} body @param {Record<string, string>} [headers] */
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let raw = Buffer.concat(chunks);
    if (req.headers['content-encoding'] === 'gzip') raw = gunzipSync(raw);
    const isJson = String(req.headers['content-type'] ?? '').startsWith('application/json');
    const body = raw.length > 0 && isJson ? JSON.parse(raw.toString('utf8')) : null;
    state.requests.push({ path: String(req.url), key, body });
    if (!key || !keys[key]) {
      send(401, { error: { code: 'unauthorized', message: 'Unknown key' } });
      return;
    }
    const slug = keys[key];
    const backupPath = /^\/api\/v1\/backups(?:\/([^/]+))?$/.exec(String(req.url));
    if (backupPath) {
      const mine = state.backups.get(slug) ?? [];
      const id = backupPath[1] ? decodeURIComponent(backupPath[1]) : null;
      if (!id && req.method === 'POST') {
        const label = decodeURIComponent(String(req.headers['x-backup-label'] ?? ''));
        const format = String(req.headers['x-backup-format'] ?? '');
        if (format !== 'axtbak' || raw.length === 0) {
          send(400, { error: { code: 'validation', message: 'Bad backup' } });
          return;
        }
        send(201, { item: listed(addBackup(slug, raw, { label, format })) });
        return;
      }
      if (!id) {
        send(200, { items: mine.map(listed) });
        return;
      }
      // Only the key's own club's backups exist for it.
      const item = mine.find((b) => b.id === id);
      if (!item) {
        send(404, { error: { code: 'not_found', message: 'No such backup' } });
        return;
      }
      if (req.method === 'DELETE') {
        state.backups.set(
          slug,
          mine.filter((b) => b !== item),
        );
        send(200, { ok: true });
        return;
      }
      const spoil = state.spoilDownload;
      state.spoilDownload = null;
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(item.bytes.length),
      });
      if (spoil === 'cut') {
        res.write(item.bytes.subarray(0, Math.floor(item.bytes.length / 2)));
        req.socket.destroy();
        return;
      }
      const out = Buffer.from(item.bytes);
      if (spoil === 'corrupt') out[out.length - 1] ^= 0xff;
      res.end(out);
      return;
    }
    if (req.url === '/api/v1/hello') {
      const slug = keys[key];
      send(200, { protocol: 1, club: { name: `Club ${slug}`, slug, url: `https://${slug}.test` } });
      return;
    }
    if (req.url !== '/api/v1/ingest' || req.method !== 'POST') {
      send(404, { error: { code: 'not_found', message: 'No such endpoint' } });
      return;
    }
    const fail = state.failWith.shift();
    if (fail) {
      const headers = fail.retryAfter ? { 'retry-after': fail.retryAfter } : undefined;
      send(fail.status, { error: { code: 'internal', message: 'Failing on purpose' } }, headers);
      return;
    }
    const asked = apply(body);
    if (state.dropReplies > 0) {
      state.dropReplies -= 1;
      req.socket.destroy();
      return;
    }
    send(200, {
      ok: true,
      events: body.events.map((/** @type {any} */ e) => {
        const resync = state.askResync.delete(e.liveId) || asked.has(e.liveId);
        return { liveId: e.liveId, url: `https://${keys[key]}.test/e/${e.liveId}`, resync };
      }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

  return {
    url: `http://127.0.0.1:${port}`,
    state,
    addBackup,
    /**
     * What the server shows for an event: rows by `kind:rowId` with their data (removed rows
     * left out), or null when it never heard of it.
     * @param {string} liveId
     */
    event(liveId) {
      const stored = events.get(liveId);
      if (!stored) return null;
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const [k, row] of stored.rows) if (row.data !== null) out[k] = row.data;
      return out;
    },
  };
}
