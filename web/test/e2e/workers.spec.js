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

/** Tomorrow as YYYY-MM-DD in local time, so the PINs' default expiry is in the future. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('worker PINs: a volunteer scans the card, checks workers in, and sees the desk live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2053 : 2052;
  const last = phone ? 'Wkphone' : 'Wkdesk';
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
        data: { seasonId: season.id, name: `Workers ${last}`, date: tomorrow(), sessions: 2 },
      })
    ).json()
  ).event;
  for (const [first, number] of [
    ['Avery', '5'],
    ['Blake', '6'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
  }

  // Make PINs from the event home.
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(base);
  await page.getByRole('link', { name: 'Worker PINs' }).click();
  await expect(page.getByRole('heading', { name: 'Worker PINs', level: 1 })).toBeVisible();
  const roles = page.getByTestId('pin-roles');
  await roles.getByLabel('Worker Check-in').check();
  await roles.getByLabel('Tech Inspector').check();
  await page.getByRole('button', { name: 'Make 2 PINs' }).click();
  const cards = page.getByTestId('pin-cards');
  await expect(cards.locator('li')).toHaveCount(2);
  const pin = await cards.locator('[data-role="worker_checkin"]').getByTestId('pin').textContent();
  expect(pin).toMatch(/^\d{6}$/);
  await expect(cards.locator('[data-role="worker_checkin"] svg')).toBeVisible();
  await expect(roles).toContainText('PIN until');

  // A volunteer's phone: the card's link logs in and opens worker check-in.
  const volunteer = await browser.newContext({ ...testInfo.project.use });
  const worker = await volunteer.newPage();
  await worker.goto(`${base}/login#role=worker_checkin&pin=${pin}`);
  await expect(worker.getByRole('heading', { name: 'Worker check-in', level: 1 })).toBeVisible();
  await expect(worker).toHaveURL(`${base}/workers`);
  await expect(worker.getByTestId('stations').locator('[data-station="Starter"]')).toBeVisible();

  // Add Avery to Starter in session 1.
  await worker.getByRole('button', { name: 'Add a worker to Starter' }).click();
  const pick = worker.getByRole('dialog', { name: 'Add to Starter' });
  await pick.getByLabel('Find a driver').fill('Avery');
  await pick.getByRole('button', { name: /Avery/ }).click();
  await expect(worker.getByTestId('toasts')).toContainText(`Avery ${last} checked in at Starter`);
  const starter = worker.locator('[data-station="Starter"]');
  await expect(starter).toContainText(`Avery ${last}`);
  await expect(starter.getByRole('button', { name: /checked in, tap to change/ })).toHaveText(
    'Here',
  );

  // The check-in desk assigns Blake to Course #1 at check-in; the volunteer sees it live.
  await page.goto(`${base}/check-in`);
  await page.getByRole('button', { name: 'Open check-in sheet for car 6' }).click();
  const sheet = page.getByRole('dialog', { name: `Blake ${last}` });
  await expect(sheet.getByLabel('Station')).toContainText(`Starter (Avery ${last.charAt(0)}.)`);
  await sheet.getByLabel('Station').selectOption('Course #1');
  await sheet.getByRole('button', { name: 'Save & check in' }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Checked in Blake ${last}`);
  const course1 = worker.locator('[data-station="Course #1"]');
  await expect(course1).toContainText(`Blake ${last}`);
  await course1.getByRole('button', { name: /assigned, tap to change/ }).click();
  await expect(course1.getByRole('button', { name: /checked in, tap to change/ })).toHaveText(
    'Here',
  );

  // The PIN only opens what its role may do.
  await worker.goto(`${base}/pins`);
  await expect(worker.getByRole('heading', { name: 'Not allowed' })).toBeVisible();

  await volunteer.close();
  expect(outsideRequests).toEqual([]);
});
