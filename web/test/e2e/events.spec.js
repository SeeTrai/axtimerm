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

// A real 1×1 PNG, so the course map viewer can show it.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Fail on a horizontal scrollbar. @param {import('@playwright/test').Page} page */
async function expectNoSidewaysScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('create an event, run its day settings, set it up and delete it', async ({
  page,
  outsideRequests,
}, testInfo) => {
  // Both device projects share one install, so each uses its own season and event name.
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2043 : 2042;
  const name = phone ? 'Phone Test Event' : 'Desktop Test Event';
  await logInAsAdmin(page);

  // An event needs a season; make one through the API.
  await page.goto(`/c/${CLUB.shortName}`);
  const clubs = await (await page.request.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const created = await page.request.post(`/api/v1/clubs/${clubId}/seasons`, {
    data: { year },
  });
  expect(created.status()).toBe(201);
  const seasonId = (await created.json()).season.id;

  await page.getByRole('link', { name: 'New event' }).click();
  await expect(page.getByRole('heading', { name: 'New event', level: 1 })).toBeVisible();
  await page.getByLabel('Event name').fill(name);
  await page.getByLabel('Date').fill(`${year}-05-03`);
  await page.getByLabel('Season', { exact: true }).selectOption(String(seasonId));
  await page.getByLabel('Sessions (heats)').fill('2');
  await page.getByLabel('Cone penalty (seconds)').fill('abc');
  await page.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Enter 0 to 10 seconds, for example 2')).toBeVisible();
  await page.getByLabel('Cone penalty (seconds)').fill('2');
  await page.getByLabel('Run group 7 name').fill('Teal');
  await page.getByRole('button', { name: 'Create event' }).click();

  // Event home
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const home = page.url();
  await expect(page.getByTestId('event-counters')).toContainText('0 registered');
  await expect(page.getByTestId('now-running')).toHaveText(/Session 1 of 2/);
  // The screens come in three groups of tiles; on a laptop the phone code sits beside them.
  for (const title of ['Event roles', 'Results', 'Administration']) {
    await expect(page.getByRole('heading', { name: title, level: 2 })).toBeVisible();
  }
  if (!phone) {
    const tiles = await page.getByRole('heading', { name: 'Event roles', level: 2 }).boundingBox();
    const side = await page
      .getByRole('complementary', { name: 'More for this event' })
      .boundingBox();
    expect(tiles && side && tiles.x < side.x && side.y < tiles.y + tiles.height + 200).toBe(true);
  }
  await page.getByLabel('Session', { exact: true }).selectOption('2');
  await page.getByLabel('Run group on course').selectOption({ label: 'Blue' });
  await page.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByTestId('now-running')).toHaveText(/Session 2 of 2 · Blue/);
  await expectNoSidewaysScroll(page);

  // Go live; the other device's test may hold the live event, so accept the switch if asked.
  await page.getByRole('button', { name: 'Go live' }).click();
  const switchDialog = page.getByRole('dialog', { name: 'Switch the live event?' });
  await expect(page.getByText('Live', { exact: true }).or(switchDialog)).toBeVisible();
  if (await switchDialog.isVisible())
    await switchDialog.getByRole('button', { name: 'Go live' }).click();
  await expect(page.getByRole('button', { name: 'End live' })).toBeVisible();
  await page.getByRole('button', { name: 'End live' }).click();
  await expect(page.getByRole('button', { name: 'Go live' })).toBeVisible();

  // Setup: settings, run groups, course map.
  await page.getByRole('link', { name: 'Event setup' }).click();
  // One header line: the way back to the event, then the page's title.
  await expect(page.getByRole('heading', { name: 'Setup', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: `← ${name}` })).toBeVisible();
  await page.getByLabel('Location').fill('Test Lot');
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Event saved');
  await expect(page.getByLabel('Run group 7 name')).toHaveValue('Teal');
  await page.getByRole('button', { name: 'Add run group' }).click();
  await page.getByLabel('Run group 8 name').fill('Novice');
  // An unsaved settings draft survives saving another section.
  await page.getByLabel('Location').fill('Draft Lot');
  await page.getByRole('button', { name: 'Save run groups' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Run groups saved');
  await expect(page.getByLabel('Location')).toHaveValue('Draft Lot');
  await page.getByLabel('Upload course map').setInputFiles({
    name: 'map.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(page.getByTestId('toasts')).toContainText('Course map saved');
  await expect(page.getByRole('link', { name: 'Open the course map' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto(home);
  await expect(page.getByText('Test Lot')).toBeVisible();
  // The viewer shows the image and zooms it.
  await page.getByRole('link', { name: 'Course map' }).click();
  await expect(page.getByRole('heading', { name: 'Course map', level: 1 })).toBeVisible();
  const map = page.getByTestId('course-map').getByRole('img');
  await expect(map).toHaveJSProperty('complete', true);
  expect(
    await map.evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth),
  ).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByText('150%')).toBeVisible();
  await expect(map).toHaveAttribute('style', /width: 150%/);

  // The club home lists it.
  await page.goto(`/c/${CLUB.shortName}`);
  await expect(
    page.getByTestId('upcoming-events').getByRole('link', { name: new RegExp(name) }),
  ).toBeVisible();

  // Delete: the name must be typed.
  await page.goto(`${home}/setup`);
  await page.getByRole('button', { name: 'Delete event' }).click();
  const dialog = page.getByRole('dialog', { name: `Delete ${name}?` });
  await expect(dialog.getByRole('button', { name: 'Delete event' })).toBeDisabled();
  await dialog.getByLabel('Type the event’s name to confirm').fill(name);
  await dialog.getByRole('button', { name: 'Delete event' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await expect(page.getByTestId('toasts')).toContainText(`Deleted ${name}`);

  expect((await page.request.delete(`/api/v1/seasons/${seasonId}`, { data: {} })).status()).toBe(
    204,
  );
  expect(outsideRequests).toEqual([]);
});
