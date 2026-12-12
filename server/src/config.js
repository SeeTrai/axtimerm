// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as v from 'valibot';

export const CONFIG_FILE_NAME = 'axtime.config.json';

export const LOG_LEVELS = /** @type {const} */ (['debug', 'info', 'warn', 'error']);

/**
 * @typedef {object} Config
 * @property {number} port TCP port the HTTP server listens on.
 * @property {string} host Address to bind; 0.0.0.0 lets phones on the LAN connect.
 * @property {string} dataDir Absolute path of the folder holding the database, logs and config.
 * @property {'debug'|'info'|'warn'|'error'} logLevel Lowest level that gets logged.
 * @property {string} mdnsName Answer for `<mdnsName>.local` on the network (P8.4); empty turns it off.
 * @property {string} liveUrl The live results server (phase 10). Nothing is sent to it until a
 *   club enters its key and publishes an event.
 * @property {boolean} liveEnabled False turns live.axti.me off on this computer (P10.7): no live
 *   prompts or cards in the app, and nothing is sent, for clubs that want RM fully offline.
 *   `AXTIME_LIVE_ENABLED=0` or `"liveEnabled": false`.
 * @property {string} msrUrl MotorsportReg's API (phase 11). Nothing is sent to it until a club
 *   turns the integration on.
 * @property {boolean} msrEnabled Whether the MotorsportReg integration can be used at all. Off by
 *   default until it has been checked against MSR's current API; `AXTIME_MSR_ENABLED=1` or
 *   `"msrEnabled": true` turns it on for testing.
 * @property {string} updatesUrl Where "Check for updates" asks for releases (GitHub's API). Asked
 *   only when an admin presses the button on the Server settings page, never by itself.
 * @property {boolean} updatesEnabled False hides the update check on this computer
 *   (`AXTIME_UPDATES_ENABLED=0` or `"updatesEnabled": false`).
 * @property {number} rateLimit API requests per minute that one address may send without being
 *   logged in (`auth/rateLimit.js`); 0 turns every rate limit off, logins and realtime included
 *   (`AXTIME_RATE_LIMIT` or `"rateLimit"`).
 * @property {number} sessionRateLimit API requests per minute for one logged-in session, staff or
 *   volunteer; 0 turns it off (`AXTIME_SESSION_RATE_LIMIT` or `"sessionRateLimit"`).
 * @property {number} socketsPerAddress Realtime connections open at once from one address; 0
 *   turns it off (`AXTIME_SOCKETS_PER_ADDRESS` or `"socketsPerAddress"`).
 */

/** The live results server, unless the config file or `AXTIME_LIVE_URL` names another (a test one). */
export const DEFAULT_LIVE_URL = 'https://live.axti.me';

/** MotorsportReg's REST API, unless the config file or `AXTIME_MSR_URL` names another (a test one). */
export const DEFAULT_MSR_URL = 'https://api.motorsportreg.com/rest';

/** GitHub's REST API, unless the config file or `AXTIME_UPDATES_URL` names another (a test one). */
export const DEFAULT_UPDATES_URL = 'https://api.github.com';

/**
 * API requests per minute that one address may send without being logged in, unless the config
 * sets another number (`rateLimit`, 0 turns every limit off). A phone opening a results page
 * sends about half a dozen, and live results then come over the realtime connection, not HTTP.
 * Raise it if the phones reach RM through one router that gives them all one address (a travel
 * router in repeater mode).
 */
export const DEFAULT_REQUESTS_PER_MINUTE = 300;

/**
 * API requests per minute for one logged-in session (`sessionRateLimit`). Volunteers send a few
 * a minute; a busy registration desk importing and searching sends a few dozen. Timer hardware
 * doesn't use HTTP, so this never slows timing.
 */
export const DEFAULT_SESSION_REQUESTS_PER_MINUTE = 600;

/**
 * Realtime connections open at once from one address (`socketsPerAddress`). The web app opens one
 * per browser tab: a laptop running the Time Keeper, the announcer and two TV displays uses four.
 */
export const DEFAULT_SOCKETS_PER_ADDRESS = 20;

