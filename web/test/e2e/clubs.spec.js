// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

test.describe.configure({ mode: 'serial' });

/** @param {import('@playwright/test').Page} page */
async function logInAsAdmin(page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

test('club settings save the cone penalty and number rule', async ({ page, outsideRequests }) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}`);
  await page.getByRole('link', { name: /Club settings/ }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/settings`);

  const penalty = page.getByLabel('Default cone penalty (seconds)');
  await expect(penalty).toHaveValue('2');
  await penalty.fill('abc');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Enter a number of seconds')).toBeVisible();

  await penalty.fill('1.5');
  await page.getByLabel(/unique within a class/).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('toasts')).toContainText('Club settings saved');

  await page.reload();
  await expect(penalty).toHaveValue('1.5');
  await expect(page.getByLabel(/unique within a class/)).toBeChecked();

  // Worker stations (P3.7): the standard list until the club writes its own.
  const stations = page.getByLabel('Stations');
  await expect(stations).toHaveValue(/^Gate Keeper\n/);
  await stations.fill('Starter\nCourse #1\nstarter\n\nSnack bar');
  await page.getByRole('button', { name: 'Save stations' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Worker stations saved');
  await expect(stations).toHaveValue('Starter\nCourse #1\nSnack bar');
  await stations.fill('');
  await page.getByRole('button', { name: 'Save stations' }).click();
  await expect(stations).toHaveValue(/^Gate Keeper\n/);
  expect(outsideRequests).toEqual([]);
});

test('MotorsportReg is off until turned on, and off again forgets the login', async ({
  page,
  outsideRequests,
}) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  const card = page.getByTestId('msr');
  await expect(card).toContainText('Off.');
  await card.getByRole('button', { name: 'Turn on' }).click();
  await card.getByLabel('Username (email)').fill('e2e-admin@example.test');
  await card.getByLabel('Password').fill('an e2e msr password');
  await card.getByLabel('Organization id').fill('bad id');
  await card.getByRole('button', { name: 'Save and check' }).click();
  await expect(card).toContainText('The organization id is letters, digits and dashes');
  await card.getByLabel('Organization id').fill('ORG00000-0000-0000-0000000000000001');
  await card.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByTestId('toasts')).toContainText('MotorsportReg login saved');
  await expect(card).toContainText('e2e-admin@example.test');
  // The test server sends to a closed local port, so the check says it can't be reached.
  await expect(page.getByTestId('msr-result')).toContainText('could not be reached');
  // The registration import offers MotorsportReg now (P11.2); offline it says so.
  const clubs = await (await page.request.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  // A year no other spec uses.
  const season = await page.request.post(`/api/v1/clubs/${clubId}/seasons`, {
    data: { year: 2097 },
  });
  expect(season.ok()).toBe(true);
  const created = await page.request.post(`/api/v1/clubs/${clubId}/events`, {
    data: { seasonId: (await season.json()).season.id, name: 'MSR Event', date: '2097-05-01' },
  });
  const importPath = `/c/${CLUB.shortName}/events/${(await created.json()).event.id}/registration/import`;
  await page.goto(importPath);
  const picker = page.getByTestId('msr-import');
  await picker.getByRole('button', { name: 'Load MotorsportReg events' }).click();
  await expect(picker.getByRole('alert')).toContainText('could not be reached');
  await expect(page.getByLabel('Registration file')).toBeVisible();
  // So does the member import (P11.3).
  await page.goto(`/c/${CLUB.shortName}/admin/members/import`);
  const members = page.getByTestId('msr-members');
  await members.getByRole('button', { name: 'Get MotorsportReg members' }).click();
  await expect(page.getByRole('alert')).toContainText('could not be reached');
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);

  // The password is never sent back, and can be kept when the login changes.
  await card.getByRole('button', { name: 'Change login' }).click();
  await expect(card.getByLabel('Password')).toHaveValue('');
  await expect(card).toContainText('Leave empty to keep the saved one.');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await card.getByRole('button', { name: 'Turn off' }).click();
  await expect(card).toContainText('Off.');
  await page.reload();
  await expect(card).toContainText('Off.');
  // Turned off, the registration import shows no trace of it.
  await page.goto(importPath);
  await expect(page.getByLabel('Registration file')).toBeVisible();
  await expect(page.getByTestId('msr-import')).toHaveCount(0);
  await page.goto(`/c/${CLUB.shortName}/admin/members/import`);
  await expect(page.getByLabel('Spreadsheet file')).toBeVisible();
  await expect(page.getByTestId('msr-members')).toHaveCount(0);
  expect(outsideRequests).toEqual([]);
});

