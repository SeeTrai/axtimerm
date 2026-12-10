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
    requests:
      /** @type {{ path: string, key: string | null, body: any, install: string | null }[]} */ ([]),
    /** Cloud backups by club slug (P10.6). */
    backups:
      /** @type {Map<string, { id: string, label: string, format: string, createdAt: string, size: number, sha256: string, bytes: Buffer }[]>} */ (
        new Map()
      ),
    /** The next download sends changed bytes (`corrupt`) or stops halfway (`cut`). */
    spoilDownload: /** @type {'corrupt' | 'cut' | null} */ (null),
    /** Pairings by poll secret (P10.7a), and what link/start was sent. */
    pairings:
      /** @type {Map<string, { code: string, status: 'waiting' | 'review' | 'linked' | 'delivered' | 'expired' | 'cancelled', slug: string | null, start: any }>} */ (
        new Map()
      ),
    /** Connect codes made "on live", by code: the club slug they connect to. */
    connectCodes: /** @type {Map<string, string>} */ (new Map()),
    /** Computers on each club's list (install id → name). */
    installs: /** @type {Map<string, string>} */ (new Map()),
    /** Season standings by `slug:year` (live L14): the latest send, or `body: null` once removed. */
    standings: /** @type {Map<string, { epoch: string, seq: number, body: any }>} */ (new Map()),
    /** Statuses to answer the next standings requests with, in order. */
    standingsFailWith: /** @type {{ status: number }[]} */ ([]),
    /** Statuses to answer the next link calls (start, poll, redeem) with, in order. */
    linkFailWith: /** @type {{ status: number, retryAfter?: string }[]} */ ([]),
  };
  let pairingCount = 0;
  /** The key for a club slug. @param {string} slug */
  const keyOf = (slug) => Object.keys(keys).find((k) => keys[k] === slug) ?? null;
  /** @param {string} slug */
  const clubInfo = (slug) => ({ name: `Club ${slug}`, slug, url: `https://${slug}.test` });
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
    const install = req.headers['x-rm-install'] ? String(req.headers['x-rm-install']) : null;
    state.requests.push({ path: String(req.url), key, body, install });
    if (String(req.url).startsWith('/api/v1/link/') && req.method === 'POST') {
      const fail = state.linkFailWith.shift();
      if (fail) {
        const headers = fail.retryAfter ? { 'retry-after': fail.retryAfter } : undefined;
        send(fail.status, { error: { code: 'internal', message: 'Failing on purpose' } }, headers);
        return;
      }
      if (req.url === '/api/v1/link/start') {
        if (body?.protocol !== 1 || !body?.install?.id || !body?.install?.name) {
          send(400, { error: { code: 'validation', message: 'Bad start' } });
          return;
        }
        pairingCount += 1;
        const code = `PAIR-${String(pairingCount).padStart(4, '0')}`;
        const pollSecret = `poll-secret-${pairingCount}`;
        state.pairings.set(pollSecret, { code, status: 'waiting', slug: null, start: body });
        send(201, {
          code,
          pollSecret,
          url: `https://live.test/link/${code}`,
          interval: 5,
          expiresIn: 1800,
        });
        return;
      }
      if (req.url === '/api/v1/link/poll') {
        const pairing = key ? state.pairings.get(key) : undefined;
        if (!pairing) {
          send(401, { error: { code: 'unauthorized', message: 'Unknown pairing' } });
          return;
        }
        if (pairing.status === 'linked' && pairing.slug) {
          pairing.status = 'delivered';
          state.installs.set(pairing.start.install.id, pairing.start.install.name);
          send(200, { status: 'linked', key: keyOf(pairing.slug), club: clubInfo(pairing.slug) });
          return;
        }
        const status = pairing.status === 'delivered' ? 'expired' : pairing.status;
        send(200, {
          status,
          ...(status === 'waiting'
            ? { interval: 5 }
            : status === 'review'
              ? { interval: 600 }
              : {}),
        });
        return;
      }
      if (req.url === '/api/v1/link/redeem') {
        const code = String(body?.code ?? '')
          .toUpperCase()
          .replace(/[\s-]/g, '');
        const slug = state.connectCodes.get(code);
        if (!slug) {
          send(404, { error: { code: 'not_found', message: 'Unknown code' } });
          return;
        }
        state.connectCodes.delete(code);
        state.installs.set(body.install.id, body.install.name);
        send(200, { key: keyOf(slug), club: clubInfo(slug) });
        return;
      }
    }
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
      const name = install ? state.installs.get(install) : undefined;
      send(200, { protocol: 1, club: clubInfo(slug), install: name ? { name } : null });
      return;
    }
    if (req.url === '/api/v1/link/install' && req.method === 'DELETE') {
      state.installs.delete(String(body?.installId ?? ''));
      send(200, { ok: true });
      return;
    }
    const standingsPath = /^\/api\/v1\/standings(?:\/(\d{4}))?$/.exec(String(req.url));
    if (standingsPath) {
      const fail = state.standingsFailWith.shift();
      if (fail) {
        send(fail.status, { error: { code: 'validation', message: 'Failing on purpose' } });
        return;
      }
      const remove = req.method === 'DELETE' && standingsPath[1];
      const year = remove ? Number(standingsPath[1]) : body?.year;
      if (body?.protocol !== 1 || typeof body.epoch !== 'string' || !Number.isInteger(body.seq)) {
        send(400, { error: { code: 'validation', message: 'Bad standings' } });
        return;
      }
      const k = `${slug}:${year}`;
      const held = state.standings.get(k);
      // A send from the same epoch applies only when newer; another epoch always wins.
      const applied = !held || held.epoch !== body.epoch || body.seq > held.seq;
      if (applied) {
        state.standings.set(k, { epoch: body.epoch, seq: body.seq, body: remove ? null : body });
      }
      send(200, {
        ok: true,
        applied,
        ...(remove ? {} : { url: `https://${slug}.test/s/${year}` }),
      });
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

  /** @param {string} code */
  const pairingByCode = (code) => {
    for (const p of state.pairings.values()) if (p.code === code) return p;
    throw new Error(`No pairing ${code}`);
  };

  return {
    url: `http://127.0.0.1:${port}`,
    state,
    addBackup,
    /** An Admin approves a pairing on live for a club (by slug); `review` makes it wait first. */
    approve(/** @type {string} */ code, /** @type {string} */ slug, { review = false } = {}) {
      const p = pairingByCode(code);
      p.slug = slug;
      p.status = review ? 'review' : 'linked';
    },
    /** The site admin approves a club that was waiting for review. */
    finishReview(/** @type {string} */ code) {
      pairingByCode(code).status = 'linked';
    },
    /** The pairing ran out on live. */
    expire(/** @type {string} */ code) {
      pairingByCode(code).status = 'expired';
    },
    /** Turns a pairing down on live. */
    cancel(/** @type {string} */ code) {
      pairingByCode(code).status = 'cancelled';
    },
    /** Makes a connect code for a club, as an Admin would on live. */
    makeConnectCode(/** @type {string} */ slug, code = 'ABCD2345') {
      state.connectCodes.set(code, slug);
      return `${code.slice(0, 4)}-${code.slice(4)}`;
    },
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
