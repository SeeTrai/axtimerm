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

test('check drivers in on one phone, pass tech on another, live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2051 : 2050;
  const last = phone ? 'Ckphone' : 'Ckdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: { classes: [cls('SS', 8570), cls('STR', 8300)] },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Check-in ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  const member = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/members`, {
        data: {
          firstName: 'Avery',
          lastName: last,
          cars: [
            { year: 2020, make: 'Mazda', model: 'MX-5', color: 'Blue', description: '' },
            { year: 2016, make: 'Honda', model: 'Civic', color: 'Red', description: '' },
          ],
        },
      })
    ).json()
  ).member;
  await api.post(`/api/v1/events/${event.id}/participants`, {
    data: {
      memberId: member.id,
      firstName: 'Avery',
      lastName: last,
      carNumber: '7',
      className: 'SS',
      carYear: 2020,
      carMake: 'Mazda',
      carModel: 'MX-5',
      carColor: 'Blue',
    },
  });
  await api.post(`/api/v1/events/${event.id}/participants`, {
    data: { firstName: 'Blake', lastName: last, carNumber: '17', className: 'STR' },
  });

  // A second browser (its own login) at tech.
  const otherContext = await browser.newContext({ ...testInfo.project.use });
  const tech = await otherContext.newPage();
  await logInAsAdmin(tech);
  await tech.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  await tech.getByRole('link', { name: 'Tech Inspector' }).click();
  await expect(tech.getByRole('heading', { name: 'Tech inspection', level: 1 })).toBeVisible();
  await expect(tech.getByTestId('tech-list').locator('li')).toHaveCount(2);

  // Check-in, from the event home.
  await page.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  await page.getByRole('link', { name: 'Driver check-in' }).click();
  await expect(page.getByRole('heading', { name: 'Driver check-in', level: 1 })).toBeVisible();
  await expect(page.getByText('0 of 2 checked in')).toBeVisible();

  // Searching by number puts the exact number first.
  await page.getByLabel('Find a driver').fill('7');
  const rows = page.getByTestId('checkin-list').locator('li');
  await expect(rows.first()).toHaveAttribute('data-car', '7');

  // One tap checks in and marks paid.
  const avery = page.locator('li[data-car="7"]');
  await avery.getByRole('button', { name: 'Check in' }).click();
  await expect(avery.getByRole('button', { name: 'Checked in' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await avery.getByRole('button', { name: 'Paid' }).click();
  await expect(avery.getByRole('button', { name: 'Paid' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('1 of 2 checked in')).toBeVisible();

  // The filter chips narrow the list to who is left, then back to everyone.
  await page.getByLabel('Find a driver').fill('');
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: /To do/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-car', '17');
  await show.getByRole('button', { name: /All/ }).click();
  await expect(rows).toHaveCount(2);

  // The sheet: the driver brought the other saved car and a new number.
  await page.getByLabel('Find a driver').fill('');
  await page.getByRole('button', { name: 'Open check-in sheet for car 17' }).click();
  const sheet = page.getByRole('dialog', { name: `Blake ${last}` });
  await expect(sheet.getByLabel('First name')).toHaveCount(0);
  await expect(sheet.getByLabel('Saved car')).toHaveCount(0); // not a member
  await sheet.getByLabel('Car number').fill('71');
  await sheet.getByLabel('Make').fill('Subaru');
  await sheet.getByRole('button', { name: 'Save & check in' }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Checked in Blake ${last}, car 71`);
  await expect(page.getByText('2 of 2 checked in')).toBeVisible();

  await page.getByRole('button', { name: 'Open check-in sheet for car 7', exact: true }).click();
  const sheet2 = page.getByRole('dialog', { name: `Avery ${last}` });
  await sheet2.getByLabel('Saved car').selectOption({ label: '2016 Honda Civic Red' });
  await expect(sheet2.getByLabel('Model')).toHaveValue('Civic');
  await sheet2.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Saved Avery ${last}, car 7`);

  // Tech sees the changes live, passes one car and notes a problem on the other.
  await expect(tech.locator('li[data-car="71"]')).toContainText('Subaru');
  await expect(tech.locator('li[data-car="7"]')).toContainText('Honda Civic');
  // A failed save puts the box back, so it never looks passed.
  await tech.route('**/api/v1/participants/*/tech', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'Disk full' } }),
    }),
  );
  await tech.locator('li[data-car="71"]').getByRole('checkbox').click();
  await expect(tech.getByTestId('toasts')).toContainText('Disk full');
  await expect(tech.locator('li[data-car="71"]').getByRole('checkbox')).not.toBeChecked();
  await tech.unroute('**/api/v1/participants/*/tech');

  await tech.getByLabel('Find a car').fill('71');
  await tech.locator('li[data-car="71"]').getByRole('checkbox').check();
  await expect(tech.getByText('1 of 2 teched')).toBeVisible();
  await tech.getByLabel('Find a car').fill('');
  await tech.getByRole('button', { name: 'Note for car 7', exact: true }).click();
  const note = tech.getByRole('dialog', { name: 'Car 7' });
  await note.getByLabel('Tech note').fill('Loose battery');
  await note.getByRole('button', { name: 'Save, not passed' }).click();
  await expect(tech.locator('li[data-car="7"]')).toContainText('Loose battery');
  await expect(tech.locator('li[data-car="7"]').getByRole('checkbox')).not.toBeChecked();

  await page.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  const counters = page.getByTestId('event-counters');
  await expect(counters).toContainText('2 checked in');
  await expect(counters).toContainText('1 teched');
  await expect(counters).toContainText('1 paid');

  await otherContext.close();
  expect(outsideRequests).toEqual([]);
});
