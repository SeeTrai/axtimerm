// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN } from './accounts.js';
import { expect, test } from './fixtures.js';

test('the owner adds the demo club, runs its timer, and removes it in one click', async ({
  page,
  outsideRequests,
}) => {
  test.setTimeout(120_000);
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  await page.goto('/demo');
  await expect(page.getByRole('heading', { name: 'Demo club', level: 1 })).toBeVisible();
  await page.getByTestId('demo-add').click();
  await expect(page.getByTestId('demo-club')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('demo-logins')).toContainText('demo-timekeeper');
  await expect(page.getByTestId('demo-pins')).toContainText('111111');

  // Today's event: the banner says it's made up, and the demo timer runs it.
  await page.getByRole('link', { name: "Today's event", exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  const timer = page.getByTestId('demo-timer');
  await timer.getByLabel('Speed').selectOption('5');
  await timer.getByRole('button', { name: 'Start the demo timer' }).click();
  await expect(page.getByTestId('demo-timer-status')).toContainText('5× speed');

  // A car the timer queued and finished shows up in the live results.
  await page.goto(page.url().replace(/\/?$/, '/results'));
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.locator('main')).toContainText('CS');

  await page.goto('/demo');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByTestId('demo-timer-status')).toContainText('Stopped');

  await page.getByTestId('demo-remove').click();
  await page
    .getByRole('dialog', { name: 'Remove the demo club?' })
    .getByRole('button', { name: 'Remove the demo club' })
    .click();
  await expect(page.getByTestId('demo-add')).toBeVisible();
  await page.goto('/c/demo');
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  expect(outsideRequests).toEqual([]);
});
