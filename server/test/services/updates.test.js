// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createUpdates, describeInstall, UPDATES_DIR } from '../../src/services/updates.js';
import { startFakeGitHub } from '../helpers/fakeGitHub.js';
import { memoryLogger } from '../helpers/log.js';
import { tempDir } from '../helpers/tmp.js';

const PI = /** @type {const} */ ({
  platform: 'linux',
  arch: 'arm64',
  target: 'linux-arm64',
  packaged: true,
  service: true,
});

/**
 * @param {import('node:test').TestContext} t
 * @param {Partial<Parameters<typeof createUpdates>[0]>} [over]
 */
async function setup(t, over = {}) {
  const gh = await startFakeGitHub(t);
  const dataDir = tempDir(t);
  const archive = Buffer.alloc(300_000, 7);
  gh.state.releases.push(
    { tag: 'v3.0.0-alpha.2', prerelease: true, files: {} },
    {
      tag: 'v3.0.0',
      body: 'First release',
      files: {
        'axtime-3.0.0-linux-arm64.tar.gz': archive,
        'axtime-3.0.0-win-x64.zip': Buffer.from('win'),
      },
    },
    { tag: 'v3.1.0-beta.1', prerelease: true, files: {} },
  );
  let now = 1_000_000;
  const make = () =>
    createUpdates({
      apiUrl: gh.url,
      repo: 'Owner/repo',
      dataDir,
      version: '3.0.0-alpha.2',
      install: PI,
      log: memoryLogger(),
      clock: () => now,
      requestTimeoutMs: 2000,
      stallTimeoutMs: 300,
      freeBytes: () => 10 ** 12,
      ...over,
    });
  const updates = make();
  t.after(() => updates.stop());
  return { gh, dataDir, archive, updates, make, tick: (/** @type {number} */ ms) => (now += ms) };
}

