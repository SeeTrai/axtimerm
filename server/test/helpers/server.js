// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/index.js';

/**
 * Start the real server on a random localhost port with a temp data folder. One cleanup hook
 * stops the server and then deletes the folder, in that order: Windows can't delete the open
 * database and log files.
 *
 * @param {import('node:test').TestContext} t
 * @param {{ env?: Record<string, string> }} [options] More environment (e.g. AXTIME_LIVE_URL).
 * @returns {Promise<{ running: import('../../src/index.js').RunningServer, url: string, dataDir: string }>}
 */
export async function startTestServer(t, { env = {} } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'axtime-server-'));
  let running;
  try {
    running = await startServer({
      env: { AXTIME_DATA_DIR: dataDir, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1', ...env },
      stdout: null,
    });
  } catch (err) {
    rmSync(dataDir, { recursive: true, force: true });
    throw err;
  }
  const server = running;
  t.after(async () => {
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { running: server, url: `http://127.0.0.1:${server.port}`, dataDir };
}
