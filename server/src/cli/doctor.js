// SPDX-License-Identifier: GPL-3.0-only

// `axtime doctor` (phase-08 P8.2): checks what usually goes wrong on an event-day machine and
// prints a report written for support: "paste this when asking for help". It holds no
// passwords, names or member data, only versions, paths and yes/no checks.

import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { listMigrations, schemaVersion } from '../db/migrate.js';
import { usersRepo } from '../db/repos/users.js';
import { DB_FILE_NAME, openDatabase } from '../db/sqlite.js';
import { listPorts } from '../hardware/ports.js';
import { LOCAL_URL, lanUrls } from '../lan.js';
import { BUILD, VERSION } from '../version.js';

/**
 * @typedef {'ok' | 'warn' | 'fail' | 'info'} Status
 * @typedef {{ status: Status, label: string, detail: string }} Check
 */

const MARK = /** @type {Record<Status, string>} */ ({
  ok: 'OK  ',
  warn: 'WARN',
  fail: 'FAIL',
  info: '    ',
});

/**
 * The report as text, one check per line, then what to do about each problem.
 * @param {readonly Check[]} checks
 * @returns {string}
 */
export function formatReport(checks) {
  const width = Math.max(...checks.map((c) => c.label.length));
  const lines = checks.map((c) => `${MARK[c.status]}  ${c.label.padEnd(width)}  ${c.detail}`);
  const problems = checks.filter((c) => c.status === 'fail').length;
  const warnings = checks.filter((c) => c.status === 'warn').length;
  const summary =
    problems > 0
      ? `${problems} problem${problems === 1 ? '' : 's'} found.`
      : warnings > 0
        ? `No problems; ${warnings} warning${warnings === 1 ? '' : 's'}.`
        : 'No problems found.';
  return ['AXti.me RM doctor: paste this when asking for help.', '', ...lines, '', summary].join(
    '\n',
  );
}

/**
 * Runs every check.
 * @param {object} input
 * @param {Record<string, string | undefined>} input.env With AXTIME_DATA_DIR set to the data folder.
 * @param {string} input.cwd
 * @param {{ listPorts?: typeof listPorts, groups?: () => string[] | null }} [deps] Tests replace these.
 * @returns {Promise<{ checks: Check[], failed: boolean }>}
 */
export async function runDoctor({ env, cwd }, deps = {}) {
  /** @type {Check[]} */
  const checks = [];
  const add = (
    /** @type {Status} */ status,
    /** @type {string} */ label,
    /** @type {string} */ detail,
  ) => checks.push({ status, label, detail });

  add(
    'info',
    'AXti.me RM',
    `${VERSION}${BUILD ? ` (${BUILD.commit}, ${BUILD.target})` : ' (from source)'}`,
  );
  add('info', 'Node.js', process.version);
  add(
    'info',
    'System',
    `${os.type()} ${os.release()} ${process.arch}, ${Math.round(os.totalmem() / 2 ** 30)} GB memory`,
  );

  let config;
  try {
    config = loadConfig({ env, cwd });
  } catch (err) {
    add('fail', 'Configuration', errorText(err));
    return { checks, failed: true };
  }
  add('info', 'Data folder', config.dataDir);
  try {
    accessSync(config.dataDir, constants.W_OK);
    add('ok', 'Data folder writable', 'yes');
  } catch {
    add('fail', 'Data folder writable', 'no: run AXti.me as a user who owns the data folder');
  }

  const dbFile = path.join(config.dataDir, DB_FILE_NAME);
  if (!existsSync(dbFile)) {
    add('warn', 'Database', 'not created yet: start AXti.me once');
  } else {
    try {
      const db = openDatabase(dbFile);
      try {
        const known = listMigrations().at(-1)?.version ?? 0;
        const before = schemaVersion(db);
        if (before > known) {
          add(
            'fail',
            'Database',
            `schema ${before} is newer than this version knows (${known}): use a newer AXti.me`,
          );
        } else {
          // Read only: the doctor never changes the database, so no migrations here.
          const size = (statSync(dbFile).size / 2 ** 20).toFixed(1);
          const upgrade = before < known ? ` (upgrades to ${known} at the next start)` : '';
          add('ok', 'Database', `schema ${before}${upgrade}, ${size} MB`);
          const admins = before >= 2 ? usersRepo(db).count() : 0;
          add(
            admins > 0 ? 'ok' : 'warn',
            'Setup wizard',
            admins > 0 ? 'done' : 'not done yet: open AXti.me in a browser',
          );
        }
      } finally {
        db.close();
      }
    } catch (err) {
      add('fail', 'Database', errorText(err));
    }
  }

  const port = await portState(config.host, config.port);
  if (port === 'free') add('ok', 'Port', `${config.port} is free`);
  else if (port === 'axtime') add('ok', 'Port', `${config.port}: AXti.me is already running there`);
  else
    add(
      'fail',
      'Port',
      `${config.port} is in use by another program: set "port" in ${path.join(config.dataDir, 'axtime.config.json')}`,
    );

  // Phones need a network address; localhost only works on this computer.
  const urls = lanUrls(config.host, config.port).filter((u) => !LOCAL_URL.test(u));
  if (urls.length > 0) add('ok', 'Phones connect to', urls.join('  '));
  else
    add(
      'warn',
      'Phones connect to',
      'no network found: join the event Wi-Fi or plug in the router',
    );
  const everywhere = config.host === '0.0.0.0' || config.host === '::';
  add(
    'info',
    'Network name',
    config.mdnsName && everywhere
      ? `http://${config.mdnsName}.local:${config.port} (iPhones, Macs, Windows; not every Android)`
      : 'off ("mdnsName" in axtime.config.json)',
  );

  const serial = await (deps.listPorts ?? listPorts)();
  if ('error' in serial) {
    add('warn', 'Serial ports', `cannot list them (${serial.error}); manual timing still works`);
  } else {
    add(
      'info',
      'Serial ports',
      serial.ports.length > 0
        ? serial.ports.map((p) => p.path).join(', ')
        : 'none found (plug in the timer to see it)',
    );
  }
  if (process.platform === 'linux') {
    const groups = (deps.groups ?? userGroups)();
    if (groups && !groups.includes('dialout') && !groups.includes('root')) {
      add(
        'warn',
        'Serial access',
        'this user is not in the dialout group: sudo usermod -aG dialout $USER, then log in again',
      );
    }
  }

  return { checks, failed: checks.some((c) => c.status === 'fail') };
}

/**
 * Whether the port is free, used by AXti.me, or used by something else.
 * @param {string} host
 * @param {number} port
 * @returns {Promise<'free' | 'axtime' | 'other'>}
 */
export async function portState(host, port) {
  const free = await new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
  if (free) return 'free';
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = /** @type {{ status?: unknown, version?: unknown } | null} */ (await res.json());
    return body?.status === 'ok' && typeof body.version === 'string' ? 'axtime' : 'other';
  } catch {
    return 'other';
  }
}

/** The current user's groups on Linux, or null when they can't be read. */
function userGroups() {
  try {
    return execFileSync('id', ['-Gn'], { encoding: 'utf8' }).trim().split(/\s+/);
  } catch {
    return null;
  }
}

/** @param {unknown} err */
const errorText = (err) => (err instanceof Error ? err.message : String(err));
