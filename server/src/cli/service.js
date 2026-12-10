// SPDX-License-Identifier: AGPL-3.0-only

// `axtime install-service` / `uninstall-service` (phase-08 P8.3, ADR 004). Starts AXti.me when
// the computer starts, and again if it crashes:
//   Linux / Pi  a systemd unit running as the `axtime` user (in `dialout`, for serial timers)
//   macOS       a launchd agent for the signed-in user
//   Windows     a Task Scheduler task that runs as SYSTEM at boot (ADR 004: no service wrapper)
//
// Each install is a plan of small steps built by pure functions from a probe of the machine, then
// run one by one, so the tests check the plan without touching the machine. Uninstall reverses
// the steps and never touches the data folder.

import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { LINUX_SERVICE_MOUNT, USB_LABEL } from '../usb/drives.js';

export const LINUX_USER = 'axtime';
export const LINUX_UNIT = '/etc/systemd/system/axtime.service';
/** Mounts a stick labelled AXTIME where the service (no desktop session) can write to it (Phase 12). */
export const LINUX_USB_RULE = '/etc/udev/rules.d/99-axtime-usb.rules';
export const LINUX_PROGRAM = '/usr/local/bin/axtime';
export const MAC_LABEL = 'me.axti.rm';
export const WIN_TASK = 'AXti.me RM';

/**
 * @typedef {{ kind: 'run', cmd: string, args: string[], title: string, ignoreFailure?: boolean }
 *   | { kind: 'mkdir', path: string, title: string }
 *   | { kind: 'copy', from: string, to: string, title: string }
 *   | { kind: 'write', path: string, content: string, encoding?: 'utf8' | 'utf16le', title: string }
 *   | { kind: 'remove', path: string, title: string, ignoreFailure?: boolean }
 *   | { kind: 'removeLater', path: string, title: string }} Step
 */

/**
 * What the plan needs to know about the machine. `probeMachine` fills it in.
 * @typedef {object} Machine
 * @property {NodeJS.Platform} platform
 * @property {string} home
 * @property {Record<string, string | undefined>} env
 * @property {boolean} admin Root on Linux, an administrator on Windows.
 * @property {number} uid The user id (macOS launchd domain).
 * @property {boolean} systemd Linux only.
 * @property {boolean} userExists Linux only: the `axtime` user.
 * @property {boolean} dialout Linux only: the `dialout` group exists.
 * @property {boolean} installed The service is already installed.
 */

/**
 * How to start AXti.me: the packaged executable, or Node plus `cli.js` from a source checkout.
 * @typedef {object} Program
 * @property {boolean} packaged
 * @property {string} path The executable, or Node.
 * @property {string[]} args Arguments before the command (`[cli.js]` from source).
 */

/**
 * Where the executable is copied to, so the service keeps working after the download is moved or
 * deleted. A source checkout is not copied: the service runs it where it is.
 * @param {Machine} machine
 */
export function programLocation(machine) {
  if (machine.platform === 'win32') {
    return path.win32.join(machine.env.ProgramFiles || 'C:\\Program Files', 'AXtime', 'axtime.exe');
  }
  if (machine.platform === 'darwin') {
    return path.posix.join(machine.home, 'Applications', 'AXtime', 'axtime');
  }
  return LINUX_PROGRAM;
}

/**
 * @param {Machine} machine
 * @param {Program} program
 */
function installedProgram(machine, program) {
  if (!program.packaged) return { path: program.path, args: program.args, copy: null };
  const to = programLocation(machine);
  return { path: to, args: [], copy: to === program.path ? null : { from: program.path, to } };
}

/** @param {string} text */
function xml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * One ExecStart argument. systemd expands `%` specifiers and `$` variables there, so literal
 * ones are doubled, and it splits on spaces unless the argument is quoted.
 * @param {string} arg
 */
