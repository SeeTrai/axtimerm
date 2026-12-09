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

test('manual timer: start, split, finish, resets and clear, live', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2063 : 2062;
  const last = phone ? 'Mtphone' : 'Mtdesk';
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
        data: { seasonId: season.id, name: `Timer ${last}`, date: `${year}-05-01` },
      })
    ).json()
  ).event;
  for (const [first, number] of [
    ['Avery', '11'],
    ['Blake', '22'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber: number } });
  }
  /** @returns {Promise<any[]>} */
  const finished = async () =>
    (await (await api.get(`/api/v1/events/${event.id}/runs?status=F`)).json()).items;

  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(base);
  await page.getByRole('link', { name: 'Manual Timer' }).click();
  await expect(page.getByRole('heading', { name: 'Manual Timer', level: 1 })).toBeVisible();
  await expect(page.getByTestId('next-up')).toContainText('#11 Avery');

  const timers = page.getByTestId('timers');
  const log = page.getByTestId('timer-log');

  // From a tablet up the buttons fill the left of the window, the cars on course sit on the right,
  // and the page itself doesn't scroll.
  if (!phone) {
    await page.setViewportSize({ width: 1024, height: 768 });
    const finish = await page.getByRole('button', { name: 'Finish', exact: true }).boundingBox();
    const course = await page.getByRole('heading', { name: /On course/ }).boundingBox();
    expect(finish && course && finish.x + finish.width <= course.x).toBe(true);
    expect(finish && finish.height > 200).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
      ),
    ).toBeLessThanOrEqual(0);
  }
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(timers.locator('li')).toHaveCount(1);
  await expect(timers).toContainText('#11 Avery');
  await expect(log).toContainText('#11 Avery');

  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(log.locator('li').first()).toContainText('Split');
  await expect(timers).toContainText('Split');

  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(log.locator('li').first()).toContainText('→ #11 Avery');
  await expect(timers.locator('li')).toHaveCount(0);
  const [first] = await finished();
  expect(first.rawMs).toBeGreaterThan(0);
  expect(first.splits).toHaveLength(1);
  expect(first.splits[0]).toBeLessThanOrEqual(first.rawMs);

  // A false start: reset start takes it off course.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(timers.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Reset start' }).click();
  await expect(timers.locator('li')).toHaveCount(0);

  // Reset finish puts #11 back on course with its own start, so its next finish is later.
  await page.getByRole('button', { name: 'Reset finish' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset finish' }).click();
  await expect(timers).toContainText('#11 Avery');
  expect(await finished()).toEqual([]);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(log.locator('li').first()).toContainText('→ #11 Avery');
  await expect.poll(async () => (await finished())[0]?.rawMs ?? 0).toBeGreaterThan(first.rawMs);

  // A start from another device shows up live and is timed by the server.
  await api.post(`/api/v1/events/${event.id}/start`, { data: {} });
  await expect(timers).toContainText('started elsewhere');
  await expect(timers).toContainText('#22 Blake');
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear all' }).click();
  await expect(timers.locator('li')).toHaveCount(0);

  // Nothing queued: the finish is kept as a raw time, with a warning.
  const queued = (await (await api.get(`/api/v1/events/${event.id}/runs?status=Q`)).json()).items;
  await api.delete(`/api/v1/runs/${queued[0].id}/queue`, {
    headers: { 'content-type': 'application/json' },
  });
  await expect(page.getByTestId('no-queue')).toBeVisible();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(timers.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(log.locator('li').first()).toContainText('no car was queued');

  // Two quick finishes take two different starts: the second car's time is from its own start.
  for (const carNumber of ['11', '22']) {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
  }
  await expect(page.getByTestId('next-up')).toContainText('#11 Avery');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(timers.locator('li')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(timers.locator('li')).toHaveCount(2);
  const finishButton = page.getByRole('button', { name: 'Finish', exact: true });
  // Both presses land before the server's answer to the first one.
  await finishButton.evaluate((button) => {
    for (let i = 0; i < 2; i++) {
      button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
    }
  });
  await expect.poll(async () => (await finished()).length).toBe(3);
  const [, avery, blake] = await finished();
  expect(blake.rawMs).toBeLessThan(avery.rawMs);

  expect(outsideRequests).toEqual([]);
});
