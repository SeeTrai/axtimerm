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

  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: {
      classes: [
        { name: 'SS', paxClass: '', paxIndexE4: 8000, category: '', description: '' },
        { name: 'STR', paxClass: '', paxIndexE4: 8200, category: '', description: '' },
      ],
    },
  });
  for (const [firstName, carNumber] of [
    ['Avery', '11'],
    ['Blake', '22'],
  ]) {
    await api.post(`/api/v1/events/${sat.id}/participants`, {
      data: { firstName, lastName: tag, carNumber, className: 'SS', paid: true },
    });
  }

  await page.goto(`/c/${CLUB.shortName}/events/${sat.id}`);
  await page.getByRole('button', { name: 'Add next day' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add next day' });
  await expect(dialog.getByLabel('Name of the whole event')).toHaveValue(`Weekend ${tag}`);
  await expect(dialog.getByLabel('Next day’s name')).toHaveValue(`Weekend ${tag} Day 2`);
  await expect(dialog.getByLabel('Date')).toHaveValue(`${year}-05-03`);
  await expect(dialog.getByLabel(/Carry over this day’s 2 entries/)).toBeChecked();
  await dialog.getByRole('button', { name: 'Add day' }).click();

  await expect(page.getByRole('heading', { name: `Weekend ${tag} Day 2` })).toBeVisible();
  const sunId = Number(new URL(page.url()).pathname.split('/').at(-1));

  // Day 2's registration shows each entry's day 1 entry; a class change is flagged.
  await page.goto(`/c/${CLUB.shortName}/events/${sunId}/registration`);
  const avery = page.locator('tr[data-car="11"]');
  await expect(avery.getByTestId('previous-day')).toContainText('Day 1: #11 · SS');
  await avery.getByLabel('Class for car 11').selectOption('STR');
  await expect(avery.getByTestId('previous-day')).toContainText('Class changed');
  // A new driver here wasn't at day 1.
  await api.post(`/api/v1/events/${sunId}/participants`, {
    data: { firstName: 'Casey', lastName: tag, carNumber: '33', className: 'SS' },
  });
  await expect(page.locator('tr[data-car="33"]').getByTestId('previous-day')).toContainText(
    'Not at day 1',
  );
  // Link Casey to Blake's day 1 entry by hand: Blake's own day 2 entry is let go first.
  await page.locator('tr[data-car="22"]').getByRole('button', { name: 'Edit car 22' }).click();
  await page
    .getByLabel(`Same driver at Weekend ${tag}`)
    .selectOption({ label: 'Not at Weekend ' + tag });
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('tr[data-car="22"]').getByTestId('previous-day')).toContainText(
    'Not at day 1',
  );
  await page.locator('tr[data-car="33"]').getByRole('button', { name: 'Edit car 33' }).click();
  await page
    .getByLabel(`Same driver at Weekend ${tag}`)
    .selectOption({ label: `#22 Blake ${tag} (SS)` });
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('tr[data-car="33"]').getByTestId('previous-day')).toContainText(
    'Day 1: #22 · SS',
  );

  await page.goto(`/c/${CLUB.shortName}/events/${sunId}`);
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
