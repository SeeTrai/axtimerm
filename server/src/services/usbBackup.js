// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { changeLogOf } from '../db/changeLog.js';
import { machineSettingsRepo } from '../db/repos/settings.js';
import { BACKUP_FOLDER, COPY_FILE, listDrives as listMountedDrives } from '../usb/drives.js';
import { startWriterProcess } from '../usb/writerProcess.js';

/** Machine setting (per computer): `{ folder: string | null }`. */
export const USB_SETTINGS_KEY = 'usbBackup';
/** How long the writer may go without a sign of life before it counts as stuck. */
export const STUCK_AFTER_MS = 5000;
/** The same while it makes a fresh copy, which writes the whole database in one go. */
export const STUCK_WHILE_COPYING_MS = 5 * 60 * 1000;
/** How far behind (in time since the last good write, with changes waiting) before warning. */
export const BEHIND_AFTER_MS = 10_000;
/** How often the drive is looked for and the writer checked. */
export const WATCH_MS = 2000;

/**
 * @typedef {object} UsbBackupStatus
 * @property {boolean} enabled A drive was chosen on this computer.
 * @property {string | null} folder
 * @property {string | null} drive The drive's name.
 * @property {'off' | 'waiting' | 'copying' | 'ok' | 'problem' | 'removed-safely'} state
 * @property {number} seq The last change on the drive.
 * @property {number} latestSeq The last change in the database.
 * @property {number | null} copiedAt When the drive was last brought up to date.
 * @property {{ code: string, message: string, at: number } | null} problem
 * @property {boolean} warning Whether operators should see the red bar.
 * @property {string} message One line for people.
 * @property {number | null} bytes The copy's size on the drive, when there is one.
 */

/**
 * The USB live backup (phase 12, P12.3): keeps a copy of the database on a chosen USB drive up
 * to date, in a worker thread, and says loudly when it can't. Nothing in timing waits for it.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {string} deps.dataDir
 * @param {import('../install.js').Install} deps.install
 * @param {import('../log.js').Logger} [deps.log]
 * @param {() => number} [deps.clock]
 * @param {typeof listMountedDrives} [deps.listDrives]
 * @param {(folder: string) => boolean} [deps.exists] Whether the drive's folder is there.
 * @param {(options: import('../usb/writer.js').WriterOptions) => import('../usb/writerProcess.js').WriterHandle} [deps.createWorker]
 */
