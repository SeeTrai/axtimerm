// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import { authRouter } from './api/auth.js';
import { backupsRouter } from './api/backups.js';
import { classRunGroupsRouter } from './api/classRunGroups.js';
import { cloudBackupsRouter } from './api/cloudBackups.js';
import { clubsRouter } from './api/clubs.js';
import { connectRouter } from './api/connect.js';
import { demoRouter } from './api/demo.js';
import { errorBody, HttpError } from './api/errors.js';
import { eventsRouter } from './api/events.js';
import { exportsRouter } from './api/exports.js';
import { hardwareRouter } from './api/hardware.js';
import { healthRouter } from './api/health.js';
import { lanRouter } from './api/lan.js';
import { membersRouter } from './api/members.js';
import { msrRouter } from './api/msr.js';
import { multiDayRouter } from './api/multiDay.js';
import { participantsRouter } from './api/participants.js';
import { rmImportRouter } from './api/rmImport.js';
import { seasonsRouter } from './api/seasons.js';
import { serverRouter } from './api/server.js';
import { setupRouter } from './api/setup.js';
import { standingsRouter } from './api/standings.js';
import { syncRouter } from './api/sync.js';
import { timingRouter } from './api/timing.js';
import { usbBackupRouter } from './api/usbBackup.js';
import { usersRouter } from './api/users.js';
import { requireJsonWrites } from './api/validate.js';
import { workersRouter } from './api/workers.js';
import { loadSession } from './auth/middleware.js';
import { apiRateLimit, loginRateLimit } from './auth/rateLimit.js';
import { createLoginThrottle } from './auth/throttle.js';
import { DEFAULT_LIVE_URL, DEFAULT_MSR_URL, DEFAULT_REQUESTS_PER_MINUTE } from './config.js';
import { msrClient } from './integrations/msr/client.js';
import { createMsrIntegration } from './integrations/msr/index.js';
import { secretBox } from './integrations/secretBox.js';
import { createHub } from './realtime/hub.js';
import { createCloudBackups } from './services/cloudBackup.js';
import { createConnectInfo } from './services/connectInfo.js';
import { createDemoService } from './services/demo.js';
import { createDemoTimer } from './services/demoTimer.js';
import { createLiveLink } from './services/liveLink.js';
import { createSync } from './services/sync.js';
import { createSyncSender, liveClient } from './services/syncSender.js';
import { createTimingService } from './services/timing.js';
import { BUILD } from './version.js';

// The restore requests themselves (local and cloud, P10.6): the restore waits for every other
// request. Matched the way the router matches (any case, an optional trailing slash), or a
// restore would wait for itself.
export const RESTORE_ROUTE =
  /^\/(?:backups\/(?:[^/]+\/)?|clubs\/\d+\/cloud-backups\/[^/]+\/|usb-backup\/|setup\/usb-)restore\/?$/i;
/** Where `npm run build` puts the web app. */
export const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

