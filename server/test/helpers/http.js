// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events';
import http from 'node:http';

/**
 * Listen with `app` on a random localhost port for the rest of the test and return its base URL.
 * @param {import('node:test').TestContext} t
 * @param {http.RequestListener} app
 * @returns {Promise<string>}
 */
export async function listen(t, app) {
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return `http://127.0.0.1:${port}`;
}
