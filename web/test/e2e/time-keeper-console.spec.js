// SPDX-License-Identifier: AGPL-3.0-only
// The redesigned Time Keeper console (UI redesign, step 2): one-key fixes, configurable
// shortcuts, drag and drop in the queue, and a console that fits the window without scrolling.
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

/** Tomorrow as YYYY-MM-DD in local time. */
function tomorrow() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * An event with four drivers queued.
 * @param {import('@playwright/test').Page} page
 * @param {number} year
 * @param {string} last
 */
async function eventWithRuns(page, year, last) {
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
        data: { seasonId: season.id, name: `Console ${last}`, date: tomorrow() },
      })
    ).json()
  ).event;
  /** @type {number[]} */
  const ids = [];
  for (const [first, number] of [
    ['Avery', '41'],
    ['Blake', '42'],
    ['Casey', '43'],
    ['Devon', '44'],
  ]) {
    const res = await api.post(`/api/v1/events/${event.id}/participants`, {
      data: { firstName: first, lastName: last, carNumber: number, className: 'SS' },
    });
    ids.push((await res.json()).participant.id);
  }
  for (const participantId of ids) {
    await api.post(`/api/v1/events/${event.id}/queue`, { data: { participantId } });
  }
  return { event, base: `/c/${CLUB.shortName}/events/${event.id}` };
}

