// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  BACKUP_FOLDER,
  COPY_FILE,
  candidateMounts,
  isOnListedDrive,
  listDrives,
} from '../../src/usb/drives.js';
import { tempDir } from '../helpers/tmp.js';

test('drives under the extra roots are listed, with any backup already on them', async (t) => {
  const root = tempDir(t);
  mkdirSync(path.join(root, 'KINGSTON'));
  mkdirSync(path.join(root, 'AXTIME', BACKUP_FOLDER), { recursive: true });
  writeFileSync(path.join(root, 'AXTIME', BACKUP_FOLDER, COPY_FILE), '');
  writeFileSync(path.join(root, 'not-a-drive.txt'), '');
  const drives = await listDrives({
    env: { AXTIME_USB_ROOTS: root },
    systemMounts: false,
  });
  assert.deepEqual(
    drives.map((d) => [d.label, d.hasBackup]),
    [
      ['AXTIME', true],
      ['KINGSTON', false],
    ],
  );
  assert.ok(drives.every((d) => d.path.startsWith(root)));
  assert.ok(isOnListedDrive(path.join(root, 'KINGSTON', BACKUP_FOLDER), drives));
  assert.ok(!isOnListedDrive(path.join(root, 'KINGSTON'), drives));
});

test('Windows offers drive letters but never the system drive', async () => {
  const mounts = await candidateMounts('win32', { SystemDrive: 'C:' });
  assert.ok(!mounts.includes('C:\\'));
  assert.ok(mounts.every((m) => /^[D-Z]:\\$/.test(m)));
});

test('an empty folder where drives get mounted is not a drive', async (t) => {
  // A folder on this computer's own disk (an unmounted /mnt/usb) would put the "USB" backup on
  // the same disk as the data. On Linux, /mnt and /media hold such folders on most systems.
  const mounts = await candidateMounts('linux', {});
  const { statSync } = await import('node:fs');
  for (const dir of mounts) {
    assert.notEqual(statSync(dir).dev, statSync(path.dirname(dir)).dev, dir);
  }
  t.diagnostic(`mounted here: ${mounts.join(', ') || 'none'}`);
});
