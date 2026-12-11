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

test('multi-day: add the next day, see the days, link and unlink in setup', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2091 : 2090;
  const tag = phone ? 'Mdphone' : 'Mddesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  const sat = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Weekend ${tag}`, date: `${year}-05-02` },
      })
    ).json()
  ).event;

  await page.goto(`/c/${CLUB.shortName}/events/${sat.id}`);
  await page.getByRole('button', { name: 'Add next day' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add next day' });
  await expect(dialog.getByLabel('Name of the whole event')).toHaveValue(`Weekend ${tag}`);
  await expect(dialog.getByLabel('Next day’s name')).toHaveValue(`Weekend ${tag} Day 2`);
  await expect(dialog.getByLabel('Date')).toHaveValue(`${year}-05-03`);
  await dialog.getByRole('button', { name: 'Add day' }).click();

  await expect(page.getByRole('heading', { name: `Weekend ${tag} Day 2` })).toBeVisible();
  const days = page.getByTestId('multi-day');
  await expect(days).toContainText(`Day 2 of Weekend ${tag}`);
  await days.getByRole('link', { name: /Day 1/ }).click();
  await expect(page.getByRole('heading', { name: `Weekend ${tag}`, exact: true })).toBeVisible();
  await expect(page.getByTestId('multi-day')).toContainText(`Day 1 of Weekend ${tag}`);
  // Only the last day adds another.
  await expect(page.getByRole('button', { name: 'Add next day' })).toHaveCount(0);

  // A day made on its own is linked in setup, then unlinked.
  const mon = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Monday ${tag}`, date: `${year}-05-04` },
      })
    ).json()
  ).event;
  await page.goto(`/c/${CLUB.shortName}/events/${mon.id}/setup`);
  const card = page.getByTestId('multi-day-card');
  await expect(card.getByLabel('Next day after')).toBeVisible();
  await card.getByRole('button', { name: 'Link as next day' }).click();
  await expect(card).toContainText('Day 3 of 3');
  await expect(card.getByTestId('multi-day-not-yet')).toBeVisible();
  await card.getByRole('button', { name: 'Unlink this day' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Unlink day' }).click();
  await expect(card.getByRole('button', { name: 'Link as next day' })).toBeVisible();

  expect(outsideRequests).toEqual([]);
});
