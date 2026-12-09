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

test('printable results for anyone; CSV and HTML exports for organizers', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2077 : 2076;
  const last = phone ? 'Prphone' : 'Prdesk';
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
        data: { seasonId: season.id, name: `Print ${last}`, date: tomorrow(), sessions: 1 },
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
  for (const [carNumber, rawMs] of /** @type {const} */ ([
    ['11', 46_000],
    ['22', 45_500],
    ['11', 45_000],
  ])) {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
    await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  }
  const path = `/c/${CLUB.shortName}/events/${event.id}/results/print`;

  // Anyone: the sheet, no exports.
  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const pub = await context.newPage();
  await pub.goto(path);
  await expect(pub.getByRole('heading', { name: `Print ${last}`, level: 1 })).toBeVisible();
  const ss = pub.locator('table[data-class="SS"] tbody tr');
  await expect(ss.first()).toContainText(`Avery ${last}`);
  await expect(ss.first().locator('.best')).toHaveText('45.000');
  await expect(ss.first()).toContainText('46.000');
  await expect(ss.nth(1)).toContainText('+0.500');
  await expect(pub.getByTestId('print-ttod')).toContainText('45.000');
  await expect(pub.getByTestId('print-overall')).toContainText(`Blake ${last}`);
  await expect(pub.getByTestId('exports')).toHaveCount(0);
  await context.close();

  // The organizer: export links that download.
  await page.goto(path);
  const exportsCard = page.getByTestId('exports');
  await expect(exportsCard).toBeVisible();
  const csvHref = await exportsCard
    .getByRole('link', { name: 'Results CSV (overall order)' })
    .getAttribute('href');
  const csv = await (await api.get(/** @type {string} */ (csvHref))).text();
  expect(csv).toContain(`Avery,${last},,11,,SS,45.000`);
  expect(csv).toContain('Run 1,Run 2');
  const htmlHref = await exportsCard
    .getByRole('link', { name: 'HTML results page' })
    .getAttribute('href');
  const html = await (await api.get(/** @type {string} */ (htmlHref))).text();
  expect(html).toContain(`<h1>Print ${last}</h1>`);
  expect(html).not.toMatch(/https?:\/\//);

  expect(outsideRequests).toEqual([]);
});
