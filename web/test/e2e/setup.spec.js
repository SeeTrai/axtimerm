// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

test('a fresh install runs the setup wizard, then logs out and back in', async ({
  page,
  outsideRequests,
}) => {
  // Any page on a fresh install leads to the wizard.
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);

  await page.getByLabel('Club name').fill(CLUB.name);
  await expect(page.getByLabel('Short name')).toHaveValue(CLUB.shortName);
  await page.getByRole('button', { name: 'Next' }).click();

  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Your name').fill(ADMIN.displayName);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByLabel('Password again').fill('something-else');
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByText('The passwords don’t match')).toBeVisible();

  await page.getByLabel('Password again').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  const done = page.getByTestId('setup-done');
  await expect(done).toContainText(`${CLUB.name} is ready`);
  await expect(done).toContainText('http://');
  // The offer to put the results online goes away with "Not now"; nothing is sent to live.
  const offer = page.getByTestId('live-connect');
  await expect(offer).toContainText('Put your results online');
  await offer.getByRole('button', { name: 'Not now' }).click();
  await expect(offer).toHaveCount(0);

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await expect(page.getByTestId('user-name')).toHaveText(ADMIN.displayName);

  // The wizard can't be run twice.
  await page.goto('/setup');
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByTestId('user-name')).toHaveCount(0);

  await page.getByRole('link', { name: 'Log in' }).click();
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill('wrong-password-123');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password');

  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByTestId('user-name')).toHaveText(ADMIN.displayName);

  expect(outsideRequests).toEqual([]);
});

test('pages that need a login send visitors to the login page and back', async ({ page }) => {
  await page.goto('/account/password');
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/account\/password$/);
  await expect(page.getByRole('heading', { name: /password/i, level: 1 })).toBeVisible();
});
