// SPDX-License-Identifier: AGPL-3.0-only

// Backups (phase-08 P8.5). A backup is a `.axtbak` file: a zip holding `manifest.json` (app and
// schema version, when, which clubs, a SHA-256 per file), `axtime.db` (a consistent snapshot,
// safe to take while an event runs) and `uploads/` (course maps). They live in
// `<dataDir>/backups`: one a day automatically, one before every database upgrade and one before
// every restore; the automatic ones are kept 14 deep, the ones people make are never removed.
//
// Restore checks the file (a strict manifest, every checksum, safe paths, bounded unpacked size),
// refuses a database from a newer version, keeps a backup of what is there now, unpacks the
// uploads to the side, waits for changes already under way to finish, swaps the database in
// place (every part of the server keeps its connection), upgrades it if it is older, and swaps
// the uploads. If anything fails after the swap, the old database and uploads are put back.
// New requests get a 503 until it is done.

import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import * as v from 'valibot';
import { inspectDatabase, replaceDatabase, snapshotDatabase } from '../db/backup.js';
import { listMigrations, migrate, resumeChangeLog, schemaVersion } from '../db/migrate.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';

export const BACKUP_EXT = '.axtbak';
export const KEEP_AUTOMATIC = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const AUTOMATIC = new Set(['daily', 'before-upgrade', 'before-restore', 'before-import']);
const NAME =
  /^axtime-(\d{8})-(\d{6})(?:-(\d+))?-(manual|daily|before-upgrade|before-restore|before-import)\.axtbak$/;
// Upload paths inside a backup: our own generated names only, never `..` or absolute paths.
const UPLOAD = /^uploads\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const FORMAT = 'axtime-backup';
// Backups are stored zips, so unpacked they are hardly bigger than the file; this bounds what a
// small, highly compressed file could make the server allocate.
const EXPANSION_ALLOWED = 2;
const EXPANSION_SLACK = 16 * 2 ** 20;
// How long a restore waits for changes already under way before giving up.
const DRAIN_MS = 30_000;
const NOT_A_BACKUP = 'This is not an AXti.me backup (.axtbak) file.';

const ManifestSchema = v.object({
  format: v.literal(FORMAT),
  formatVersion: v.literal(1),
  app: v.string(),
  schemaVersion: v.pipe(v.number(), v.integer(), v.minValue(0)),
  createdAt: v.string(),
  kind: v.picklist(['manual', 'daily', 'before-upgrade', 'before-restore', 'before-import']),
  clubs: v.array(v.object({ shortName: v.string(), name: v.string() })),
  files: v.record(
    v.string(),
    v.object({
      bytes: v.pipe(v.number(), v.integer(), v.minValue(0)),
      sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
    }),
  ),
});

/** @typedef {'manual' | 'daily' | 'before-upgrade' | 'before-restore' | 'before-import'} BackupKind */

/**
 * @typedef {object} BackupInfo
 * @property {string} name
 * @property {BackupKind} kind
 * @property {number} bytes
 * @property {number} createdAt Epoch ms (from the name).
 */

/**
 * @typedef {object} Manifest
 * @property {'axtime-backup'} format
 * @property {1} formatVersion
 * @property {string} app AXti.me version that made it.
 * @property {number} schemaVersion
 * @property {string} createdAt ISO time.
 * @property {BackupKind} kind
 * @property {{ shortName: string, name: string }[]} clubs
 * @property {Record<string, { bytes: number, sha256: string }>} files
 */

/** @param {Uint8Array} data */
function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Reads a backup file and checks it: the manifest, every checksum, and that the paths are safe.
 * @param {Uint8Array} bytes
 * @returns {{ ok: true, manifest: Manifest, files: Record<string, Uint8Array> } | { ok: false, problem: string }}
 */
