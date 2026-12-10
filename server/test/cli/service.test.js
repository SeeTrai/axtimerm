// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  LINUX_PROGRAM,
  LINUX_UNIT,
  LINUX_USB_RULE,
  launchdPlist,
  planInstall,
  planUninstall,
  refusal,
  runSteps,
  systemdArg,
  systemdUnit,
  usbMountRule,
  windowsTask,
} from '../../src/cli/service.js';

/** @param {Partial<import('../../src/cli/service.js').Machine>} over */
function aMachine(over = {}) {
  return {
    platform: /** @type {NodeJS.Platform} */ ('linux'),
    home: '/home/pi',
    env: {},
    admin: true,
    uid: 0,
    systemd: true,
    userExists: false,
    dialout: true,
    installed: false,
    ...over,
  };
}

const exe = { packaged: true, path: '/home/pi/Downloads/axtime-3.0.0-linux-arm64', args: [] };

/** @param {import('../../src/cli/service.js').Step[]} steps */
const commands = (steps) =>
  steps.flatMap((s) => (s.kind === 'run' ? [[s.cmd, ...s.args].join(' ')] : []));

test('linux install creates the axtime user in dialout, copies the program and starts the unit', () => {
  const steps = planInstall(aMachine(), exe, '/var/lib/axtime');
  assert.deepEqual(commands(steps), [
    'useradd --system --user-group --home-dir /var/lib/axtime --no-create-home --shell /usr/sbin/nologin --groups dialout axtime',
    'chown -R axtime:axtime /var/lib/axtime',
    'chmod 0700 /var/lib/axtime',
    'udevadm control --reload-rules',
    'systemctl daemon-reload',
    'systemctl enable axtime',
    'systemctl restart axtime',
  ]);
  const copy = steps.find((s) => s.kind === 'copy');
  assert.deepEqual(copy && [copy.from, copy.to], [exe.path, LINUX_PROGRAM]);
  const unit = steps.find((s) => s.kind === 'write' && s.path === LINUX_UNIT);
  assert.equal(unit?.kind === 'write' && unit.path, LINUX_UNIT);
  assert.match(
    unit?.kind === 'write' ? unit.content : '',
    /ExecStart=\/usr\/local\/bin\/axtime start --service --data-dir \/var\/lib\/axtime\n/,
  );
});

test('linux reinstall stops the old service first and keeps the existing user', () => {
  const steps = planInstall(
    aMachine({ installed: true, userExists: true }),
    exe,
    '/var/lib/axtime',
  );
  const runs = commands(steps);
  assert.equal(runs[0], 'systemctl stop axtime');
  assert.equal(runs[1], 'usermod -aG dialout axtime');
  assert.ok(!runs.some((r) => r.startsWith('useradd')));
  // A reinstall tightens a folder an older install left open.
  assert.ok(runs.includes('chmod 0700 /var/lib/axtime'));
});

test('linux without a dialout group still installs, without the group', () => {
  const runs = commands(planInstall(aMachine({ dialout: false }), exe, '/var/lib/axtime'));
  assert.ok(runs[0].startsWith('useradd') && !runs[0].includes('dialout'));
});

test('a source checkout runs Node and cli.js where they are, with no copy', () => {
  const source = {
    packaged: false,
    path: '/usr/bin/node',
    args: ['/srv/axtime/server/src/cli.js'],
  };
  const steps = planInstall(aMachine(), source, '/srv/axtime/data');
  assert.ok(!steps.some((s) => s.kind === 'copy'));
  const unit = steps.find((s) => s.kind === 'write');
  assert.match(
    unit?.kind === 'write' ? unit.content : '',
    /ExecStart=\/usr\/bin\/node \/srv\/axtime\/server\/src\/cli.js start --service/,
  );
  assert.ok(
    !planUninstall(aMachine(), source).some((s) => s.kind === 'remove' && s.path === LINUX_PROGRAM),
  );
});

test('the installed copy reinstalling itself is not copied over itself', () => {
  const steps = planInstall(aMachine(), { ...exe, path: LINUX_PROGRAM }, '/var/lib/axtime');
  assert.ok(!steps.some((s) => s.kind === 'copy'));
});

