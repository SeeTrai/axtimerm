// SPDX-License-Identifier: AGPL-3.0-only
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

  // Result rows open to show runs (best run marked) and star a car.
  const results = page.getByRole('list', { name: 'Sample results' });
  await expect(results.getByRole('list', { name: 'Runs of #11 Avery Sample' })).toContainText(
    '45.123 (best)',
  );
  const long = 'Blake Samplesonfortheverylongsurnamecheck';
  await results.getByRole('button', { name: new RegExp(`^#22 ${long}`) }).click();
  await expect(results.getByRole('list', { name: `Runs of #22 ${long}` })).toContainText(
    'No runs yet',
  );
  // A long name wraps; the best time stays on screen (phone too).
  const best = results.locator('[data-car="22"] .best');
  await expect(best).toBeInViewport({ ratio: 1 });
  await results.getByRole('button', { name: 'Star #33 Casey Sample' }).click();
  await expect(results.getByRole('button', { name: 'Unstar #33 Casey Sample' })).toBeVisible();
  await expect(page.getByTestId('kit-ttod')).toContainText('Top time of the day');

  // Desk header with filter chips, and the sign-in card.
  const desk = page.getByTestId('kit-desk');
  await expect(desk.getByTestId('desk-progress')).toContainText('33 of 42 checked in');
  await desk.getByRole('button', { name: /^Not checked in/ }).click();
  await expect(desk.getByRole('button', { name: /^Not checked in/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(desk).toContainText('Showing: Not checked in');
  await expect(
    page.getByTestId('kit-auth').getByRole('heading', { name: 'Log in', level: 3 }),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(outsideRequests).toEqual([]);
});