export function systemdArg(arg) {
  const literal = arg.replaceAll('%', '%%').replaceAll('$', '$$$$');
  return /[\s"\\]/.test(literal)
    ? `"${literal.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
    : literal;
}

/**
 * A path setting such as WorkingDirectory: taken as is (quotes would be part of the path), but
 * `%` specifiers are still expanded.
 * @param {string} value
 */
export function systemdPath(value) {
  return value.replaceAll('%', '%%');
}

/** @param {string} arg Windows command line quoting for one argument. */
function winArg(arg) {
  return /[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg;
}

/**
 * @param {{ command: string[], dataDir: string }} input
 */
export function systemdUnit({ command, dataDir }) {
  return `# Written by axtime install-service. Remove with: sudo axtime uninstall-service
[Unit]
Description=AXti.me RM (autocross timing and live results)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${LINUX_USER}
Group=${LINUX_USER}
WorkingDirectory=${systemdPath(dataDir)}
ExecStart=${command.map(systemdArg).join(' ')}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
}

/**
 * @param {{ command: string[], dataDir: string }} input
 */
export function launchdPlist({ command, dataDir }) {
  const args = command.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  // stdout repeats the log file (logs/axtime.log); stderr keeps anything that fails before it.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(dataDir)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>/dev/null</string>
  <key>StandardErrorPath</key>
  <string>${xml(path.posix.join(dataDir, 'logs', 'service-error.log'))}</string>
</dict>
</plist>
`;
}

/**
 * The Task Scheduler task (ADR 004). The settings that matter at an event: no time limit (the
 * default stops a task after 72 hours) and keep running on battery. Task Scheduler's own "restart
 * on failure" doesn't restart a program that crashed (CI showed it), so a second trigger fires
 * every minute: while AXti.me runs it is ignored (IgnoreNew); after a crash it starts it again.
 * @param {{ command: string[], dataDir: string }} input
 */
export function windowsTask({ command, dataDir }) {
  const [exe, ...args] = command;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>AXti.me RM: autocross timing and live results. Remove with: axtime uninstall-service</Description>
  </RegistrationInfo>
  <Triggers>
    <BootTrigger>
      <Enabled>true</Enabled>
    </BootTrigger>
    <TimeTrigger>
      <StartBoundary>2000-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>S-1-5-18</UserId>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(exe)}</Command>
      <Arguments>${xml(args.map(winArg).join(' '))}</Arguments>
      <WorkingDirectory>${xml(dataDir)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/**
 * Why the install can't go ahead on this machine, or null.
 * @param {Machine} machine
 */
export function refusal(machine) {
  if (machine.platform === 'linux') {
    if (!machine.systemd) return 'This Linux has no systemd, so install-service can’t set it up.';
    if (!machine.admin) return 'Run it with sudo: sudo ./axtime install-service';
    return null;
  }
  if (machine.platform === 'darwin') {
    if (machine.admin) return 'Run it without sudo: it installs for the signed-in user.';
    return null;
  }
  if (machine.platform === 'win32') {
    if (!machine.admin) {
      return 'Run it from a Command Prompt opened with "Run as administrator".';
    }
    return null;
  }
  return `install-service doesn’t support ${machine.platform}.`;
}

/**
 * The udev rule for the USB backup stick. A Pi running the service has no desktop to mount
 * sticks, so a stick labelled AXTIME (exFAT or FAT) mounts at /media/axtime-backup, owned
 * by the axtime user. Desktop automounting is skipped for it so it isn't mounted twice.
 * @returns {string}
 */
export function usbMountRule() {
  return [
    '# AXti.me RM: mount the USB backup stick for the axtime service. Written by `axtime service install`.',
    `ACTION=="add", SUBSYSTEM=="block", ENV{ID_FS_LABEL}=="${USB_LABEL}", ENV{ID_FS_TYPE}=="exfat|vfat", ENV{UDISKS_IGNORE}="1", RUN{program}+="/usr/bin/systemd-mount --no-block --automount=yes --collect --owner=${LINUX_USER} $devnode ${LINUX_SERVICE_MOUNT}"`,
    '',
  ].join('\n');
}

/**
 * @param {Machine} machine
 * @param {Program} program
 * @param {string} dataDir
 * @returns {Step[]}
 */
export function planInstall(machine, program, dataDir) {
  const prog = installedProgram(machine, program);
  const command = [prog.path, ...prog.args, 'start', '--service', '--data-dir', dataDir];
  /** @type {Step[]} */
  const steps = [];
  const copy = prog.copy
    ? [
        /** @type {Step} */ ({ kind: 'mkdir', path: path.dirname(prog.copy.to), title: '' }),
        /** @type {Step} */ ({
          kind: 'copy',
          from: prog.copy.from,
          to: prog.copy.to,
          title: `Copied the program to ${prog.copy.to}`,
        }),
      ]
    : [];

  if (machine.platform === 'linux') {
    if (machine.installed) {
      steps.push(run('systemctl', ['stop', 'axtime'], 'Stopped the running service', true));
    }
    if (!machine.userExists) {
      steps.push(
        run(
          'useradd',
          [
            '--system',
            '--user-group',
            '--home-dir',
            dataDir,
            '--no-create-home',
            '--shell',
            '/usr/sbin/nologin',
            ...(machine.dialout ? ['--groups', 'dialout'] : []),
            LINUX_USER,
          ],
          `Created the ${LINUX_USER} user${machine.dialout ? ' (in dialout, for serial timers)' : ''}`,
        ),
      );
    } else if (machine.dialout) {
      steps.push(
        run('usermod', ['-aG', 'dialout', LINUX_USER], `Put ${LINUX_USER} in dialout`, false),
      );
    }
    steps.push({ kind: 'mkdir', path: dataDir, title: `Data folder: ${dataDir}` });
    steps.push(
      run('chown', ['-R', `${LINUX_USER}:${LINUX_USER}`, dataDir], `Gave it to ${LINUX_USER}`),
    );
    // Members' contact details and password hashes live here: no other local user may read it.
    steps.push(run('chmod', ['0700', dataDir], `Only ${LINUX_USER} can open it`));
    steps.push(...copy);
    steps.push({
      kind: 'write',
      path: LINUX_UNIT,
      content: systemdUnit({ command, dataDir }),
      title: `Wrote ${LINUX_UNIT}`,
    });
    steps.push({
      kind: 'write',
      path: LINUX_USB_RULE,
      content: usbMountRule(),
      title: `Wrote ${LINUX_USB_RULE} (a stick labelled ${USB_LABEL} mounts at ${LINUX_SERVICE_MOUNT})`,
    });
    // Without a udev daemon (some containers) the rule just waits for the next boot.
    steps.push(run('udevadm', ['control', '--reload-rules'], '', true));
    steps.push(run('systemctl', ['daemon-reload'], ''));
    steps.push(run('systemctl', ['enable', 'axtime'], 'Starts when the computer starts'));
    steps.push(run('systemctl', ['restart', 'axtime'], 'Started'));
    return steps;
  }

  if (machine.platform === 'darwin') {
    const plist = path.posix.join(machine.home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`);
    const domain = `gui/${machine.uid}`;
    if (machine.installed) {
      steps.push(
        run('launchctl', ['bootout', `${domain}/${MAC_LABEL}`], 'Stopped the running one', true),
      );
    }
    steps.push({ kind: 'mkdir', path: path.posix.join(dataDir, 'logs'), title: '' });
    steps.push(...copy);
    steps.push({ kind: 'mkdir', path: path.posix.dirname(plist), title: '' });
    steps.push({
      kind: 'write',
      path: plist,
      content: launchdPlist({ command, dataDir }),
      title: `Wrote ${plist}`,
    });
    steps.push(run('launchctl', ['bootstrap', domain, plist], 'Started (and starts at sign-in)'));
    return steps;
  }

  // Windows (ADR 004).
  const taskFile = path.win32.join(dataDir, 'axtime-task.xml');
  if (machine.installed) {
    // Disable first: the every-minute trigger would otherwise start it again mid-copy.
    steps.push(run('schtasks', ['/Change', '/TN', WIN_TASK, '/DISABLE'], '', true));
    steps.push(run('schtasks', ['/End', '/TN', WIN_TASK], 'Stopped the running one', true));
  }
  steps.push({ kind: 'mkdir', path: dataDir, title: `Data folder: ${dataDir}` });
  steps.push(...copy);
  steps.push({
    kind: 'write',
    path: taskFile,
    content: windowsTask({ command, dataDir }),
    encoding: 'utf16le',
    title: '',
  });
  steps.push(
    run('schtasks', ['/Create', '/TN', WIN_TASK, '/XML', taskFile, '/F'], 'Starts at boot'),
  );
  steps.push({ kind: 'remove', path: taskFile, title: '', ignoreFailure: true });
  steps.push(...windowsFirewall(prog.path));
  steps.push(run('schtasks', ['/Run', '/TN', WIN_TASK], 'Started'));
  return steps;
}

