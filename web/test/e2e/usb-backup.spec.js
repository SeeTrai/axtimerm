// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

// A folder in AXTIME_USB_ROOTS (playwright.config.js) stands in for a USB stick.
const root = /** @type {string} */ (process.env.AXTIME_E2E_USB_ROOT);
const stick = path.join(root, 'E2ESTICK');

test('USB live backup: choose a drive, pull it and see the bar, restore from it', async ({
  page,
  outsideRequests,
}) => {
  mkdirSync(stick, { recursive: true });
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  // An event to open the Time Keeper on.
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  // A year no other spec uses; a retry finds the season the first try made.
  const year = 2089;
  const made = await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } });
  const season = made.ok()
    ? (await made.json()).season
    : (await (await api.get(`/api/v1/clubs/${clubId}/seasons`)).json()).items.find(
        (/** @type {any} */ s) => s.year === year,
      );
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: 'USB backup day', date: '2089-06-13', sessions: 1 },
      })
    ).json()
  ).event;
  const base = `/c/${CLUB.shortName}/events/${event.id}`;

  await page.goto('/backups');
  const card = page.getByTestId('usb-backup');
  await expect(card.getByRole('heading', { name: 'USB live backup' })).toBeVisible();
  await card.getByRole('button', { name: 'Use this drive E2ESTICK' }).click();
  await expect(card.getByTestId('usb-backup-status')).toContainText('Up to date', {
    timeout: 15_000,
  });

  await page.goto(base);
  await expect(page.getByTestId('usb-backup-line')).toContainText('Up to date (E2ESTICK');

  // Pulled out without "remove safely": the Time Keeper shows the red bar.
  renameSync(stick, `${stick}-out`);
  await page.goto(`${base}/time-keeper`);
  const bar = page.getByTestId('usb-backup-bar');
  await expect(bar).toContainText('the drive was removed', { timeout: 20_000 });
  await expect(bar.getByRole('link', { name: 'Backups' })).toBeVisible();

  // Plugged back in: it catches up and the bar goes.
  renameSync(`${stick}-out`, stick);
  await expect(bar).toBeHidden({ timeout: 20_000 });

  // Removed safely, then turned off.
  await page.goto('/backups');
  await card.getByRole('button', { name: 'Stop and remove safely' }).click();
  await expect(card.getByTestId('usb-backup-status')).toContainText('Removed safely');
  await turnOff(page);

  // Restore from the stick (P12.5). It holds this same data as of a moment ago (this session
  // too), so later specs and this page carry on; the stick then carries on as the live backup.
  await card.getByRole('button', { name: 'Check again' }).click();
  await expect(card.getByTestId('usb-drive-backup')).toContainText('AXti.me backup from');
  await card.getByRole('button', { name: 'Restore the backup on E2ESTICK' }).click();
  const form = page.locator('form.restore');
  await expect(form.getByRole('heading')).toHaveText('Restore the USB backup on E2ESTICK?');
  await expect(form.getByRole('button', { name: 'Restore' })).toBeDisabled();
  // Turning it off was a change after the stick's last write: going back is said plainly.
  await expect(form.getByTestId('usb-older')).toBeVisible();
  await form.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await form.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('restore-done')).toContainText('USB backup from');
  await expect(card.getByTestId('usb-backup-status')).toContainText('Up to date', {
    timeout: 15_000,
  });
  await expect(card.getByRole('button', { name: 'In use E2ESTICK' })).toBeDisabled();

  // Off again, leaving nothing running for later runs.
  await turnOff(page);

  expect(outsideRequests).toEqual([]);
});

/** @param {import('@playwright/test').Page} page */
async function turnOff(page) {
  const card = page.getByTestId('usb-backup');
  await card.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(card.getByTestId('usb-backup-status')).toContainText('Off');
}