// Only our own origin. 'self' covers same-origin WebSocket connections for socket.io. data: images
// cover small inline SVG/PNG assets that Vite inlines. No outside host is ever allowed (offline rule).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * Build the Express app. It does not listen; `index.js` (or a test) does that.
 *
 * @param {object} deps
 * @param {import('./log.js').Logger} deps.log
 * @param {string} deps.version
 * @param {() => number} [deps.clock] Epoch ms.
 * @param {() => import('./api/health.js').DbInfo | null} [deps.getDbInfo]
 * @param {import('./db/sqlite.js').Db} [deps.db] Without it, only health and static files are
 *   served (handy for tests of the HTTP plumbing).
 * @param {() => string[]} [deps.getLanUrls] Addresses shown at the end of setup.
 * @param {() => string | null} [deps.getMdnsUrl] `http://axtime.local:<port>` when it is answered.
 * @param {string} [deps.webDist] Folder with the built web app.
 * @param {string} [deps.uploadsDir] Folder for uploaded files (course maps). `startServer`
 *   passes `<dataDir>/uploads`; the temp-folder default is only for tests of the HTTP plumbing.
 * @param {import('./realtime/hub.js').Hub} [deps.hub] Where routes publish realtime updates.
 * @param {ReturnType<typeof createTimingService>} [deps.timing] The process's one timing service
 *   (`index.js` shares it with the streams); made here when not given, for tests.
 * @param {ReturnType<typeof import('./hardware/manager.js').createHardwareManager>} [deps.hardware]
 *   Timing hardware (P5.4); the hardware API is only mounted with it.
 * @param {string} [deps.capturesDir] Hardware recordings and files to replay.
 * @param {string} [deps.importsDir] RM 2 backups waiting to be imported, and import reports (P9.4).
 * @param {ReturnType<typeof import('./services/backup.js').createBackupService>} [deps.backups]
 * @param {ReturnType<typeof import('./services/usbBackup.js').createUsbBackupService>} [deps.usbBackup]
 *   The USB live backup (phase 12); `index.js` makes and starts it.
 *   Backups (P8.5); the backup API is only mounted with it.
 * @param {ReturnType<typeof createDemoService>} [deps.demo] The demo club; made here when not given.
 * @param {ReturnType<typeof createDemoTimer>} [deps.demoTimer] The demo timer; made here when not
 *   given.
 * @param {string} [deps.liveUrl] The live results server (phase 10).
 * @param {ReturnType<typeof createSync>} [deps.sync] Live sync (P10.1); made here when not given.
 * @param {ReturnType<typeof liveClient>} [deps.liveClient] Talks to the live server.
 * @param {ReturnType<typeof createSyncSender>} [deps.syncSender] Sends to it; `index.js` starts
 *   it. Made here (not started) when not given.
 * @param {boolean} [deps.liveEnabled] False turns live.axti.me off on this computer (P10.7).
 * @param {() => import('./services/connectInfo.js').ConnectInfo} [deps.connectInfo] What
 *   `GET /connect` answers (iOS plan A2); made here from `db` when not given.
 * @param {import('./install.js').Install} [deps.install] This computer, as live.axti.me lists it.
 * @param {ReturnType<typeof createLiveLink>} [deps.liveLink] Linking clubs to live (P10.7a);
 *   `index.js` starts it. Made here (not started) when not given.
 * @param {string} [deps.msrUrl] MotorsportReg's API (phase 11).
 * @param {boolean} [deps.msrEnabled] Whether the MotorsportReg routes work; off by default until
 *   the integration is checked against MSR's current API.
 * @param {import('./integrations/msr/index.js').MsrIntegration} [deps.msr] The MotorsportReg
 *   integration; made here when not given, with a key that lasts only while the app runs.
 * @param {{ dataDir: string, install: import('./services/updates.js').InstallInfo, updates: ReturnType<typeof import('./services/updates.js').createUpdates>, updatesEnabled: boolean }} [deps.server]
 *   Server settings and the update check; `index.js` passes them.
 * @param {number} [deps.rateLimit] API requests per minute from one address that isn't logged in;
 *   0 turns every rate limit off, logins included (`auth/rateLimit.js`).
 * @param {(api: import('express').Router) => void} [deps.mountApi] Hook for later chunks and tests
 *   to add routes under `/api/v1`.
 * @returns {import('express').Express}
 */