test('while MotorsportReg is paused the card is greyed out with a note', async ({
  page,
  outsideRequests,
}) => {
  // The e2e server has MSR turned on; answer the status read as a default install would.
  for (const status of [
    '**/api/v1/clubs/*/msr',
    '**/api/v1/clubs/*/msr/available',
    '**/api/v1/events/*/msr',
  ]) {
    await page.route(status, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), enabled: false } });
    });
  }
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  const card = page.getByTestId('msr');
  await expect(card.getByTestId('msr-paused')).toContainText(
    "pending verification against MotorsportReg's current API",
  );
  await expect(card.getByRole('button', { name: 'Turn on' })).toBeDisabled();
  // The registration import shows its MotorsportReg card greyed out too; the file import works.
  const clubs = await (await page.request.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  // A year no other spec uses.
  const season = await page.request.post(`/api/v1/clubs/${clubId}/seasons`, {
    data: { year: 2096 },
  });
  expect(season.ok()).toBe(true);
  const created = await page.request.post(`/api/v1/clubs/${clubId}/events`, {
    data: { seasonId: (await season.json()).season.id, name: 'Paused MSR', date: '2096-05-01' },
  });
  await page.goto(
    `/c/${CLUB.shortName}/events/${(await created.json()).event.id}/registration/import`,
  );
  const picker = page.getByTestId('msr-import');
  await expect(picker.getByTestId('msr-paused')).toContainText('pending verification');
  await expect(picker.getByRole('button', { name: 'Load MotorsportReg events' })).toBeDisabled();
  await expect(page.getByLabel('Registration file')).toBeVisible();
  // And so does the member import.
  await page.goto(`/c/${CLUB.shortName}/admin/members/import`);
  const members = page.getByTestId('msr-members');
  await expect(members.getByTestId('msr-paused')).toContainText('pending verification');
  await expect(members.getByRole('button', { name: 'Get MotorsportReg members' })).toBeDisabled();
  expect(outsideRequests).toEqual([]);
});

