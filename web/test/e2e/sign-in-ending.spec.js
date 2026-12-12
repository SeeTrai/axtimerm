// SPDX-License-Identifier: AGPL-3.0-only
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

/** Tomorrow as YYYY-MM-DD in local time, so the PINs' default expiry is in the future. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('a role sign-in warns before it ends, signs in again in place, then ends on the PIN page', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2099 : 2088;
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
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: { seasonId: season.id, name: `Sign-in ${year}`, date: tomorrow() },
      })
    ).json()
  ).event;
  const base = `/c/${CLUB.shortName}/events/${event.id}`;
  // Two days, so the 24-hour limit ends the sign-in before the PIN does.
  const made = await api.post(`/api/v1/events/${event.id}/worker-pins`, {
    data: { roles: ['time_keeper'], expiresAt: Date.now() + 2 * 24 * 60 * 60 * 1000 },
  });
  const { pin } = (await made.json()).items[0];

  const keeperContext = await browser.newContext({ ...testInfo.project.use });
  const tk = await keeperContext.newPage();
  await tk.clock.install();
  await tk.goto(`${base}/login#role=time_keeper&pin=${pin}`);
  await expect(tk).toHaveURL(`${base}/time-keeper`);
  const banner = tk.getByTestId('sign-in-ending');
  await expect(banner).toBeHidden();
  await tk.goto(`${base}/raw-times`);

  // 23 hours later: the Time Keeper gets an hour's notice.
  await tk.clock.fastForward('23:10:00');
  await expect(banner).toContainText('Your Time Keeper sign-in ends in 50 min');
  await banner.getByRole('link', { name: 'Sign in again' }).click();
  await expect(tk.getByLabel('Role')).toHaveValue('time_keeper');
  await tk.getByLabel('PIN').fill(pin);
  await tk.getByRole('button', { name: 'Log in' }).click();
  await expect(tk).toHaveURL(`${base}/raw-times`, { timeout: 10_000 });
  await expect(banner).toBeHidden();

  // A new PIN logs the old one out; when the end time comes, the screen goes to the PIN page.
  await api.post(`/api/v1/events/${event.id}/worker-pins`, {
    data: { roles: ['time_keeper'], expiresAt: Date.now() + 2 * 24 * 60 * 60 * 1000 },
  });
  await tk.clock.fastForward('24:01:00');
  await expect(tk).toHaveURL(new RegExp(`${base}/login\\?`));
  await expect(tk.getByTestId('sign-in-ended')).toBeVisible();
  await expect(tk.getByLabel('Role')).toHaveValue('time_keeper');

  await keeperContext.close();
  expect(outsideRequests).toEqual([]);
});
