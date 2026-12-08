// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { readRmBackupFrom, rmBackupFilesFromZip } from '../../src/services/rmImport.js';
import { aSmallRmBackup, rmBackupFiles, rmBackupZip } from '../helpers/rmBackup.js';
import { tempDir } from '../helpers/tmp.js';

test('reads a zip as rm wrote it, a zipped folder, and an unzipped folder', (t) => {
  const { docs } = aSmallRmBackup();
  const dir = tempDir(t);

  const flat = path.join(dir, 'axtime-backup_flat.zip');
  writeFileSync(flat, rmBackupZip(docs));
  const nested = path.join(dir, 'nested.zip');
  writeFileSync(nested, rmBackupZip(docs, { folder: 'axtime-backup_After_Round_10' }));
  const folder = path.join(dir, 'unzipped');
  mkdirSync(folder);
  for (const [name, text] of Object.entries(rmBackupFiles(docs))) {
    writeFileSync(path.join(folder, name), text);
  }
  writeFileSync(path.join(folder, 'notes.txt'), 'ignored');

  for (const source of [flat, nested, folder]) {
    const result = readRmBackupFrom(source);
    assert.ok(result.ok, source);
    assert.equal(result.report.counts.runs, 4, source);
  }
});

test('ignores Mac resource forks and other files in the zip', () => {
  const files = rmBackupFiles(aSmallRmBackup().docs);
  /** @type {Record<string, Uint8Array>} */
  const entries = { '__MACOSX/._runs.json': strToU8('junk'), 'settings.json': strToU8('{}') };
  for (const [name, text] of Object.entries(files)) entries[name] = strToU8(text);
  const loaded = rmBackupFilesFromZip(zipSync(entries));
  assert.ok(loaded.ok);
  assert.deepEqual(Object.keys(loaded.files).sort(), Object.keys(files).sort());
});

test('refuses a zip that is not a backup, holds two backups, or unpacks too far', () => {
  assert.equal(rmBackupFilesFromZip(strToU8('not a zip')).ok, false);
  assert.equal(rmBackupFilesFromZip(zipSync({ 'a.txt': strToU8('x') })).ok, false);

  const files = rmBackupFiles(aSmallRmBackup().docs);
  /** @type {Record<string, Uint8Array>} */
  const two = {};
  for (const [name, text] of Object.entries(files)) {
    two[`one/${name}`] = strToU8(text);
    two[`two/${name}`] = strToU8(text);
  }
  assert.deepEqual(rmBackupFilesFromZip(zipSync(two)), {
    ok: false,
    problem: 'The zip holds more than one backup. Zip one backup at a time.',
  });

  // 40 MB of spaces compresses to a few KB: far beyond what a real backup expands to.
  const bomb = zipSync(
    { 'versions.json': new Uint8Array(40 * 1024 * 1024).fill(32) },
    { level: 9 },
  );
  const refused = rmBackupFilesFromZip(bomb);
  assert.equal(refused.ok, false);
  assert.match('problem' in refused ? refused.problem : '', /far more than its size/);
});