test('a club key for live results, and an event published while offline', async ({
  page,
  outsideRequests,
}) => {
  await logInAsAdmin(page);
  // The club home offers to put the results online until told not to.
  await page.goto(`/c/${CLUB.shortName}`);
  const banner = page.getByTestId('live-banner');
  await expect(banner).toContainText('Put your results online');
  await banner.getByRole('button', { name: 'Don’t ask again' }).click();
  await expect(banner).toHaveCount(0);

  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  const card = page.getByTestId('live-connect');
  // The test server sends to a closed local port: pairing can't start, so the connect code
  // is offered instead.
  await card.getByRole('button', { name: 'Connect to live.axti.me' }).click();
  await expect(card.getByRole('alert').first()).toContainText('connect code');
  await expect(card.getByTestId('live-offline')).toBeVisible();
  await card.getByLabel('Connect code').fill('x');
  await card.getByRole('button', { name: 'Use the code' }).click();
  await expect(card.getByTestId('live-code-form').getByRole('alert')).toContainText(
    '8 letters and digits',
  );
  await card.getByLabel('Connect code').fill('abcd-2345');
  await card.getByRole('button', { name: 'Use the code' }).click();
  await expect(card.getByTestId('live-link-status')).toContainText('can’t reach live.axti.me');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card.getByRole('button', { name: 'Connect to live.axti.me' })).toBeVisible();

  // Advanced: paste a key by hand.
  await card.getByText('Advanced: paste a club key').click();
  const keyForm = page.getByTestId('live-key');
  await keyForm.getByLabel('Club key').fill('short');
  await keyForm.getByRole('button', { name: 'Save key' }).click();
  await expect(keyForm.getByRole('alert')).toContainText('The club key is longer than that');
  await keyForm.getByLabel('Club key').fill('e2e-club-key-0123456789');
  await keyForm.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByTestId('live-connected')).toContainText('A club key is saved.');
  await expect(page.getByTestId('live-key-result')).toContainText('could not be reached');

  const clubs = await (await page.request.get('/api/v1/clubs')).json();
  const clubId = clubs.items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName).id;
  // A year no other spec uses (the checkin spec takes 2050 and 2051).
  const season = await page.request.post(`/api/v1/clubs/${clubId}/seasons`, {
    data: { year: 2098 },
  });
  expect(season.ok()).toBe(true);
  const seasonId = (await season.json()).season.id;
  const created = await page.request.post(`/api/v1/clubs/${clubId}/events`, {
    data: { seasonId, name: 'Live Sync Event', date: '2098-05-01' },
  });
  const eventId = (await created.json()).event.id;
  await page.goto(`/c/${CLUB.shortName}/events/${eventId}`);
  const live = page.getByTestId('live-sync');
  await expect(live).toContainText('Not on live.axti.me');
  await live.getByRole('button', { name: 'Publish to live.axti.me' }).click();
  await expect(page.getByTestId('live-sync-status')).toContainText(
    /waiting to send|whole event|Offline/,
  );
  await live.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByTestId('live-sync-status')).toContainText('Paused');

  await page.request.delete(`/api/v1/events/${eventId}`, { data: {} });
  await page.request.delete(`/api/v1/seasons/${seasonId}`, { data: {} });
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  await card.getByText('Advanced: paste a club key').click();
  await card.getByRole('button', { name: 'Remove the key' }).click();
  await expect(card.getByRole('button', { name: 'Connect to live.axti.me' })).toBeVisible();
  await page.request.put(`/api/v1/clubs/${clubId}/sync/prompt`, { data: { hidden: false } });
  expect(outsideRequests).toEqual([]);
});

test('the owner adds a second club; / then shows the club chooser', async ({ page }) => {
  await logInAsAdmin(page);
  // With one club, / goes straight to it, so the club home links to Add a club.
  await page.goto('/');
  await expect(page).toHaveURL(`/c/${CLUB.shortName}`);
  await page.getByRole('link', { name: 'Add another club' }).click();
  await expect(page).toHaveURL('/clubs/new');
  await page.getByLabel('Club name').fill('Second Test Club');
  await page.getByLabel('Short name').fill(CLUB.shortName);
  await page.getByRole('button', { name: 'Add club' }).click();
  await expect(page.getByText('Another club already uses this short name').first()).toBeVisible();

  await page.getByLabel('Short name').fill('second-club');
  await page.getByRole('button', { name: 'Add club' }).click();
  await expect(page).toHaveURL('/c/second-club');
  await expect(page.getByRole('heading', { name: 'Second Test Club', level: 1 })).toBeVisible();

  await page.goto('/');
  await expect(page).toHaveURL('/');
  const chooser = page.getByTestId('clubs'); // sorted by name
  await expect(chooser.getByRole('link')).toHaveText(['Second Test Club', CLUB.name]);
  await chooser.getByRole('link', { name: 'Second Test Club' }).click();
  await expect(page).toHaveURL('/c/second-club');
});

test('renaming a club’s short name moves its pages', async ({ page }) => {
  await logInAsAdmin(page);
  await page.goto('/c/second-club/admin/settings');
  await page.getByLabel('Short name').fill('second-renamed');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL('/c/second-renamed/admin/settings');
  await page.goto('/c/second-club');
  await expect(page.getByRole('heading', { name: 'No club here' })).toBeVisible();
});

test('club settings follow the address when the page is reused for another club', async ({
  page,
}) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/settings`);
  await expect(page.getByLabel('Club name')).toHaveValue(CLUB.name);
  // Same view, different club: the form must show the other club's settings.
  await page.evaluate(() => {
    const app = /** @type {any} */ (document.querySelector('#app'))?.__vue_app__;
    return app.config.globalProperties.$router.push('/c/second-renamed/admin/settings');
  });
  await expect(page.getByLabel('Club name')).toHaveValue('Second Test Club');
});