test('systemd quotes arguments with spaces and escapes % and $', () => {
  const unit = systemdUnit({ command: ['/opt/ax time/axtime', 'start'], dataDir: '/data dir' });
  assert.match(unit, /ExecStart="\/opt\/ax time\/axtime" start/);
  // WorkingDirectory takes the path as is: quotes there would be part of the name.
  assert.match(unit, /WorkingDirectory=\/data dir\n/);
  const odd = systemdUnit({
    command: ['/opt/axtime', '--data-dir', '/srv/100%/$HOME'],
    dataDir: '/srv/100%/$HOME',
  });
  assert.match(odd, /WorkingDirectory=\/srv\/100%%\/\$HOME\n/);
  assert.match(odd, /ExecStart=\/opt\/axtime --data-dir \/srv\/100%%\/\$\$HOME\n/);
  assert.equal(systemdArg('/a b/$x%'), '"/a b/$$x%%"');
});

test('macOS installs a launchd agent for the signed-in user', () => {
  const mac = aMachine({ platform: 'darwin', home: '/Users/sam', uid: 501, admin: false });
  const data = '/Users/sam/Library/Application Support/AXtime';
  const steps = planInstall(mac, { ...exe, path: '/Users/sam/Downloads/axtime' }, data);
  assert.deepEqual(commands(steps), [
    'launchctl bootstrap gui/501 /Users/sam/Library/LaunchAgents/me.axti.rm.plist',
  ]);
  const copy = steps.find((s) => s.kind === 'copy');
  assert.equal(copy?.kind === 'copy' && copy.to, '/Users/sam/Applications/AXtime/axtime');
  const plist = launchdPlist({ command: ['/a&b/axtime', 'start'], dataDir: data });
  assert.match(plist, /<string>\/a&amp;b\/axtime<\/string>/);
  assert.match(plist, /<key>SuccessfulExit<\/key>\s*<false\/>/);
  assert.deepEqual(commands(planUninstall(mac, exe)), ['launchctl bootout gui/501/me.axti.rm']);
});

