// SPDX-License-Identifier: AGPL-3.0-only

// `axtime demo` adds the demo club (services/demo.js) to an install, and `axtime demo remove`
// takes it away again (phase 6, P6.8; `axtime demo` since P8.2). The server's Demo page does the
// same without a restart. From the command line, stop the server first or restart it
// afterwards, so its in-memory view of events stays right.

import path from 'node:path';
import { migrate } from '../db/migrate.js';
import { DB_FILE_NAME, openDatabase } from '../db/sqlite.js';
import { createHub } from '../realtime/hub.js';
import { createDemoService, localDate } from '../services/demo.js';
import { createTimingService } from '../services/timing.js';

/**
 * @param {string} dataDir
 * @param {object} [options]
 * @param {Date} [options.now] Today, for the demo's dates (the computer's own time zone).
 * @param {Partial<typeof import('../auth/password.js').SCRYPT_PARAMS>} [options.hashParams]
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function addDemo(dataDir, { now = new Date(), hashParams } = {}) {
  return withDemo(dataDir, hashParams, async (demo) => {
    const done = await demo.add({ today: localDate(now) });
    if (!done.added) return done;
    return {
      ok: true,
      message: `${done.message}\nIn ${dataDir}. Open /c/${done.status?.shortName} and sign in as demo-admin (password "demo"), or see the Demo page.`,
    };
  });
}

/**
 * @param {string} dataDir
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function removeDemo(dataDir) {
  return withDemo(dataDir, undefined, async (demo) => {
    const { removed } = demo.remove();
    return {
      ok: true,
      message: removed
        ? `Removed the demo club from ${dataDir}.`
        : `There is no demo club in ${dataDir}.`,
    };
  });
}

/**
 * @template T
 * @param {string} dataDir
 * @param {Partial<typeof import('../auth/password.js').SCRYPT_PARAMS> | undefined} hashParams
 * @param {(demo: ReturnType<typeof createDemoService>) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withDemo(dataDir, hashParams, fn) {
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME));
  try {
    migrate(db);
    const timing = createTimingService({ db, hub: createHub() });
    return await fn(
      createDemoService({ db, timing, hashParams, uploadsDir: path.join(dataDir, 'uploads') }),
    );
  } finally {
    db.close();
  }
}
