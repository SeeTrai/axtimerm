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

test('car queuer: a volunteer queues cars by number, name and keyboard, and fixes the order', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2057 : 2056;
  const last = phone ? 'Qphone' : 'Qdesk';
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
        data: { seasonId: season.id, name: `Queue ${last}`, date: tomorrow() },
      })
    ).json()
  ).event;
  for (const [first, number] of [
    ['Avery', '5'],
    ['Blake', '51'],
    ['Casey', '7'],
    ['Dana', '8'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
  }

  // A Car Queuer PIN, from the event home.
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await page.goto(`${base}/pins`);
  await page.getByTestId('pin-roles').getByLabel('Car Queuer').check();
  await page.getByRole('button', { name: 'Make 1 PIN' }).click();
  const pin = await page
    .getByTestId('pin-cards')
    .locator('[data-role="car_queuer"]')
    .getByTestId('pin')
    .textContent();

  const volunteer = await browser.newContext({ ...testInfo.project.use });
  const q = await volunteer.newPage();
  await q.goto(`${base}/login#role=car_queuer&pin=${pin}`);
  await expect(q.getByRole('heading', { name: 'Car Queuer', level: 1 })).toBeVisible();
  await expect(q).toHaveURL(`${base}/queue`);
  const queue = q.getByTestId('queue');
  const pad = q.getByTestId('pad');
  const toasts = q.getByTestId('toasts');

  // 7 is the only car starting with 7: queued at once, and Undo takes it back out.
  await pad.getByRole('button', { name: '7', exact: true }).click();
  await expect(queue.locator('[data-car="7"]')).toBeVisible();
  await toasts.getByRole('button', { name: 'Undo' }).click();
  await expect(queue.locator('[data-car="7"]')).toHaveCount(0);
  await pad.getByRole('button', { name: '7', exact: true }).click();
  await expect(queue.locator('[data-car="7"]')).toBeVisible();

  // 5 also starts 51, so both are shown; tap 51.
  await pad.getByRole('button', { name: '5', exact: true }).click();
  const matches = q.getByTestId('matches');
  await expect(matches.getByRole('button')).toHaveCount(2);
  await matches.getByRole('button', { name: /Blake/ }).click();
  await expect(queue.locator('li.row')).toHaveCount(2);
  await expect(matches.getByRole('button')).toHaveCount(0);

  // Name search on the letter pad.
  await pad.getByRole('button', { name: 'abc' }).click();
  await pad.getByRole('button', { name: 'D', exact: true }).click();
  await pad.getByRole('button', { name: 'A', exact: true }).click();
  await matches.getByRole('button', { name: /Dana/ }).click();
  await expect(queue.locator('li.row')).toHaveCount(3);

  // Hardware keyboard: move the insertion point to the start line, type 5, Enter.
  await q.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 3; i++) await q.keyboard.press('ArrowUp');
  await expect(q.getByTestId('insert-at')).toContainText('Start line');
  await q.keyboard.press('5');
  await q.keyboard.press('Enter');
  await expect(queue.locator('li.row').first()).toHaveAttribute('data-car', '5');
  // The next car typed goes right behind it.
  await expect(q.getByTestId('insert-at')).toContainText('After #5');

  // Fix the order and take a car out (with a confirmation).
  await queue.getByRole('button', { name: 'Move #5 down' }).click();
  await expect(queue.locator('li.row').first()).toHaveAttribute('data-car', '7');
  await queue.getByRole('button', { name: 'Take #8 out of the queue' }).click();
  await q.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(queue.locator('[data-car="8"]')).toHaveCount(0);
  await expect(queue.locator('li.row')).toHaveCount(3);

  // An unknown car can be queued and fixed later.
  await q.getByRole('button', { name: 'Unknown car' }).click();
  await expect(queue.locator('li.row')).toHaveCount(4);

  // Nothing on course yet, so the first car is next.
  await expect(queue.locator('li.row').first()).toContainText('Next');
  await expect(q.getByTestId('cq-on-course')).toContainText('0 on course');

  // Drag the second car by its grip to the front (a finger on a phone works the same). Not the
  // last one: the "queued" toast can sit over the bottom of the list.
  const lastRow = queue.locator('li.row').nth(1);
  const lastCar = await lastRow.getAttribute('data-car');
  const grip = lastRow.getByRole('img', { name: /^Drag #.* to reorder$/ });
  const from = await grip.boundingBox();
  const to = await queue.locator('li.row').first().boundingBox();
  if (!from || !to) throw new Error('no boxes');
  await q.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await q.mouse.down();
  await q.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 8 });
  await q.mouse.up();
  await expect(queue.locator('li.row').first()).toHaveAttribute('data-car', lastCar ?? '');

  // From half a laptop up the console fits the window; only its panels scroll.
  if (!phone) {
    for (const size of [
      { width: 720, height: 900 },
      { width: 1024, height: 768 },
      { width: 820, height: 1180 },
    ]) {
      await q.setViewportSize(size);
      const overflow = await q.evaluate(() => ({
        down: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        across: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(overflow, `${size.width}×${size.height}`).toEqual({ down: 0, across: 0 });
    }
    // The larger type of the Sunlight and High contrast themes still fits at 640 px, with no
    // queue row wider than its panel.
    for (const theme of ['sun', 'contrast']) {
      await q.evaluate((t) => localStorage.setItem('axt-theme', t), theme);
      await q.setViewportSize({ width: 640, height: 900 });
      await q.reload();
      await expect(q.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(queue.locator('li.row').first()).toBeVisible();
      const wide = await q.evaluate(() => ({
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        rows: [...document.querySelectorAll('[data-testid="queue"] li.row')].filter(
          (row) => row.scrollWidth > row.clientWidth + 1,
        ).length,
      }));
      expect(wide, theme).toEqual({ page: 0, rows: 0 });
    }
    await q.evaluate(() => localStorage.removeItem('axt-theme'));
  }

  // The PIN opens only what its role may do.
  await q.goto(`${base}/check-in`);
  await expect(q.getByRole('heading', { name: 'Not allowed' })).toBeVisible();

  await volunteer.close();
  expect(outsideRequests).toEqual([]);
});
