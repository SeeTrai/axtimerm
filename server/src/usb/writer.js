// SPDX-License-Identifier: AGPL-3.0-only

// The USB live backup's writer (phase 12, P12.3), in a helper process: a slow or failing stick can
// block a write for hundreds of milliseconds, and timing must never wait for it. The server only
// tells it "there is something new"; the helper reads the change log from the database file
// itself, with its own read-only connection, and applies it to the copy on the stick.
// A process, not a worker thread: the single executable's virtual file system is not mounted in
// worker threads (Node 26.14), and a process stuck on a dead stick can't hold up the server's.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { CopyNeedsSnapshot, makeCopy, openCopy } from '../db/replicaCopy.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { replicaCopyRepo } from '../db/repos/replicaCopy.js';
import { replicaLogRepo } from '../db/repos/replicaLog.js';
import { openDatabase } from '../db/sqlite.js';
import { COPY_FILE } from './drives.js';

/**
 * @typedef {object} WriterOptions
 * @property {string} sourceFile The live database file.
 * @property {string} folder The `AXtime Backup` folder on the stick.
 * @property {string} installId This computer.
 * @property {string} installName
 * @property {string} uploadsDir The data folder's uploads.
 * @property {boolean} replaceForeign Overwrite a copy that another computer made.
 * @property {number} [passMs] How often to check even when nothing was announced.
 */

/**
 * @typedef {{ type: 'heartbeat' }
 *   | { type: 'snapshotting' }
 *   | { type: 'busy' }
 *   | { type: 'status', seq: number, copiedAt: number, snapshotted: boolean, bytes: number | null }
 *   | { type: 'problem', code: 'removed' | 'full' | 'foreign' | 'error', message: string }
 *   | { type: 'stopped', ok: boolean, message?: string }} WriterMessage
 */

/** Log entries applied per step; between steps the helper answers messages and heartbeats. */
const BATCH = 200;

const README = `This is a live copy of AXti.me data, kept up to date while AXti.me runs.

To restore it, plug this drive into a computer with AXti.me installed and follow the screen
(the setup wizard on a new computer, or Backups on one already in use). From a command line:
  axtime restore "<this folder>"

Don't open or change ${COPY_FILE} by hand. It holds members' contact details: keep this drive
somewhere safe.
`;

/** The hidden `axtime` command that runs the writer (see writerProcess.js). */
export const WRITER_COMMAND = 'usb-writer';

/**
 * Runs in the helper process: waits for its options, then writes until told to stop or until the
 * server is gone.
 */
export function runWriterProcess() {
  const send = process.send?.bind(process);
  if (!send) throw new Error(`${WRITER_COMMAND} only runs as the server's helper`);
  /** @type {((message: { type: string }) => void)[]} */
  const listeners = [];
  let started = false;
  process.on('message', (/** @type {any} */ message) => {
    if (!started) {
      if (message?.type !== 'start') return;
      started = true;
      runWriter(message.options, {
        postMessage: (out) => {
          if (!process.connected) return;
          // Once stopped there is nothing left to do here.
          send(out, undefined, {}, out.type === 'stopped' ? () => process.exit(0) : undefined);
        },
        on: (_event, listener) => {
          listeners.push(listener);
        },
      });
      return;
    }
    for (const listener of listeners) listener(message);
  });
  // The server stopped or crashed: there is nothing to copy from any more.
  process.on('disconnect', () => process.exit(0));
}

/**
 * @param {WriterOptions} options
 * @param {{ postMessage: (message: WriterMessage) => void, on: (event: 'message', listener: (message: { type: string }) => void) => void }} port
 */
