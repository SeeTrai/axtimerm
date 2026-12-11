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

// Issue #157: a car label carries the entry's QR code; a keyboard-wedge scanner types it and
// presses Enter on the Car Queuer and at driver check-in.
test('entry codes: printed on labels, scanned to queue and to check in', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2087 : 2086;
  const last = phone ? 'Scphone' : 'Scdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: {
      classes: [{ name: 'SS', paxClass: '', paxIndexE4: 8570, category: '', description: '' }],
    },
  });
  /** @param {string} name */
  const newEvent = async (name) =>
    (
      await (
        await api.post(`/api/v1/clubs/${clubId}/events`, {
          data: { seasonId: season.id, name, date: `${year}-05-01` },
        })
      ).json()
    ).event;
  const event = await newEvent(`Scan ${last}`);
  const lastWeek = await newEvent(`Scan before ${last}`);
  /** @param {number} eventId @param {string} first @param {string} number */
  const register = async (eventId, first, number) =>
    (
      await (
        await api.post(`/api/v1/events/${eventId}/participants`, {
          data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
        })
      ).json()
    ).participant;
  const avery = await register(event.id, 'Avery', '12');
  const blake = await register(event.id, 'Blake', '121');
  const old = await register(lastWeek.id, 'Avery', '12');
  const code = avery.entryCode;
  expect(code).toMatch(new RegExp(`^AXT-${event.id}-${avery.id}-[0-9A-Z]{5}$`));

  // The label has the QR code, and the lookup the app uses finds Avery.
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(`${base}/print?kind=labels`);
  const label = page.getByTestId('label').filter({ hasText: 'Avery' });
  await expect(label.locator(`[data-code="${code}"] svg`)).toBeVisible();
  const found = await api.get(`/api/v1/events/${event.id}/entry-code?code=${code}`);
  expect((await found.json()).entry.id).toBe(avery.id);

  // Car Queuer: the scan queues Avery (not #121, which a typed "12" would also offer).
  await page.goto(`${base}/queue`);
  const queue = page.getByTestId('queue');
  const toasts = page.getByTestId('toasts');
  // The driver list and the live queue are in before the scanner types.
  await expect(page.getByTestId('typed')).toBeVisible();
  await expect(queue).toBeAttached();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  await expect(queue.locator('li.row')).toHaveCount(1);
  await expect(queue.locator('[data-car="12"]')).toBeVisible();
  await expect(page.getByTestId('typed')).toHaveText('Car number');

  // Again: already queued. Last week's label: refused.
  await page.keyboard.type(code.toLowerCase());
  await page.keyboard.press('Enter');
  await expect(toasts).toContainText('already queued');
  await page.keyboard.type(old.entryCode);
  await page.keyboard.press('Enter');
  await expect(toasts).toContainText('another event');
  await expect(queue.locator('li.row')).toHaveCount(1);

  // A scan while a button has the focus (just tapped Unknown car) still reads the code: its
  // Enter doesn't press the button again.
  await page.getByRole('button', { name: 'Unknown car' }).click();
  await expect(queue.locator('li.row')).toHaveCount(2);
  await page.keyboard.type(blake.entryCode);
  await page.keyboard.press('Enter');
  await expect(queue.locator('[data-car="121"]')).toBeVisible();
  await expect(queue.locator('li.row')).toHaveCount(3);

  // Driver check-in: a scan with nothing focused opens Avery's sheet.
  await page.goto(`${base}/check-in`);
  await expect(page.getByTestId('checkin-list')).toBeVisible();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: `Avery ${last}` });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Save & check in' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-car="12"].done')).toBeVisible();

  // The registration sheet shows the code too.
  await page.goto(`${base}/registration`);
  await page.getByRole('button', { name: 'Edit car 12', exact: true }).first().click();
  await expect(page.getByTestId('entry-code')).toContainText(code);

  expect(outsideRequests).toEqual([]);
});
