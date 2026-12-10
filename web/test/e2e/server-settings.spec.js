// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN } from './accounts.js';
import { expect, test } from './fixtures.js';

// The update check's answers are mocked in the browser, so the test server never asks GitHub;
// the check, download and checksum are covered in server/test/services/updates.test.js.
test('server settings: data folder, and an update check that finds a release or no internet', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: 'Server settings' }).click();
  await expect(page.getByRole('heading', { name: 'Server settings', level: 1 })).toBeVisible();
  await expect(page.getByTestId('data-dir')).not.toBeEmpty();
  await expect(page.getByText('Never upgrade on race day')).toBeVisible();

  let answer = /** @type {object} */ ({ ok: false, problem: 'Could not reach GitHub.' });
  await page.route('**/api/v1/server/updates/check', (route) => route.fulfill({ json: answer }));
  await page.getByTestId('check-updates').click();
  await expect(page.getByTestId('check-problem')).toContainText('Could not reach GitHub.');

  answer = {
    ok: true,
    checkedAt: Date.now(),
    current: '3.0.0',
    includePrereleases: false,
    latest: {
      version: '3.0.1',
      name: 'AXti.me RM 3.0.1',
      notes: 'Fixes the Time Keeper.',
      prerelease: false,
      publishedAt: '2026-12-10T12:00:00Z',
      url: '',
    },
    updateAvailable: true,
    newer: [
      {
        version: '3.0.1',
        name: 'AXti.me RM 3.0.1',
        notes: 'Fixes the Time Keeper.',
        prerelease: false,
        publishedAt: '2026-12-10T12:00:00Z',
        url: '',
      },
    ],
    asset: null,
    sourceSteps: [{ text: 'Fetch it:', commands: ['git checkout v3.0.1'], shell: 'bash' }],
  };
  await page.getByTestId('check-updates').click();
  const found = page.getByTestId('update-found');
  await expect(found).toContainText('3.0.1 is available');
  await expect(found).toContainText('Fixes the Time Keeper.');
  // The e2e server runs from source, so it shows git steps instead of a download.
  await expect(found).toContainText('git checkout v3.0.1');
  expect(outsideRequests).toEqual([]);
});
