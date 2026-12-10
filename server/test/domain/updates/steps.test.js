// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceUpgradeSteps, upgradeSteps } from '../../../src/domain/updates/steps.js';

/** @param {Partial<import('../../../src/domain/updates/steps.js').InstallInfo>} over */
const install = (over) => ({
  platform: 'linux',
  arch: 'arm64',
  target: 'linux-arm64',
  packaged: true,
  service: false,
  ...over,
});

/** @param {import('../../../src/domain/updates/steps.js').UpgradeStep[]} steps */
const commands = (steps) => steps.flatMap((s) => s.commands ?? []);

test('Pi as a service: unpack through sudo, install-service, doctor as the axtime user', () => {
  const steps = upgradeSteps(install({ service: true }), {
    version: '3.0.1',
    file: '/var/lib/axtime/updates/axtime-3.0.1-linux-arm64.tar.gz',
  });
  assert.deepEqual(commands(steps), [
    'mkdir -p ~/axtime',
    "sudo cat '/var/lib/axtime/updates/axtime-3.0.1-linux-arm64.tar.gz' | tar -xzf - -C ~/axtime",
    'cd ~/axtime/axtime-3.0.1-linux-arm64',
    'sudo ./axtime install-service',
    'sudo -u axtime axtime doctor --service',
  ]);
  assert.ok(steps.every((s) => s.shell === 'bash'));
});

test('Linux started by hand: plain tar, then ./axtime', () => {
  const steps = upgradeSteps(install({ target: 'linux-x64', arch: 'x64' }), {
    version: '3.0.1',
    file: "/home/pat/it's/axtime-3.0.1-linux-x64.tar.gz",
  });
  assert.equal(
    commands(steps)[1],
    `tar -xzf '/home/pat/it'\\''s/axtime-3.0.1-linux-x64.tar.gz' -C ~/axtime`,
  );
  assert.ok(commands(steps).includes('./axtime'));
  assert.ok(!commands(steps).some((c) => c.includes('sudo')));
});

test('Mac: unzip, install-service without sudo', () => {
  const file =
    '/Users/pat/Library/Application Support/AXtime/updates/axtime-3.0.1-darwin-arm64.zip';
  const steps = upgradeSteps(
    install({ platform: 'darwin', target: 'darwin-arm64', service: true }),
    {
      version: '3.0.1',
      file,
    },
  );
  assert.deepEqual(commands(steps), [
    'mkdir -p ~/axtime',
    `unzip -q '${file}' -d ~/axtime`,
    'cd ~/axtime/axtime-3.0.1-darwin-arm64',
    './axtime install-service',
    '~/Applications/AXtime/axtime doctor',
  ]);
});

test('Windows: Command Prompt steps, as administrator for the service', () => {
  const file = 'C:\\ProgramData\\AXtime\\updates\\axtime-3.0.1-win-x64.zip';
  const service = upgradeSteps(
    install({ platform: 'win32', arch: 'x64', target: 'win-x64', service: true }),
    { version: '3.0.1', file },
  );
  assert.match(service[0].text, /Run as administrator/);
  assert.deepEqual(commands(service), [
    `tar -xf "${file}" -C "%USERPROFILE%\\Downloads"`,
    'cd /d "%USERPROFILE%\\Downloads\\axtime-3.0.1-win-x64"',
    'axtime.exe install-service',
    '"C:\\Program Files\\AXtime\\axtime.exe" doctor --service',
  ]);
  assert.ok(service.every((s) => s.shell === 'cmd'));
  const byHand = upgradeSteps(install({ platform: 'win32', arch: 'x64', target: 'win-x64' }), {
    version: '3.0.1',
    file,
  });
  assert.doesNotMatch(byHand[0].text, /administrator/);
  assert.ok(commands(byHand).includes('start axtime.exe'));
});

test('a source checkout updates with git', () => {
  assert.ok(commands(sourceUpgradeSteps('3.0.1')).includes('git checkout v3.0.1'));
});

test('a data folder given with --data-dir is passed to the new version', () => {
  const pi = upgradeSteps(install({ service: true }), {
    version: '3.0.1',
    file: '/srv/club/updates/a.tar.gz',
    dataDir: '/srv/club',
  });
  assert.ok(commands(pi).includes("sudo ./axtime install-service --data-dir '/srv/club'"));
  assert.ok(commands(pi).includes("sudo -u axtime axtime doctor --service --data-dir '/srv/club'"));
  const win = upgradeSteps(install({ platform: 'win32', arch: 'x64', target: 'win-x64' }), {
    version: '3.0.1',
    file: 'D:\\AX\\updates\\a.zip',
    dataDir: 'D:\\AX',
  });
  assert.ok(commands(win).includes('start axtime.exe --data-dir "D:\\AX"'));
  assert.ok(commands(win).includes('axtime.exe doctor --data-dir "D:\\AX"'));
});
