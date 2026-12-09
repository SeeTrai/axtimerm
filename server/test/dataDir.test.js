// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultDataDir } from '../src/dataDir.js';

const base = { env: {}, home: '/home/ada', cwd: '/src/axtimerm', packaged: true, service: false };

test('a source checkout keeps ./data, packaged or not, unless it runs as a service', () => {
  assert.equal(
    defaultDataDir({ ...base, platform: 'linux', packaged: false }),
    '/src/axtimerm/data',
  );
});

test('the executable uses each OS’s place for app data; a service the machine-wide one', () => {
  const cases = /** @type {[NodeJS.Platform, Partial<typeof base>, string][]} */ ([
    ['linux', {}, '/home/ada/.local/share/axtime'],
    ['linux', { env: { XDG_DATA_HOME: '/data/x' } }, '/data/x/axtime'],
    ['linux', { service: true }, '/var/lib/axtime'],
    ['linux', { service: true, packaged: false }, '/var/lib/axtime'],
    ['darwin', {}, '/home/ada/Library/Application Support/AXtime'],
    [
      'win32',
      { env: { LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local' } },
      'C:\\Users\\ada\\AppData\\Local\\AXtime',
    ],
    ['win32', { home: 'C:\\Users\\ada' }, 'C:\\Users\\ada\\AppData\\Local\\AXtime'],
    [
      'win32',
      { service: true, env: { ProgramData: 'D:\\ProgramData' } },
      'D:\\ProgramData\\AXtime',
    ],
    ['win32', { service: true }, 'C:\\ProgramData\\AXtime'],
  ]);
  for (const [platform, over, expected] of cases) {
    assert.equal(
      defaultDataDir({ ...base, ...over, platform }),
      expected,
      `${platform} ${JSON.stringify(over)}`,
    );
  }
});
