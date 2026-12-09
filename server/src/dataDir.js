// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path';

// Where the data folder lives (phase-08 P8.2). A source checkout keeps it in ./data, as it
// always has, so `npm start` and the tests are unchanged. The single executable has no folder of
// its own to write into, so it uses the usual place for app data on each OS; a service uses the
// machine-wide place, since it runs as a system account.

/**
 * @typedef {object} DataDirInput
 * @property {NodeJS.Platform} platform
 * @property {Record<string, string | undefined>} env
 * @property {string} home The user's home folder.
 * @property {string} cwd
 * @property {boolean} packaged Running as the single executable.
 * @property {boolean} service Running as an installed service.
 */

/**
 * The data folder to use when neither `--data-dir` nor `AXTIME_DATA_DIR` names one.
 * @param {DataDirInput} input
 * @returns {string}
 */
export function defaultDataDir({ platform, env, home, cwd, packaged, service }) {
  // Paths follow the target platform, not the machine running the code (the tests cover all three).
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (!packaged && !service) return p.resolve(cwd, 'data');
  // The service installers (P8.3) put the data where the OS keeps a service's state.
  if (platform === 'win32') {
    const base = service
      ? env.ProgramData || 'C:\\ProgramData'
      : env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
    return p.join(base, 'AXtime');
  }
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'AXtime');
  if (service) return '/var/lib/axtime';
  return p.join(env.XDG_DATA_HOME || p.join(home, '.local', 'share'), 'axtime');
}
