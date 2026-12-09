// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

/** @param {import('@playwright/test').Page} page @param {string} username @param {string} password */
async function logIn(page, username, password) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

test('the admin adds a Time Keeper who then sees only Time Keeper pages', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  // Each device project runs this test against the same install, so use its own username.
  const username = `keeper-${testInfo.project.name}`;

  await logIn(page, ADMIN.username, ADMIN.password);
  // The club home's admin card; inside admin pages the club navigation has a Users link too.
  await page.getByRole('link', { name: /^Users/ }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/users`);
  await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Add user' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add user' });
  await dialog.getByLabel('Username').fill(username);
  await dialog.getByLabel('Name', { exact: true }).fill('Timing Table');
  await dialog.getByLabel('Role').selectOption('time_keeper');
  await dialog.getByRole('button', { name: 'Add user' }).click();

  const temp = page.getByTestId('temporary-password');
  await expect(temp).toHaveText(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  const temporaryPassword = (await temp.textContent())?.trim() ?? '';
  await page.getByRole('button', { name: 'Done' }).click();
  const row = page.locator(`tr[data-username="${username}"]`);
  await expect(row).toContainText('Time Keeper');
  await expect(row).toContainText('Temporary password');

  // The new user, in a separate browser, must replace the temporary password first.
  const other = await browser.newContext();
  const keeper = await other.newPage();
  await logIn(keeper, username, temporaryPassword);
  await keeper.goto('/account/password');
  await keeper.getByLabel('Current password').fill(temporaryPassword);
  await keeper.getByLabel('New password', { exact: true }).fill('keeper-password-e2e');
  await keeper.getByLabel('New password again').fill('keeper-password-e2e');
  await keeper.getByRole('button', { name: 'Change password' }).click();
  await expect(keeper.getByTestId('user-name')).toHaveText('Timing Table');

  // No Users link on the club home, and the page itself is refused.
  await keeper.goto(`/c/${CLUB.shortName}`);
  await expect(keeper.getByRole('heading', { name: CLUB.name, level: 1 })).toBeVisible();
  await expect(keeper.getByRole('link', { name: /^Users/ })).toHaveCount(0);
  await keeper.goto(`/c/${CLUB.shortName}/admin/users`);
  await expect(keeper.getByRole('heading', { name: 'Not allowed' })).toBeVisible();
  await other.close();

  // Disabling them from the admin side works and shows in the list.
  await row.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: `Edit ${username}` });
  await edit.getByLabel('Disabled').check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('Disabled');

  expect(outsideRequests).toEqual([]);
});

test('the roles help page lists every role', async ({ page }) => {
  await page.goto('/help/roles');
  await expect(page.getByRole('heading', { name: 'Roles explained' })).toBeVisible();
  for (const role of ['Club Admin', 'Time Keeper', 'Cone Counter', 'Worker Check-in']) {
    await expect(page.getByRole('term').filter({ hasText: role })).toBeVisible();
  }
});
