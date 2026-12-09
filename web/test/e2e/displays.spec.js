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

test('displays: on course clocks, chrono boxes and the timer display follow the event live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2073 : 2072;
  const last = phone ? 'Diphone' : 'Didesk';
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
        data: { seasonId: season.id, name: `Displays ${last}`, date: tomorrow(), sessions: 1 },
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
  const queue = async (/** @type {string} */ carNumber) =>
    (await (await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } })).json())
      .runId;
  const start = () => api.post(`/api/v1/events/${event.id}/start`, { data: {} });
  const finish = (/** @type {number} */ rawMs, /** @type {number[]} */ splits = []) =>
    api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs, splits } });

  // The screens need no login.
  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const base = `/c/${CLUB.shortName}/events/${event.id}`;

  // On course: a running clock for the started car, the next car at the start line.
  const oc = await context.newPage();
  await oc.goto(`${base}/on-course`);
  await expect(oc.getByRole('heading', { name: 'On course', level: 1 })).toBeVisible();
  const avery = await queue('11');
  await queue('22');
  await start();
  const car = oc.getByTestId('on-course').locator('li').first();
  await expect(car).toContainText(`#11 Avery ${last}`);
  const clock = car.locator('.clock');
  const before = await clock.textContent();
  await expect(clock).not.toHaveText(before ?? '');
  await expect(oc.getByTestId('at-start')).toContainText(`#22 Blake ${last}`);
  // On a laptop or TV the start line sits beside the cars on course (UI redesign, step 13).
  if (testInfo.project.name !== 'phone') {
    await oc.setViewportSize({ width: 1280, height: 800 });
    const carBox = await car.boundingBox();
    const startBox = await oc.getByTestId('at-start').boundingBox();
    expect(startBox?.x).toBeGreaterThan((carBox?.x ?? 0) + (carBox?.width ?? 0));
  }
  // A cone call shows on the car before it finishes.
  await api.put(`/api/v1/runs/${avery}/cones`, {
    data: { station: 3, cones: 1 },
    headers: { 'content-type': 'application/json' },
  });
  await expect(car).toContainText('+1 cone');
  await finish(45123, [21000, 33512]);
  await expect(oc.getByTestId('on-course').locator('li')).toHaveCount(0);
  const recent = oc.getByTestId('recent-finishes');
  await expect(recent).toContainText(`#11 Avery ${last}`);
  await expect(recent).toContainText('45.123+1');
  await expect(recent).toContainText('splits 21.000 · 33.512');

  // Chrono: four boxes, the started car in the first; the run with its splits and total.
  const ch = await context.newPage();
  await ch.goto(`${base}/chrono`);
  await expect(ch.getByRole('heading', { name: 'Chrono', level: 1 })).toBeVisible();
  const boxes = ch.getByTestId('chrono-boxes').locator('li');
  await expect(boxes).toHaveCount(4);
  await expect(boxes.first()).toContainText('Ready');
  await start();
  await expect(boxes.first()).toContainText('#22');
  await expect(boxes.first()).toContainText('0 cones');
  const runs = ch.getByTestId('chrono-runs');
  await expect(runs).toContainText('21.000 · 33.512');
  await expect(runs).toContainText('47.123');

  // Timer display: the last finish huge, then the next one replaces it.
  const td = await context.newPage();
  await td.goto(`${base}/timer-display`);
  const lastFinish = td.getByTestId('timer-last');
  await expect(lastFinish).toContainText(`#11 Avery ${last}`);
  await expect(lastFinish).toContainText('45.123+1');
  await expect(lastFinish).toContainText('Total 47.123');
  await expect(lastFinish).toContainText('P1 in SS');
  await expect(td.getByTestId('timer-on-course')).toContainText('#22');
  await queue('33');
  await expect(td.getByTestId('timer-next')).toContainText(`#33 Casey ${last}`);
  await finish(44000);
  await expect(lastFinish).toContainText(`#22 Blake ${last}`);
  await expect(lastFinish).toContainText('44.000');
  await expect(lastFinish).toContainText('P1 in SS');

  await context.close();
  expect(outsideRequests).toEqual([]);
});