/**
 * Phones reach the server only if Windows Firewall lets them in. A task running as SYSTEM never
 * shows the "allow access" prompt that `axtime start` does, so the installer adds the rule.
 * @param {string} exe
 * @returns {Step[]}
 */
function windowsFirewall(exe) {
  return [
    run('netsh', firewallArgs('delete'), '', true),
    run(
      'netsh',
      [...firewallArgs('add'), 'dir=in', 'action=allow', `program=${exe}`, 'enable=yes'],
      'Let phones through Windows Firewall',
    ),
  ];
}

/** @param {'add' | 'delete'} verb */
function firewallArgs(verb) {
  return ['advfirewall', 'firewall', verb, 'rule', `name=${WIN_TASK}`];
}

/**
 * @param {Machine} machine
 * @param {Program} program
 * @returns {Step[]}
 */
export function planUninstall(machine, program) {
  const copied = program.packaged ? programLocation(machine) : null;
  /** @type {Step[]} */
  const steps = [];
  if (machine.platform === 'linux') {
    steps.push(run('systemctl', ['disable', '--now', 'axtime'], 'Stopped and disabled', true));
    steps.push({ kind: 'remove', path: LINUX_UNIT, title: `Removed ${LINUX_UNIT}` });
    steps.push({ kind: 'remove', path: LINUX_USB_RULE, title: `Removed ${LINUX_USB_RULE}` });
    steps.push(run('udevadm', ['control', '--reload-rules'], '', true));
    steps.push(run('systemctl', ['daemon-reload'], ''));
  } else if (machine.platform === 'darwin') {
    const plist = path.posix.join(machine.home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`);
    steps.push(run('launchctl', ['bootout', `gui/${machine.uid}/${MAC_LABEL}`], 'Stopped', true));
    steps.push({ kind: 'remove', path: plist, title: `Removed ${plist}` });
  } else {
    // Disable first so the every-minute trigger can't start it between End and Delete.
    steps.push(run('schtasks', ['/Change', '/TN', WIN_TASK, '/DISABLE'], '', true));
    steps.push(run('schtasks', ['/End', '/TN', WIN_TASK], 'Stopped', true));
    steps.push(run('schtasks', ['/Delete', '/TN', WIN_TASK, '/F'], 'Removed the task', true));
    steps.push(run('netsh', firewallArgs('delete'), 'Removed the firewall rule', true));
  }
  if (copied && machine.platform === 'win32' && samePath(copied, program.path)) {
    // Windows can't delete the program that is running this uninstall: a helper deletes it
    // a few seconds after we exit.
    steps.push({
      kind: 'removeLater',
      path: copied,
      title: `${copied} will be removed in a few seconds`,
    });
  } else if (copied) {
    steps.push({ kind: 'remove', path: copied, title: `Removed ${copied}`, ignoreFailure: true });
  }
  return steps;
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} title Shown when it worked; empty for steps not worth a line.
 * @param {boolean} [ignoreFailure]
 * @returns {Step}
 */
function run(cmd, args, title, ignoreFailure = false) {
  return { kind: 'run', cmd, args, title, ignoreFailure };
}

/**
 * Runs the steps in order and stops at the first failure that matters.
 * @param {Step[]} steps
 * @param {{ out: (text: string) => void, exec?: (cmd: string, args: string[]) => void }} io
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function runSteps(steps, { out, exec = defaultExec }) {
  for (const step of steps) {
    try {
      if (step.kind === 'run') exec(step.cmd, step.args);
      else if (step.kind === 'mkdir') mkdirSync(step.path, { recursive: true });
      else if (step.kind === 'copy') copyProgram(step.from, step.to);
      else if (step.kind === 'write') {
        const content = step.encoding === 'utf16le' ? `\ufeff${step.content}` : step.content;
        writeFileSync(step.path, content, step.encoding ?? 'utf8');
      } else if (step.kind === 'removeLater') {
        removeAfterExit(step.path);
      } else {
        removeFile(step.path);
      }
    } catch (err) {
      if ('ignoreFailure' in step && step.ignoreFailure) continue;
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, message: `${describe(step)} failed: ${detail}` };
    }
    if (step.title) out(`OK  ${step.title}`);
  }
  return { ok: true };
}

/**
 * Deletes a file, retrying for a few seconds while Windows is still letting go of it (a task
 * that just stopped). `rmSync`'s own retries only apply to recursive removal.
 * @param {string} file
 */
function removeFile(file) {
  for (let attempt = 1; ; attempt++) {
    try {
      rmSync(file, { force: true });
      return;
    } catch (err) {
      const code = /** @type {NodeJS.ErrnoException} */ (err).code;
      if (attempt >= 10 || !['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '')) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

/**
 * Windows only: a detached cmd waits a few seconds (until this process has exited) and then
 * deletes the file.
 * @param {string} file
 */
function removeAfterExit(file) {
  const child = spawn('cmd.exe', ['/d', '/c', `ping -n 5 127.0.0.1 >nul & del /f /q "${file}"`], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
  child.unref();
}

/** @param {string} a @param {string} b Windows paths, compared without case. */
function samePath(a, b) {
  return path.win32.resolve(a).toLowerCase() === path.win32.resolve(b).toLowerCase();
}

/** @param {Step} step */
function describe(step) {
  if (step.kind === 'run') return [step.cmd, ...step.args].join(' ');
  if (step.kind === 'copy') return `Copying to ${step.to}`;
  return `${step.kind} ${step.path}`;
}

/**
 * Copies next to the target and renames over it: Linux and macOS let a running program be
 * replaced that way (a straight copy fails with "text file busy").
 * @param {string} from
 * @param {string} to
 */
function copyProgram(from, to) {
  const tmp = `${to}.new`;
  copyFileSync(from, tmp);
  chmodSync(tmp, 0o755);
  renameSync(tmp, to);
}

/** @param {string} cmd @param {string[]} args */
function defaultExec(cmd, args) {
  execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

/** @param {string} cmd @param {string[]} args */
function succeeds(cmd, args) {
  try {
    defaultExec(cmd, args);
    return true;
  } catch {
    return false;
  }
}

/**
 * Looks at this machine.
 * @param {{ env: Record<string, string | undefined>, home: string }} input
 * @returns {Machine}
 */
export function probeMachine({ env, home }) {
  const platform = process.platform;
  const uid = process.getuid?.() ?? -1;
  /** @type {Machine} */
  const machine = {
    platform,
    home,
    env,
    admin: uid === 0,
    uid,
    systemd: false,
    userExists: false,
    dialout: false,
    installed: false,
  };
  if (platform === 'linux') {
    machine.systemd = existsSync('/run/systemd/system');
    machine.userExists = succeeds('id', ['-u', LINUX_USER]);
    machine.dialout = hasGroup('dialout');
    machine.installed = existsSync(LINUX_UNIT);
  } else if (platform === 'darwin') {
    machine.installed = existsSync(
      path.posix.join(home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`),
    );
  } else if (platform === 'win32') {
    // Whether this process runs elevated. A non-elevated token of an administrator doesn't
    // count (UAC), which is what Task Scheduler and the firewall need. (`net session` would
    // also fail when the Server service is off.)
    machine.admin = succeeds('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 } else { exit 1 }',
    ]);
    machine.installed = succeeds('schtasks', ['/Query', '/TN', WIN_TASK]);
  }
  return machine;
}

/** @param {string} name */
function hasGroup(name) {
  try {
    return readFileSync('/etc/group', 'utf8')
      .split('\n')
      .some((line) => line.startsWith(`${name}:`));
  } catch {
    return false;
  }
}