export function readBackup(bytes) {
  /** @type {string | null} */
  let refused = null;
  let expanded = 0;
  const allowed = bytes.length * EXPANSION_ALLOWED + EXPANSION_SLACK;
  /** @type {Record<string, Uint8Array>} */
  let files;
  try {
    files = unzipSync(bytes, {
      // Checked from the zip's directory before anything is unpacked.
      filter: (entry) => {
        if (refused) return false;
        if (
          entry.name !== 'manifest.json' &&
          entry.name !== 'axtime.db' &&
          !UPLOAD.test(entry.name)
        ) {
          refused = `The backup holds an unexpected file: ${entry.name}`;
          return false;
        }
        expanded += entry.originalSize;
        if (expanded > allowed) {
          refused = 'The backup unpacks to far more than its size: it is damaged or not a backup.';
          return false;
        }
        return true;
      },
    });
  } catch {
    return { ok: false, problem: NOT_A_BACKUP };
  }
  if (refused) return { ok: false, problem: refused };
  let raw;
  try {
    raw = JSON.parse(Buffer.from(files['manifest.json'] ?? []).toString('utf8'));
  } catch {
    return { ok: false, problem: NOT_A_BACKUP };
  }
  if (raw?.format !== FORMAT) return { ok: false, problem: NOT_A_BACKUP };
  if (raw.formatVersion !== 1) {
    return { ok: false, problem: 'This backup was made by a newer version of AXti.me RM.' };
  }
  const parsed = v.safeParse(ManifestSchema, raw);
  if (!parsed.success) {
    return { ok: false, problem: 'The backup is damaged: its manifest is not valid.' };
  }
  const manifest = /** @type {Manifest} */ (parsed.output);
  if (!manifest.files['axtime.db']) return { ok: false, problem: 'The backup has no database.' };
  const names = Object.keys(manifest.files);
  for (const name of names) {
    if (name !== 'axtime.db' && !UPLOAD.test(name)) {
      return { ok: false, problem: `The backup holds an unexpected file: ${name}` };
    }
    // `uploads/a` and `uploads/a/b` can't both be files.
    if (names.some((other) => other.startsWith(`${name}/`))) {
      return { ok: false, problem: `The backup holds an unexpected file: ${name}` };
    }
    const data = files[name];
    if (
      !data ||
      data.length !== manifest.files[name].bytes ||
      sha256(data) !== manifest.files[name].sha256
    ) {
      return { ok: false, problem: `The backup is damaged: ${name} doesn't match its checksum.` };
    }
  }
  // Every file must be listed: nothing unchecked gets installed.
  for (const name of Object.keys(files)) {
    if (name !== 'manifest.json' && !manifest.files[name]) {
      return { ok: false, problem: `The backup holds an unexpected file: ${name}` };
    }
  }
  return { ok: true, manifest, files };
}