test('time keeper console: one-key fixes, shortcuts, drag to reorder, fits the window', async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2093 : 2092;
  const last = phone ? 'Conphone' : 'Condesk';
  await logInAsAdmin(page);
  const { base } = await eventWithRuns(page, year, last);
  await page.goto(`${base}/time-keeper`);
  const queue = page.getByTestId('tk-queue');
  const runs = page.getByTestId('tk-runs');
  const lastCard = page.getByTestId('tk-last');
  // Check the cone count itself: the raw time (50.000) is always in the row, so a total such as
  // 50.000 matches before a cone change lands and lets the next key press race it.
  const cones1 = runs.locator('[data-run="1"] .cones-n');
  // The result shows in the total; the row's Rerun and DNF buttons carry those words too.
  const total1 = runs.locator('[data-run="1"] .total');
  await expect(queue.locator('li')).toHaveCount(4);

  // Finish the first car with a typed time.
  await queue.getByRole('button', { name: 'Finish #41 now' }).click();
  const edit = page.getByTestId('tk-edit');
  await edit.getByPlaceholder('45.123').fill('50.000');
  await edit.getByPlaceholder('45.123').press('Enter');
  await expect(runs.locator('[data-run="1"]')).toContainText('50.000');
  await expect(lastCard).toContainText('#41');

  // One-key fixes: a cone from the row, DNF and back from the last-finish card.
  await runs.getByRole('button', { name: 'One cone more on run 1' }).click();
  await expect(cones1).toHaveText('1');
  await lastCard.getByRole('button', { name: /^DNF/ }).click();
  await expect(total1).toContainText('DNF');
  await lastCard.getByRole('button', { name: /^DNF/ }).click();
  await expect(total1).not.toContainText('DNF');
  await expect(cones1).toHaveText('1');
  await runs.getByRole('button', { name: 'One cone less on run 1' }).click();
  await expect(cones1).toHaveText('0');

  // The run's options: what the run is, and its result in one tap (None takes it back).
  await runs.getByRole('button', { name: 'Options for run 1' }).click();
  const options = page.getByTestId('tk-run-options');
  await expect(options.locator('.run-summary')).toContainText('50.000');
  await options.getByRole('button', { name: 'Rerun', exact: true }).click();
  await expect(total1).toContainText('Rerun');
  await expect(options.getByRole('button', { name: 'Rerun', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await options.getByRole('button', { name: 'None', exact: true }).click();
  await expect(total1).not.toContainText('Rerun');
  await options.getByRole('button', { name: 'Close' }).click();

  // Rerun and DNF on the row itself, where there is room (a phone has them in the options).
  if (phone) {
    await expect(runs.getByRole('button', { name: 'DNF for run 1' })).toBeHidden();
  } else {
    await runs.getByRole('button', { name: 'DNF for run 1' }).click();
    await expect(total1).toContainText('DNF');
    await expect(runs.getByRole('button', { name: 'DNF for run 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Undo in the toast (the newest one: the last-finish card's DNF left toasts too).
    await page.getByRole('button', { name: 'Undo' }).last().click();
    await expect(total1).not.toContainText('DNF');
    await runs.getByRole('button', { name: 'Rerun for run 1' }).click();
    await expect(total1).toContainText('Rerun');
    // A toast left from before a later change doesn't undo that change.
    await runs.getByRole('button', { name: 'DNF for run 1' }).click();
    await expect(total1).toContainText('DNF');
    await page
      .getByTestId('toasts')
      .locator('.toast', { hasText: 'Run 1: Rerun' })
      .getByRole('button', { name: 'Undo' })
      .click();
    await expect(page.getByText('Run 1 changed since, so nothing was undone')).toBeVisible();
    await expect(total1).toContainText('DNF');
    await runs.getByRole('button', { name: 'DNF for run 1' }).click();
    await expect(total1).not.toContainText('DNF');
  }

  // Finishing out of turn waits in the row's menu.
  await expect(queue.getByRole('button', { name: 'Finish #43 now' })).toHaveCount(0);
  await queue.locator('summary[aria-label="More for #43"]').click();
  await expect(queue.getByRole('button', { name: 'Finish #43 now' })).toBeVisible();
  await queue.locator('summary[aria-label="More for #43"]').click();

  if (phone) return;

  // Shortcuts, left hand by default: C adds a cone to the last run.
  await page.locator('body').press('c');
  await expect(cones1).toHaveText('1');
  // Switch to the right-hand preset: M adds a cone, C does nothing any more.
  await page.getByTestId('tk-keys').click();
  const keys = page.getByTestId('tk-keys-dialog');
  await keys.getByLabel(/Right hand/).check();
  await keys.getByRole('button', { name: /^Key for One cone more.*: M/ }).waitFor();
  await keys.getByRole('button', { name: 'Save' }).click();
  await page.locator('body').press('c');
  await page.locator('body').press('m');
  await expect(cones1).toHaveText('2');
  // A custom key, and a clash is refused.
  await page.getByTestId('tk-keys').click();
  await keys.getByRole('button', { name: /^Key for One cone less/ }).click();
  await keys.press('m');
  await expect(keys.getByRole('alert')).toContainText('M is used for more than one action');
  await expect(keys.getByRole('button', { name: 'Save' })).toBeDisabled();
  await keys.getByRole('button', { name: /^Key for One cone less/ }).click();
  await keys.press('b');
  await keys.getByRole('button', { name: 'Save' }).click();
  await page.locator('body').press('b');
  await expect(cones1).toHaveText('1');
  // Kept on this computer.
  await page.reload();
  await expect(cones1).toHaveText('1');
  await page.locator('body').press('b');
  await expect(cones1).toHaveText('0');
  // Shortcuts can be turned off altogether (WCAG 2.1.4): keys then change nothing.
  await page.getByTestId('tk-keys').click();
  await keys.getByLabel('Use keyboard shortcuts').uncheck();
  await keys.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('footer.tk-keys')).toHaveCount(0);
  await page.locator('body').press('m');
  await page.locator('body').press('d');
  await expect(cones1).toHaveText('0');
  await expect(total1).not.toContainText('DNF');

  // Drag #44 by its grip to the front of the queue.
  await expect(queue.locator('li').first()).toHaveAttribute('data-car', '42');
  const grip = queue.getByRole('img', { name: 'Drag #44 to reorder' });
  const target = queue.locator('li').first();
  const from = await grip.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('no boxes');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(queue.locator('li').first()).toHaveAttribute('data-car', '44');

  // The console fits the window at laptop, half-laptop and tablet sizes.
  for (const size of [
    { width: 1440, height: 900 },
    { width: 720, height: 900 },
    { width: 1024, height: 768 },
    { width: 820, height: 1180 },
  ]) {
    await page.setViewportSize(size);
    const overflow = await page.evaluate(() => ({
      down: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      across: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(overflow, `${size.width}×${size.height}`).toEqual({ down: 0, across: 0 });
  }
});
