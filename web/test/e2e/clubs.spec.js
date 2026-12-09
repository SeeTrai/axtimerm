// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

test.describe.configure({ mode: 'serial' });

/** @param {import('@playwright/test').Page} page */
async function logInAsAdmin(page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

test('club settings save the cone penalty and number rule', async ({ page, outsideRequests }) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  await page.getByRole('link', { name: /Club settings/ }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/settings`);

  const penalty = page.getByLabel('Default cone penalty (seconds)');
  await expect(penalty).toHaveValue('2');
  await penalty.fill('abc');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Enter a number of seconds')).toBeVisible();

  await penalty.fill('1.5');
  await page.getByLabel(/unique within a class/).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('toasts')).toContainText('Club settings saved');

  await page.reload();
  await expect(penalty).toHaveValue('1.5');
  await expect(page.getByLabel(/unique within a class/)).toBeChecked();

  // Worker stations (P3.7): the standard list until the club writes its own.
  const stations = page.getByLabel('Stations');
  await expect(stations).toHaveValue(/^Gate Keeper\n/);
  await stations.fill('Starter\nCourse #1\nstarter\n\nSnack bar');
  await page.getByRole('button', { name: 'Save stations' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Worker stations saved');
  await expect(stations).toHaveValue('Starter\nCourse #1\nSnack bar');
  await stations.fill('');
  await page.getByRole('button', { name: 'Save stations' }).click();
  await expect(stations).toHaveValue(/^Gate Keeper\n/);
  expect(outsideRequests).toEqual([]);
});

test('the owner adds a second club; / then shows the club chooser', async ({ page }) => {
  await logInAsAdmin(page);
  // With one club, / goes straight to it, so the club home links to Add a club.
  await page.goto('/');
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await page.getByRole('link', { name: 'Add another club' }).click();
  await expect(page).toHaveURL('/clubs/new');
  await page.getByLabel('Club name').fill('Second Test Club');
  await page.getByLabel('Short name').fill(CLUB.shortName);
  await page.getByRole('button', { name: 'Add club' }).click();
  await expect(page.getByText('Another club already uses this short name').first()).toBeVisible();

  await page.getByLabel('Short name').fill('second-club');
  await page.getByRole('button', { name: 'Add club' }).click();
  await expect(page).toHaveURL('/c/second-club');
  await expect(page.getByRole('heading', { name: 'Second Test Club', level: 1 })).toBeVisible();

  await page.goto('/');
  await expect(page).toHaveURL('/');
  const chooser = page.getByTestId('clubs'); // sorted by name
  await expect(chooser.getByRole('link')).toHaveText(['Second Test Club', CLUB.name]);
  await chooser.getByRole('link', { name: 'Second Test Club' }).click();
  await expect(page).toHaveURL('/c/second-club');
});

test('renaming a club’s short name moves its pages', async ({ page }) => {
  await logInAsAdmin(page);
  await page.goto('/c/second-club/admin/settings');
  await page.getByLabel('Short name').fill('second-renamed');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL('/c/second-renamed/admin/settings');
  await page.goto('/c/second-club');
  await expect(page.getByRole('heading', { name: 'No club here' })).toBeVisible();
});

test('club settings follow the address when the page is reused for another club', async ({
  page,
}) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  await expect(page.getByLabel('Club name')).toHaveValue(CLUB.name);
  // Same view, different club: the form must show the other club's settings.
  await page.evaluate(() => {
    const app = /** @type {any} */ (document.querySelector('#app'))?.__vue_app__;
    return app.config.globalProperties.$router.push('/c/second-renamed/admin/settings');
  });
  await expect(page.getByLabel('Club name')).toHaveValue('Second Test Club');
});
