// SPDX-License-Identifier: GPL-3.0-only
import { ADMIN } from './accounts.js';
import { expect, test } from './fixtures.js';

// A real restore would swap the database under the other specs running at the same time, so
// this spec stops at a refused file; the full round trip is in server/test/api/backups.test.js.
test('backups page: make one, download it, and a restore asks for RESTORE and checks the file', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  await page.goto('/backups');
  await expect(page.getByRole('heading', { name: 'Backups', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Make a backup now' }).click();
  const table = page.getByTestId('backups');
  await expect(table.getByRole('row').filter({ hasText: 'Made by hand' }).first()).toBeVisible();

  const name = await table
    .getByRole('link', { name: /Download/ })
    .first()
    .getAttribute('download');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    table
      .getByRole('link', { name: /Download/ })
      .first()
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe(name);

  await page.getByLabel('Restore from a file…').setInputFiles({
    name: 'not-a-backup.axtbak',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('hello'),
  });
  await expect(page.getByRole('heading', { name: 'Restore not-a-backup.axtbak?' })).toBeVisible();
  const restore = page.getByRole('button', { name: 'Restore', exact: true });
  await expect(restore).toBeDisabled();
  await page.getByLabel('Type RESTORE to confirm').fill('restore');
  await restore.click();
  await expect(page.getByRole('alert')).toContainText('not an AXti.me backup');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(outsideRequests).toEqual([]);
});
