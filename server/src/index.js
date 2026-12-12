// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { limitsOf } from './auth/rateLimit.js';
import { sessionStore } from './auth/sessions.js';
import { ConfigError, loadConfig } from './config.js';
import { defaultDataDir } from './dataDir.js';
import { changeLogOf } from './db/changeLog.js';
import {
  schemaVersion as currentSchema,
  listMigrations,
  MigrationError,
  migrate,
} from './db/migrate.js';
import { eventsRepo } from './db/repos/events.js';
import { machineSettingsRepo } from './db/repos/settings.js';
import { usersRepo } from './db/repos/users.js';
import { DB_FILE_NAME, openDatabase } from './db/sqlite.js';
import { createHardwareManager } from './hardware/manager.js';
import { createRecorder } from './hardware/recorder.js';
import { loadInstall } from './install.js';
import { msrClient } from './integrations/msr/client.js';
import { createMsrIntegration } from './integrations/msr/index.js';
import { loadSecretKey, secretBox } from './integrations/secretBox.js';
import { lanUrls } from './lan.js';
import { createLogger } from './log.js';
import { serviceInstanceName, startMdns } from './mdns.js';
import { GITHUB_REPO } from './project.js';
import { createHub } from './realtime/hub.js';
import { attachRealtime, connectStatusWatcher } from './realtime/index.js';
import { createBackupService } from './services/backup.js';
import { createConnectInfo } from './services/connectInfo.js';
import { createDemoService } from './services/demo.js';
import { createDemoTimer } from './services/demoTimer.js';
import { createLiveLink } from './services/liveLink.js';
import { createStandingsSender } from './services/standingsSender.js';
import { createSync } from './services/sync.js';
import { createSyncSender, liveClient } from './services/syncSender.js';
import { createTimingService } from './services/timing.js';
import { createUpdates, describeInstall } from './services/updates.js';
import { createUsbBackupService } from './services/usbBackup.js';
import { listDrives } from './usb/drives.js';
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
 * @property {string | null} mdnsUrl `http://<mdnsName>.local:<port>` when it is answered (P8.4).
 * @property {ReturnType<typeof createBackupService>} backups
 * @property {ReturnType<typeof createSyncSender>} syncSender Live sync (phase 10).
 * @property {ReturnType<typeof createLiveLink>} liveLink Linking clubs to live.axti.me (P10.7a).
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
 * @param {boolean} [options.mdns] Answer for `<mdnsName>.local` (P8.4). Off by default so tests
 *   don't all answer on the network; `main` turns it on.
 * @returns {Promise<RunningServer>}
 */
