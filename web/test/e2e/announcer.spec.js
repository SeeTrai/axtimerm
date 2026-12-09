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

test('announcer: finishes with places and gaps, on course and up next, driver history', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2071 : 2070;
  const last = phone ? 'Anphone' : 'Andesk';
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
        data: { seasonId: season.id, name: `Announcer ${last}`, date: tomorrow(), sessions: 1 },
      })
    ).json()
  ).event;
  for (const [first, number] of [
    ['Avery', '11'],
    ['Blake', '22'],
    ['Casey', '33'],
    ['Drew', '44'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
  }
  const queue = (/** @type {string} */ carNumber) =>
    api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
  const finish = (/** @type {number} */ rawMs) =>
    api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  await queue('11');
  await finish(46000);

  // The announcer laptop: no login.
  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const an = await context.newPage();
  await an.goto(`/c/${CLUB.shortName}/events/${event.id}/announcer`);
  await expect(an.getByRole('heading', { name: 'Announcer', level: 1 })).toBeVisible();
  const feed = an.getByTestId('announcer-feed');
  // UI redesign step 19: the last finish has its own card with the driver's whole event; the
  // feed lists the finishes before it.
  const lastCard = an.getByTestId('announcer-last');
  await expect(lastCard).toContainText('Leads SS');

  // Blake takes the lead live.
  await queue('22');
  await finish(45500);
  await expect(lastCard).toContainText(`#22 Blake ${last}`);
  await expect(lastCard).toContainText('Leads SS');
  await expect(feed.locator('li').first()).toContainText(`#11 Avery ${last}`);
  // Avery takes it back: up one place, a second off their best.
  await queue('11');
  await finish(45000);
  await expect(lastCard).toContainText(/Leads SS\s*▲1/);
  await expect(lastCard).toContainText('−1.000 off their best');
  await expect(lastCard).toContainText('45.000 (best)');
  await expect(lastCard).toContainText('Run 2 · latest');
  await expect(lastCard).toContainText('46.000');
  await expect(feed.locator('li').first()).toContainText(`#22 Blake ${last}`);

  // Two queued, one started: on course and up next.
  await queue('33');
  await queue('44');
  await api.post(`/api/v1/events/${event.id}/start`, { data: {} });
  await expect(an.getByTestId('announcer-on-course')).toContainText(`#33 Casey ${last}`);
  await expect(an.getByTestId('announcer-up-next')).toContainText(`#44 Drew ${last}`);

  // Next to finish is the oldest car on course, with what it has done so far.
  await expect(an.getByTestId('announcer-next')).toContainText(`#33 Casey ${last}`);
  await expect(an.getByTestId('announcer-next')).toContainText('No time yet');
  await expect(an.getByTestId('announcer-ttod')).toContainText('45.000');

  // UI redesign, step 13: the cars on course are in the first screen on a phone; from a tablet up
  // the page fits the window, with the course column beside the finishes.
  const onCourse = an.getByTestId('announcer-on-course');
  if (phone) {
    await expect(onCourse).toBeInViewport();
  } else {
    await an.setViewportSize({ width: 1280, height: 800 });
    const feedBox = await feed.boundingBox();
    const courseBox = await onCourse.boundingBox();
    expect(courseBox?.x).toBeGreaterThan((feedBox?.x ?? 0) + (feedBox?.width ?? 0));
    const scroll = await an.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
    );
    expect(scroll).toBeLessThanOrEqual(0);
  }

  // The class list opens a class's standings.
  await an.getByTestId('announcer-classes').getByRole('button', { name: /SS/ }).click();
  const standings = an.getByRole('list', { name: 'SS standings' });
  await expect(standings.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  await an.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(standings).toBeHidden();

  // Tap a driver for their whole event.
  await feed
    .getByRole('button', { name: `#11 Avery ${last}` })
    .first()
    .click();
  const history = an.getByTestId('announcer-driver');
  await expect(history).toContainText('45.000 (best)');
  await expect(history).toContainText('46.000');

  await context.close();
  expect(outsideRequests).toEqual([]);
});
