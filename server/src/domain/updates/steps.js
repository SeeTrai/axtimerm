// SPDX-License-Identifier: AGPL-3.0-only

// What to do after "Check for updates" downloaded a new version: the steps of docs/upgrading.md
// for this computer, with the downloaded file's real path filled in. AXti.me never installs
// itself: the person runs these when no event is on.

import { releaseFolderName } from './releases.js';

/**
 * How this copy of AXti.me runs.
 * @typedef {object} InstallInfo
 * @property {'linux' | 'darwin' | 'win32' | string} platform
 * @property {string} arch
 * @property {string | null} target The release target for this computer, or null if none is built.
 * @property {boolean} packaged A downloaded executable (false: run from a source checkout).
 * @property {boolean} service Installed to start with the computer (`axtime install-service`).
 */

/**
 * One step: a sentence, and commands to type, if any.
 * @typedef {object} UpgradeStep
 * @property {string} text
 * @property {string[]} [commands]
 * @property {'bash' | 'cmd'} [shell] Which terminal the commands are for.
 */

/** A path for a POSIX shell, in single quotes. @param {string} p */
const sh = (p) => `'${p.replaceAll("'", `'\\''`)}'`;

/** A path for Command Prompt, in double quotes (Windows paths can't hold a "). @param {string} p */
const cmd = (p) => `"${p}"`;

/**
 * The steps to put a downloaded version in place on this computer.
 * @param {InstallInfo} install
 * @param {{ version: string, file: string, dataDir?: string | null }} download The new version,
 *   the verified archive, and the data folder when it isn't this kind of install's usual one
 *   (started with `--data-dir`), so the new version opens the same data.
 * @returns {UpgradeStep[]}
 */
export function upgradeSteps(install, { version, file, dataDir = null }) {
  const target = install.target ?? '';
  const win = install.platform === 'win32';
  const dirArg = dataDir ? ` --data-dir ${win ? cmd(dataDir) : sh(dataDir)}` : '';
  const folder = releaseFolderName(version, target);
  /** @type {UpgradeStep[]} */
  const steps = [];

  if (install.platform === 'win32') {
    steps.push({
      text: install.service
        ? 'Open Command Prompt with "Run as administrator" (right-click it in the Start menu) and unpack the new version into your Downloads folder:'
        : 'Open Command Prompt (Start menu, type cmd) and unpack the new version into your Downloads folder:',
      commands: [
        `tar -xf ${cmd(file)} -C "%USERPROFILE%\\Downloads"`,
        `cd /d "%USERPROFILE%\\Downloads\\${folder}"`,
      ],
      shell: 'cmd',
    });
    if (install.service) {
      steps.push({
        text: 'Install it over the old one. This stops the running AXti.me, copies the new program to C:\\Program Files\\AXtime and starts it:',
        commands: [`axtime.exe install-service${dirArg}`],
        shell: 'cmd',
      });
      steps.push({
        text: 'Check it. The report should end with "No problems":',
        commands: [`"C:\\Program Files\\AXtime\\axtime.exe" doctor --service${dirArg}`],
        shell: 'cmd',
      });
    } else {
      steps.push({
        text: 'Close the old AXti.me window, then start the new one (or double-click axtime.exe in that folder). Windows may ask again whether to run it (More info, then Run anyway) and about the firewall (allow private networks):',
        commands: [`start axtime.exe${dirArg}`],
        shell: 'cmd',
      });
      steps.push({
        text: 'Check it. The report should end with "No problems":',
        commands: [`axtime.exe doctor${dirArg}`],
        shell: 'cmd',
      });
    }
    return steps;
  }

  const mac = install.platform === 'darwin';
  // The Linux service's data folder belongs to the axtime user, so reading the download there
  // needs sudo; unpacking through a pipe leaves the new folder owned by you.
  const unpack = mac
    ? `unzip -q ${sh(file)} -d ~/axtime`
    : install.service
      ? `sudo cat ${sh(file)} | tar -xzf - -C ~/axtime`
      : `tar -xzf ${sh(file)} -C ~/axtime`;
  steps.push({
    text: `Open ${mac ? 'Terminal' : 'a terminal (on a Pi, the SSH window)'} and unpack the new version into the axtime folder in your home folder. Each version gets its own folder, so the old one stays for going back:`,
    commands: ['mkdir -p ~/axtime', unpack, `cd ~/axtime/${folder}`],
    shell: 'bash',
  });
  if (install.service) {
    steps.push({
      text: mac
        ? 'Install it over the old one (without sudo). This stops the running AXti.me, copies the new program to ~/Applications/AXtime and starts it:'
        : 'Install it over the old one. This stops the running AXti.me, copies the new program to /usr/local/bin/axtime and starts it:',
      commands: [`${mac ? './axtime' : 'sudo ./axtime'} install-service${dirArg}`],
      shell: 'bash',
    });
    steps.push({
      text: 'Check it. The report should end with "No problems":',
      commands: [
        `${mac ? '~/Applications/AXtime/axtime doctor' : 'sudo -u axtime axtime doctor --service'}${dirArg}`,
      ],
      shell: 'bash',
    });
  } else {
    steps.push({
      text: 'Stop the old AXti.me (Ctrl+C in its window), then start the new one from this folder:',
      commands: [`./axtime${dirArg}`],
      shell: 'bash',
    });
    steps.push({
      text: 'Check it, in another terminal in the same folder. The report should end with "No problems":',
      commands: [`./axtime doctor${dirArg}`],
      shell: 'bash',
    });
  }
  return steps;
}

/**
 * The steps for a copy run from a source checkout, which has no release file to download.
 * @param {string} version
 * @returns {UpgradeStep[]}
 */
export function sourceUpgradeSteps(version) {
  return [
    {
      text: 'This copy runs from a source checkout. Stop it, then in the checkout fetch the new version, install and build:',
      commands: ['git fetch --tags', `git checkout v${version}`, 'npm ci', 'npm run build'],
      shell: 'bash',
    },
    { text: 'Start it again the way you usually do (npm start).' },
  ];
}