export function createUsbBackupService({
  db,
  dataDir,
  install,
  log,
  clock = Date.now,
  listDrives = listMountedDrives,
  createWorker = startWriterProcess,
  exists = existsSync,
}) {
  const settings = machineSettingsRepo(db, install.id);
  /** @type {import('../usb/writerProcess.js').WriterHandle | null} */
  let worker = null;
  let lastSign = 0;
  let spawnedAt = 0;
  let snapshotting = false;
  let seq = 0;
  /** @type {number | null} */
  let copiedAt = null;
  /** @type {{ code: string, message: string, at: number } | null} */
  let problem = null;
  let replaceNext = false;
  let ejected = false;
  /** @type {ReturnType<typeof setInterval> | null} */
  let watcher = null;
  /** @type {(() => void) | null} */
  let unlisten = null;
  /** @type {((value?: unknown) => void) | null} */
  let onStopped = null;

  /** @returns {string | null} */
  function folder() {
    const saved = /** @type {{ folder?: string | null } | undefined} */ (
      settings.get(USB_SETTINGS_KEY)
    );
    return saved?.folder ?? null;
  }

  function latestSeq() {
    return changeLogOf(db)?.last()?.seq ?? 0;
  }

  /** @param {string} code @param {string} message */
  function setProblem(code, message) {
    if (problem?.code !== code) log?.warn(`USB backup: ${message}`);
    problem = { code, message, at: clock() };
  }

  /**
   * Asks the writer to write what is waiting and close the copy, and waits until it has (or has
   * gone, or the time is up).
   * @param {import('../usb/writerProcess.js').WriterHandle} current
   * @param {number} waitMs
   */
  async function finishWriting(current, waitMs) {
    await new Promise((resolve) => {
      onStopped = resolve;
      current.once('exit', resolve);
      current.postMessage({ type: 'stop' });
      setTimeout(resolve, waitMs).unref();
    });
    onStopped = null;
  }

  async function stopWorker() {
    const current = worker;
    worker = null;
    if (!current) return;
    await current.terminate();
  }

  function spawn() {
    const target = folder();
    if (!target) return;
    lastSign = clock();
    spawnedAt = lastSign;
    snapshotting = false;
    const current = createWorker({
      sourceFile: db.path,
      folder: target,
      installId: install.id,
      installName: install.name,
      uploadsDir: path.join(dataDir, 'uploads'),
      replaceForeign: replaceNext,
    });
    replaceNext = false;
    worker = current;
    current.on('message', (/** @type {import('../usb/writer.js').WriterMessage} */ m) => {
      if (worker !== current) return;
      lastSign = clock();
      if (m.type === 'snapshotting') {
        snapshotting = true;
      } else if (m.type === 'status') {
        snapshotting = false;
        seq = m.seq;
        copiedAt = m.copiedAt;
        if (problem) log?.info('USB backup: writing again');
        problem = null;
      } else if (m.type === 'problem') {
        snapshotting = false;
        setProblem(m.code, m.message);
        // The writer can't go on with a drive that's gone; a new one starts when it's back.
        if (m.code === 'removed') void stopWorker();
      } else if (m.type === 'stopped') {
        onStopped?.();
      }
    });
    current.on('error', (err) => {
      if (worker !== current) return;
      setProblem('error', `The USB backup stopped: ${err.message}`);
      worker = null;
    });
    current.on('exit', (/** @type {number | null} */ code) => {
      if (worker !== current) return;
      worker = null;
      if (code) setProblem('error', `The USB backup stopped unexpectedly (exit code ${code})`);
    });
  }

  function watch() {
    const target = folder();
    if (!target) return;
    const present = exists(target);
    if (ejected) {
      // Removed safely: once the drive is gone, the next time it's plugged in it carries on.
      if (!present) ejected = false;
      return;
    }
    if (!present) {
      if (!problem) setProblem('removed', 'The USB drive was removed.');
      // Its files are gone with the drive; a new writer starts when it is back.
      if (worker) void stopWorker();
      return;
    }
    const patience = snapshotting ? STUCK_WHILE_COPYING_MS : STUCK_AFTER_MS;
    if (worker && clock() - lastSign > patience) {
      setProblem('stuck', 'The USB drive stopped answering. Check it, or plug in another.');
      void stopWorker();
      return;
    }
    if (!worker && problem?.code !== 'foreign') spawn();
  }

  return {
    start() {
      if (watcher) return;
      unlisten = changeLogOf(db)?.onAppend(() => worker?.postMessage({ type: 'appended' })) ?? null;
      watcher = setInterval(watch, WATCH_MS);
      watcher.unref();
      watch();
    },

    /** @returns {UsbBackupStatus} */
    status() {
      const target = folder();
      const latest = latestSeq();
      const now = clock();
      /** @type {UsbBackupStatus['state']} */
      let state;
      if (!target) state = 'off';
      else if (ejected) state = 'removed-safely';
      else if (problem) state = 'problem';
      else if (copiedAt === null) state = 'waiting';
      else if (seq < latest) state = 'copying';
      else state = 'ok';
      const behind = state === 'copying' && copiedAt !== null && now - copiedAt > BEHIND_AFTER_MS;
      // Starting takes a moment (a first copy can take a while on a slow drive): only red once
      // it is clearly not getting anywhere.
      const slowStart = state === 'waiting' && !snapshotting && now - spawnedAt > BEHIND_AFTER_MS;
      const warning = state === 'problem' || behind || slowStart;
      const message =
        state === 'off'
          ? 'No USB backup chosen on this computer.'
          : state === 'removed-safely'
            ? 'Removed safely. Plug the drive back in to carry on.'
            : state === 'problem'
              ? (problem?.message ?? '')
              : state === 'waiting'
                ? snapshotting
                  ? 'Making the first copy on the USB drive…'
                  : 'Starting the USB backup…'
                : behind
                  ? `The USB backup is ${latest - seq} changes behind.`
                  : 'Up to date.';
      return {
        enabled: Boolean(target),
        folder: target,
        drive: target ? path.basename(path.dirname(target)) : null,
        state,
        seq,
        latestSeq: latest,
        copiedAt,
        problem,
        warning,
        message,
        bytes: target ? copySize(target) : null,
      };
    },

    /** Looks for the drive and checks the writer now (also every WATCH_MS once started). */
    check() {
      watch();
    },

    /** Drives that can be chosen. */
    drives() {
      return listDrives();
    },

    /**
     * Uses a drive (one of `drives()`) for the live backup.
     * @param {string} drivePath
     * @param {{ replace?: boolean }} [options] Replace a backup another computer left on it.
     * @returns {Promise<boolean>} False when it isn't a drive listed now.
     */
    async choose(drivePath, { replace = false } = {}) {
      const drive = listDrives().find((d) => d.path === drivePath);
      if (!drive) return false;
      await stopWorker();
      const target = path.join(drive.path, BACKUP_FOLDER);
      mkdirSync(target, { recursive: true });
      settings.set(USB_SETTINGS_KEY, { folder: target });
      problem = null;
      seq = 0;
      copiedAt = null;
      ejected = false;
      replaceNext = replace;
      watch();
      return true;
    },

    /** Finishes the waiting writes and closes the copy, so the drive can be pulled out. */
    async removeSafely() {
      const current = worker;
      if (current) {
        await finishWriting(current, 15_000);
      }
      await stopWorker();
      if (folder()) ejected = true;
      problem = null;
    },

    /** Stops using a drive on this computer. */
    async turnOff() {
      await stopWorker();
      settings.set(USB_SETTINGS_KEY, { folder: null });
      problem = null;
      ejected = false;
      copiedAt = null;
      seq = 0;
    },

    /** @returns {number} The lowest change the drive still needs (for pruning the log). */
    keepFromSeq() {
      return folder() ? seq + 1 : Number.POSITIVE_INFINITY;
    },

    async stop() {
      if (watcher) clearInterval(watcher);
      watcher = null;
      unlisten?.();
      unlisten = null;
      const current = worker;
      if (current) {
        await finishWriting(current, 5000);
      }
      await stopWorker();
    },
  };
}

/**
 * @param {string} folder
 * @returns {number | null}
 */
function copySize(folder) {
  try {
    return statSync(path.join(folder, COPY_FILE)).size;
  } catch {
    return null;
  }
}
