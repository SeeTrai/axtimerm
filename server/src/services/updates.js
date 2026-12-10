// SPDX-License-Identifier: AGPL-3.0-only

// "Check for updates" on the Server settings page: asks GitHub for the releases, downloads the
// one for this computer into the data folder and checks it against the release's SHA256SUMS.
// It never installs anything: the page shows the steps for this computer (domain/updates/steps.js)
// to follow when no event is on.
//
// Offline rule (AGENTS.md §2.2): nothing is asked until an admin presses the button, and a
// computer with no internet (the usual case at an event) gets a short message, never a wait: every
// request has a time limit. `updatesEnabled: false` hides the check altogether.

import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { programLocation } from '../cli/service.js';
import {
  newerReleases,
  parseChecksums,
  releaseArchiveName,
  releasesFromGitHub,
  releaseTarget,
} from '../domain/updates/releases.js';
import { sourceUpgradeSteps, upgradeSteps } from '../domain/updates/steps.js';

/** @typedef {import('../domain/updates/releases.js').Release} Release */
/** @typedef {import('../domain/updates/steps.js').InstallInfo} InstallInfo */

/** The folder in the data folder that holds the downloaded version. */
export const UPDATES_DIR = 'updates';

/** Written beside a download once its checksum matched. */
const DONE_FILE = 'download.json';

/** How long a check result is reused: GitHub allows 60 unauthenticated requests an hour. */
const CHECK_CACHE_MS = 5 * 60 * 1000;

/** Biggest checksum list read. */
const MAX_SUMS_BYTES = 64 * 1024;

/** Room left on the disk after a download (a Pi's SD card also holds backups). */
const SPARE_BYTES = 200 * 1024 * 1024;

const OFFLINE =
  'Could not reach GitHub. This computer may not be on the internet, which is normal at an event. Check again when it is online.';

/**
 * How this copy of AXti.me runs, from what the process knows. A service runs the program that
 * `install-service` copied (cli/service.js `programLocation`), and on Linux and Windows with
 * `--service` too.
 * @param {object} input
 * @param {NodeJS.Platform} input.platform
 * @param {string} input.arch
 * @param {boolean} input.packaged A built executable (build-info.json present).
 * @param {string} input.execPath
 * @param {string[]} input.argv
 * @param {string} input.home
 * @param {Record<string, string | undefined>} input.env
 * @returns {InstallInfo}
 */
export function describeInstall({ platform, arch, packaged, execPath, argv, home, env }) {
  const installed = programLocation(
    /** @type {import('../cli/service.js').Machine} */ ({ platform, home, env }),
  );
  const same =
    platform === 'win32'
      ? execPath.toLowerCase() === installed.toLowerCase()
      : execPath === installed;
  return {
    platform,
    arch,
    target: releaseTarget(platform, arch),
    packaged,
    service: packaged && (argv.includes('--service') || same),
  };
}

/**
 * @typedef {object} CheckResult
 * @property {true} ok
 * @property {number} checkedAt Epoch ms.
 * @property {string} current The running version.
 * @property {boolean} includePrereleases
 * @property {Omit<Release, 'assets'> | null} latest
 * @property {boolean} updateAvailable
 * @property {Omit<Release, 'assets'>[]} newer Every newer release, newest first, for its notes.
 * @property {{ name: string, size: number } | null} asset The latest release's file for this computer.
 */

/**
 * @typedef {{ ok: false, problem: string }} CheckProblem
 */

/**
 * @typedef {object} DownloadState
 * @property {'idle' | 'downloading' | 'ready' | 'failed'} state
 * @property {string | null} version
 * @property {string | null} name The archive's file name.
 * @property {string | null} file Its full path, once ready.
 * @property {number} received Bytes so far.
 * @property {number} total Bytes expected.
 * @property {string | null} problem Why it failed.
 */

/** @param {Release} r @returns {Omit<Release, 'assets'>} */
const summary = ({ assets: _assets, ...rest }) => rest;

/** @param {unknown} err */
const messageOf = (err) => (err instanceof Error ? err.message : String(err));