/** @param {number} ms */
function stampOf(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

/**
 * @param {string} name
 * @returns {{ kind: BackupKind, createdAt: number } | null}
 */
export function parseBackupName(name) {
  const m = NAME.exec(name);
  if (!m) return null;
  const [, d, t, , kind] = m;
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)}Z`;
  return { kind: /** @type {BackupKind} */ (kind), createdAt: Date.parse(iso) };
}

/**
 * Which backups to delete: automatic ones past the newest `keep`. People's own are never removed.
 * @param {BackupInfo[]} backups
 * @param {number} [keep]
 * @returns {string[]}
 */
export function backupsToPrune(backups, keep = KEEP_AUTOMATIC) {
  return backups
    .filter((b) => AUTOMATIC.has(b.kind))
    .sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name))
    .slice(keep)
    .map((b) => b.name);
}

/** @param {string} dir @param {string} [prefix] @returns {string[]} */
function filesUnder(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesUnder(path.join(dir, entry.name), relative));
    else if (entry.isFile()) out.push(relative);
  }
  return out;
}

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {string} deps.dataDir
 * @param {string} deps.version
 * @param {import('../log.js').Logger} deps.log
 * @param {() => number} [deps.clock]
 * @param {string} [deps.migrationsDir] For tests.
 * @param {() => Promise<void> | void} [deps.beforeSwap] Pauses what writes on its own (the timer
 *   hardware) before the database changes.
 * @param {(swapped: boolean) => Promise<void> | void} [deps.afterSwap] Resumes it; when
 *   `swapped`, first drops what other parts of the server keep in memory.
 */
export function createBackupService({
  db,
  dataDir,
  version,
  log,
  clock = Date.now,
  migrationsDir,
  beforeSwap = () => {},
  afterSwap = () => {},
}) {
  const dir = path.join(dataDir, 'backups');
  const uploadsDir = path.join(dataDir, 'uploads');
  let restoring = false;
  // Requests that change data and are still running: a restore waits for them, so none can
  // write into the restored database with what it checked in the old one.
  let busy = 0;

  /**
   * Counts a request that changes data until the returned function is called.
   * @returns {() => void}
   */
  function holdRequest() {
    busy++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      busy--;
    };
  }

  /** Resolves true once no counted request is running, false after `DRAIN_MS`. */
  async function drained() {
    const until = Date.now() + DRAIN_MS;
    while (busy > 0) {
      if (Date.now() > until) return false;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return true;
  }

  /** @returns {BackupInfo[]} Newest first. */
  function list() {
    if (!existsSync(dir)) return [];
    /** @type {BackupInfo[]} */
    const out = [];
    for (const name of readdirSync(dir)) {
      const parsed = parseBackupName(name);
      if (!parsed) continue;
      out.push({ name, ...parsed, bytes: statSync(path.join(dir, name)).size });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
  }

  /** @param {string} name @returns {string | null} */
  function fileOf(name) {
    if (!parseBackupName(name)) return null;
    const file = path.join(dir, name);
    return existsSync(file) ? file : null;
  }

  function clubsNow() {
    try {
      return clubsRepo(db)
        .list()
        .map((c) => ({ shortName: c.shortName, name: c.name }));
    } catch {
      // An old schema before an upgrade: the backup is still worth making.
      return [];
    }
  }

  /**
   * Makes a backup now.
   * @param {BackupKind} kind
   * @returns {BackupInfo}
   */
  function create(kind) {
    mkdirSync(dir, { recursive: true });
    const now = clock();
    let name = '';
    const work = path.join(dir, `.work-${randomUUID()}`);
    mkdirSync(work);
    try {
      const snapshot = path.join(work, 'axtime.db');
      snapshotDatabase(db, snapshot);
      /** @type {Record<string, Uint8Array>} */
      const files = { 'axtime.db': readFileSync(snapshot) };
      for (const relative of filesUnder(uploadsDir)) {
        files[`uploads/${relative}`] = readFileSync(path.join(uploadsDir, ...relative.split('/')));
      }
      /** @type {Manifest} */
      const manifest = {
        format: FORMAT,
        formatVersion: 1,
        app: version,
        schemaVersion: schemaVersion(db),
        createdAt: new Date(now).toISOString(),
        kind,
        clubs: clubsNow(),
        files: Object.fromEntries(
          Object.entries(files).map(([n, data]) => [
            n,
            { bytes: data.length, sha256: sha256(data) },
          ]),
        ),
      };
      // Stored, not compressed: compressing a big database would hold up the event for seconds
      // on a Pi, and course maps are compressed already. The manifest is tiny.
      /** @type {import('fflate').Zippable} */
      const zippable = { 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)) };
      for (const [n, data] of Object.entries(files)) zippable[n] = [data, { level: 0 }];
      const partial = path.join(work, 'backup.partial');
      writeFileSync(partial, zipSync(zippable, { level: 6 }));
      // A hard link fails if the name is taken, unlike a rename: two backups made in the same
      // second (the CLI and the web page) each get their own name.
      for (let n = 1; ; n++) {
        name = `axtime-${stampOf(now)}${n > 1 ? `-${n}` : ''}-${kind}${BACKUP_EXT}`;
        try {
          linkSync(partial, path.join(dir, name));
          break;
        } catch (err) {
          if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'EEXIST') throw err;
        }
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    for (const old of backupsToPrune(list())) rmSync(path.join(dir, old), { force: true });
    log.info(`Backup made: ${name}`);
    return /** @type {BackupInfo} */ (list().find((b) => b.name === name));
  }

  /**
   * Restores a backup over the current data.
   * @param {Uint8Array} bytes
   * @param {{ actor: string | null, source: string }} who `source` names the file in the audit log.
   * @returns {Promise<{ ok: true, manifest: Manifest, before: string } | { ok: false, code: 'validation' | 'conflict', problem: string }>}
   */
  async function restore(bytes, { actor, source }) {
    if (restoring) return { ok: false, code: 'conflict', problem: 'A restore is already running.' };
    const read = readBackup(bytes);
    if ('problem' in read) return { ok: false, code: 'validation', problem: read.problem };
    const known = listMigrations(migrationsDir).at(-1)?.version ?? 0;
    if (read.manifest.schemaVersion > known) {
      return {
        ok: false,
        code: 'validation',
        problem: `This backup is from a newer version of AXti.me RM (${read.manifest.app}). Install that version or newer to restore it.`,
      };
    }
    mkdirSync(dir, { recursive: true });
    const work = path.join(dir, `.work-${randomUUID()}`);
    mkdirSync(work);
    const staged = `${uploadsDir}.restore-${randomUUID()}`;
    restoring = true;
    let paused = false;
    let swapped = false;
    try {
      const incoming = path.join(work, 'incoming.db');
      writeFileSync(incoming, read.files['axtime.db']);
      const inspected = inspectDatabase(incoming);
      if ('problem' in inspected) {
        return {
          ok: false,
          code: 'validation',
          problem: `The backup's database: ${inspected.problem}`,
        };
      }
      if (inspected.schemaVersion > known) {
        return { ok: false, code: 'validation', problem: 'This backup is from a newer version.' };
      }
      // Unpacked to the side first, so a problem here changes nothing.
      try {
        stageUploads(read.files, staged);
      } catch (err) {
        return {
          ok: false,
          code: 'validation',
          problem: `The backup's files can't be unpacked: ${/** @type {Error} */ (err).message}`,
        };
      }
      if (!(await drained())) {
        return {
          ok: false,
          code: 'conflict',
          problem: 'Other changes are still being saved. Try the restore again in a moment.',
        };
      }
      await beforeSwap();
      paused = true;
      // What is here now, as a backup people can restore, and as a file to undo a failed swap.
      const before = create('before-restore');
      const previous = path.join(work, 'previous.db');
      snapshotDatabase(db, previous);

      const aside = `${uploadsDir}.before-restore-${randomUUID()}`;
      let movedAside = false;
      await replaceDatabase(db, incoming);
      swapped = true;
      try {
        migrate(db, { dir: migrationsDir, log });
        if (existsSync(uploadsDir)) {
          renameSync(uploadsDir, aside);
          movedAside = true;
        }
        renameSync(staged, uploadsDir);
      } catch (err) {
        // Put everything back as it was.
        await replaceDatabase(db, previous);
        swapped = false;
        // The failed migration turned logging off; the previous database carries on logging.
        resumeChangeLog(db);
        if (movedAside) {
          rmSync(uploadsDir, { recursive: true, force: true });
          renameSync(aside, uploadsDir);
        }
        throw err;
      }
      if (movedAside) rmSync(aside, { recursive: true, force: true });
      auditRepo(db).record({
        actor,
        action: 'backup.restore',
        detail: {
          source,
          app: read.manifest.app,
          createdAt: read.manifest.createdAt,
          before: before.name,
        },
      });
      log.info(`Restored ${source} (made ${read.manifest.createdAt} by ${read.manifest.app})`);
      return { ok: true, manifest: read.manifest, before: before.name };
    } finally {
      try {
        if (paused) await afterSwap(swapped);
      } finally {
        restoring = false;
        rmSync(work, { recursive: true, force: true });
        rmSync(staged, { recursive: true, force: true });
      }
    }
  }

  /** @param {Record<string, Uint8Array>} files @param {string} into */
  function stageUploads(files, into) {
    mkdirSync(into, { recursive: true });
    for (const [name, data] of Object.entries(files)) {
      if (!UPLOAD.test(name)) continue;
      const file = path.join(into, ...name.slice('uploads/'.length).split('/'));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
  }

  /** Makes the daily backup when the newest one is a day old (or there is none). */
  function dailyIfDue() {
    const newest = list()[0];
    if (newest && clock() - newest.createdAt < DAY_MS) return null;
    try {
      return create('daily');
    } catch (err) {
      log.warn('The daily backup failed', { err });
      return null;
    }
  }

  return {
    dir,
    list,
    fileOf,
    create,
    restore,
    dailyIfDue,
    holdRequest,
    /** True while a restore swaps the data: other requests wait. */
    get restoring() {
      return restoring;
    },
  };
}