test('windows registers a boot task as SYSTEM with no time limit, on battery too', () => {
  const win = aMachine({ platform: 'win32', env: { ProgramFiles: 'C:\\Program Files' } });
  const steps = planInstall(
    win,
    { ...exe, path: 'C:\\Users\\sam\\Downloads\\axtime.exe' },
    'C:\\ProgramData\\AXtime',
  );
  assert.deepEqual(commands(steps), [
    'schtasks /Create /TN AXti.me RM /XML C:\\ProgramData\\AXtime\\axtime-task.xml /F',
    'netsh advfirewall firewall delete rule name=AXti.me RM',
    'netsh advfirewall firewall add rule name=AXti.me RM dir=in action=allow program=C:\\Program Files\\AXtime\\axtime.exe enable=yes',
    'schtasks /Run /TN AXti.me RM',
  ]);
  const task = windowsTask({
    command: ['C:\\Program Files\\AXtime\\axtime.exe', 'start', '--data-dir', 'C:\\Data Dir'],
    dataDir: 'C:\\Data Dir',
  });
  assert.match(task, /<UserId>S-1-5-18<\/UserId>/);
  assert.match(task, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(task, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
  // Restarts after a crash: a trigger every minute, ignored while it is running.
  assert.match(task, /<Repetition>\s*<Interval>PT1M<\/Interval>/);
  assert.match(task, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(task, /<Arguments>start --data-dir &quot;C:\\Data Dir&quot;<\/Arguments>/);
  // Disabled before End, so the minute trigger can't start it again in between.
  assert.deepEqual(
    commands(planInstall({ ...win, installed: true }, exe, 'C:\\Data')).slice(0, 2),
    ['schtasks /Change /TN AXti.me RM /DISABLE', 'schtasks /End /TN AXti.me RM'],
  );
  const uninstall = commands(planUninstall(win, exe));
  assert.deepEqual(uninstall, [
    'schtasks /Change /TN AXti.me RM /DISABLE',
    'schtasks /End /TN AXti.me RM',
    'schtasks /Delete /TN AXti.me RM /F',
    'netsh advfirewall firewall delete rule name=AXti.me RM',
  ]);
});

test('uninstall removes only the files install wrote, never the data folder', () => {
  /** @type {Record<string, string[]>} */
  const allowed = {
    linux: [LINUX_UNIT, LINUX_USB_RULE, LINUX_PROGRAM],
    darwin: [
      '/home/pi/Library/LaunchAgents/me.axti.rm.plist',
      '/home/pi/Applications/AXtime/axtime',
    ],
    win32: ['C:\\Program Files\\AXtime\\axtime.exe'],
  };
  for (const platform of /** @type {const} */ (['linux', 'darwin', 'win32'])) {
    const removed = planUninstall(aMachine({ platform }), exe).flatMap((s) =>
      s.kind === 'remove' ? [s.path] : s.kind === 'run' ? [] : [`unexpected ${s.kind}`],
    );
    assert.deepEqual(removed, allowed[platform], platform);
  }
});

test('uninstall run by the installed Windows program deletes it after exiting', () => {
  const win = aMachine({ platform: 'win32', env: { ProgramFiles: 'C:\\Program Files' } });
  const steps = planUninstall(win, {
    ...exe,
    path: 'c:\\program files\\AXtime\\axtime.exe',
  });
  assert.deepEqual(
    steps.filter((s) => s.kind === 'remove' || s.kind === 'removeLater'),
    [
      {
        kind: 'removeLater',
        path: 'C:\\Program Files\\AXtime\\axtime.exe',
        title: 'C:\\Program Files\\AXtime\\axtime.exe will be removed in a few seconds',
      },
    ],
  );
});

test('refusals name what to do', () => {
  assert.match(refusal(aMachine({ admin: false })) ?? '', /sudo/);
  assert.match(refusal(aMachine({ systemd: false })) ?? '', /systemd/);
  assert.match(refusal(aMachine({ platform: 'darwin', admin: true })) ?? '', /without sudo/);
  assert.match(refusal(aMachine({ platform: 'win32', admin: false })) ?? '', /administrator/);
  assert.equal(refusal(aMachine()), null);
});

test('runSteps writes, copies and removes, skips ignorable failures and stops at real ones', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'axtime-service-'));
  try {
    const from = path.join(dir, 'from');
    writeFileSync(from, 'program');
    /** @type {string[]} */
    const out = [];
    /** @type {string[]} */
    const ran = [];
    const exec = (/** @type {string} */ cmd) => {
      ran.push(cmd);
      if (cmd.startsWith('fail')) throw new Error('boom');
    };
    const done = runSteps(
      [
        { kind: 'mkdir', path: path.join(dir, 'bin'), title: '' },
        { kind: 'copy', from, to: path.join(dir, 'bin', 'axtime'), title: 'Copied' },
        {
          kind: 'write',
          path: path.join(dir, 'task.xml'),
          content: 'x',
          encoding: 'utf16le',
          title: '',
        },
        { kind: 'run', cmd: 'fail-soft', args: [], title: 'nope', ignoreFailure: true },
        { kind: 'remove', path: path.join(dir, 'missing'), title: 'Removed' },
        { kind: 'run', cmd: 'fail-hard', args: ['x'], title: 'nope' },
        { kind: 'run', cmd: 'never', args: [], title: 'never' },
      ],
      { out: (t) => out.push(t), exec },
    );
    assert.deepEqual(done, { ok: false, message: 'fail-hard x failed: boom' });
    assert.deepEqual(ran, ['fail-soft', 'fail-hard']);
    assert.deepEqual(out, ['OK  Copied', 'OK  Removed']);
    assert.equal(readFileSync(path.join(dir, 'bin', 'axtime'), 'utf8'), 'program');
    assert.ok(!existsSync(path.join(dir, 'bin', 'axtime.new')));
    // A BOM so schtasks reads the file as UTF-16.
    assert.deepEqual([...readFileSync(path.join(dir, 'task.xml')).subarray(0, 2)], [0xff, 0xfe]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('linux install writes the udev rule that mounts the AXTIME backup stick for the service', () => {
  const steps = planInstall(aMachine(), exe, '/var/lib/axtime');
  const rule = steps.find((s) => s.kind === 'write' && s.path === LINUX_USB_RULE);
  assert.equal(rule?.kind === 'write' && rule.content, usbMountRule());
  const text = usbMountRule();
  assert.match(text, /ENV\{ID_FS_LABEL\}=="AXTIME"/);
  assert.match(text, /--owner=axtime \$devnode \/media\/axtime-backup"/);
  // One rule line plus a comment; udev reads each line as a rule.
  assert.equal(text.trim().split('\n').length, 2);
});
