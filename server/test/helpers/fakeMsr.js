// SPDX-License-Identifier: AGPL-3.0-only

// A stand-in for MotorsportReg's REST API (phase 11), on a random localhost port. It checks the
// basic-auth login and the X-Organization-Id header like MSR does, and answers with the files in
// fixtures/msr/ (or what a test puts in `state.answers`). Tests can make it go away or fail.

import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';

/** @param {string} name */
export function msrFixture(name) {
  return JSON.parse(readFileSync(new URL(`../fixtures/msr/${name}`, import.meta.url), 'utf8'));
}

export const MSR_ORG = 'ORG00000-0000-0000-0000000000000001';
export const MSR_USER = 'test-admin@example.test';
export const MSR_PASSWORD = 'a test msr password';

/**
 * @param {import('node:test').TestContext} t
 */
export async function startFakeMsr(t) {
  const state = {
    /** Every connection is dropped at once, as when the internet is gone. */
    down: false,
    /** Take requests but never answer, as a server that hangs. */
    hang: false,
    /** A status to answer every request with. */
    failWith: /** @type {number | null} */ (null),
    /** Path (without `/rest` and `.json`) → JSON answer. */
    answers: /** @type {Record<string, unknown>} */ ({
      [`/calendars/organization/${MSR_ORG}`]: msrFixture('calendar.json'),
    }),
    requests: /** @type {{ path: string, accept: string, org: string, user: string }[]} */ ([]),
  };

  const server = http.createServer((req, res) => {
    if (state.down) {
      req.socket.destroy();
      return;
    }
    if (state.hang) return;
    const url = new URL(req.url ?? '/', 'http://msr.test');
    const [user, password] = Buffer.from(
      String(req.headers.authorization ?? '').replace(/^Basic /, ''),
      'base64',
    )
      .toString('utf8')
      .split(':');
    const org = String(req.headers['x-organization-id'] ?? '');
    const path = url.pathname.replace(/^\/rest/, '').replace(/\.json$/, '');
    state.requests.push({ path, accept: String(req.headers.accept ?? ''), org, user });
    /** @param {number} status @param {unknown} body */
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/vnd.pukkasoft+json' });
      res.end(JSON.stringify(body));
    };
    if (state.failWith) return send(state.failWith, { response: { error: 'failed' } });
    if (user !== MSR_USER || password !== MSR_PASSWORD) {
      return send(401, { response: { error: 'Unauthorized' } });
    }
    if (org !== MSR_ORG) return send(403, { response: { error: 'Forbidden' } });
    const answer = state.answers[path];
    if (answer === undefined) return send(404, { response: { error: 'Not found' } });
    send(200, answer);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}/rest`, state };
}
