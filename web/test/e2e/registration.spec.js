// SPDX-License-Identifier: GPL-3.0-only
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

/** Fail on a horizontal scrollbar. @param {import('@playwright/test').Page} page */
async function expectNoSidewaysScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const cls = (/** @type {string} */ name, /** @type {number} */ paxIndexE4) => ({
  name,
  paxClass: '',
  paxIndexE4,
  category: '',
  description: '',
});

test('register drivers, edit them inline, and see changes live on a second screen', async ({
  page,
  outsideRequests,
}, testInfo) => {
  // Both device projects share one install, so each uses its own season, event and member.
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2045 : 2044;
  const last = phone ? 'Regphone' : 'Regdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  expect(
    (
      await api.put(`/api/v1/seasons/${season.id}/classes`, {
        data: { classes: [cls('SS', 8570), cls('STR', 8300)] },
      })
    ).status(),
  ).toBe(200);
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Reg ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  const member = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/members`, {
        data: {
          firstName: 'Mia',
          lastName: last,
          dedicatedNumber: '41',
          dedicatedClass: 'STR',
          cars: [{ year: 2020, make: 'Mazda', model: 'MX-5', color: 'Blue', description: '' }],
        },
      })
    ).json()
  ).member;

  const url = `/c/${CLUB.shortName}/events/${event.id}/registration`;
  // A second screen at the registration table (same login).
  const other = await page.context().newPage();
  await other.goto(url);
  await expect(other.getByText('No drivers yet')).toBeVisible();

  // The event home links here.
  await page.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  await page.getByRole('link', { name: 'Registration', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Registration', level: 1 })).toBeVisible();

  // Register a member found by name: number, class and car come from the record.
  await page.getByLabel('Find a member to register').fill(last);
  const results = page.getByTestId('member-results');
  await results.getByRole('button', { name: 'Register' }).click();
  const dialog = page.getByRole('dialog', { name: `Register Mia ${last}` });
  await expect(dialog.getByLabel('Car number')).toHaveValue('41');
  await expect(dialog.getByLabel('Class', { exact: true })).toHaveValue('STR');
  await expect(dialog.getByLabel('Make')).toHaveValue('Mazda');
  await dialog.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Registered Mia ${last}, car 41`);
  // The search clears for the next driver; searching again shows the member as registered.
  await expect(page.getByLabel('Find a member to register')).toHaveValue('');
  await page.getByLabel('Find a member to register').fill(last);
  await expect(results).toContainText('Registered, car 41');
  await expect(other.locator('tr[data-car="41"]')).toContainText(`${last}, Mia`);

  // A new driver whose number is taken: the form says so, and the server refuses it.
  await page.getByRole('button', { name: 'New driver' }).click();
  const newDialog = page.getByRole('dialog', { name: 'New driver' });
  await newDialog.getByLabel('First name').fill('Noah');
  await newDialog.getByLabel('Last name').fill(last);
  await newDialog.getByLabel('Car number').fill('41');
  await newDialog.getByLabel('Class', { exact: true }).selectOption('SS');
  await expect(newDialog.getByText(`Already used by Mia ${last} (STR)`)).toBeVisible();
  await newDialog.getByLabel('Rookie').check();
  await newDialog.getByRole('button', { name: 'Register' }).click();
  await expect(newDialog.getByRole('alert')).toContainText('Car 41 is already registered');
  await newDialog.getByLabel('Car number').fill('7');
  await newDialog.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Registered Noah ${last}, car 7`);
  await expect(page.locator('tr[data-car="7"]')).toContainText('Rookie');
  await expect(other.locator('tr[data-car="7"]')).toBeVisible();
  await expectNoSidewaysScroll(page);

  // Inline edits reach the other screen.
  await page.getByLabel('Paid, car 7').check();
  await expect(other.getByLabel('Paid, car 7')).toBeChecked();
  await page.getByLabel('Run group for car 41').selectOption({ label: 'Green' });
  await expect(other.getByLabel('Run group for car 41')).toHaveValue(/\d+/);
  await page.getByLabel('Class for car 7').selectOption('STR');
  await expect(other.getByLabel('Class for car 7')).toHaveValue('STR');

  // Filters
  await page.getByLabel('Unpaid').check();
  await expect(page.locator('tr[data-car="7"]')).toHaveCount(0);
  await expect(page.locator('tr[data-car="41"]')).toBeVisible();
  await page.getByLabel('Unpaid').uncheck();

  // Edit through the dialog, then remove.
  await page.getByRole('button', { name: 'Edit car 7' }).click();
  const edit = page.getByRole('dialog', { name: `Edit Noah ${last}` });
  await edit.getByLabel('Worker role').fill('Corner 3');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(other.locator('tr[data-car="7"]')).toContainText('Corner 3');
  await page.getByRole('button', { name: 'Remove car 7' }).click();
  await page
    .getByRole('dialog', { name: 'Remove this entry?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(other.locator('tr[data-car="7"]')).toHaveCount(0);
  await other.close();

  // Clean up: entries go with the event, then both members (the new driver became one).
  expect(
    (
      await api.delete(`/api/v1/events/${event.id}?confirm=${encodeURIComponent(event.name)}`, {
        data: {},
      })
    ).status(),
  ).toBe(204);
  expect((await api.delete(`/api/v1/seasons/${season.id}`, { data: {} })).status()).toBe(204);
  const found = await (await api.get(`/api/v1/clubs/${clubId}/members?q=${last}`)).json();
  expect(found.items.map((/** @type {any} */ m) => m.firstName).sort()).toEqual(['Mia', 'Noah']);
  for (const m of found.items) {
    expect((await api.delete(`/api/v1/members/${m.id}`, { data: {} })).status()).toBe(204);
  }
  expect(found.items.some((/** @type {any} */ m) => m.id === member.id)).toBe(true);
  expect(outsideRequests).toEqual([]);
});
