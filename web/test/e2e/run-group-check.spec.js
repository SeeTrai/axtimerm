// SPDX-License-Identifier: AGPL-3.0-only
// Noticing a forgotten run group change: the Car Queuer flags a car from another run group, and
// the Time Keeper gets a switch prompt after two in a row, can move a driver to the running group,
// or ignore them.
import { ADMIN, CLUB } from './accounts.js';
import { expect, test } from './fixtures.js';

/** Tomorrow as YYYY-MM-DD in local time. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('run group check: flag, switch prompt, move and ignore', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2083 : 2082;
  const last = phone ? 'Grpphone' : 'Grpdesk';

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
  await api.put(`/api/v1/seasons/${season.id}/classes`, {
    data: {
      classes: [{ name: 'SS', paxClass: '', paxIndexE4: 8570, category: '', description: '' }],
    },
  });
  const event = (
    await (
      await api.post(`/api/v1/clubs/${clubId}/events`, {
        data: {
          seasonId: season.id,
          name: `Groups ${last}`,
          date: tomorrow(),
          sessions: 2,
          runGroups: [
            { name: 'Red', color: '#cc2222' },
            { name: 'Blue', color: '#2244cc' },
          ],
        },
      })
    ).json()
  ).event;
  const [red, blue] = event.runGroups;
  await api.post(`/api/v1/events/${event.id}/session`, {
    data: { session: 1, runGroupId: red.id },
  });
  /** @type {Record<string, number>} */
  const ids = {};
  for (const [first, number, group] of [
    ['Avery', '51', red.id],
    ['Blake', '52', blue.id],
    ['Casey', '53', blue.id],
    ['Devon', '54', blue.id],
  ]) {
    const res = await api.post(`/api/v1/events/${event.id}/participants`, {
      data: {
        firstName: first,
        lastName: last,
        carNumber: number,
        className: 'SS',
        runGroupId: group,
      },
    });
    ids[number] = (await res.json()).participant.id;
  }
  const queueCar = (/** @type {string} */ number) =>
    api.post(`/api/v1/events/${event.id}/queue`, { data: { participantId: ids[number] } });
  await queueCar('51');
  const base = `/c/${CLUB.shortName}/events/${event.id}`;

  // Car Queuer: a Blue car is queued all the same, with a note and a flag in its row.
  await page.goto(`${base}/queue`);
  const cqQueue = page.getByTestId('queue');
  await expect(cqQueue.locator('li.row')).toHaveCount(1);
  for (const d of '52')
    await page.getByTestId('pad').getByRole('button', { name: d, exact: true }).click();
  await expect(
    page.getByText(/#52 Blake .* queued\. Blue group, but Red is running/),
  ).toBeVisible();
  await expect(cqQueue.locator('[data-car="52"]').getByTestId('out-of-group')).toContainText(
    'Blue',
  );
  await expect(cqQueue.locator('[data-car="51"]').getByTestId('out-of-group')).toHaveCount(0);

  // Time Keeper: one Blue car is only flagged; two in a row suggest the switch.
  await page.goto(`${base}/time-keeper`);
  const queue = page.getByTestId('tk-queue');
  const banner = page.getByTestId('group-switch');
  await expect(queue.locator('[data-car="52"]').getByTestId('out-of-group')).toBeVisible();
  await expect(banner).toHaveCount(0);
  await queueCar('53');
  await expect(banner).toContainText('2 Blue cars queued');
  // Not yet: hidden until another Blue car joins the line.
  await banner.getByRole('button', { name: 'Not yet' }).click();
  await expect(banner).toHaveCount(0);
  await queueCar('54');
  await expect(banner).toContainText('3 Blue cars queued');

  // Move #52 to Red: no longer flagged, and the two Blue cars behind it still suggest the switch.
  await queue.locator('summary[aria-label="More for #52"]').click();
  await queue.getByRole('button', { name: 'Move #52 to Red' }).click();
  await expect(queue.locator('[data-car="52"]').getByTestId('out-of-group')).toHaveCount(0);
  await expect(banner).toContainText('2 Blue cars queued');

  // Switch: the Now running dialog opens with Blue and the next session already chosen.
  await banner.getByRole('button', { name: 'Switch to Blue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Now running' });
  await expect(dialog.getByLabel('Session')).toHaveValue('2');
  await expect(dialog.getByLabel('Run group on course')).toHaveValue(String(blue.id));
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('now-running')).toContainText('Session 2 of 2 · Blue');
  await expect(banner).toHaveCount(0);

  // Now the Red cars are out of group; ignoring #51 stops flagging it.
  await expect(queue.locator('[data-car="51"]').getByTestId('out-of-group')).toContainText('Red');
  await queue.locator('summary[aria-label="More for #51"]').click();
  await queue.locator('[data-car="51"]').getByTestId('ignore-group').click();
  await expect(queue.locator('[data-car="51"]').getByTestId('out-of-group')).toHaveCount(0);
  await expect(queue.locator('[data-car="52"]').getByTestId('out-of-group')).toBeVisible();
});
