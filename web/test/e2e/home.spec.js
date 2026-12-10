// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

test('with one club, / goes straight to the club home page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await expect(page.getByRole('heading', { name: CLUB.name, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Events', level: 2, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Season standings', level: 2 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  // Visitors don't see the admin section.
  await expect(page.getByRole('heading', { name: 'Club admin' })).toHaveCount(0);
});

test('the about page shows server health with no outside requests', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'About this server', level: 1 })).toBeVisible();
  await expect(page.getByTestId('version')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(page.getByTestId('db')).toContainText(/Schema version \d+/);
  await expect(page.getByTestId('connection')).toHaveAttribute('data-status', 'connected');
  await expect(page.getByTestId('connection')).toHaveText('Connected');
  // AGPL: the source is offered to everyone who uses the server.
  await expect(page.getByTestId('source').getByRole('link')).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\/AXtime\/axtime-rm/,
  );
  expect(outsideRequests).toEqual([]);
});

test('unknown paths show the not-found page from the SPA fallback', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
});

test('the connection badge shows when the device goes offline and recovers', async ({
  page,
  context,
}) => {
  await page.goto('/about');
  const badge = page.getByTestId('connection');
  await expect(badge).toHaveAttribute('data-status', 'connected');
  await context.setOffline(true);
  await expect(badge).toHaveAttribute('data-status', 'offline');
  await context.setOffline(false);
  await expect(badge).toHaveAttribute('data-status', 'connected', { timeout: 10_000 });
});

test('the club home leads with an event and offers the screens each login may open', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const year = testInfo.project.name === 'phone' ? 2095 : 2094;
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.post(`/api/v1/clubs/${clubId}/events`, {
    data: { seasonId: season.id, name: `Launchpad ${year}`, date: `${year}-06-01` },
  });

  await page.goto(`/c/${CLUB.shortName}`);
  // Some event always leads (live, today's, the next or the last one), with its results.
  const featured = page.getByTestId('featured-event');
  await expect(featured).toContainText(/Live now|Today|Next event|Last event/);
  // ("Live results" while an event is live, which another spec may do at the same time.)
  await expect(featured.getByRole('link', { name: /results/i })).toBeVisible();
  // The club admin gets every race-day screen as well as the public ones.
  const screens = page.getByTestId('screens');
  await expect(screens.getByRole('heading', { name: 'Race-day screens' })).toBeVisible();
  for (const name of ['Time Keeper', 'Cone Counter', 'Registration', 'Results', 'Announcer']) {
    await expect(screens.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await expect(page.getByTestId('upcoming-events')).toContainText(`Launchpad ${year}`);

  // A visitor only gets the screens anyone may open.
  const visitorContext = await browser.newContext({ ...testInfo.project.use });
  const visitor = await visitorContext.newPage();
  await visitor.goto(`/c/${CLUB.shortName}`);
  const open = visitor.getByTestId('screens');
  await expect(open.getByRole('heading', { name: 'Follow the event' })).toBeVisible();
  await expect(open.getByRole('link', { name: /^Results/ })).toBeVisible();
  await expect(open.getByRole('link', { name: /^Time Keeper/ })).toHaveCount(0);
  // On a wide screen the right-hand column (standings, QR code) starts level with the lead event,
  // even with no leaders to show; it used to drop down beside the events list.
  if (testInfo.project.name === 'desktop') {
    await expect(visitor.getByTestId('standings-links')).toBeVisible();
    const top = async (/** @type {string} */ id) =>
      (await visitor.getByTestId(id).boundingBox())?.y ?? -1;
    expect(Math.abs((await top('home-rail')) - (await top('featured-event')))).toBeLessThan(2);
  } else {
    // In one column the standings follow the events in the page itself, so Tab and screen
    // readers meet them in the order they are shown.
    const after = await visitor.evaluate(() => {
      const events = document.querySelector('.events-panel');
      const links = document.querySelector('[data-testid="standings-links"]');
      return Boolean(events && links && events.compareDocumentPosition(links) & 4);
    });
    expect(after).toBe(true);
  }
  await visitorContext.close();
  expect(outsideRequests).toEqual([]);
});