export function runWriter(options, port) {
  const { sourceFile, folder, installId, installName, uploadsDir, replaceForeign } = options;
  const target = path.join(folder, COPY_FILE);
  /** @type {import('../db/sqlite.js').Db} */
  let source;
  try {
    source = openDatabase(sourceFile, { readOnly: true });
  } catch (err) {
    // The server is shutting down (or its data folder moved): nothing to copy from.
    const detail = err instanceof Error ? err.message : String(err);
    port.postMessage({ type: 'problem', code: 'error', message: `Can't read the data: ${detail}` });
    port.postMessage({ type: 'stopped', ok: false, message: `can't read the data: ${detail}` });
    return;
  }
  const log = replicaLogRepo(source);
  const sourceSchema = replicaCopyRepo(source);
  /** @type {ReturnType<typeof openCopy> | null} */
  let copy = null;
  let replace = replaceForeign;
  let blocked = false;
  let running = false;
  let again = false;
  let stopping = false;
  let lastProblem = '';

  /** @param {WriterMessage} message */
  const send = (message) => port.postMessage(message);

  /** @param {'removed' | 'full' | 'foreign' | 'error'} code @param {string} message */
  function problem(code, message) {
    closeCopy();
    // Said once per problem, not on every pass.
    if (lastProblem === `${code}:${message}`) return;
    lastProblem = `${code}:${message}`;
    send({ type: 'problem', code, message });
  }

  function closeCopy() {
    try {
      copy?.close();
    } catch {
      // The drive went away under it.
    }
    copy = null;
  }

  function snapshot() {
    closeCopy();
    // The copy is written in one go, with no heartbeats meanwhile: say so, so the main thread
    // doesn't take a slow drive for a stuck one.
    send({ type: 'snapshotting' });
    makeCopy({ source, target, sourceInstall: installId, now: Date.now() });
    const clubs = clubsRepo(source)
      .list()
      .map((club) => club.name);
    writeFileSync(
      path.join(folder, 'manifest.json'),
      `${JSON.stringify(
        {
          format: 'axtime-usb-backup',
          formatVersion: 1,
          installId,
          computer: installName,
          clubs,
          snapshotAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
    );
    copy = openCopy(target);
  }

  /**
   * Mirrors the uploads folder (course maps live in subfolders such as `events/<id>/`) onto the
   * drive: new or changed files copied, removed ones removed.
   * @param {string} from
   * @param {string} to
   */
  function mirror(from, to) {
    mkdirSync(to, { recursive: true });
    const wanted = new Set();
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) {
        wanted.add(entry.name);
        mirror(src, dest);
      } else if (entry.isFile()) {
        wanted.add(entry.name);
        const stat = statSync(src);
        if (existsSync(dest)) {
          const there = statSync(dest);
          if (there.isFile() && there.size === stat.size && there.mtimeMs >= stat.mtimeMs) {
            continue;
          }
        }
        send({ type: 'busy' });
        copyFileSync(src, dest);
      }
    }
    for (const entry of readdirSync(to, { withFileTypes: true })) {
      if (!wanted.has(entry.name))
        rmSync(path.join(to, entry.name), { recursive: true, force: true });
    }
  }

  function syncUploads() {
    if (existsSync(uploadsDir)) mirror(uploadsDir, path.join(folder, 'uploads'));
  }

  /** @returns {number | null} */
  function copyBytes() {
    try {
      return statSync(target).size;
    } catch {
      return null;
    }
  }

  /**
   * One step: open (or make) the copy, apply up to BATCH log entries, and once caught up, the
   * uploads. Returns 'more' when entries are still waiting, so the next step comes after the
   * helper has had a chance to answer messages.
   * @returns {'done' | 'more' | 'failed'}
   */
  function pass() {
    if (blocked) return 'failed';
    if (!existsSync(folder)) {
      problem('removed', 'The USB drive was removed.');
      return 'failed';
    }
    let snapshotted = false;
    try {
      if (!existsSync(path.join(folder, 'README.txt'))) {
        writeFileSync(path.join(folder, 'README.txt'), README);
      }
      if (!copy && replace) {
        // Someone chose to replace a backup another computer left here.
        snapshot();
        snapshotted = true;
        replace = false;
      }
      if (!copy) {
        try {
          copy = openCopy(target);
          if (copy.meta().sourceInstall !== installId) {
            closeCopy();
            blocked = true;
            problem(
              'foreign',
              'This drive holds a backup from another computer. Choose it again to replace that backup.',
            );
            return 'failed';
          }
        } catch (err) {
          if (!(err instanceof CopyNeedsSnapshot)) throw err;
          snapshot();
          snapshotted = true;
        }
      }
      const open = /** @type {NonNullable<typeof copy>} */ (copy);
      const at = open.meta().seq;
      // A copy ahead of the database (an older backup was restored here) has a history the
      // database no longer has: start again. Otherwise the batch starts with the copy's own
      // entry, so apply() checks it is the same one.
      const newest = log.last()?.seq ?? 0;
      let more = false;
      if (at > newest) {
        snapshot();
        snapshotted = true;
      } else {
        const entries = log.after(Math.max(at - 1, 0), BATCH + 1);
        if (entries.length > 1 || at === 0) send({ type: 'busy' });
        try {
          // Also with no new entries: apply() checks the schema version first.
          open.apply(entries, { schemaVersion: sourceSchema.schemaVersion() });
          more = (copy?.meta().seq ?? 0) < newest;
        } catch (err) {
          if (!(err instanceof CopyNeedsSnapshot)) throw err;
          // The log no longer reaches back far enough, the original went another way (a
          // restore), or the schema changed: start the copy again.
          snapshot();
          snapshotted = true;
        }
      }
      if (more) return 'more';
      syncUploads();
      lastProblem = '';
      send({
        type: 'status',
        seq: copy?.meta().seq ?? 0,
        copiedAt: Date.now(),
        snapshotted,
        bytes: copyBytes(),
      });
      return 'done';
    } catch (err) {
      const code = /** @type {NodeJS.ErrnoException} */ (err)?.code;
      if (code === 'ENOSPC' || /full/i.test(String(err))) {
        problem('full', 'The USB drive is full.');
      } else if (!existsSync(folder)) {
        problem('removed', 'The USB drive was removed.');
      } else {
        problem(
          'error',
          `The USB drive can't be written: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return 'failed';
    }
  }

  function schedule() {
    if (stopping) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    setImmediate(() => {
      try {
        if (pass() === 'more') again = true;
      } finally {
        running = false;
        if (again) {
          again = false;
          schedule();
        }
      }
    });
  }

  const heartbeat = setInterval(() => send({ type: 'heartbeat' }), 1000);
  const timer = setInterval(schedule, options.passMs ?? 2000);

  port.on('message', (message) => {
    if (message.type === 'appended') schedule();
    if (message.type === 'stop') {
      stopping = true;
      clearInterval(heartbeat);
      clearInterval(timer);
      // Whatever is waiting goes to the stick first, so a safe removal is complete.
      let result = blocked ? 'failed' : 'more';
      try {
        while (result === 'more') result = pass();
      } finally {
        closeCopy();
        try {
          source.close();
        } catch {
          // Already closed.
        }
        send(
          result === 'done'
            ? { type: 'stopped', ok: true }
            : {
                type: 'stopped',
                ok: false,
                message: lastProblem.replace(/^[a-z]+:/, '') || 'it could not be written',
              },
        );
      }
    }
  });
  schedule();
}
