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

test('the header shows the club name and the theme choice sticks', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByTestId('header-club')).toHaveText(CLUB.name);

  const button = page.getByTestId('theme-menu');
  const html = page.locator('html');
  /** @param {string} name */
  const choose = async (name) => {
    await button.click();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByRole('menu', { name: 'Theme' })).toHaveCount(0);
  };
  await expect(button).toHaveAttribute('data-theme-choice', 'system');
  await expect(html).not.toHaveAttribute('data-theme', /.+/);

  await choose('Dark');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(button).toHaveAccessibleName('Theme: Dark');

  // Sunlight: black on white, larger text.
  await choose('Sunlight');
  await expect(html).toHaveAttribute('data-theme', 'sun');
  const look = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    text: getComputedStyle(document.body).color,
    rootPx: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  }));
  expect(look).toEqual({ bg: 'rgb(255, 255, 255)', text: 'rgb(0, 0, 0)', rootPx: 18 });

  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'sun');
  await button.click();
  await expect(page.getByRole('menuitemradio', { name: /Sunlight/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Theme' })).toHaveCount(0);

  await choose('Match device');
  await expect(html).not.toHaveAttribute('data-theme', /.+/);
});

test('every theme keeps the page within the screen', async ({ page }) => {
  await page.goto('/about');
  for (const theme of ['sun', 'contrast']) {
    await page.getByTestId('theme-menu').click();
    await page.locator(`[data-theme-option="${theme}"]`).click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, theme).toBeLessThanOrEqual(0);
  }
  await page.getByTestId('theme-menu').click();
  await page.locator('[data-theme-option="system"]').click();
});

test('the open theme menu stays on screen when logged in', async ({ page }) => {
  // The smallest phones still in use; the user menu sits to the right of the theme button.
  await page.setViewportSize({ width: 320, height: 640 });
  await logInAsAdmin(page);
  await page.getByTestId('theme-menu').click();
  const menu = page.getByRole('menu', { name: 'Theme' });
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
  await page.keyboard.press('Escape');
});

test('keyboard users can skip to the content', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'no keyboard on the phone profile');
  await page.goto('/about');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('admin pages have club navigation; titles follow the page', async ({ page }) => {
  await logInAsAdmin(page);
  await page.goto(`/c/${CLUB.shortName}/admin/users`);
  // No cap at a tablet's width: the page uses the whole window.
  const widths = await page.evaluate(() => ({
    main: document.querySelector('#main')?.getBoundingClientRect().width ?? 0,
    window: document.documentElement.clientWidth,
  }));
  expect(widths.main).toBe(widths.window);
  const nav = page.getByRole('navigation', { name: 'Club' });
  await expect(nav.getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveTitle('Users · AXti.me RM');
  await nav.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(`/c/${CLUB.shortName}/admin/settings`);
  await expect(page.getByRole('heading', { name: 'Club settings', level: 1 })).toBeVisible();
  await expect(page).toHaveTitle('Club settings · AXti.me RM');
});

test('deleting asks first and confirms with a toast', async ({ page }, testInfo) => {
  await logInAsAdmin(page);
  const { items } = await (await page.request.get('/api/v1/clubs')).json();
  const club = items.find((/** @type {any} */ c) => c.shortName === CLUB.shortName);
  // As long as a username can be, so the toast has to wrap it.
  const username = `temp-${testInfo.project.name}-`.padEnd(40, 'x');
  const created = await page.request.post(`/api/v1/clubs/${club.id}/users`, {
    data: { username, role: 'registrar' },
  });
  expect(created.status()).toBe(201);

  await page.goto(`/c/${CLUB.shortName}/admin/users`);
  const row = page.locator(`tr[data-username="${username}"]`);
  await row.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete user?' });
  await expect(dialog).toContainText(username);
  // Every dialog sits in the middle of the screen, both ways (Chris, 2026-12-08).
  const dialogBox = await dialog.boundingBox();
  const screen = page.viewportSize();
  expect(dialogBox && screen).toBeTruthy();
  if (dialogBox && screen) {
    expect(Math.abs(dialogBox.x + dialogBox.width / 2 - screen.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(dialogBox.y + dialogBox.height / 2 - screen.height / 2)).toBeLessThanOrEqual(1);
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toBeVisible();

  // Leaving the page cancels the question; it must not delete anything later.
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const app = /** @type {any} */ (document.querySelector('#app'))?.__vue_app__;
    return app.config.globalProperties.$router.push('/help/roles');
  });
  await expect(dialog).toBeHidden();
  await page.goto(`/c/${CLUB.shortName}/admin/users`);
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: 'Delete' }).click();
  await page
    .getByRole('dialog', { name: 'Delete user?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId('toasts')).toContainText(`Deleted ${username}`);
  const dismiss = page
    .getByTestId('toasts')
    .getByRole('button', { name: /Dismiss/ })
    .first();
  const box = await dismiss.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
});

test('pages fit phone, tablet and desktop widths without sideways scrolling', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the desktop project covers every width');
  await logInAsAdmin(page);
  const paths = [
    `/c/${CLUB.shortName}`,
    `/c/${CLUB.shortName}/admin/members`,
    `/c/${CLUB.shortName}/admin/members/import`,
    `/c/${CLUB.shortName}/admin/seasons`,
    `/c/${CLUB.shortName}/admin/users`,
    `/c/${CLUB.shortName}/admin/settings`,
    '/help/roles',
    '/about',
    '/account/password',
  ];
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator('#main h1')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test('sign-in pages are one card in the middle; the roles table keeps task names in view', async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  // UI redesign, step 12: the login form sits in one card centred in the window.
  await page.goto('/login');
  const card = page.locator('.auth-card');
  await expect(card.getByRole('heading', { name: 'Log in', level: 1 })).toBeVisible();
  const box = await card.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  const left = box?.x ?? 0;
  const right = width - left - (box?.width ?? 0);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
  if (!phone) expect(box?.width).toBeLessThan(width / 2);

  // The task names stay on the left while the matrix scrolls sideways on a phone.
  await page.goto('/help/roles');
  const first = page.locator('.matrix tbody th').first();
  await expect(first).toHaveCSS('position', 'sticky');
  await expect(page.locator('.about .role')).not.toHaveCount(0);
});