/** @param {ReturnType<typeof createUpdates>} updates */
async function settled(updates) {
  for (let i = 0; i < 500 && updates.status().download.state === 'downloading'; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return updates.status();
}

test('a check finds the newest release and every newer one, then reuses the answer', async (t) => {
  const { gh, updates, tick } = await setup(t);
  const stable = await updates.check({ includePrereleases: false });
  assert.ok(stable.ok);
  assert.equal(stable.latest?.version, '3.0.0');
  assert.equal(stable.updateAvailable, true);
  assert.deepEqual(stable.asset, { name: 'axtime-3.0.0-linux-arm64.tar.gz', size: 300_000 });
  assert.equal(stable.newer[0].notes, 'First release');
  assert.equal(gh.state.requests.at(-1), '/repos/Owner/repo/releases');
  assert.match(String(gh.state.lastHeaders['user-agent']), /^AXti\.me-RM\/3\.0\.0-alpha\.2$/);

  const pre = await updates.check({ includePrereleases: true });
  assert.ok(pre.ok);
  assert.equal(pre.latest?.version, '3.1.0-beta.1');
  assert.equal(pre.asset, null, 'the beta has no file for this computer');
  assert.deepEqual(
    pre.newer.map((r) => r.version),
    ['3.1.0-beta.1', '3.0.0'],
  );

  const asked = gh.state.requests.length;
  await updates.check({ includePrereleases: false });
  assert.equal(gh.state.requests.length, asked, 'asked again within 5 minutes');
  tick(5 * 60 * 1000);
  await updates.check({ includePrereleases: false });
  assert.equal(gh.state.requests.length, asked + 1);
});

test('offline or refused: a short answer, never an error', async (t) => {
  const { gh, updates } = await setup(t);
  gh.state.down = true;
  const offline = await updates.check({ includePrereleases: false });
  assert.equal(offline.ok, false);
  assert.match(/** @type {any} */ (offline).problem, /not be on the internet/);
  gh.state.down = false;
  gh.state.listStatus = 403;
  const limited = await updates.check({ includePrereleases: false });
  assert.match(/** @type {any} */ (limited).problem, /limiting/);
  gh.state.listStatus = 500;
  const failed = await updates.check({ includePrereleases: false });
  assert.match(/** @type {any} */ (failed).problem, /error \(500\)/);
});

test('a GitHub that never answers gives up after the time limit', async (t) => {
  const { updates } = await setup(t, {
    apiUrl: 'http://10.255.255.1',
    requestTimeoutMs: 100,
  });
  const started = Date.now();
  const result = await updates.check({ includePrereleases: false });
  assert.equal(result.ok, false);
  assert.ok(Date.now() - started < 5000);
});

test('download, check against SHA256SUMS, keep it across a restart, then delete it', async (t) => {
  const { updates, dataDir, archive, make } = await setup(t);
  assert.equal(updates.start('3.0.0').ok, false, 'check first');
  await updates.check({ includePrereleases: false });
  const started = updates.start('3.0.0');
  assert.ok(started.ok);
  assert.equal(started.download.state, 'downloading');
  assert.equal(started.download.total, 300_000);
  assert.equal(/** @type {any} */ (updates.start('3.0.0')).code, 'conflict', 'one at a time');
  const done = await settled(updates);
  assert.equal(done.download.state, 'ready', JSON.stringify(done.download));
  const file = path.join(dataDir, UPDATES_DIR, 'axtime-3.0.0-linux-arm64.tar.gz');
  assert.equal(done.download.file, file);
  assert.ok(readFileSync(file).equals(archive));
  assert.ok(done.steps.some((s) => s.commands?.some((c) => c.includes(file))));

  const again = make();
  assert.equal(again.status().download.state, 'ready', 'kept after a restart');
  assert.equal(again.status().download.state, 'ready', 'checked once, still ready');
  assert.equal(again.remove().download.state, 'idle');
  assert.deepEqual(readdirSync(path.join(dataDir, UPDATES_DIR)), []);
});

test('a download changed while AXti.me was stopped is not offered as checked', async (t) => {
  const { updates, dataDir, make } = await setup(t);
  await updates.check({ includePrereleases: false });
  updates.start('3.0.0');
  const { download } = await settled(updates);
  assert.equal(download.state, 'ready');
  writeFileSync(/** @type {string} */ (download.file), 'something else');
  const after = make().status();
  assert.equal(after.download.state, 'failed');
  assert.match(String(after.download.problem), /changed since it was checked/);
  assert.deepEqual(after.steps, []);
  assert.deepEqual(readdirSync(path.join(dataDir, UPDATES_DIR)), []);
});

test('a refused replacement keeps the download already here', async (t) => {
  let free = 10 ** 12;
  const { gh, updates, dataDir, tick } = await setup(t, { freeBytes: () => free });
  await updates.check({ includePrereleases: false });
  updates.start('3.0.0');
  assert.equal((await settled(updates)).download.state, 'ready');
  // A bigger release arrives, and the disk can't hold it even with the old one gone.
  gh.state.releases.push({
    tag: 'v3.0.1',
    files: { 'axtime-3.0.1-linux-arm64.tar.gz': Buffer.alloc(400_000, 1) },
  });
  free = 0;
  tick(5 * 60 * 1000);
  await updates.check({ includePrereleases: false });
  const refused = updates.start('3.0.1');
  assert.match(/** @type {any} */ (refused).problem, /free space/);
  assert.ok(existsSync(path.join(dataDir, UPDATES_DIR, 'axtime-3.0.0-linux-arm64.tar.gz')));
  assert.equal(updates.status().download.state, 'ready');
});

test('a damaged download is deleted and nothing is kept', async (t) => {
  const { gh, updates, dataDir } = await setup(t);
  await updates.check({ includePrereleases: false });
  writeFileSync(path.join(dataDir, 'keep.txt'), 'outside the updates folder');
  gh.state.spoil = 'corrupt';
  updates.start('3.0.0');
  const done = await settled(updates);
  assert.equal(done.download.state, 'failed');
  assert.match(String(done.download.problem), /checksum/);
  assert.deepEqual(readdirSync(path.join(dataDir, UPDATES_DIR)), []);
  assert.ok(existsSync(path.join(dataDir, 'keep.txt')));
});

test('a stalled download stops by itself and can be tried again', async (t) => {
  const { gh, updates } = await setup(t);
  await updates.check({ includePrereleases: false });
  gh.state.spoil = 'stall';
  updates.start('3.0.0');
  const stalled = await settled(updates);
  assert.equal(stalled.download.state, 'failed');
  assert.match(String(stalled.download.problem), /download stopped/);
  updates.start('3.0.0');
  assert.equal((await settled(updates)).download.state, 'ready');
});

test('no download without the room, a release file or a packaged program', async (t) => {
  const { updates: full } = await setup(t, { freeBytes: () => 1000 });
  await full.check({ includePrereleases: false });
  assert.match(/** @type {any} */ (full.start('3.0.0')).problem, /free space/);

  const { updates: mac } = await setup(t, {
    install: { ...PI, platform: 'darwin', target: 'darwin-arm64' },
  });
  await mac.check({ includePrereleases: false });
  assert.match(/** @type {any} */ (mac.start('3.0.0')).problem, /no file for darwin-arm64/);

  const { updates: source } = await setup(t, {
    install: { ...PI, packaged: false, service: false },
  });
  await source.check({ includePrereleases: false });
  assert.match(/** @type {any} */ (source.start('3.0.0')).problem, /source checkout/);
});

test('how this copy runs: packaged, and a service when it is the installed program', () => {
  const base = {
    platform: /** @type {NodeJS.Platform} */ ('linux'),
    arch: 'arm64',
    packaged: true,
    argv: ['/home/pi/axtime/axtime-3.0.0-linux-arm64/axtime'],
    execPath: '/home/pi/axtime/axtime-3.0.0-linux-arm64/axtime',
    home: '/home/pi',
    env: {},
  };
  assert.deepEqual(describeInstall(base), {
    platform: 'linux',
    arch: 'arm64',
    target: 'linux-arm64',
    packaged: true,
    service: false,
  });
  assert.equal(describeInstall({ ...base, execPath: '/usr/local/bin/axtime' }).service, true);
  assert.equal(describeInstall({ ...base, argv: ['x', '--service'] }).service, true);
  assert.equal(
    describeInstall({
      ...base,
      platform: 'darwin',
      home: '/Users/pat',
      execPath: '/Users/pat/Applications/AXtime/axtime',
    }).service,
    true,
  );
  assert.equal(
    describeInstall({
      ...base,
      platform: 'win32',
      arch: 'x64',
      env: { ProgramFiles: 'C:\\Program Files' },
      execPath: 'c:\\program files\\axtime\\axtime.exe',
    }).service,
    true,
  );
  assert.equal(describeInstall({ ...base, packaged: false, argv: ['--service'] }).service, false);
});
