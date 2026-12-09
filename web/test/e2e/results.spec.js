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

test('live results: class, PAX and overall tabs, live updates, runs, search and stars', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2069 : 2068;
  const last = phone ? 'Lrphone' : 'Lrdesk';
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
        { name: 'STR', paxClass: '', paxIndexE4: 9000, category: '', description: '' },
      ],
    },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Results ${last}`, date: tomorrow(), sessions: 1 },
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
  /** Queue a car and give it a time. @param {string} carNumber @param {number} rawMs */
  async function run(carNumber, rawMs) {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
    await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
  }
  await run('11', 50000); // SS: PAX 40.000
  await run('33', 46000); // STR: PAX 41.400

  // A driver's phone: no login.
  const phoneContext = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(phoneContext, outsideRequests);
  const lr = await phoneContext.newPage();
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  await lr.goto(`${base}/results`);
  await expect(lr.getByRole('heading', { name: 'Results', level: 1 })).toBeVisible();
  await expect(lr.getByTestId('ttod')).toContainText('46.000');

  // Class tab (default): one list per class, places within the class.
  const ss = lr.getByRole('list', { name: 'SS results' });
  await expect(ss.locator('li[data-car]')).toHaveCount(2);
  await expect(ss.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  await expect(lr.getByRole('list', { name: 'STR results' })).toContainText('46.000');

  // Results first on a phone: the top times are one swipeable strip, so the first result shows on
  // the first screen. On a laptop the top times sit in a column beside the results, and each row
  // shows every run.
  const firstRow = ss.locator('li[data-car]').first();
  if (phone) {
    const box = await firstRow.boundingBox();
    const height = lr.viewportSize()?.height ?? 0;
    expect(box && box.y + box.height <= height).toBe(true);
  } else {
    await lr.setViewportSize({ width: 1280, height: 800 });
    const side = await lr.getByTestId('ttod').boundingBox();
    const list = await ss.boundingBox();
    expect(side && list && list.x + list.width <= side.x).toBe(true);
    await expect(firstRow.locator('.runs-inline')).toBeVisible();
  }

  // PAX and overall order differ.
  await lr.getByRole('tab', { name: 'PAX' }).click();
  await expect(lr).toHaveURL(/tab=pax/);
  const pax = lr.getByRole('list', { name: 'PAX results' });
  await expect(pax.locator('li[data-car]').first()).toHaveAttribute('data-car', '11');
  await expect(pax).toContainText('40.000');
  await lr.getByRole('tab', { name: 'Overall' }).click();
  const overall = lr.getByRole('list', { name: 'Overall results' });
  await expect(overall.locator('li[data-car]').first()).toHaveAttribute('data-car', '33');

  // A new time arrives without a reload: Blake goes first overall.
  await run('22', 45500);
  await expect(overall.locator('li[data-car]').first()).toHaveAttribute('data-car', '22');
  await expect(lr.getByTestId('updated')).toContainText('Updated');

  // A second, slower run with cones: the row opens to show both, the best marked.
  await run('22', 47000);
  await api.put(`/api/v1/runs/${(await latestRun(api, event.id)).id}/cones`, {
    data: { delta: 1 },
  });
  await overall.getByRole('button', { name: /^#22 Blake/ }).click();
  const blakeRuns = overall.getByRole('list', { name: `Runs of #22 Blake ${last}` });
  await expect(blakeRuns).toContainText('45.500 (best)');
  await expect(blakeRuns).toContainText('47.000+1');
  await expect(blakeRuns.getByRole('link', { name: /45\.500/ })).toHaveAttribute(
    'href',
    new RegExp(`/events/${event.id}/runs/\\d+$`),
  );

  // Search narrows the list.
  await lr.getByTestId('results-search').fill('casey');
  await expect(overall.locator('li[data-car]')).toHaveCount(1);
  await lr.getByTestId('results-search').fill('');

  // A star stays on this phone after a reload and shows the driver at the top.
  await overall.getByRole('button', { name: `Star #33 Casey ${last}` }).click();
  await lr.reload();
  await expect(lr.getByTestId('starred')).toContainText('Casey');
  await expect(lr.getByRole('tab', { name: 'Overall' })).toHaveAttribute('aria-selected', 'true');

  // Registration changes reach the page live: a new driver, then a new run group for them.
  const added = await api.post(`/api/v1/events/${event.id}/participants`, {
    data: { firstName: 'Drew', lastName: last, carNumber: '44', className: 'SS' },
  });
  const drew = (await added.json()).participant;
  await expect(overall.locator('li[data-car="44"]')).toContainText('Drew');
  const groups = (await (await api.get(`/api/v1/events/${event.id}`)).json()).event.runGroups;
  const saved = await api.put(`/api/v1/events/${event.id}/run-groups`, {
    data: {
      runGroups: [
        ...groups.map((/** @type {any} */ g) => ({ id: g.id, name: g.name, color: g.color })),
        { name: 'Lime', color: '#33cc33' },
      ],
    },
  });
  const lime = (await saved.json()).items.find((/** @type {any} */ g) => g.name === 'Lime');
  await api.patch(`/api/v1/participants/${drew.id}`, { data: { runGroupId: lime.id } });
  await lr.getByRole('tab', { name: 'Run group' }).click();
  await expect(lr.getByRole('list', { name: 'Lime results' })).toContainText('Drew');

  // The event page links here.
  await page.goto(base);
  await expect(page.getByRole('link', { name: 'Live results' })).toHaveAttribute(
    'href',
    `${base}/results`,
  );

  // On the server's own screen it offers a QR code with the network address for phones (P8.4).
  await page.route('**/api/v1/lan', (route) =>
    route.fulfill({
      json: { urls: ['http://192.168.4.20:5181'], mdnsUrl: 'http://axtime.local:5181' },
    }),
  );
  await page.reload();
  const qr = page.getByRole('region', { name: 'Open this event on a phone' });
  await expect(qr).toContainText(`http://192.168.4.20:5181${base}`);
  await expect(qr).toContainText(`http://axtime.local:5181${base}`);
  await expect(qr.locator('svg')).toBeVisible();

  await phoneContext.close();
  expect(outsideRequests).toEqual([]);
});

/**
 * The newest finished run of an event.
 * @param {import('@playwright/test').APIRequestContext} api
 * @param {number} eventId
 */
async function latestRun(api, eventId) {
  const list = await (await api.get(`/api/v1/events/${eventId}/runs?status=F`)).json();
  return list.items.reduce((/** @type {any} */ a, /** @type {any} */ b) =>
    b.runNumber > a.runNumber ? b : a,
  );
}