/**
 * @param {object} deps
 * @param {string} deps.apiUrl GitHub's API (config `updatesUrl`).
 * @param {string} deps.repo `owner/name` (project.js `GITHUB_REPO`).
 * @param {string} deps.dataDir
 * @param {string} deps.version The running version.
 * @param {InstallInfo} deps.install
 * @param {import('../log.js').Logger} deps.log
 * @param {typeof fetch} [deps.fetch]
 * @param {() => number} [deps.clock]
 * @param {number} [deps.requestTimeoutMs] Longest wait for GitHub's list or a reply to start.
 * @param {number} [deps.stallTimeoutMs] A download that receives nothing for this long stops.
 * @param {(dir: string) => number} [deps.freeBytes] Free space on the data folder's disk.
 * @param {string | null} [deps.customDataDir] The data folder when it isn't this install's usual
 *   one (`--data-dir`), so the steps pass it to the new version.
 */
export function createUpdates({
  apiUrl,
  repo,
  dataDir,
  version,
  install,
  log,
  fetch: doFetch = fetch,
  clock = Date.now,
  requestTimeoutMs = 10_000,
  stallTimeoutMs = 30_000,
  customDataDir = null,
  freeBytes = (dir) => {
    const s = statfsSync(dir);
    return s.bavail * s.bsize;
  },
}) {
  const dir = path.join(dataDir, UPDATES_DIR);
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': `AXti.me-RM/${version}`,
    'x-github-api-version': '2022-11-28',
  };
  /** @type {Map<boolean, { at: number, result: CheckResult, releases: Release[] }>} */
  const cache = new Map();
  /** Whether the download.json's file still has the digest it had when it was checked. */
  let rechecked = false;

  /** The SHA-256 the ready download had when it was checked. @type {string | null} */
  let expectedDigest = null;

  /** @type {DownloadState} */
  let download = restore();
  /** @type {AbortController | null} */
  let running = null;
  let partCount = 0;

  /**
   * A verified download kept from before a restart. Its digest is checked again on first use
   * (`status()`), so a file changed or damaged while AXti.me was stopped isn't offered as checked.
   * @returns {DownloadState}
   */
  function restore() {
    /** @type {DownloadState} */
    const idle = {
      state: 'idle',
      version: null,
      name: null,
      file: null,
      received: 0,
      total: 0,
      problem: null,
    };
    try {
      const done = JSON.parse(readFileSync(path.join(dir, DONE_FILE), 'utf8'));
      const file = path.join(dir, path.basename(String(done.name)));
      if (typeof done.version !== 'string' || typeof done.sha256 !== 'string') return idle;
      if (!existsSync(file)) return idle;
      rechecked = false;
      expectedDigest = done.sha256;
      return { ...idle, state: 'ready', version: done.version, name: done.name, file };
    } catch {
      return idle;
    }
  }

  /** Bytes the files in the updates folder take (freed when a new download replaces them). */
  function usedBytes() {
    try {
      return readdirSync(dir).reduce((sum, name) => sum + statSync(path.join(dir, name)).size, 0);
    } catch {
      return 0;
    }
  }

  /** Deletes everything in the updates folder: only one download is kept. */
  function clearDir() {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir))
      rmSync(path.join(dir, name), { force: true, recursive: true });
  }

  /**
   * @param {string} url
   * @param {AbortSignal} [signal]
   */
  async function get(url, signal) {
    return doFetch(url, {
      headers,
      redirect: 'follow',
      signal: signal ?? AbortSignal.timeout(requestTimeoutMs),
    });
  }

  /**
   * Asks GitHub for the releases.
   * @param {{ includePrereleases: boolean }} options
   * @returns {Promise<CheckResult | CheckProblem>}
   */
  async function check({ includePrereleases }) {
    const cached = cache.get(includePrereleases);
    if (cached && clock() - cached.at < CHECK_CACHE_MS) return cached.result;
    /** @type {Response} */
    let res;
    try {
      res = await get(`${apiUrl.replace(/\/$/, '')}/repos/${repo}/releases?per_page=100`);
    } catch (err) {
      log.info('Update check: GitHub not reachable', { err: messageOf(err) });
      return { ok: false, problem: OFFLINE };
    }
    if (!res.ok) {
      log.warn('Update check: GitHub answered', { status: res.status });
      return {
        ok: false,
        problem:
          res.status === 403 || res.status === 429
            ? 'GitHub is limiting update checks from this network. Try again in an hour.'
            : `GitHub answered with an error (${res.status}). Try again later.`,
      };
    }
    /** @type {unknown} */
    let body;
    try {
      body = await res.json();
    } catch {
      return {
        ok: false,
        problem: 'GitHub sent an answer that could not be read. Try again later.',
      };
    }
    const releases = releasesFromGitHub(body);
    const { latest, newer } = newerReleases(releases, version, { includePrereleases });
    const assetName =
      latest && install.target ? releaseArchiveName(latest.version, install.target) : null;
    const asset = latest?.assets.find((a) => a.name === assetName) ?? null;
    /** @type {CheckResult} */
    const result = {
      ok: true,
      checkedAt: clock(),
      current: version,
      includePrereleases,
      latest: latest ? summary(latest) : null,
      updateAvailable: newer.length > 0,
      newer: newer.map(summary),
      asset: asset ? { name: asset.name, size: asset.size } : null,
    };
    cache.set(includePrereleases, { at: clock(), result, releases });
    return result;
  }

  /** The release a check found, by version. @param {string} wanted */
  function foundRelease(wanted) {
    for (const { releases } of cache.values()) {
      const r = releases.find((x) => x.version === wanted);
      if (r) return r;
    }
    return null;
  }

  /**
   * Downloads the release's file for this computer and checks it. Runs in the background; the
   * page follows it with `status()`.
   * @param {string} wanted A version that a check found.
   * @returns {{ ok: true, download: DownloadState } | { ok: false, code: 'conflict' | 'not_found', problem: string }}
   */
  function start(wanted) {
    if (download.state === 'downloading') {
      return { ok: false, code: 'conflict', problem: 'A download is already running.' };
    }
    if (!install.packaged || !install.target) {
      return {
        ok: false,
        code: 'conflict',
        problem: install.packaged
          ? 'No release is built for this computer.'
          : 'This copy runs from a source checkout, which updates with git, not a download.',
      };
    }
    const release = foundRelease(wanted);
    if (!release) {
      return { ok: false, code: 'not_found', problem: 'Check for updates first.' };
    }
    const name = releaseArchiveName(release.version, install.target);
    const asset = release.assets.find((a) => a.name === name);
    const sums = release.assets.find((a) => a.name === 'SHA256SUMS');
    if (!asset || !sums) {
      return {
        ok: false,
        code: 'not_found',
        problem: `Release ${release.version} has no ${asset ? 'checksum list' : `file for ${install.target}`}.`,
      };
    }
    try {
      mkdirSync(dir, { recursive: true });
      // Checked before anything is deleted, so a refused download keeps the one already here.
      if (freeBytes(dir) + usedBytes() < asset.size + SPARE_BYTES) {
        return {
          ok: false,
          code: 'conflict',
          problem: `Not enough free space on this computer's disk for the ${Math.ceil(asset.size / 1e6)} MB download.`,
        };
      }
      clearDir();
    } catch (err) {
      download = restore();
      return { ok: false, code: 'conflict', problem: `Cannot use ${dir}: ${messageOf(err)}` };
    }
    download = {
      state: 'downloading',
      version: release.version,
      name,
      file: null,
      received: 0,
      total: asset.size,
      problem: null,
    };
    const controller = new AbortController();
    running = controller;
    // A name of its own, so a cancelled download still closing its file never meets the next one.
    partCount += 1;
    const part = path.join(dir, `${name}.${partCount}.part`);
    const run = async () => {
      try {
        const { file, sha256 } = await fetchChecked(asset, sums.url, controller, part);
        if (running !== controller) return;
        writeFileSync(
          path.join(dir, DONE_FILE),
          `${JSON.stringify({ version: release.version, name, sha256, at: clock() })}\n`,
        );
        download = { ...download, state: 'ready', file, received: asset.size };
        expectedDigest = sha256;
        rechecked = true;
        log.info('Update downloaded and checked', { version: release.version, file });
      } catch (err) {
        // Its own part file goes even when cancelled: each download has its own (see fetchChecked).
        rmSync(part, { force: true });
        if (running !== controller) return;
        download = { ...download, state: 'failed', problem: failure(err) };
        log.warn('Update download failed', { version: release.version, err: messageOf(err) });
      } finally {
        if (running === controller) running = null;
      }
    };
    void run();
    return { ok: true, download: { ...download } };
  }

  /** @param {unknown} err */
  function failure(err) {
    const message = messageOf(err);
    if (/checksum|size/i.test(message)) return message;
    return `The download stopped (${message}). Nothing was changed; try again when the internet is better.`;
  }

  /**
   * @param {import('../domain/updates/releases.js').ReleaseAsset} asset
   * @param {string} sumsUrl
   * @param {AbortController} controller
   * @param {string} part Where the bytes go until they are checked.
   * @returns {Promise<{ file: string, sha256: string }>} The checked file and its digest.
   */
  async function fetchChecked(asset, sumsUrl, controller, part) {
    const sumsRes = await get(sumsUrl);
    if (!sumsRes.ok) throw new Error(`the checksum list answered ${sumsRes.status}`);
    const sumsText = await sumsRes.text();
    if (sumsText.length > MAX_SUMS_BYTES) throw new Error('the checksum list is too big');
    const expected = parseChecksums(sumsText).get(asset.name);
    if (!expected) throw new Error(`The checksum list doesn't name ${asset.name}.`);

    // A stalled download stops after stallTimeoutMs without bytes, however long it runs in all.
    /** @type {NodeJS.Timeout | undefined} */
    let stall;
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => controller.abort(new Error('no data for a while')), stallTimeoutMs);
      stall.unref?.();
    };
    const hash = createHash('sha256');
    let received = 0;
    arm();
    try {
      const res = await get(asset.url, controller.signal);
      if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
      // pipeline closes the file and passes on any error (a full disk, a cut connection).
      await pipeline(
        Readable.fromWeb(
          /** @type {import('node:stream/web').ReadableStream<Uint8Array>} */ (res.body),
        ),
        async function* (/** @type {AsyncIterable<Uint8Array>} */ source) {
          for await (const chunk of source) {
            arm();
            received += chunk.byteLength;
            if (received > asset.size) {
              throw new Error('The download is bigger than its listed size.');
            }
            hash.update(chunk);
            download = { ...download, received };
            yield chunk;
          }
        },
        createWriteStream(part),
      );
    } finally {
      clearTimeout(stall);
    }
    if (received !== asset.size) throw new Error('The download is smaller than its listed size.');
    if (hash.digest('hex') !== expected) {
      throw new Error("The download doesn't match its checksum, so it was deleted. Try again.");
    }
    const file = path.join(dir, asset.name);
    renameSync(part, file);
    return { file, sha256: expected };
  }

  return {
    dir,

    check,
    start,

    /** The download, with this computer's steps once it is ready. */
    status() {
      if (download.state === 'ready' && !rechecked && download.file) {
        rechecked = true;
        let ok = false;
        try {
          ok =
            createHash('sha256').update(readFileSync(download.file)).digest('hex') ===
            expectedDigest;
        } catch {
          // Gone or unreadable: not offered.
        }
        if (!ok) {
          log.warn('The downloaded update changed since it was checked; deleting it', {
            file: download.file,
          });
          try {
            clearDir();
          } catch {
            // Left for the next download, which empties the folder.
          }
          download = {
            ...download,
            state: 'failed',
            file: null,
            problem:
              'The downloaded file changed since it was checked, so it was deleted. Download it again.',
          };
        }
      }
      const steps =
        download.state === 'ready' && download.file && download.version
          ? upgradeSteps(install, {
              version: download.version,
              file: download.file,
              dataDir: customDataDir,
            })
          : [];
      return { download: { ...download }, steps };
    },

    /** Steps for a source checkout, which can't download. @param {string} wanted */
    sourceSteps: (wanted) => sourceUpgradeSteps(wanted),

    /** Stops a running download, or deletes the downloaded file. */
    remove() {
      running?.abort(new Error('cancelled'));
      running = null;
      try {
        clearDir();
      } catch (err) {
        log.warn('Could not empty the updates folder', { err: messageOf(err) });
      }
      download = restore();
      return { download: { ...download } };
    },

    /** Stops a running download (server shutdown). */
    stop() {
      running?.abort(new Error('stopped'));
      running = null;
    },
  };
}