export function createApp({
  log,
  version,
  clock = Date.now,
  getDbInfo = () => null,
  db,
  getLanUrls = () => [],
  getMdnsUrl = () => null,
  webDist = DEFAULT_WEB_DIST,
  uploadsDir = path.join(tmpdir(), 'axtime-uploads'),
  hub = createHub({ clock }),
  timing = db ? createTimingService({ db, hub, clock }) : undefined,
  hardware,
  capturesDir = path.join(tmpdir(), 'axtime-captures'),
  importsDir = path.join(tmpdir(), 'axtime-imports'),
  backups,
  usbBackup,
  demo = db && timing ? createDemoService({ db, timing, clock, uploadsDir }) : undefined,
  demoTimer = db && timing && demo
    ? createDemoTimer({ db, timing, demoClubId: () => demo.status()?.clubId ?? null, log })
    : undefined,
  liveUrl = DEFAULT_LIVE_URL,
  sync = db ? createSync({ db, clock }) : undefined,
  liveClient: live = liveClient({ baseUrl: liveUrl, clock }),
  syncSender = sync ? createSyncSender({ sync, client: live, clock, log }) : undefined,
  liveEnabled = true,
  install = { id: randomUUID(), name: 'AXti.me RM' },
  liveLink = db && sync && syncSender
    ? createLiveLink({ db, sync, sender: syncSender, client: live, install, clock, log })
    : undefined,
  msrUrl = DEFAULT_MSR_URL,
  msrEnabled = false,
  msr = db
    ? createMsrIntegration({
        db,
        client: msrClient({ baseUrl: msrUrl }),
        box: secretBox(randomBytes(32)),
        clock,
      })
    : undefined,
  server,
  rateLimit = DEFAULT_REQUESTS_PER_MINUTE,
  mountApi,
  connectInfo,
}) {
  const startedAt = clock();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(securityHeaders);
  app.use(compression());
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const ms = Math.round(performance.now() - start);
      log.debug(`${req.method} ${logPath(req)} ${res.statusCode} ${ms}ms`);
    });
    next();
  });

  const api = express.Router();
  // Health, LAN addresses and connect are cheap reads, answered before any limit (monitoring and
  // the restore wait use health). Bodies are parsed only after the rate limit below, so requests
  // over the limit cost no parsing, and bad bodies count against it too.
  api.use(healthRouter({ version, clock, startedAt, getDbInfo }));
  api.use(lanRouter({ getLanUrls, getMdnsUrl }));
  const connect =
    connectInfo ?? (db ? createConnectInfo({ db, version, sync, liveEnabled }) : null);
  if (connect) api.use(connectRouter({ connectInfo: connect }));
  // While a restore swaps the database, everything else waits (health still answers). Requests
  // that change data are counted, so a restore waits for those already running instead of
  // letting them write into the restored database.
  api.use((req, res, next) => {
    if (!backups) return next();
    if (backups.restoring) {
      throw new HttpError('conflict', 'A backup is being restored. Try again in a moment.', {
        status: 503,
      });
    }
    if (req.method === 'GET' || req.method === 'HEAD' || RESTORE_ROUTE.test(req.path)) {
      return next();
    }
    res.once('close', backups.holdRequest());
    next();
  });
  if (db) {
    api.use(loadSession(db));
    // After the session is known: staff and volunteers are never limited (auth/rateLimit.js).
    api.use(apiRateLimit({ perMinute: rateLimit }));
  }
  api.use(express.json({ limit: '1mb' }));
  api.use(requireJsonWrites);
  if (db) {
    // One budget for both kinds of login, so switching between them doesn't double it.
    const loginLimit = loginRateLimit({ perMinute: rateLimit === 0 ? 0 : undefined });
    api.use(setupRouter({ db, getLanUrls, backups, usb: usbBackup }));
    api.use(authRouter({ db, throttle: createLoginThrottle({ clock }), loginLimit, log }));
    api.use(clubsRouter({ db }));
    api.use(usersRouter({ db }));
    api.use(seasonsRouter({ db, timing }));
    api.use(standingsRouter({ db }));
    api.use(membersRouter({ db }));
    api.use(eventsRouter({ db, uploadsDir, timing }));
    api.use(multiDayRouter({ db, timing }));
    api.use(exportsRouter({ db, clock }));
    api.use(participantsRouter({ db, hub, timing }));
    api.use(classRunGroupsRouter({ db, hub, timing }));
    api.use(
      workersRouter({
        db,
        hub,
        throttle: createLoginThrottle({ clock }),
        loginLimit,
        log,
        getLanUrls,
      }),
    );
    if (timing) api.use(timingRouter({ db, timing }));
    if (hardware) api.use(hardwareRouter({ db, hardware, capturesDir, installId: install.id }));
    if (backups) api.use(backupsRouter({ db, backups }));
    if (server) api.use(serverRouter({ db, version, build: BUILD, clock, ...server }));
    if (usbBackup) api.use(usbBackupRouter({ db, usb: usbBackup, backups }));
    if (sync && syncSender) {
      api.use(
        syncRouter({
          db,
          sync,
          sender: syncSender,
          client: live,
          liveUrl,
          link: liveLink,
          install,
          enabled: liveEnabled,
          demoClubId: () => demo?.status()?.clubId ?? null,
        }),
      );
    }
    if (msr) api.use(msrRouter({ db, msr, enabled: msrEnabled }));
    if (backups && sync) {
      const cloud = createCloudBackups({
        db,
        backups,
        sync,
        client: live,
        demoClubId: () => demo?.status()?.clubId ?? null,
      });
      api.use(cloudBackupsRouter({ db, cloud, enabled: liveEnabled }));
    }
    if (timing) api.use(rmImportRouter({ db, timing, importsDir, backups, clock }));
    if (demo && demoTimer) {
      api.use(
        demoRouter({
          demo,
          demoTimer,
          clock,
          hold: backups ? () => backups.holdRequest() : undefined,
        }),
      );
    }
  }
  mountApi?.(api);
  app.use('/api/v1', api);

  // Anything else under /api is an unknown endpoint, never the SPA.
  app.use('/api', (_req, _res, next) => {
    next(new HttpError('not_found', 'No such API endpoint'));
  });

  mountWebApp(app, webDist);

  app.use(
    /**
     * @param {unknown} err
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     * @param {import('express').NextFunction} next
     */
    (err, req, res, next) => {
      const { status, body } = toErrorResponse(err);
      if (status >= 500) {
        log.error(`${req.method} ${logPath(req)} failed`, { err });
      }
      if (res.headersSent) {
        // Part of the body is already out. Express's default handler then destroys the socket,
        // so the client sees a broken response instead of a truncated one that looks complete.
        next(err);
        return;
      }
      res.status(status).json(body);
    },
  );

  return app;
}

