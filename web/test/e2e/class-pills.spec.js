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

/** The class cards' headings on the page, in order. @param {import('@playwright/test').Page} page */
const cardOrder = (page) =>
  page.locator('.group h2').evaluateAll((hs) => hs.map((h) => h.firstChild?.textContent?.trim()));

test('leaderboards: class pills show one class, and a starred class comes first on this device', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2085 : 2084;
  const last = phone ? 'Pillphone' : 'Pilldesk';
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
      classes: ['AS', 'CS', 'SS'].map((name) => ({
        name,
        paxClass: '',
        paxIndexE4: 8000,
        category: '',
        description: '',
      })),
    },
  });
  await api.put(`/api/v1/seasons/${season.id}/points-tables`, {
    data: { class: [10, 9], pax: [10, 9] },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Pills ${last}`, date: `${year}-04-01`, sessions: 1 },
      })
    ).json()
  ).event;
  for (const [first, number, className, rawMs] of [
    ['Avery', '11', 'AS', 45000],
    ['Blake', '22', 'CS', 46000],
    ['Casey', '33', 'SS', 47000],
  ]) {
    const member = (
      await (
        await api.post(`/api/v1/clubs/${clubId}/members`, {
          data: { firstName: first, lastName: last },
        })
      ).json()
    ).member;
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { memberId: member.id, carNumber: number, className },
    });
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber: number } });
    await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  }

  // A visitor with no login.
  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const visitor = await context.newPage();
  await visitor.goto(`/c/${CLUB.shortName}/events/${event.id}/leaderboard`);
  await expect(visitor).toHaveURL(new RegExp(`/seasons/${year}/standings\\?asOf=${event.id}`));
  const pills = visitor.getByRole('group', { name: 'Show class' });
  await expect(pills.getByRole('button')).toHaveText(['All', 'AS', 'CS', 'SS']);
  await expect.poll(() => cardOrder(visitor)).toEqual(['AS', 'CS', 'SS']);

  // A pill shows that class alone, and the address keeps it (a TV can be set to one class).
  await pills.getByRole('button', { name: 'CS' }).click();
  await expect(visitor).toHaveURL(/class=CS/);
  await expect.poll(() => cardOrder(visitor)).toEqual(['CS']);
  await pills.getByRole('button', { name: 'All' }).click();
  await expect.poll(() => cardOrder(visitor)).toEqual(['AS', 'CS', 'SS']);

  // Starring SS moves it first, in the pills and the cards, and it stays after a reload.
  await visitor.getByRole('button', { name: 'Star SS' }).click();
  await expect(visitor.getByRole('button', { name: 'Unstar SS' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(pills.getByRole('button')).toHaveText(['All', 'SS (starred)', 'AS', 'CS']);
  await expect.poll(() => cardOrder(visitor)).toEqual(['SS', 'AS', 'CS']);
  await visitor.reload();
  await expect.poll(() => cardOrder(visitor)).toEqual(['SS', 'AS', 'CS']);

  // The event's own points share the stars.
  await visitor.getByTestId('event-points-link').click();
  await expect(visitor.getByRole('heading', { name: 'Event points', level: 1 })).toBeVisible();
  await expect.poll(() => cardOrder(visitor)).toEqual(['SS', 'AS', 'CS']);
  await visitor
    .getByRole('group', { name: 'Show class' })
    .getByRole('button', { name: 'AS' })
    .click();
  await expect(visitor).toHaveURL(/class=AS/);
  await expect.poll(() => cardOrder(visitor)).toEqual(['AS']);
  await visitor.getByRole('button', { name: 'Star AS' }).click();
  await visitor
    .getByRole('group', { name: 'Show class' })
    .getByRole('button', { name: 'All' })
    .click();
  await expect.poll(() => cardOrder(visitor)).toEqual(['SS', 'AS', 'CS']);
  await visitor.getByRole('button', { name: 'Unstar SS' }).click();
  await expect.poll(() => cardOrder(visitor)).toEqual(['AS', 'CS', 'SS']);

  // A bookmarked board survives the Leaderboard redirect, and the PAX board stays PAX when
  // switching to this event's points.
  await visitor.goto(`/c/${CLUB.shortName}/events/${event.id}/leaderboard?board=pax`);
  await expect(visitor).toHaveURL(/board=pax/);
  await expect(visitor.getByRole('tab', { name: 'PAX' })).toHaveAttribute('aria-selected', 'true');
  await visitor.getByTestId('event-points-link').click();
  await expect(visitor.getByRole('tab', { name: 'PAX points' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Stars belong to the device: another browser sees the plain order.
  const other = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(other, outsideRequests);
  const fresh = await other.newPage();
  await fresh.goto(`/c/${CLUB.shortName}/events/${event.id}/points`);
  await expect.poll(() => cardOrder(fresh)).toEqual(['AS', 'CS', 'SS']);
  await other.close();
  await context.close();
  expect(outsideRequests).toEqual([]);
});
