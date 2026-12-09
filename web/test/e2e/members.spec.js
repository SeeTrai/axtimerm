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

/**
 * Add a member through the New member dialog and wait for their page.
 * @param {import('@playwright/test').Page} page
 * @param {{ first: string, last: string, email?: string, phone?: string }} who
 */
async function addMember(page, { first, last, email, phone }) {
  await page.getByRole('button', { name: 'New member' }).click();
  const dialog = page.getByRole('dialog', { name: 'New member' });
  await dialog.getByLabel('First name').fill(first);
  await dialog.getByLabel('Last name').fill(last);
  if (email) await dialog.getByLabel('Email').fill(email);
  if (phone) {
    await dialog.getByRole('button', { name: 'Add phone' }).click();
    await dialog.getByLabel('Phone 1 number').fill(phone);
  }
  return dialog;
}

test('add, find, merge, export and delete members', async ({ page, outsideRequests }, testInfo) => {
  // Both device projects share one install, so each uses its own made-up surname.
  const last = testInfo.project.name === 'phone' ? 'Phonetester' : 'Desktester';
  await logInAsAdmin(page);
  await page.getByRole('link', { name: /^Members/ }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/members`);
  await expect(page.getByRole('heading', { name: 'Members', level: 1 })).toBeVisible();

  // A full record: number, address, car. A bad car year is caught before saving.
  const dialog = await addMember(page, { first: 'Avery', last, phone: '555-0100' });
  await dialog.getByLabel('Car number').fill('42');
  await dialog.getByRole('button', { name: 'Add address' }).click();
  await dialog.getByLabel('Address 1 street').fill('1 Test Lane');
  await dialog.getByLabel('Address 1 city').fill('Exampleville');
  await dialog.getByRole('button', { name: 'Add car' }).click();
  await dialog.getByLabel('Car 1 year').fill('19');
  await dialog.getByLabel('Car 1 model').fill('Roadster');
  await dialog.getByRole('button', { name: 'Add member' }).click();
  await expect(dialog.getByText('Enter a year from 1900 to 2100')).toBeVisible();
  await dialog.getByLabel('Car 1 year').fill('2019');
  await dialog.getByRole('button', { name: 'Add member' }).click();
  await expect(page.getByRole('heading', { name: `Avery ${last}`, level: 1 })).toBeVisible();
  await expect(page.getByLabel('Address 1 city')).toHaveValue('Exampleville');
  const keepUrl = page.url();

  // A duplicate with an email the first record lacks.
  await page.getByRole('link', { name: 'All members' }).first().click();
  await (await addMember(page, { first: 'Avry', last, email: 'avery@example.test' }))
    .getByRole('button', { name: 'Add member' })
    .click();
  await expect(page.getByRole('heading', { name: `Avry ${last}`, level: 1 })).toBeVisible();

  // Instant search finds both.
  await page.getByRole('link', { name: 'All members' }).first().click();
  await page.getByLabel('Search members').fill(last.slice(0, 6).toLowerCase());
  await expect(page).toHaveURL(new RegExp(`q=${last.slice(0, 6).toLowerCase()}`));
  await expect(page.getByTestId('members').getByRole('row')).toHaveCount(3);
  // The list fits the window: on a phone the less used columns give way (UI redesign, step 11).
  const list = page.getByTestId('members');
  expect(
    await list.evaluate((t) => t.scrollWidth - (t.parentElement?.clientWidth ?? 0)),
  ).toBeLessThanOrEqual(0);
  if (testInfo.project.name !== 'phone') {
    // Half a laptop screen too.
    await page.setViewportSize({ width: 720, height: 900 });
    expect(
      await list.evaluate((t) => t.scrollWidth - (t.parentElement?.clientWidth ?? 0)),
    ).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 720 });
  }

  // Merge with a side-by-side preview.
  await page.goto(keepUrl);
  await page.getByRole('button', { name: 'Merge with…' }).click();
  const merge = page.getByRole('dialog', { name: `Merge into Avery ${last}` });
  await merge.getByLabel(`Avry ${last}`).check();
  const preview = merge.getByTestId('merge-preview');
  await expect(preview.getByRole('columnheader', { name: 'After merge' })).toBeVisible();
  await expect(preview.getByRole('row', { name: /Email/ })).toContainText('avery@example.test');
  await merge.getByRole('button', { name: 'Merge member' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Merged 1 member');
  await expect(page.getByLabel('Email')).toHaveValue('avery@example.test');
  await expect(page.getByLabel('Car 1 model')).toHaveValue('Roadster');

  // Edit and save; the page doesn't scroll sideways.
  await page.getByLabel('Membership expires').fill('2030-01-31');
  await page.getByLabel('Club member').check();
  await page.getByRole('button', { name: 'Save member' }).click();
  await expect(page.getByTestId('toasts')).toContainText('Saved');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // The export link downloads a CSV with the member in it.
  await page.getByRole('link', { name: 'All members' }).first().click();
  const href = await page.getByRole('link', { name: 'Export CSV' }).getAttribute('href');
  const csv = await page.request.get(String(href));
  expect(csv.headers()['content-type']).toContain('text/csv');
  expect(await csv.text()).toContain(`Avery,${last},,yes,2030-01-31,42`);

  await page.goto(keepUrl);
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete member' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/members`);
  await expect(page.getByTestId('toasts')).toContainText(`Deleted Avery ${last}`);
  expect(outsideRequests).toEqual([]);
});