/** Values written to a new config file on first run. The data dir is never stored in the file. */
export const DEFAULTS = Object.freeze({
  // Above 1024 so no admin rights are needed (phase-00 open question 2), and clear of common
  // dev-server ports such as 3000 and 5173.
  port: 5181,
  host: '0.0.0.0',
  logLevel: 'info',
  // Phones can open http://axtime.local:5181. Set to "" to turn it off, or to another name when
  // two AXti.me computers share a network.
  mdnsName: 'axtime',
});

const PortSchema = v.pipe(
  v.number('must be a number'),
  v.integer('must be a whole number'),
  v.minValue(0, 'must be between 0 and 65535 (0 picks any free port)'),
  v.maxValue(65535, 'must be between 0 and 65535 (0 picks any free port)'),
);

const FileSchema = v.object({
  port: v.optional(PortSchema),
  host: v.optional(v.pipe(v.string('must be text'), v.nonEmpty('must not be empty'))),
  logLevel: v.optional(v.picklist(LOG_LEVELS, `must be one of ${LOG_LEVELS.join(', ')}`)),
  mdnsName: v.optional(
    v.pipe(
      v.string('must be text'),
      v.regex(
        /^$|^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i,
        'must be letters, digits and dashes (or "" to turn it off)',
      ),
    ),
  ),
  liveUrl: v.optional(
    v.pipe(
      v.string('must be text'),
      v.regex(/^https?:\/\/[^\s/?#]+\/?$/i, 'must be a web address like https://live.axti.me'),
    ),
  ),
  liveEnabled: v.optional(v.boolean('must be true or false')),
  msrUrl: v.optional(
    v.pipe(
      v.string('must be text'),
      v.regex(
        /^https?:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/i,
        'must be a web address like https://api.motorsportreg.com/rest',
      ),
    ),
  ),
  msrEnabled: v.optional(v.boolean('must be true or false')),
  updatesUrl: v.optional(
    v.pipe(
      v.string('must be text'),
      v.regex(/^https?:\/\/[^\s/?#]+\/?$/i, 'must be a web address like https://api.github.com'),
    ),
  ),
  updatesEnabled: v.optional(v.boolean('must be true or false')),
  rateLimit: v.optional(
    v.pipe(
      v.number('must be a number'),
      v.integer('must be a whole number'),
      v.minValue(0, 'must be 0 (off) or more'),
    ),
  ),
  sessionRateLimit: v.optional(
    v.pipe(
      v.number('must be a number'),
      v.integer('must be a whole number'),
      v.minValue(0, 'must be 0 (off) or more'),
    ),
  ),
  socketsPerAddress: v.optional(
    v.pipe(
      v.number('must be a number'),
      v.integer('must be a whole number'),
      v.minValue(0, 'must be 0 (off) or more'),
    ),
  ),
});

/** Thrown for any config problem; the message is written for the person running the server. */
export class ConfigError extends Error {
  name = 'ConfigError';
}

/**
 * Load the config: defaults, then `axtime.config.json` in the data dir (created with defaults on
 * first run), then `AXTIME_*` environment variables. Throws `ConfigError` with a readable message.
 *
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env] Environment, default `process.env`.
 * @param {string} [options.cwd] Folder that a relative data dir is resolved against.
 * @param {boolean} [options.write] False reads only (`axtime doctor`): no data folder or config
 *   file is created, and a missing file means the defaults.
 * @returns {Config}
 */
export function loadConfig({ env = process.env, cwd = process.cwd(), write = true } = {}) {
  const dataDir = path.resolve(cwd, env.AXTIME_DATA_DIR || 'data');
  const file = path.join(dataDir, CONFIG_FILE_NAME);
  if (write) {
    try {
      mkdirSync(dataDir, { recursive: true });
    } catch (err) {
      throw new ConfigError(`Cannot create the data folder ${dataDir}: ${errorMessage(err)}`);
    }
    if (!existsSync(file)) {
      writeFileSync(file, `${JSON.stringify(DEFAULTS, null, 2)}\n`);
    }
  }

  let fromFile = {};
  try {
    if (write || existsSync(file)) fromFile = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new ConfigError(`${file} is not valid JSON: ${errorMessage(err)}`);
  }
  const parsedFile = v.safeParse(FileSchema, fromFile);
  if (!parsedFile.success) {
    throw new ConfigError(`${file} has invalid settings:\n${describeIssues(parsedFile.issues)}`);
  }

  /** @type {Record<string, unknown>} */
  const fromEnv = {};
  if (env.AXTIME_PORT !== undefined && env.AXTIME_PORT !== '') {
    fromEnv.port = /^\d+$/.test(env.AXTIME_PORT) ? Number(env.AXTIME_PORT) : env.AXTIME_PORT;
  }
  if (env.AXTIME_HOST) fromEnv.host = env.AXTIME_HOST;
  if (env.AXTIME_LOG_LEVEL) fromEnv.logLevel = env.AXTIME_LOG_LEVEL;
  if (env.AXTIME_LIVE_URL) fromEnv.liveUrl = env.AXTIME_LIVE_URL;
  if (env.AXTIME_MSR_URL) fromEnv.msrUrl = env.AXTIME_MSR_URL;
  if (env.AXTIME_MSR_ENABLED) fromEnv.msrEnabled = flagOf(env.AXTIME_MSR_ENABLED);
  if (env.AXTIME_LIVE_ENABLED) fromEnv.liveEnabled = flagOf(env.AXTIME_LIVE_ENABLED);
  if (env.AXTIME_UPDATES_URL) fromEnv.updatesUrl = env.AXTIME_UPDATES_URL;
  if (env.AXTIME_UPDATES_ENABLED) fromEnv.updatesEnabled = flagOf(env.AXTIME_UPDATES_ENABLED);
  for (const [key, name] of /** @type {const} */ ([
    ['rateLimit', 'AXTIME_RATE_LIMIT'],
    ['sessionRateLimit', 'AXTIME_SESSION_RATE_LIMIT'],
    ['socketsPerAddress', 'AXTIME_SOCKETS_PER_ADDRESS'],
  ])) {
    const value = env[name];
    if (value) fromEnv[key] = /^\d+$/.test(value) ? Number(value) : value;
  }
  const parsedEnv = v.safeParse(FileSchema, fromEnv);
  if (!parsedEnv.success) {
    const issues = describeIssues(parsedEnv.issues, {
      port: 'AXTIME_PORT',
      host: 'AXTIME_HOST',
      logLevel: 'AXTIME_LOG_LEVEL',
      liveUrl: 'AXTIME_LIVE_URL',
      msrUrl: 'AXTIME_MSR_URL',
      msrEnabled: 'AXTIME_MSR_ENABLED',
      liveEnabled: 'AXTIME_LIVE_ENABLED',
      updatesUrl: 'AXTIME_UPDATES_URL',
      updatesEnabled: 'AXTIME_UPDATES_ENABLED',
      rateLimit: 'AXTIME_RATE_LIMIT',
      sessionRateLimit: 'AXTIME_SESSION_RATE_LIMIT',
      socketsPerAddress: 'AXTIME_SOCKETS_PER_ADDRESS',
    });
    throw new ConfigError(`Invalid environment variables:\n${issues}`);
  }

  return /** @type {Config} */ ({
    ...DEFAULTS,
    liveUrl: DEFAULT_LIVE_URL,
    liveEnabled: true,
    msrUrl: DEFAULT_MSR_URL,
    msrEnabled: false,
    updatesUrl: DEFAULT_UPDATES_URL,
    updatesEnabled: true,
    rateLimit: DEFAULT_REQUESTS_PER_MINUTE,
    sessionRateLimit: DEFAULT_SESSION_REQUESTS_PER_MINUTE,
    socketsPerAddress: DEFAULT_SOCKETS_PER_ADDRESS,
    ...parsedFile.output,
    ...parsedEnv.output,
    dataDir,
  });
}

/**
 * An on/off environment variable: 1/true/0/false, anything else left as text for the schema to
 * refuse.
 * @param {string} value
 */
function flagOf(value) {
  const flag = value.toLowerCase();
  return flag === '1' || flag === 'true' ? true : flag === '0' || flag === 'false' ? false : flag;
}

/**
 * @param {v.BaseIssue<unknown>[]} issues
 * @param {Record<string, string>} [names] Maps setting keys to the names shown to the user.
 */
function describeIssues(issues, names = {}) {
  return issues
    .map((issue) => {
      const key = v.getDotPath(issue) ?? '(root)';
      return `  - ${names[key] ?? key} ${issue.message}`;
    })
    .join('\n');
}

/** @param {unknown} err */
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
