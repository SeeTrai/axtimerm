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

test('run pages: public run list and detail, raw times, audit log and run report', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2065 : 2064;
  const last = phone ? 'Rpphone' : 'Rpdesk';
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
        { name: 'SS', paxClass: '', paxIndexE4: 8570, category: '', description: '' },
        { name: 'STR', paxClass: '', paxIndexE4: 8300, category: '', description: '' },
      ],
    },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Runs ${last}`, date: `${year}-05-01` },
      })
    ).json()
  ).event;
  for (const [first, number, className] of [
    ['Avery', '11', 'SS'],
    ['Blake', '22', 'STR'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className },
    });
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber: number } });
  }
  await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs: 45123 } });
  const [run1] = (await (await api.get(`/api/v1/events/${event.id}/runs?status=F`)).json()).items;
  await api.put(`/api/v1/runs/${run1.id}/cones`, { data: { station: 4, cones: 1 } });

  // Anyone can see the runs, live.
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  const visitorContext = await browser.newContext({ ...testInfo.project.use });
  const visitor = await visitorContext.newPage();
  await visitor.goto(base);
  await visitor.getByRole('link', { name: 'All runs' }).click();
  await expect(visitor.getByRole('heading', { name: 'Runs', level: 1 })).toBeVisible();
  const list = visitor.getByTestId('run-list');
  await expect(list.locator('[data-run="1"]')).toContainText('45.123');
  await expect(list.locator('[data-run="1"]')).toContainText('+1');
  // The table never scrolls sideways (that would stop its header row staying in view), even on a
  // phone: there the raw time is left out and the result sits under the total.
  expect(
    await list.evaluate((t) => t.scrollWidth - (t.parentElement?.clientWidth ?? 0)),
  ).toBeLessThanOrEqual(0);
  await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs: 50000 } });
  await expect(list.locator('[data-run="2"]')).toContainText('#22 Blake');
  await visitor.getByLabel('Driver, car number or class').fill('avery');
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await visitor.getByLabel('Driver, car number or class').fill('');
  await visitor.getByLabel('Class', { exact: true }).selectOption('STR');
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await expect(list.locator('tbody tr')).toContainText('#22');
  await visitor.getByLabel('Class', { exact: true }).selectOption('');

  // The run's own page, live too.
  await list.locator('[data-run="1"]').getByRole('link', { name: '1' }).click();
  const detail = visitor.getByTestId('run-detail');
  await expect(detail).toContainText('#11 Avery');
  await expect(detail).toContainText('#4: 1');
  await expect(detail).toContainText('47.123');
  await api.patch(`/api/v1/runs/${run1.id}`, { data: { penalty: 'dnf' } });
  await expect(detail).toContainText('DNF');
  await visitorContext.close();

  // A finish with nothing queued shows as unused in the raw times.
  await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs: 61000 } });
  await page.goto(base);
  await page.getByRole('link', { name: 'Raw times' }).click();
  const raw = page.getByTestId('raw-times');
  await expect(raw).toContainText('1:01.000');
  await expect(raw).toContainText('No run');
  await expect(raw.getByRole('link', { name: 'Run 1' })).toBeVisible();
  await expect(page.getByTestId('unused-count')).toContainText('1 finish time has no run');
  // Each finish shows its car and driver; search by car, driver, time or run, and sort.
  await expect(raw.locator('tr[data-kind="finish"]').filter({ hasText: 'Run 1' })).toContainText(
    '#11',
  );
  await page.getByLabel('Car, driver, time or run').fill('blake');
  await expect(raw.locator('tbody tr')).toHaveCount(1);
  await expect(raw.locator('tbody tr')).toContainText('50.000');
  await page.getByLabel('Car, driver, time or run').fill('45.1');
  await expect(raw.locator('tbody tr')).toHaveCount(1);
  await page.getByLabel('Car, driver, time or run').fill('');
  await page.getByTestId('unused-count').getByRole('button', { name: 'Show it' }).click();
  await expect(raw.locator('tbody tr')).toHaveCount(1);
  await expect(raw.locator('tbody tr')).toContainText('No run');
  await page.getByRole('button', { name: /^All/ }).click();
  await raw.getByRole('button', { name: 'Time', exact: true }).click();
  await expect(raw.getByRole('columnheader', { name: 'Time', exact: true })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await expect(raw.locator('tbody tr').first()).toContainText('45.123');

  // The audit log, then the printable run report.
  await page.goto(base);
  await page.getByRole('link', { name: 'Audit' }).click();
  const log = page.getByTestId('audit-log');
  await expect(log).toContainText('Finish time');
  await expect(log).toContainText('Cone call');
  await page.getByRole('button', { name: 'Printable run report' }).click();
  const report = page.getByTestId('run-report');
  await expect(report.locator('tbody tr')).toHaveCount(2);
  await expect(report.locator('tbody tr').first()).toContainText('DNF');

  expect(outsideRequests).toEqual([]);
});
