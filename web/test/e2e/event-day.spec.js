// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, recordOutsideRequests, test } from './fixtures.js';

// Phase 4B's end-to-end smoke (P4B.9): one event run by hand on four screens at once.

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

test('event day: register, queue, time, cones, and the run list adds it up', async ({
  page,
  context,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2067 : 2066;
  const last = phone ? 'Edphone' : 'Eddesk';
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
        data: { seasonId: season.id, name: `Event day ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  const base = `/c/${CLUB.shortName}/events/${event.id}`;

  // 1. Registration: three drivers.
  await page.goto(`${base}/registration`);
  for (const [first, number, className] of [
    ['Avery', '11', 'SS'],
    ['Blake', '22', 'SS'],
    ['Casey', '33', 'STR'],
  ]) {
    await page.getByRole('button', { name: 'New driver' }).click();
    const dialog = page.getByRole('dialog', { name: 'New driver' });
    await dialog.getByLabel('First name').fill(first);
    await dialog.getByLabel('Last name').fill(last);
    await dialog.getByLabel('Car number').fill(number);
    await dialog.getByLabel('Class', { exact: true }).selectOption(className);
    await dialog.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.getByTestId('toasts')).toContainText(`Registered ${first} ${last}`);
  }

  // 2. The Car Queuer, the Time Keeper and the Cone Counter each on their own screen.
  const queuer = await context.newPage();
  await queuer.goto(`${base}/queue`);
  const keeper = await context.newPage();
  await keeper.goto(`${base}/time-keeper`);
  const counter = await context.newPage();
  await counter.goto(`${base}/cones`);

  // Only the page in front gets animation frames, which a click waits for.
  await queuer.bringToFront();
  const pad = queuer.getByTestId('pad');
  for (const number of ['11', '22', '33']) {
    for (const digit of number) {
      await pad.getByRole('button', { name: digit, exact: true }).click();
    }
    await expect(queuer.getByTestId('queue').locator(`[data-car="${number}"]`)).toBeVisible();
  }
  const tkQueue = keeper.getByTestId('tk-queue');
  await expect(tkQueue.locator('li')).toHaveCount(3);

  // 3. The Time Keeper types each finish time.
  await keeper.bringToFront();
  const edit = keeper.getByTestId('tk-edit');
  for (const [number, time] of [
    ['11', '45.000'],
    ['22', '44.000'],
    ['33', '50.001'],
  ]) {
    await tkQueue.getByRole('button', { name: `Finish #${number} now` }).click();
    await edit.getByPlaceholder('45.123').fill(time);
    await edit.getByPlaceholder('45.123').press('Enter');
    await expect(keeper.getByTestId('tk-runs')).toContainText(time);
  }
  await expect(tkQueue.locator('li')).toHaveCount(0);

  // 4. A late cone call: one cone for #22 at station 2, after it finished.
  await counter.bringToFront();
  const boxes = counter.getByTestId('cone-boxes');
  await boxes.getByRole('button', { name: 'Enter cones for car 22 Blake' }).click();
  const pick = counter.getByTestId('cone-pick');
  await pick.getByRole('button', { name: 'Station 2' }).click();
  await pick.getByRole('button', { name: '1 cones' }).click();
  await pick.getByRole('button', { name: 'Save' }).click();
  await expect(boxes.locator('[data-car="22"]')).toContainText('#2: 1');

  // 5. Anyone's run list: raw times, the cone and the totals (cone penalty 2 s).
  const visitorContext = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(visitorContext, outsideRequests);
  const visitor = await visitorContext.newPage();
  await visitor.goto(`${base}/runs`);
  const list = visitor.getByTestId('run-list');
  await expect(list.locator('tbody tr')).toHaveCount(3);
  const row = (/** @type {number} */ n) => list.locator(`[data-run="${n}"]`);
  // Columns: run, driver, raw, result, total, PAX.
  const cells = (/** @type {number} */ n) => row(n).locator('td');
  await expect(row(1)).toContainText('#11 Avery');
  await expect(cells(1)).toHaveText(['1', /#11 Avery/, '45.000', '', '45.000', '38.565']);
  // The cone adds 2 s to the total; the measured time stays.
  await expect(row(2)).toContainText('#22 Blake');
  await expect(cells(2)).toHaveText(['2', /#22 Blake/, '44.000', '+1', '46.000', '39.422']);
  // PAX is floored to the ms: 50.001 × 0.830 = 41.50083 → 41.500 (rounding would give 41.501).
  await expect(cells(3)).toHaveText(['3', /#33 Casey/, '50.001', '', '50.001', '41.500']);

  // The places after Casey's run: first in STR, third on PAX and overall.
  await row(3).getByRole('link', { name: '3' }).click();
  await expect(visitor.getByTestId('run-detail')).toContainText('Class 1 · PAX 3 · Overall 3');
  await visitorContext.close();

  expect(outsideRequests).toEqual([]);
});
