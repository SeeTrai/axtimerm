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

test('cone counter: station calls in advanced mode, +1 in basic mode, live', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2061 : 2060;
  const last = phone ? 'Ccphone' : 'Ccdesk';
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
        data: { seasonId: season.id, name: `Cones ${last}`, date: tomorrow() },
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
  await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs: 45000 } });

  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(`${base}/pins`);
  await page.getByTestId('pin-roles').getByLabel('Cone Counter').check();
  await page.getByRole('button', { name: 'Make 1 PIN' }).click();
  const pin = await page
    .getByTestId('pin-cards')
    .locator('[data-role="cone_counter"]')
    .getByTestId('pin')
    .textContent();

  const counterContext = await browser.newContext({ ...testInfo.project.use });
  let cc = await counterContext.newPage();
  await cc.goto(`${base}/login#role=cone_counter&pin=${pin}`);
  await expect(cc.getByRole('heading', { name: 'Cone Counter', level: 1 })).toBeVisible();
  // The event bar offers only the screens this PIN may open, and the console fills the window.
  const bar = cc.getByRole('navigation', { name: 'Event screens' });
  await expect(bar.getByRole('link')).toHaveText([event.name, 'Cone Counter', 'Results']);
  await expect(bar.getByRole('link', { name: 'Cone Counter' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const widths = await cc.evaluate(() => ({
    main: document.querySelector('#main')?.getBoundingClientRect().width ?? 0,
    window: document.documentElement.clientWidth,
  }));
  expect(widths.main).toBe(widths.window);
  await expect(cc).toHaveURL(`${base}/cones`);

  // The finished car comes first, then the queue.
  let boxes = cc.getByTestId('cone-boxes');
  await expect(boxes.locator('li').first()).toHaveAttribute('data-car', '11');
  await expect(boxes.locator('[data-car="11"]')).toContainText('45.000');
  // The queued car is next to start (nothing on course).
  await expect(boxes.locator('[data-car="22"]')).toHaveAttribute('data-state', 'next');
  await expect(boxes.locator('[data-car="22"]')).toContainText('next');
  await expect(cc.getByTestId('cc-on-course')).toContainText('0 on course');

  // Advanced: station 3 called two cones and a DNF on the finished car.
  await boxes.getByRole('button', { name: 'Enter cones for car 11 Avery' }).click();
  const pick = cc.getByTestId('cone-pick');
  await pick.getByRole('button', { name: 'Station 3' }).click();
  await pick.getByRole('button', { name: '2 cones' }).click();
  await pick.getByRole('button', { name: 'DNF' }).click();
  await pick.getByRole('button', { name: 'Save' }).click();
  const car11 = boxes.locator('[data-car="11"]');
  await expect(car11).toContainText('#3: 2');
  await expect(car11).toContainText('DNF');
  const runs = await (await api.get(`/api/v1/events/${event.id}/runs?status=F`)).json();
  expect(runs.items[0].cones).toBe(2);
  expect(runs.items[0].penalty).toBe('dnf');

  // Another counter (the Time Keeper here) changing a run shows up live.
  await api.put(`/api/v1/runs/${runs.items[0].id}/cones`, { data: { station: 5, cones: 1 } });
  await expect(car11).toContainText('#5: 1');

  // The counter's own station, picked once in the toolbar, starts every call and is kept.
  await cc.getByRole('button', { name: 'My station: 4' }).click();
  await cc.reload();
  await expect(cc.getByRole('button', { name: 'My station: 4' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await boxes.getByRole('button', { name: 'Enter cones for car 22 Blake' }).click();
  await expect(pick.getByRole('button', { name: 'Station 4' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await pick.getByRole('button', { name: 'Cancel' }).click();

  // Switching to basic +1 on this screen, without changing the event.
  await cc.getByRole('button', { name: 'Basic +1' }).click();
  await expect(boxes.getByRole('button', { name: 'One cone more for #22' })).toBeVisible();
  await cc.getByRole('button', { name: 'By station' }).click();

  // Basic mode: big +1 per car.
  await api.patch(`/api/v1/events/${event.id}`, { data: { coneCounterMode: 'basic' } });
  // A fresh tab follows the event's mode (the switch above lasts for that tab only).
  await cc.close();
  cc = await counterContext.newPage();
  await cc.goto(`${base}/cones`);
  boxes = cc.getByTestId('cone-boxes');
  await boxes.getByRole('button', { name: 'One cone more for #22' }).click();
  await expect(boxes.locator('[data-car="22"]').getByLabel('1 cones')).toBeVisible();

  // From half a laptop up the console fits the window, even with a long queue: the tile grid
  // scrolls, not the page.
  if (!phone) {
    for (let n = 30; n < 60; n++) {
      await api.post(`/api/v1/events/${event.id}/participants`, {
        data: { firstName: 'Extra', lastName: last, carNumber: String(n), className: 'SS' },
      });
      await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber: String(n) } });
    }
    await expect(boxes.locator('li')).toHaveCount(32);
    for (const size of [
      { width: 720, height: 900 },
      { width: 1024, height: 768 },
      { width: 820, height: 1180 },
    ]) {
      await cc.setViewportSize(size);
      const overflow = await cc.evaluate(() => ({
        down: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        across: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(overflow, `${size.width}×${size.height}`).toEqual({ down: 0, across: 0 });
    }
  }

  await counterContext.close();
  expect(outsideRequests).toEqual([]);
});