test('import members from a spreadsheet: preview, remap, apply', async ({
  page,
  outsideRequests,
}, testInfo) => {
  const last = testInfo.project.name === 'phone' ? 'Importphone' : 'Importdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/members`);
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Import members', level: 1 })).toBeVisible();

  const csv = [
    'First Name,Last Name,Email,Car Model,Paid',
    `Casey,${last},casey@example.test,2019 Testmake Roadster,yes`,
    `Robin,${last},not-an-email,,no`,
    `,${last},,,`,
  ].join('\n');
  // Dropping the file on the card reads it like the button does.
  const dropped = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'dropped.csv', { type: 'text/csv' }));
    return transfer;
  }, csv);
  const drop = page.getByTestId('file-drop');
  await drop.dispatchEvent('dragover', { dataTransfer: dropped });
  await expect(drop).toHaveClass(/\bover\b/);
  await drop.dispatchEvent('drop', { dataTransfer: dropped });
  await expect(drop).not.toHaveClass(/\bover\b/);
  await expect(drop.getByRole('status')).toHaveText('Chosen: dropped.csv');
  await expect(page.getByRole('heading', { name: 'Columns in dropped.csv' })).toBeVisible();
  await expect(page.getByTestId('import-counts')).toHaveText('2 new, 0 updated, 1 skipped');

  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'members.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(drop.getByRole('status')).toHaveText('Chosen: members.csv');
  await expect(page.getByLabel('Import First Name as')).toHaveValue('firstName');
  await expect(page.getByLabel('Import Paid as')).toHaveValue('');
  await expect(page.getByTestId('import-counts')).toHaveText('2 new, 0 updated, 1 skipped');
  const rows = page.getByTestId('import-rows');
  await expect(rows).toContainText('Skip: No first or last name');
  await expect(rows).toContainText('doesn’t look right, so it was left out');

  // Choosing a field that another column has moves it, and the preview follows.
  await page.getByLabel('Import Email as').selectOption('firstName');
  await expect(page.getByLabel('Import First Name as')).toHaveValue('');
  await expect(page.getByTestId('import-counts')).toHaveText('2 new, 0 updated, 1 skipped');
  await page.getByLabel('Import First Name as').selectOption('firstName');
  await page.getByLabel('Import Email as').selectOption('email');
  await expect(page.getByLabel('Import First Name as')).toHaveValue('firstName');

  await page.getByRole('button', { name: 'Import 2 members' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/members`);
  await expect(page.getByTestId('toasts')).toContainText('Imported 2 new and updated 0 members');
  await page.getByLabel('Search members').fill(last);
  await expect(page.getByTestId('members').getByRole('row')).toHaveCount(3);
  await page.getByRole('link', { name: `${last}, Casey` }).click();
  await expect(page.getByLabel('Car 1 make')).toHaveValue('Testmake');
  await expect(page.getByLabel('Email')).toHaveValue('casey@example.test');
  expect(outsideRequests).toEqual([]);
});

test('search keeps focus while typing and follows Back and Forward', async ({ page }) => {
  await logInAsAdmin(page);
  const listPath = `/c/${CLUB.shortName}/admin/members`;
  await page.goto(`${listPath}?q=first`);
  const search = page.getByLabel('Search members');
  await expect(search).toHaveValue('first');

  // Typing past the debounce pause doesn't lose focus.
  await search.fill('');
  await search.pressSequentially('ab');
  await expect(page).toHaveURL(/q=ab/);
  await expect(search).toBeFocused();
  await search.pressSequentially('c');
  await expect(page).toHaveURL(/q=abc/);

  // A new history entry with another search, then Back: the box follows the address.
  await page.evaluate((path) => {
    const app = /** @type {any} */ (document.querySelector('#app'))?.__vue_app__;
    return app.config.globalProperties.$router.push(`${path}?q=second`);
  }, listPath);
  await expect(search).toHaveValue('second');
  await page.goBack();
  await expect(page).toHaveURL(/q=abc/);
  await expect(search).toHaveValue('abc');
});

test('import: unfamiliar headers can be mapped by hand', async ({ page }, testInfo) => {
  const last = testInfo.project.name === 'phone' ? 'Mapphone' : 'Mapdesk';
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/members/import`);
  await page.getByLabel('Spreadsheet file').setInputFiles({
    name: 'drivers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`Driver first,Driver last\nQuinn,${last}\n`),
  });
  await expect(page.getByText('Choose the first name and last name columns')).toBeVisible();
  const importButton = page.getByRole('button', { name: /^Import \d+ members?$/ });
  await expect(importButton).toBeDisabled();
  await page.getByLabel('Import Driver first as').selectOption('firstName');
  await page.getByLabel('Import Driver last as').selectOption('lastName');
  await expect(page.getByTestId('import-counts')).toHaveText('1 new, 0 updated, 0 skipped');
  await expect(page.getByRole('button', { name: 'Import 1 member' })).toBeEnabled();
});
