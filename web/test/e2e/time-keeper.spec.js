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

/** Tomorrow as YYYY-MM-DD in local time, so the PINs' default expiry is in the future. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('time keeper: queue cars, finish, edit, fix mistakes, all live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2059 : 2058;
  const last = phone ? 'Tkphone' : 'Tkdesk';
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
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Timing ${last}`, date: tomorrow(), sessions: 2 },
      })
    ).json()
  ).event;
  for (const [first, number] of [
    ['Avery', '11'],
    ['Blake', '22'],
    ['Casey', '33'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
  }

  // A Time Keeper PIN opens the console.
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(`${base}/pins`);
  await page.getByTestId('pin-roles').getByLabel('Time Keeper').check();
  await page.getByRole('button', { name: 'Make 1 PIN' }).click();
  const pin = await page
    .getByTestId('pin-cards')
    .locator('[data-role="time_keeper"]')
    .getByTestId('pin')
    .textContent();
  const keeperContext = await browser.newContext({ ...testInfo.project.use });
  const tk = await keeperContext.newPage();
  await tk.goto(`${base}/login#role=time_keeper&pin=${pin}`);
  await expect(tk.getByRole('heading', { name: 'Time Keeper', level: 1 })).toBeVisible();
  await expect(tk).toHaveURL(`${base}/time-keeper`);

  // Queue three cars from the add box.
  const queue = tk.getByTestId('tk-queue');
  for (const number of ['11', '22', '33']) {
    await tk.getByTestId('tk-add').fill(number);
    await tk.getByTestId('tk-add-matches').getByRole('button').first().click();
    await expect(queue.locator(`[data-car="${number}"]`)).toBeVisible();
  }
  await expect(tk.getByTestId('tk-add-matches').getByText('0 counted')).toHaveCount(0);

  // Finish the first car by typing its time; Enter saves.
  await queue.getByRole('button', { name: 'Finish #11 now' }).click();
  const edit = tk.getByTestId('tk-edit');
  await edit.getByPlaceholder('45.123').fill('45.123');
  await edit.getByPlaceholder('45.123').press('Enter');
  const runs = tk.getByTestId('tk-runs');
  await expect(runs.locator('[data-run="1"]')).toContainText('45.123');
  await expect(queue.locator('li')).toHaveCount(2);

  // A time from the manual timer arrives live for the next car.
  await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs: 46000 } });
  await expect(runs.locator('[data-run="2"]')).toContainText('46.000');

  // Edit it by keyboard: two cones, DNF, Enter.
  await runs.getByRole('button', { name: 'Edit run 2' }).click();
  await edit.getByPlaceholder('45.123').press('c');
  await edit.getByPlaceholder('45.123').press('c');
  await expect(tk.getByTestId('tk-cones')).toHaveText('2');
  await edit.getByPlaceholder('45.123').press('d');
  await edit.getByPlaceholder('45.123').press('Enter');
  await expect(runs.locator('[data-run="2"]')).toContainText('DNF');
  await expect(runs.locator('[data-run="2"]')).toContainText('2');

  // Someone tripped the finish: the latest finish goes back to the front of the queue.
  await tk.getByRole('button', { name: 'Reset finish' }).click();
  await tk.getByRole('dialog').getByRole('button', { name: 'Reset finish' }).click();
  await expect(runs.locator('[data-run="2"]')).toHaveCount(0);
  await expect(queue.locator('li').first()).toHaveAttribute('data-car', '22');

  // Swap the driver of run 1 to Casey.
  await runs.getByRole('button', { name: 'Options for run 1' }).click();
  await tk.getByRole('button', { name: 'Swap the car/driver of this run' }).click();
  await tk.getByTestId('tk-swap-matches').getByRole('button', { name: /Casey/ }).click();
  await expect(runs.locator('[data-run="1"]')).toContainText('Casey');

  // Delete it for good.
  await runs.getByRole('button', { name: 'Options for run 1' }).click();
  await tk.getByRole('button', { name: 'Permanently delete run' }).click();
  await tk.getByRole('dialog').getByRole('button', { name: 'Delete run' }).click();
  await expect(runs.locator('tbody tr')).toHaveCount(0);

  // Two cars start; the first drives off the course without finishing: Left course gives it a
  // DNF and takes it off course, so the next finish goes to the car behind.
  await api.post(`/api/v1/events/${event.id}/start`, { data: {} });
  await api.post(`/api/v1/events/${event.id}/start`, { data: {} });
  await expect(tk.getByTestId('on-course')).toContainText('2 on course');
  await queue.getByRole('button', { name: '#22 left the course (DNF)' }).click();
  await tk.getByRole('dialog').getByRole('button', { name: 'Left course (DNF)' }).click();
  await expect(tk.getByTestId('on-course')).toContainText('1 on course');
  await expect(queue.locator('li')).toHaveCount(1);
  await expect(queue.locator('li').first()).toHaveAttribute('data-car', '33');
  await expect(runs.locator('tbody tr').first()).toContainText('DNF');
  await expect(queue.getByRole('button', { name: '#33 left the course (DNF)' })).toBeVisible();

  // Switch session.
  await tk.getByRole('button', { name: 'Change' }).click();
  await tk.getByRole('dialog').getByLabel('Session').selectOption('2');
  await tk.getByRole('dialog').getByRole('button', { name: 'Start' }).click();
  await expect(tk.getByTestId('now-running')).toContainText('Session 2 of 2');

  await keeperContext.close();
  expect(outsideRequests).toEqual([]);
});
