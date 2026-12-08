// SPDX-License-Identifier: GPL-3.0-only
import { CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

test('with one club, / goes straight to the club home page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await expect(page.getByRole('heading', { name: CLUB.name, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Events', level: 2, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Season standings', level: 2 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  // Visitors don't see the admin section.
  await expect(page.getByRole('heading', { name: 'Club admin' })).toHaveCount(0);
});

test('the about page shows server health with no outside requests', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'About this server', level: 1 })).toBeVisible();
  await expect(page.getByTestId('version')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(page.getByTestId('db')).toContainText(/Schema version \d+/);
  await expect(page.getByTestId('connection')).toHaveAttribute('data-status', 'connected');
  await expect(page.getByTestId('connection')).toHaveText('Connected');
  expect(outsideRequests).toEqual([]);
});

test('unknown paths show the not-found page from the SPA fallback', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
});

test('the connection badge shows when the device goes offline and recovers', async ({
  page,
  context,
}) => {
  await page.goto('/about');
  const badge = page.getByTestId('connection');
  await expect(badge).toHaveAttribute('data-status', 'connected');
  await context.setOffline(true);
  await expect(badge).toHaveAttribute('data-status', 'offline');
  await context.setOffline(false);
  await expect(badge).toHaveAttribute('data-status', 'connected', { timeout: 10_000 });
});
