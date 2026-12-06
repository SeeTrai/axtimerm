// SPDX-License-Identifier: GPL-3.0-only
import { expect, test } from './fixtures.js';

test('home page shows server health with no outside requests', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'AXti.me RM', level: 1 })).toBeVisible();
  await expect(page.getByTestId('version')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(page.getByTestId('db')).toContainText('Schema version 1');
  expect(outsideRequests).toEqual([]);
});

test('unknown paths show the not-found page from the SPA fallback', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(/\/$/);
});
