// SPDX-License-Identifier: GPL-3.0-only
import { expect, test } from './fixtures.js';

test('the UI kit shows the shared components and they work', async ({ page, outsideRequests }) => {
  await page.goto('/dev/ui');
  await expect(page.getByRole('heading', { name: 'UI kit', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Success toast' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Club settings saved');

  await page.getByRole('button', { name: 'Ask to confirm' }).click();
  await page
    .getByRole('dialog', { name: 'Delete this run?' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect(page.getByTestId('confirm-answer')).toHaveText('Cancelled');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(outsideRequests).toEqual([]);
});