/**
 * Serve the built SPA: hashed files under /assets are cached for a year, everything else is
 * revalidated, and unknown GET paths fall back to index.html so Vue Router can handle them.
 *
 * @param {import('express').Express} app
 * @param {string} webDist
 */
function mountWebApp(app, webDist) {
  const indexHtml = path.join(webDist, 'index.html');
  app.use(
    express.static(webDist, {
      index: false,
      setHeaders(res, filePath) {
        const relative = path.relative(webDist, filePath).split(path.sep).join('/');
        res.setHeader(
          'Cache-Control',
          relative.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!existsSync(indexHtml)) {
      res
        .status(503)
        .type('text/plain')
        .send('The web app is not built. Run "npm run build", or use "npm run dev".\n');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}

/**
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  next();
}

/**
 * Map any thrown value to a status and the API error body.
 * @param {any} err
 * @returns {{ status: number, body: ReturnType<typeof errorBody> }}
 */
export function toErrorResponse(err) {
  if (err instanceof HttpError) {
    return { status: err.status, body: errorBody(err.code, err.message, err.fields) };
  }
  // Errors raised by express.json() carry a `type`.
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, body: errorBody('validation', 'Request body is not valid JSON') };
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, body: errorBody('validation', 'Request body is too large') };
  }
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    return { status: err.status, body: errorBody('validation', 'Bad request') };
  }
  return { status: 500, body: errorBody('internal', 'Something went wrong on the server') };
}

/**
 * The request path for logs, without its query string: searches put names and emails there, and
 * logs must not hold personal data (AGENTS.md §10).
 * @param {import('express').Request} req
 * @returns {string}
 */
export function logPath(req) {
  const [path, query] = req.originalUrl.split('?', 2);
  return query === undefined ? path : `${path}?…`;
}
