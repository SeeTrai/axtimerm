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

test('event leaderboard: class and PAX points follow the times live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2075 : 2074;
  const last = phone ? 'Lbphone' : 'Lbdesk';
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
      classes: [
        { name: 'SS', paxClass: '', paxIndexE4: 8000, category: '', description: '' },
        { name: 'STR', paxClass: '', paxIndexE4: 8500, category: '', description: '' },
      ],
    },
  });
  await api.put(`/api/v1/seasons/${season.id}/points-tables`, {
    data: { class: [20, 17, 15], pax: [100, 97, 95] },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Points ${last}`, date: tomorrow(), sessions: 1 },
      })
    ).json()
  ).event;
  for (const [first, number, className] of [
    ['Avery', '11', 'SS'],
    ['Blake', '22', 'SS'],
    ['Casey', '33', 'STR'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className },
    });
  }
  const run = async (/** @type {string} */ carNumber, /** @type {number} */ rawMs) => {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
    await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  };
  await run('11', 46000);
  await run('33', 44000);

  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const lb = await context.newPage();
  await lb.goto(`/c/${CLUB.shortName}/events/${event.id}/leaderboard`);
  await expect(lb.getByRole('heading', { name: 'Event leaderboard', level: 1 })).toBeVisible();
  const ss = lb.locator('table[data-class="SS"] tbody tr');
  await expect(ss.first()).toContainText(`#11 Avery ${last}`);
  await expect(ss.first()).toContainText('20');
  // Blake has no time yet: no place, no points.
  await expect(ss.nth(1)).toContainText(`#22 Blake ${last}`);
  await expect(ss.nth(1).locator('td').last()).toHaveText('—');

  // Blake beats Avery live.
  await run('22', 45000);
  await expect(ss.first()).toContainText(`#22 Blake ${last}`);
  await expect(ss.nth(1).locator('td').last()).toHaveText('17');
  // Classes are cards in columns on a laptop or TV, one column on a phone (UI redesign, step 14).
  const columns = await lb
    .locator('.groups')
    .evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
  if (phone) expect(columns).toBe(1);
  else {
    await lb.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        lb
          .locator('.groups')
          .evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length),
      )
      .toBeGreaterThan(1);
  }

  // PAX: Blake 45.000 × 0.8 = 36.000 beats Casey 44.000 × 0.85 = 37.400.
  await lb.getByRole('tab', { name: 'PAX points' }).click();
  await expect(lb).toHaveURL(/board=pax/);
  const pax = lb.getByTestId('pax-board').locator('tbody tr');
  await expect(pax).toHaveCount(3);
  await expect(pax.first()).toContainText(`#22 Blake ${last}`);
  await expect(pax.first()).toContainText('36.000');
  await expect(pax.first().locator('td').last()).toHaveText('100');
  await expect(pax.nth(1).locator('td').last()).toHaveText('97');

  await context.close();
  expect(outsideRequests).toEqual([]);
});
