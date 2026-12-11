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

test('season standings: drops, rank moves, as of an event, CSV, and the season line on results', async ({
  page,
  browser,
  outsideRequests,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const year = phone ? 2081 : 2080;
  const last = phone ? 'Stphone' : 'Stdesk';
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
      classes: [{ name: 'SS', paxClass: '', paxIndexE4: 8000, category: '', description: '' }],
    },
  });
  await api.put(`/api/v1/seasons/${season.id}/points-tables`, {
    data: { class: [10, 9], pax: [10, 9] },
  });
  // Only the best event counts, so each driver drops one.
  await api.patch(`/api/v1/seasons/${season.id}`, { data: { classMaxEvents: 1, paxMaxEvents: 1 } });
  /** @type {number[]} */
  const memberIds = [];
  for (const first of ['Avery', 'Blake']) {
    const res = await api.post(`/api/v1/clubs/${clubId}/members`, {
      data: { firstName: first, lastName: last },
    });
    memberIds.push((await res.json()).member.id);
  }
  /** @param {string} date @param {string} name @param {[number, number]} times */
  const anEventWith = async (date, name, [averyMs, blakeMs]) => {
    const event = (
      await (
        await api.post(`/api/v1/clubs/${clubId}/events`, {
          data: { seasonId: season.id, name, date, sessions: 1 },
        })
      ).json()
    ).event;
    for (const [i, number] of [
      [0, '11'],
      [1, '22'],
    ]) {
      await api.post(`/api/v1/events/${event.id}/participants`, {
        // Blake is a rookie this season.
        data: {
          memberId: memberIds[Number(i)],
          carNumber: number,
          className: 'SS',
          isRookie: i === 1,
        },
      });
    }
    for (const [carNumber, rawMs] of [
      ['11', averyMs],
      ['22', blakeMs],
    ]) {
      await api.post(`/api/v1/events/${event.id}/queue`, { data: { carNumber } });
      await api.post(`/api/v1/events/${event.id}/finish`, { data: { rawMs } });
    }
    return event;
  };
  const first = await anEventWith(`${year}-04-01`, `Opener ${last}`, [45000, 46000]);
  const second = await anEventWith(`${year}-05-01`, `Round two ${last}`, [47000, 44000]);

  const context = await browser.newContext({ ...testInfo.project.use });
  recordOutsideRequests(context, outsideRequests);
  const visitor = await context.newPage();
  await visitor.goto(`/c/${CLUB.shortName}/seasons/${year}/standings`);
  await expect(
    visitor.getByRole('heading', { name: `${year} season standings`, level: 1 }),
  ).toBeVisible();
  await expect(visitor.getByTestId('rules')).toHaveText('Best 1 events count');
  const rows = visitor.locator('table[data-board="SS"] tbody tr');
  await expect(rows).toHaveCount(2);
  // Tied on 10 with one event each: shared first place, in name order.
  await expect(rows.first()).toContainText(`Avery ${last}`);
  await expect(rows.first().locator('td').first()).toContainText('1');
  await expect(rows.nth(1)).toContainText(`Blake ${last}`);
  await expect(rows.nth(1).locator('td').first()).toContainText('1');
  await expect(rows.nth(1)).toContainText('Up 1 place');
  // Each class is a card: one column on a phone, two side by side on a wide screen, and one
  // class after another, without card borders, when printed (UI redesign, step 14).
  const groups = visitor.locator('.groups');
  const tracks = () =>
    groups.evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
  await expect(visitor.locator('section.card.group').first()).toBeVisible();
  if (phone) expect(await tracks()).toBe(1);
  else {
    await visitor.setViewportSize({ width: 1800, height: 900 });
    await expect.poll(tracks).toBe(2);
    await visitor.emulateMedia({ media: 'print' });
    await expect(groups).toHaveCSS('display', 'block');
    await expect(visitor.locator('section.card.group').first()).toHaveCSS(
      'border-top-width',
      '0px',
    );
    await visitor.emulateMedia({ media: 'screen' });
    await visitor.setViewportSize({ width: 1280, height: 720 });
  }
  // Avery's 9 at round two is dropped; Blake's 9 at the opener is.
  await expect(rows.first().locator('s')).toHaveText(/^9/);
  await expect(rows.nth(1).locator('s')).toHaveText(/^9/);
  await expect(visitor.getByTestId('standings-csv')).toHaveAttribute(
    'href',
    `/api/v1/seasons/${season.id}/standings.csv?board=class`,
  );

  // As of the opener: one event column, Avery ahead.
  await visitor.getByLabel('As of').selectOption(String(first.id));
  await expect(visitor).toHaveURL(new RegExp(`asOf=${first.id}`));
  await expect(visitor.locator('table[data-board="SS"] thead th')).toHaveCount(5);
  await expect(rows.nth(1)).toContainText(`Blake ${last}`);
  await expect(rows.nth(1).locator('td').first()).toContainText('2');

  // Nobody runs in a ladies class, so there is no Ladies tab; Blake makes a Rookies one.
  await expect(visitor.getByRole('tab', { name: 'Ladies' })).toHaveCount(0);
  await visitor.getByRole('tab', { name: 'Rookies' }).click();
  await expect(visitor).toHaveURL(/board=rookie/);
  await expect(visitor.locator('table[data-board="rookie"] tbody tr')).toHaveCount(1);
  await expect(visitor.locator('table[data-board="rookie"] tbody tr').first()).toContainText(
    `Blake ${last}`,
  );

  await visitor.getByRole('tab', { name: 'PAX' }).click();
  await expect(visitor).toHaveURL(/board=pax/);
  await expect(visitor.locator('table[data-board="pax"] tbody tr').first()).toContainText(
    `Avery ${last}`,
  );

  // The driver rows on the live results carry the season place as of that event.
  await visitor.goto(`/c/${CLUB.shortName}/events/${second.id}/results`);
  await visitor.locator('li[data-car="11"] button.who').first().click();
  await expect(visitor.getByTestId('season-rank').first()).toHaveText(
    'Season: P1 in SS (10 pts) · P1 PAX (10 pts)',
  );
  await visitor.locator('li[data-car="22"] button.who').first().click();
  await expect(visitor.locator('li[data-car="22"] [data-testid="season-rank"]').first()).toHaveText(
    'Season: P1 in SS (10 pts) · P1 PAX (10 pts) · P1 Rookies',
  );

  // The race-day Leaderboard is the season standings as of that event (as in rm), and they link
  // to only that event's points, which link back.
  await visitor.goto(`/c/${CLUB.shortName}/events/${first.id}/leaderboard`);
  await expect(visitor).toHaveURL(new RegExp(`/seasons/${year}/standings\\?asOf=${first.id}`));
  await expect(visitor.getByRole('heading', { name: `${year} season standings` })).toBeVisible();
  await visitor.getByTestId('event-points-link').click();
  await expect(visitor).toHaveURL(new RegExp(`/events/${first.id}/points`));
  await expect(visitor.getByRole('heading', { name: 'Event points', level: 1 })).toBeVisible();
  await visitor.getByTestId('season-standings-link').click();
  await expect(visitor).toHaveURL(new RegExp(`/seasons/${year}/standings\\?asOf=${first.id}`));

  await context.close();

  // An organizer can recalculate the season from its admin page.
  await page.goto(`/c/${CLUB.shortName}/admin/seasons/${year}`);
  await page.getByTestId('recalc').click();
  await page.getByRole('button', { name: 'Recalculate', exact: true }).click();
  await expect(page.getByText('Recalculated 2 events')).toBeVisible();
  expect(outsideRequests).toEqual([]);
});
