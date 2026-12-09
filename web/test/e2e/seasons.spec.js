// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

/** @param {import('@playwright/test').Page} page */
async function logInAsAdmin(page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

test('create a season from the SCCA preset, edit classes and points, then delete it', async ({
  page,
  outsideRequests,
}, testInfo) => {
  // Both device projects share one install, so each uses its own year.
  const year = testInfo.project.name === 'phone' ? '2041' : '2040';
  await logInAsAdmin(page);
  await page.getByRole('link', { name: /^Seasons and classes/ }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/seasons`);
  await expect(page.getByRole('heading', { name: 'Seasons', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'New season' }).click();
  const dialog = page.getByRole('dialog', { name: 'New season' });
  await dialog.getByLabel('Year').fill(year);
  await dialog.getByLabel('Start from a built-in class list').check();
  await expect(dialog.getByLabel('Class list', { exact: true })).toContainText(
    'SCCA national classes 2026',
  );
  await dialog.getByRole('button', { name: 'Create season' }).click();

  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/seasons/${year}`);
  await expect(page.getByRole('heading', { name: `${year} season`, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Classes (52)' })).toBeVisible();
  // A laptop sees the settings in columns with the standings beside them (UI redesign, step 11).
  if (testInfo.project.name !== 'phone') {
    await page.setViewportSize({ width: 1280, height: 800 });
    const cone = await page.getByLabel('Cone penalty (seconds)').boundingBox();
    const planned = await page.getByLabel('Planned events').boundingBox();
    expect(planned?.y).toBe(cone?.y);
    expect((planned?.x ?? 0) - ((cone?.x ?? 0) + (cone?.width ?? 0))).toBeGreaterThan(0);
    const settings = await page.getByRole('region', { name: 'Settings' }).boundingBox();
    const standings = await page.getByRole('region', { name: 'Standings' }).boundingBox();
    expect(standings?.x).toBeGreaterThan((settings?.x ?? 0) + (settings?.width ?? 0));
  }
  const ssIndex = page.getByLabel('SS PAX index');
  await expect(ssIndex).toHaveValue('0.840');

  // A bad index is caught before saving; a good one is saved and survives a reload.
  await ssIndex.fill('abc');
  await page.getByRole('button', { name: 'Save classes' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Row 1 (SS): index Enter a number like 0.840',
  );
  await ssIndex.fill('0.845');
  await page.getByRole('button', { name: 'Save classes' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Saved 52 classes');

  // Paste adds classes from a spreadsheet.
  await page.getByRole('button', { name: 'Paste from spreadsheet' }).click();
  const paste = page.getByRole('dialog', { name: 'Paste classes' });
  await paste.getByLabel('Pasted rows').fill('Class\tIndex\nNOV\t0.800\nFUN\t1.000');
  await expect(paste.getByText('2 classes found')).toBeVisible();
  await paste.getByRole('button', { name: 'Add to list' }).click();
  await expect(page.getByLabel('NOV PAX index')).toHaveValue('0.800');
  await expect(page.getByLabel('FUN fun')).toBeChecked();
  await page.getByRole('button', { name: 'Save classes' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Saved 54 classes');

  const classPoints = page.getByTestId('points-class');
  await classPoints.getByRole('button', { name: 'Use 20, 17, 15 … 1' }).click();
  await page.getByRole('button', { name: 'Save points tables' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Points tables saved');

  await page.getByLabel('Best events that count (class)').fill('6');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Season settings saved');

  await page.reload();
  await expect(page.getByLabel('SS PAX index')).toHaveValue('0.845');
  await expect(page.getByRole('heading', { name: 'Classes (54)' })).toBeVisible();
  await expect(classPoints.getByLabel('Class points, position 1', { exact: true })).toHaveValue(
    '20',
  );
  await expect(classPoints.getByLabel('Class points, position 16', { exact: true })).toHaveValue(
    '1',
  );
  await expect(page.getByLabel('Best events that count (class)')).toHaveValue('6');

  // The wide class table scrolls inside its box; the page itself never scrolls sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Delete season' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete season' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/seasons`);
  await expect(page.getByTestId('toasts')).toContainText(`Deleted the ${year} season`);
  expect(outsideRequests).toEqual([]);
});
