// SPDX-License-Identifier: GPL-3.0-only
import { once } from 'node:events';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { sessionStore } from './auth/sessions.js';
import { ConfigError, loadConfig } from './config.js';
import { MigrationError, migrate } from './db/migrate.js';
import { eventsRepo } from './db/repos/events.js';
import { settingsRepo } from './db/repos/settings.js';
import { DB_FILE_NAME, openDatabase } from './db/sqlite.js';
import { createHardwareManager } from './hardware/manager.js';
import { createRecorder } from './hardware/recorder.js';
import { createLogger } from './log.js';
import { createHub } from './realtime/hub.js';
import { attachRealtime } from './realtime/index.js';
import { createTimingService } from './services/timing.js';
import { BUILD, VERSION } from './version.js';

/**
 * @typedef {object} RunningServer
 * @property {import('./config.js').Config} config
 * @property {import('./log.js').Logger} log
 * @property {import('./db/sqlite.js').Db} db
 * @property {ReturnType<typeof createTimingService>} timing The one timing service (P4B.2).
 * @property {ReturnType<typeof createHardwareManager>} hardware Timing hardware (P5.4).
 * @property {http.Server} server
 * @property {import('socket.io').Server} io
 * @property {number} port The port actually bound (useful when the config asks for 0).
 * @property {() => Promise<void>} stop Graceful shutdown.
 */

/**
 * Boot the server: config → logger → db + migrations → Express app → HTTP server → socket.io
 * → listen.
 *
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.cwd]
 * @param {{ write: (line: string) => unknown } | null} [options.stdout]
 * @returns {Promise<RunningServer>}
 */
export async function startServer({ env = process.env, cwd = process.cwd(), stdout } = {}) {
  const config = loadConfig({ env, cwd });
  const log = createLogger({
    level: config.logLevel,
    file: path.join(config.dataDir, 'logs', 'axtime.log'),
    stdout,
  });
  log.info(`AXti.me RM ${VERSION} starting on Node ${process.version}`, {
    dataDir: config.dataDir,
    ...(BUILD ? { commit: BUILD.commit, target: BUILD.target } : {}),
  });

  const dbPath = path.join(config.dataDir, DB_FILE_NAME);
  /** @type {import('./db/sqlite.js').Db | undefined} */
  let db;
  let schemaVersion;
  try {
    db = openDatabase(dbPath);
    ({ version: schemaVersion } = migrate(db, { log }));
  } catch (err) {
    log.error(`Cannot open the database ${dbPath}`, { err });
    db?.close();
    log.close();
    throw err;
  }
  const openDb = db;

  // Expired sessions are only removed on use; sweep the rest hourly.
  const sessions = sessionStore(openDb);
  const purge = setInterval(
    () => {
      const removed = sessions.purgeExpired();
      if (removed > 0) log.debug(`Removed ${removed} expired sessions`);
    },
    60 * 60 * 1000,
  );
  purge.unref();

  const hub = createHub();
  // One timing service per process: it keeps the cars on course in memory (rebuilt from the
  // database on first use), so the API and the streams must share it.
  const timing = createTimingService({ db: openDb, hub });
  const capturesDir = path.join(config.dataDir, 'captures');
  const events = eventsRepo(openDb);
  const hardware = createHardwareManager({
    timing,
    getLiveEvent: () => events.getLive(),
    settings: settingsRepo(openDb),
    log,
    createRecorder: ({ device, splits }) => createRecorder({ dir: capturesDir, device, splits }),
  });
  const app = createApp({
    log,
    hub,
    timing,
    hardware,
    capturesDir,
    version: VERSION,
    getDbInfo: () => ({ path: dbPath, schemaVersion }),
    db: openDb,
    getLanUrls: () => lanUrls(config.host, address.port),
    uploadsDir: path.join(config.dataDir, 'uploads'),
  });
  const server = http.createServer(app);
  const io = attachRealtime(server, { log, version: VERSION, db: openDb, hub, timing });
  server.listen(config.port, config.host);
  try {
    await once(server, 'listening');
  } catch (err) {
    log.error(`Cannot listen on ${config.host}:${config.port}`, { err });
    clearInterval(purge);
    openDb.close();
    log.close();
    throw err;
  }
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());

  // Hardware connects last in the boot order (after listening): the app works without it, so a
  // timer problem only shows up on the Hardware page and in the log.
  await hardware.start();

  let stopping;
  async function stop() {
    stopping ??= (async () => {
      log.info('Shutting down');
      clearInterval(purge);
      await hardware.stop();
      const closed = once(server, 'close');
      // Closes every socket.io connection, then the HTTP server.
      io.close();
      server.closeIdleConnections();
      // Give in-flight requests a moment, then drop whatever is left.
      const force = setTimeout(() => server.closeAllConnections(), 3000);
      force.unref();
      await closed;
      clearTimeout(force);
      openDb.close();
      log.info('Stopped');
      log.close();
    })();
    return stopping;
  }

  return { config, log, db: openDb, timing, hardware, server, io, port: address.port, stop };
}

/**
 * URLs people can type on a phone or laptop to reach the server.
 * @param {string} host The bind address.
 * @param {number} port
 * @param {ReturnType<typeof networkInterfaces>} [interfaces]
 * @returns {string[]}
 */
export function lanUrls(host, port, interfaces = networkInterfaces()) {
  if (host !== '0.0.0.0' && host !== '::') {
    // IPv6 literals need brackets in a URL: http://[::1]:3000
    return [`http://${host.includes(':') ? `[${host}]` : host}:${port}`];
  }
  const urls = [`http://localhost:${port}`];
  for (const list of Object.values(interfaces)) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}`);
    }
  }
  return urls;
}

/**
 * Starts the server for `npm start` and `axtime start`, reporting startup problems.
 * @param {{ env?: Record<string, string | undefined>, cwd?: string }} [options]
 */
export async function main({ env = process.env, cwd = process.cwd() } = {}) {
  let running;
  try {
    running = await startServer({ env, cwd });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Configuration problem: ${err.message}`);
    } else if (err instanceof MigrationError) {
      console.error(`Database problem: ${err.message}`);
    } else {
      console.error(err);
    }
    process.exitCode = 1;
    return;
  }
  const { config, log, port, stop } = running;
  log.info('Open AXti.me RM at:');
  for (const url of lanUrls(config.host, port)) log.info(`  ${url}`);

  const onSignal = () => {
    stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
}

if (import.meta.main) {
  await main();
}
