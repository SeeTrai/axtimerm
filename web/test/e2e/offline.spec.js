// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, recordOutsideRequests, test } from './fixtures.js';

/** @param {import('@playwright/test').Page} page */
async function logInAsAdmin(page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

/** Tomorrow as YYYY-MM-DD in local time. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('offline: the results page opens with the last results and catches up when back', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2079 : 2078;
  const last = phone ? 'Ofphone' : 'Ofdesk';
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
      classes: [{ name: 'SS', paxClass: '', paxIndexE4: 8000, category: '', description: '' }],
    },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Offline ${last}`, date: tomorrow(), sessions: 1 },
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
  }
  const run = async (/** @type {string} */ carNumber, /** @type {number} */ rawMs) => {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
    await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  };
  await run('11', 46000);

  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const lr = await context.newPage();
  const path = `/c/${CLUB.shortName}/events/${event.id}/results`;
  await lr.goto(path);
  const ss = lr.getByRole('list', { name: 'SS results' });
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  // The service worker takes over this page, and the results are kept on the device.
  await lr.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect
    .poll(() => lr.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect
    .poll(() => lr.evaluate(() => localStorage.getItem('axtime.results.last') !== null))
    .toBe(true);
  // The first visit loaded before the worker took over; the next one goes through it, so the
  // event's details are kept for offline too.
  await lr.reload();
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');

  // The way there from the club page is kept too (an installed app opens at /), and opening a
  // picture as a page doesn't replace the app shell.
  await lr.goto(`/c/${CLUB.shortName}`);
  // (In the events list: the event may also lead the page.)
  await expect(
    lr.locator('[data-testid$="-events"]').getByRole('link', { name: `Offline ${last}` }),
  ).toBeVisible();
  await lr.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  await expect(lr.getByRole('link', { name: 'Live results' })).toBeVisible();
  await lr.goto(path);
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  // Entry lists are never kept: a registrar gets full records from the same address.
  const keptUrls = await lr.evaluate(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url);
    }
    return urls;
  });
  expect(keptUrls.some((u) => u.includes('/participants'))).toBe(false);

  // Wi-Fi gone (right after looking at a picture): from the club page to the results.
  await lr.goto('/icon-192.png');
  await context.setOffline(true);
  await lr.goto(`/c/${CLUB.shortName}`);
  await lr
    .locator('[data-testid$="-events"]')
    .getByRole('link', { name: `Offline ${last}` })
    .click();
  await lr.getByRole('link', { name: 'Live results' }).click();
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');

  // A reload still opens the page with the last results.
  await lr.reload();
  await expect(lr.getByRole('heading', { name: 'Results', level: 1 })).toBeVisible();
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  await expect(ss).toContainText('46.000');
  await expect(lr.getByTestId('reconnecting')).toBeVisible();

  // Back online: the page reconnects and catches up with a time entered meanwhile.
  await run('22', 45000);
  await context.setOffline(false);
  await expect(lr.getByTestId('reconnecting')).toBeHidden({ timeout: 15_000 });
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '22');

  await context.close();
  expect(outsideRequests).toEqual([]);
});
