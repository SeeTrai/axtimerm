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

const cls = (/** @type {string} */ name, /** @type {number} */ paxIndexE4) => ({
  name,
  paxClass: '',
  paxIndexE4,
  category: '',
  description: '',
});

test('printables: labels, sheets and a label straight from check-in', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2055 : 2054;
  const last = phone ? 'Prphone' : 'Prdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.put(`/api/v1/seasons/${season.id}/classes`, { data: { classes: [cls('SS', 8570)] } });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Print ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  /** @type {number[]} */
  const ids = [];
  for (const [first, lastName, number] of [
    ['Zoe', `A${last}`, '30'],
    ['Abe', `Z${last}`, '4'],
  ]) {
    const res = await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName, carNumber: number, className: 'SS' },
    });
    ids.push((await res.json()).participant.id);
  }
  await api.post(`/api/v1/participants/${ids[0]}/check-in`, { data: { value: true } });
  await api.post(`/api/v1/events/${event.id}/worker-checkins`, {
    data: { participantId: ids[1], station: 'Starter', session: 1 },
  });

  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(base);
  await page.getByRole('link', { name: 'Printables' }).click();
  await expect(page.getByRole('heading', { name: 'Printables', level: 1 })).toBeVisible();

  // Labels, by car number by default.
  const labels = page.getByTestId('label');
  await expect(labels).toHaveCount(2);
  await expect(labels.first()).toContainText(`Abe Z${last}`);
  await expect(labels.first()).toContainText('SS 4');
  await expect(labels.first()).toContainText(CLUB.shortName.toUpperCase());
  await page.getByLabel('Order').selectOption('name');
  await expect(labels.first()).toContainText(`Zoe A${last}`);
  await page.getByLabel('Drivers').selectOption('checked-in');
  await expect(labels).toHaveCount(1);

  // The check-in list ticks what is done and leaves boxes for paper.
  await page.getByLabel('Print', { exact: true }).selectOption('checkin');
  await page.getByLabel('Drivers').selectOption('all');
  const table = page.getByTestId('print-table');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tbody tr').first()).toContainText('✓');

  // Worker assignments for a session.
  await page.getByLabel('Print', { exact: true }).selectOption('workers');
  await expect(table).toContainText('Starter');
  await expect(table).toContainText(`Abe Z${last}`);

  // On paper, only the sheet: the controls and the app's header stay off.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeHidden();
  await expect(page.locator('.app-header')).toBeHidden();
  await expect(table).toBeVisible();
  await page.emulateMedia({ media: 'screen' });

  // A label sheet starts right at the page margins, with no layout padding around the grid.
  await page.getByLabel('Print', { exact: true }).selectOption('labels');
  await page.emulateMedia({ media: 'print' });
  const sheetBox = await page.locator('.label-page').first().boundingBox();
  expect(sheetBox?.x).toBe(0);
  expect(sheetBox?.y).toBe(0);
  await page.emulateMedia({ media: 'screen' });

  // "Check in & print label" opens the driver's label in a new tab.
  await page.goto(`${base}/check-in`);
  await page.getByRole('button', { name: 'Open check-in sheet for car 4', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: `Abe Z${last}` });
  const [labelPage] = await Promise.all([
    page.context().waitForEvent('page'),
    sheet.getByRole('button', { name: 'Check in & print label' }).click(),
  ]);
  await expect(labelPage).toHaveURL(new RegExp(`/print\\?kind=labels&entry=${ids[1]}&auto=1$`));
  await expect(labelPage.getByTestId('label')).toHaveCount(1);
  await expect(labelPage.getByTestId('label')).toContainText('SS 4');
  await expect(page.getByTestId('toasts')).toContainText(`Checked in Abe Z${last}`);
  // The choices follow the address when only the query changes ("All labels").
  await labelPage.getByLabel('Order').selectOption('name');
  await labelPage.getByRole('link', { name: 'All labels' }).click();
  await expect(labelPage.getByTestId('label')).toHaveCount(2);
  await expect(labelPage.getByLabel('Order')).toHaveValue('number');
  await expect(labelPage.getByTestId('label').first()).toContainText(`Abe Z${last}`);
  await labelPage.close();
  expect(outsideRequests).toEqual([]);
});