export async function startServer({
  env = process.env,
  cwd = process.cwd(),
  stdout,
  mdns = false,
} = {}) {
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
    // A backup before every upgrade of an existing database (P8.5), so a failed or unwanted
    // upgrade can be undone by restoring it with the older version.
    const current = currentSchema(db);
    const known = listMigrations().at(-1)?.version ?? 0;
    if (current > 0 && current < known) {
      createBackupService({ db, dataDir: config.dataDir, version: VERSION, log }).create(
        'before-upgrade',
      );
    }
    ({ version: schemaVersion } = migrate(db, { log }));
  } catch (err) {
    log.error(`Cannot open the database ${dbPath}`, { err });
    db?.close();
    log.close();
    throw err;
  }
  const openDb = db;

  // Expired sessions are only removed on use; sweep the rest hourly, with the old change log.
  const sessions = sessionStore(openDb);
  /** @type {ReturnType<typeof createUsbBackupService> | null} */
  let usbBackup = null;
  const purge = setInterval(
    () => {
      const removed = sessions.purgeExpired();
      if (removed > 0) log.debug(`Removed ${removed} expired sessions`);
      // The change log (phase 12) keeps a day, and what the USB drive still needs for a week.
      const pruned =
        changeLogOf(openDb)?.prune({
          keepFromSeq: usbBackup?.keepFromSeq() ?? Number.POSITIVE_INFINITY,
        }) ?? 0;
      if (pruned > 0) log.debug(`Removed ${pruned} old change log entries`);
    },
    60 * 60 * 1000,
  );
  purge.unref();

  const hub = createHub();
  // One timing service per process: it keeps the cars on course in memory (rebuilt from the
  // database on first use), so the API and the streams must share it.
  const timing = createTimingService({ db: openDb, hub });
  // Combined results of multi-day events (migration 015) are filled in for days stored before.
  const recombined = timing.recombineAll();
  if (recombined > 0) log.info(`Combined results updated for ${recombined} multi-day entries`);
  const demo = createDemoService({
    db: openDb,
    timing,
    uploadsDir: path.join(config.dataDir, 'uploads'),
  });
  const demoTimer = createDemoTimer({
    db: openDb,
    timing,
    demoClubId: () => demo.status()?.clubId ?? null,
    log,
  });
  const capturesDir = path.join(config.dataDir, 'captures');
  // Live results sync (phase 10): sends only for clubs with a key and events someone published.
  const sync = createSync({ db: openDb });
  const install = loadInstall(config.dataDir);
  const live = liveClient({ baseUrl: config.liveUrl, installId: install.id });
  // "Check for updates" (Server settings): asks GitHub only when an admin presses the button.
  const machine = describeInstall({
    platform: process.platform,
    arch: process.arch,
    packaged: BUILD !== null,
    execPath: process.execPath,
    argv: process.argv,
    home: os.homedir(),
    env: process.env,
  });
  const usualDataDir = defaultDataDir({
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    cwd,
    packaged: machine.packaged,
    service: machine.service,
  });
  const updates = createUpdates({
    apiUrl: config.updatesUrl,
    repo: GITHUB_REPO,
    dataDir: config.dataDir,
    version: VERSION,
    install: machine,
    log,
    customDataDir: path.resolve(usualDataDir) === config.dataDir ? null : config.dataDir,
  });
  // The USB live backup (phase 12, P12.3): off until the owner chooses a drive.
  const usb = createUsbBackupService({
    db: openDb,
    dataDir: config.dataDir,
    install,
    log,
    // AXTIME_USB_ROOTS adds folders whose subfolders count as drives (tests, e2e, smoke test).
    listDrives: () => listDrives({ env }),
  });
  usbBackup = usb;
  const syncSender = createSyncSender({ sync, client: live, log });
  // Season standings for live.axti.me (live L14): each season with a published event.
  const standingsSender = createStandingsSender({ db: openDb, sync, client: live, log });
  // Linking a club to live.axti.me (P10.7a): polls only while a pairing or code is under way.
  const liveLink = createLiveLink({
    db: openDb,
    sync,
    sender: syncSender,
    client: live,
    install,
    log,
  });
  // MotorsportReg (phase 11): only used once a club turns it on.
  const msr = createMsrIntegration({
    db: openDb,
    client: msrClient({ baseUrl: config.msrUrl }),
    // The key is read (or made) on first use, so a problem with it never stops RM starting.
    box: secretBox(() => loadSecretKey(config.dataDir)),
  });
  /** @type {import('socket.io').Server | undefined} */
  let realtime;
  const backups = createBackupService({
    db: openDb,
    dataDir: config.dataDir,
    version: VERSION,
    log,
    // The timer must not feed the database while it is swapped.
    beforeSwap: async () => {
      demoTimer.stop();
      // A send under way would ack changes into the database being swapped.
      await syncSender.pause();
      await standingsSender.pause();
      await liveLink.pause();
      // The USB writer reads the database file; it starts again on what is there after.
      await usb.pause();
      return hardware.stop();
    },
    afterSwap: async (swapped) => {
      if (swapped) {
        // The restored data replaces what the timing service, the timer and every open screen
        // hold. Drop the first two; for screens, move every stream's seq on and close the
        // connections (not a server disconnect, which clients don't recover from): they
        // reconnect by themselves and get fresh snapshots.
        timing.forgetAll();
        timing.recombineAll();
        // Change ids in the restored outbox may be lower than ones already sent.
        sync.afterRestore();
        hardware.forgetTimer();
        hub.invalidate();
        for (const socket of realtime?.sockets.sockets.values() ?? []) socket.conn.close();
      }
      // Done or rolled back, sending goes on.
      syncSender.resume();
      standingsSender.resume();
      liveLink.resume();
      usb.resume();
      // Reads the (restored) hardware settings again.
      await hardware.start();
    },
  });
  // The daily backup: checked a minute after start and then every hour (P8.5).
  const daily = () => {
    if (usersRepo(openDb).count() > 0) backups.dailyIfDue();
  };
  const firstDaily = setTimeout(daily, 60 * 1000);
  const hourly = setInterval(daily, 60 * 60 * 1000);
  firstDaily.unref();
  hourly.unref();
  const events = eventsRepo(openDb);
  const machineSettings = machineSettingsRepo(openDb, install.id);
  // Timer settings saved before phase 12 become this computer's own (P12.1).
  machineSettings.adoptShared();
  const hardware = createHardwareManager({
    timing,
    getLiveEvent: () => events.getLive(),
    settings: machineSettings,
    log,
    createRecorder: ({ device, splits }) => createRecorder({ dir: capturesDir, device, splits }),
  });
  // Only when listening on every address: otherwise axtime.local would point phones at a server
  // that isn't listening for them.
  const allInterfaces = config.host === '0.0.0.0' || config.host === '::';
  const mdnsWanted = mdns && allInterfaces && config.mdnsName !== '';
  /** @type {import('./mdns.js').MdnsResponder | null} */
  let responder = null;
  // Published only while something answers for the name, so pages and the log never offer a
  // name that doesn't work.
  const currentMdnsUrl = () =>
    responder?.active() ? `http://${config.mdnsName}.local:${address.port}` : null;
  const connectInfo = createConnectInfo({
    db: openDb,
    version: VERSION,
    sync,
    liveEnabled: config.liveEnabled,
  });
  const limits = limitsOf(config);
  const app = createApp({
    connectInfo,
    log,
    hub,
    timing,
    hardware,
    demo,
    demoTimer,
    capturesDir,
    version: VERSION,
    getDbInfo: () => ({ path: dbPath, schemaVersion }),
    db: openDb,
    getLanUrls: () => lanUrls(config.host, address.port),
    getMdnsUrl: () => currentMdnsUrl(),
    uploadsDir: path.join(config.dataDir, 'uploads'),
    importsDir: path.join(config.dataDir, 'imports'),
    backups,
    liveUrl: config.liveUrl,
    sync,
    liveClient: live,
    syncSender,
    liveEnabled: config.liveEnabled,
    install,
    liveLink,
    msrUrl: config.msrUrl,
    msrEnabled: config.msrEnabled,
    msr,
    usbBackup: usb,
    limits,
    server: {
      dataDir: config.dataDir,
      install: machine,
      updates,
      updatesEnabled: config.updatesEnabled,
    },
  });
  const server = http.createServer(app);
  const io = attachRealtime(server, {
    limits,
    log,
    version: VERSION,
    db: openDb,
    hub,
    timing,
    connectInfo,
  });
  realtime = io;
  // Devices hear when the live event or its live sync status changes (iOS plan A2).
  const statusWatcher = connectStatusWatcher({ io, connectInfo });
  const statusTimer = setInterval(() => {
    try {
      statusWatcher.check();
    } catch (err) {
      log.warn('Could not check the live event status', { err });
    }
  }, 5000);
  statusTimer.unref();
  server.listen(config.port, config.host);
  try {
    await once(server, 'listening');
  } catch (err) {
    log.error(`Cannot listen on ${config.host}:${config.port}`, { err });
    clearInterval(statusTimer);
    clearInterval(purge);
    clearTimeout(firstDaily);
    clearInterval(hourly);
    openDb.close();
    log.close();
    throw err;
  }
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());

  // Hardware connects last in the boot order (after listening): the app works without it, so a
  // timer problem only shows up on the Hardware page and in the log.
  await hardware.start();
  usb.start();
  // With live.axti.me turned off in the config, nothing is sent (P10.7).
  if (config.liveEnabled) {
    syncSender.start();
    standingsSender.start();
    liveLink.start();
  }

  // Also advertised as a Bonjour service, so the AXti.me app finds RM on the Wi-Fi (iOS plan A2).
  const service = {
    instance: serviceInstanceName(os.hostname()),
    port: address.port,
    txt: [`v=${VERSION}`, 'api=/api/v1'],
  };
  responder = mdnsWanted ? await startMdns({ name: config.mdnsName, log, service }) : null;

  let stopping;
  async function stop() {
    stopping ??= (async () => {
      log.info('Shutting down');
      clearInterval(purge);
      clearTimeout(firstDaily);
      clearInterval(hourly);
      clearInterval(statusTimer);
      responder?.stop();
      demoTimer.stop();
      updates.stop();
      await syncSender.stop();
      await standingsSender.stop();
      await liveLink.stop();
      await hardware.stop();
      await usb.stop();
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

  return {
    config,
    log,
    db: openDb,
    timing,
    hardware,
    server,
    io,
    port: address.port,
    mdnsUrl: currentMdnsUrl(),
    backups,
    syncSender,
    liveLink,
    stop,
  };
}

export { lanUrls };

/**
 * Starts the server for `npm start` and `axtime start`, reporting startup problems.
 * @param {{ env?: Record<string, string | undefined>, cwd?: string }} [options]
 */
export async function main({ env = process.env, cwd = process.cwd() } = {}) {
  let running;
  try {
    running = await startServer({ env, cwd, mdns: true });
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
  if (running.mdnsUrl) log.info(`  ${running.mdnsUrl} (on phones and computers that support it)`);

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
