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

/** Fail on a horizontal scrollbar. @param {import('@playwright/test').Page} page */
async function expectNoSidewaysScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const cls = (/** @type {string} */ name, /** @type {number} */ paxIndexE4) => ({
  name,
  paxClass: '',
  paxIndexE4,
  category: '',
  description: '',
});

test('register drivers, edit them inline, and see changes live on a second screen', async ({
  page,
  outsideRequests,
}, testInfo) => {
  // A whole registration desk session on two screens: longer than the 30 s default.
  test.setTimeout(60_000);
  // Both device projects share one install, so each uses its own season, event and member.
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2045 : 2044;
  const last = phone ? 'Regphone' : 'Regdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  expect(
    (
      await api.put(`/api/v1/seasons/${season.id}/classes`, {
        data: { classes: [cls('SS', 8570), cls('STR', 8300)] },
      })
    ).status(),
  ).toBe(200);
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Reg ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  const member = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/members`, {
        data: {
          firstName: 'Mia',
          lastName: last,
          dedicatedNumber: '41',
          dedicatedClass: 'STR',
          cars: [{ year: 2020, make: 'Mazda', model: 'MX-5', color: 'Blue', description: '' }],
        },
      })
    ).json()
  ).member;

  const url = `/c/${CLUB.shortName}/events/${event.id}/registration`;
  // A second screen at the registration table (same login).
  const other = await page.context().newPage();
  await other.goto(url);
  await expect(other.getByText('No drivers yet')).toBeVisible();

  // The event home links here.
  await page.goto(`/c/${CLUB.shortName}/events/${event.id}`);
  await page.getByRole('link', { name: 'Registration', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Registration', level: 1 })).toBeVisible();

  // Register a member found by name: number, class and car come from the record.
  await page.getByLabel('Find a member to register').fill(last);
  const results = page.getByTestId('member-results');
  await results.getByRole('button', { name: 'Register' }).click();
  const dialog = page.getByRole('dialog', { name: `Register Mia ${last}` });
  await expect(dialog.getByLabel('Car number')).toHaveValue('41');
  await expect(dialog.getByLabel('Class', { exact: true })).toHaveValue('STR');
  await expect(dialog.getByLabel('Make')).toHaveValue('Mazda');
  await dialog.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Registered Mia ${last}, car 41`);
  // The search clears for the next driver; searching again shows the member as registered.
  await expect(page.getByLabel('Find a member to register')).toHaveValue('');
  await page.getByLabel('Find a member to register').fill(last);
  await expect(results).toContainText('Registered, car 41');
  await expect(other.locator('tr[data-car="41"]')).toContainText(`${last}, Mia`);

  // A new driver whose number is taken: the form says so, and the server refuses it.
  await page.getByRole('button', { name: 'New driver' }).click();
  const newDialog = page.getByRole('dialog', { name: 'New driver' });
  await newDialog.getByLabel('First name').fill('Noah');
  await newDialog.getByLabel('Last name').fill(last);
  await newDialog.getByLabel('Car number').fill('41');
  await newDialog.getByLabel('Class', { exact: true }).selectOption('SS');
  await expect(newDialog.getByText(`Already used by Mia ${last} (STR)`)).toBeVisible();
  await newDialog.getByLabel('Rookie').check();
  await newDialog.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(newDialog.getByRole('alert')).toContainText('Car 41 is already registered');
  await newDialog.getByLabel('Car number').fill('7');
  await newDialog.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByTestId('toasts')).toContainText(`Registered Noah ${last}, car 7`);
  await expect(page.locator('tr[data-car="7"]')).toContainText('Rookie');
  await expect(other.locator('tr[data-car="7"]')).toBeVisible();
  await expectNoSidewaysScroll(page);

  // Inline edits reach the other screen.
  await page.getByLabel('Paid, car 7').check();
  await expect(other.getByLabel('Paid, car 7')).toBeChecked();
  await page.getByLabel('Run group for car 41').selectOption({ label: 'Green' });
  await expect(other.getByLabel('Run group for car 41')).toHaveValue(/\d+/);
  await page.getByLabel('Class for car 7').selectOption('STR');
  await expect(other.getByLabel('Class for car 7')).toHaveValue('STR');

  // Filters
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: /Unpaid/ }).click();
  await expect(show.getByRole('button', { name: /Unpaid/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('tr[data-car="7"]')).toHaveCount(0);
  await expect(page.locator('tr[data-car="41"]')).toBeVisible();
  await show.getByRole('button', { name: /^Paid/ }).click();
  await expect(page.locator('tr[data-car="41"]')).toHaveCount(0);
  await expect(page.locator('tr[data-car="7"]')).toBeVisible();
  await show.getByRole('button', { name: /^Not teched/ }).click();
  await expect(page.locator('tr[data-car]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(show.getByRole('button', { name: /All/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);

  // Sort: car number first (7, 41), then by name (Mia before Noah).
  const cars = page.locator('tr[data-car]');
  await expect(cars).toHaveCount(2);
  await expect(cars.first()).toHaveAttribute('data-car', '7');
  await page.getByLabel('Sort').selectOption('name');
  await expect(cars.first()).toHaveAttribute('data-car', '41');
  await page.getByLabel('Sort').selectOption('car');

  // Edit through the dialog, then remove.
  await page.getByRole('button', { name: 'Edit car 7' }).click();
  const edit = page.getByRole('dialog', { name: `Edit Noah ${last}` });
  await edit.getByLabel('Worker role').fill('Corner 3');
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(other.locator('tr[data-car="7"]')).toContainText('Corner 3');
  await page.getByRole('button', { name: 'Remove car 7' }).click();
  await page
    .getByRole('dialog', { name: 'Remove this entry?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(other.locator('tr[data-car="7"]')).toHaveCount(0);
  await other.close();

  // The member's page lists the event they entered (parity CA-12).
  await page.goto(`/c/${CLUB.shortName}/admin/members/${member.id}`);
  const history = page.getByTestId('member-history');
  await expect(history).toContainText(`Reg ${last}`);
  await expect(history).toContainText('STR #41');
  await expect(history).toContainText('No runs');
  await page.goto(url);

  // On a portrait tablet every column fits without scrolling sideways, in the larger-type theme
  // too; on a laptop the register panel sits beside the entries, and the page fits the window.
  if (!phone) {
    const scroller = page.getByTestId('entries').locator('xpath=..');
    const overflow = () => scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
    await page.setViewportSize({ width: 768, height: 1024 });
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.evaluate(() => localStorage.setItem('axt-theme', 'sun'));
    await page.reload();
    await expect(page.getByTestId('entries')).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.evaluate(() => localStorage.removeItem('axt-theme'));
    await page.reload();
    await page.setViewportSize({ width: 1280, height: 800 });
    const find = await page.getByRole('region', { name: 'Register a driver' }).boundingBox();
    const list = await page.getByTestId('entries').boundingBox();
    expect(find && list && find.x + find.width <= list.x).toBe(true);
    await expect(page.getByTestId('group-counts')).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
      ),
    ).toBeLessThanOrEqual(0);
  }

  // Clean up: entries go with the event, then both members (the new driver became one).
  expect(
    (
      await api.delete(`/api/v1/events/${event.id}?confirm=${encodeURIComponent(event.name)}`, {
        data: {},
      })
    ).status(),
  ).toBe(204);
  expect((await api.delete(`/api/v1/seasons/${season.id}`, { data: {} })).status()).toBe(204);
  const found = await (await api.get(`/api/v1/clubs/${clubId}/members?q=${last}`)).json();
  expect(found.items.map((/** @type {any} */ m) => m.firstName).sort()).toEqual(['Mia', 'Noah']);
  for (const m of found.items) {
    expect((await api.delete(`/api/v1/members/${m.id}`, { data: {} })).status()).toBe(204);
  }
  expect(found.items.some((/** @type {any} */ m) => m.id === member.id)).toBe(true);
  expect(outsideRequests).toEqual([]);
});

test('import registrations from a CSV with a preview first', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2047 : 2046;
  const last = phone ? 'Impphone' : 'Impdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: { classes: [cls('SS', 8570), cls('STR', 8300)] },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Import ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;

  await page.goto(`/c/${CLUB.shortName}/events/${event.id}/registration`);
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Import registrations' })).toBeVisible();
  const csv = [
    // "Given name" isn't a header the importer knows, so the first name has to be chosen.
    'Given name,Last Name,No.,Class,Paid,Car Model',
    `Avery,${last},12,ss,yes,2019 Testmake Roadster`,
    `Blake,${last},12,STR,no,`,
    `Casey,${last},30,ZZ,yes,`,
  ].join('\n');
  await page.getByLabel('Registration file').setInputFiles({
    name: 'registrations.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(page.getByLabel('Import No. as')).toHaveValue('carNumber');
  await expect(page.getByRole('alert')).toContainText('Choose the first name');
  await expect(page.getByRole('button', { name: /^Register/ })).toBeDisabled();
  await page.getByLabel('Import Given name as').selectOption('firstName');
  await expect(page.getByTestId('import-counts')).toHaveText(
    '1 to register (1 not yet members), 2 skipped',
  );
  const rows = page.getByTestId('import-rows');
  await expect(rows).toContainText('Skip: Car 12 is also on line 2');
  await expect(rows).toContainText('Skip: ZZ is not a class');
  await expectNoSidewaysScroll(page);

  await page.getByRole('button', { name: 'Register 1 driver' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/events/${event.id}/registration`);
  await expect(page.getByTestId('toasts')).toContainText('Registered 1 driver, skipped 2');
  await expect(
    page
      .getByText(`${last}, Avery`)
      .or(page.getByText(`Avery ${last}`))
      .first(),
  ).toBeVisible();
  expect(outsideRequests).toEqual([]);
});

test('run groups by class: balance the groups and move registered drivers', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2049 : 2048;
  const last = phone ? 'Rgphone' : 'Rgdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  const api = page.request;
  const clubs = await (await api.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  const season = (
    await (await api.post(`/api/v1/clubs/${clubId}/seasons`, { data: { year } })).json()
  ).season;
  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: { classes: [cls('SS', 8570), cls('STR', 8300)] },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Groups ${last}`, date: `${year}-06-01` },
      })
    ).json()
  ).event;
  for (const [first, number, className] of [
    ['Avery', '1', 'SS'],
    ['Blake', '2', 'SS'],
    ['Casey', '3', 'STR'],
  ]) {
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className },
    });
  }

  await page.goto(`/c/${CLUB.shortName}/events/${event.id}/registration`);
  await page.getByRole('link', { name: 'Run groups by class' }).click();
  await expect(page.getByRole('heading', { name: 'Run groups by class', level: 1 })).toBeVisible();
  const totals = page.getByTestId('group-totals');
  await expect(totals.locator('[data-group="No run group"]')).toContainText('3');

  await page.getByLabel('Run group for SS', { exact: true }).selectOption({ label: 'Blue' });
  await page.getByLabel('Run group for STR', { exact: true }).selectOption({ label: 'Red' });
  // The arrows show the counts after moving.
  await expect(totals.locator('[data-group="Blue"]')).toContainText('→ 2');
  await expect(totals.locator('[data-group="Red"]')).toContainText('→ 1');
  await expectNoSidewaysScroll(page);

  await page.getByRole('button', { name: 'Save and move drivers' }).click();
  await page.getByRole('button', { name: 'Move 3' }).click();
  await expect(page.getByTestId('toasts')).toContainText('3 drivers moved');
  // Counts follow the live registration stream.
  await expect(totals.locator('[data-group="Blue"]')).toContainText('2');
  await expect(totals.locator('[data-group="Blue"]')).not.toContainText('→');
  await expect(totals.locator('[data-group="No run group"]')).toContainText('0');

  // A new registration goes to its class's group.
  const created = await (
    await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: 'Drew', lastName: last, carNumber: '4', className: 'STR' },
    })
  ).json();
  const red = event.runGroups.find((/** @type {any} */ g) => g.name === 'Red');
  expect(created.participant.runGroupId).toBe(red.id);
  await expect(totals.locator('[data-group="Red"]')).toContainText('2');
  expect(outsideRequests).toEqual([]);
});
