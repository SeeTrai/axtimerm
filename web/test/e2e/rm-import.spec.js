// SPDX-License-Identifier: AGPL-3.0-only
import { aSmallRmBackup, rmBackupZip } from '../../../server/test/helpers/rmBackup.js';
import { ADMIN } from './accounts.js';
import { expect, test } from './fixtures.js';

// Adds a club, so it runs in its own project after the single-club device projects and clubs.
test('import from RM 2: a wrong file is refused, a backup is previewed, imported and compared', async ({
  page,
  outsideRequests,
}) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: 'Import from RM 2' }).click();
  await expect(page.getByRole('heading', { name: 'Import from RM 2', level: 1 })).toBeVisible();

  const input = page.getByLabel('Choose an RM 2 backup (.zip)…');
  await input.setInputFiles({
    name: 'not-a-backup.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('hello'),
  });
  await expect(page.getByRole('alert')).toBeVisible();

  // A backup that lost an event says so above everything else it found.
  const damaged = aSmallRmBackup();
  const [club] = damaged.docs.clubs;
  damaged.participant(damaged.event(club), damaged.docs.members[0]);
  damaged.docs.events.pop();
  await input.setInputFiles({
    name: 'damaged.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(rmBackupZip(damaged.docs)),
  });
  await expect(page.getByTestId('rm-missing-events')).toContainText('1 · Events are missing');
  await expect(page.getByTestId('rm-warnings')).not.toContainText('Events are missing');

  const backup = aSmallRmBackup();
  backup.docs.clubs[0].name = 'Imported Valley Autocross';
  backup.docs.clubs[0].shortName = 'IVA';
  // The 2015 event has published results, which stay; this year's event is scored again.
  Object.assign(backup.docs.participants[0], { bestTime: 47, rank: 1 });
  const year = new Date().getFullYear();
  const [importedClub] = backup.docs.clubs;
  backup.season(importedClub, { seasonYear: year });
  const current = backup.event(importedClub, {
    season: year,
    date: `1/2/${year}`,
    dateInt: year * 10000 + 102,
  });
  backup.run(backup.participant(current, backup.docs.members[0]), { rawTime: 48.9 });
  await input.setInputFiles({
    name: 'rm-backup.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(rmBackupZip(backup.docs, { folder: 'axtime-backup' })),
  });
  const preview = page.getByTestId('rm-preview');
  await expect(preview.getByRole('heading', { name: 'Imported Valley Autocross' })).toBeVisible();
  await expect(preview).toContainText('3 members, 2 events');
  await expect(page.getByTestId('rm-settled')).toContainText(
    `1 event from before ${year} keeps the results RM 2 stored.`,
  );
  await expect(page.getByTestId('rm-warnings')).toBeVisible();
  await expect(preview.getByLabel('Import Imported Valley Autocross into')).toHaveValue('new');

  await preview.getByRole('button', { name: 'Import' }).click();
  const done = page.getByTestId('rm-done');
  await expect(done.getByRole('heading', { name: 'Imported' })).toBeVisible({ timeout: 15_000 });
  await expect(done).toContainText('3 members');
  await expect(done).toContainText('keeps the times, places and points RM 2 stored');
  await expect(page.getByTestId('rm-diff')).toContainText('of 1 event matches RM 2 exactly');

  const link = done.getByRole('link', { name: 'Full report (spreadsheet)' });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toMatch(/^rm-import-\d{8}-\d{6}(-\d+)?\.csv$/);

  await done.getByRole('link', { name: 'Imported Valley Autocross' }).click();
  await expect(page).toHaveURL(/\/c\/[a-z0-9-]+$/);

  // The settled event can be reopened in its setup, and only there.
  const clubPath = new URL(page.url()).pathname;
  const { items: clubs } = await (await page.request.get('/api/v1/clubs')).json();
  const { id: clubId } = clubs.find(
    (/** @type {{ shortName: string }} */ c) => `/c/${c.shortName}` === clubPath,
  );
  const { items } = await (await page.request.get(`/api/v1/clubs/${clubId}/events`)).json();
  const settled = items.find((/** @type {{ resultsSettled: boolean }} */ e) => e.resultsSettled);
  await page.goto(`${clubPath}/events/${settled.id}/setup`);
  const keep = page.getByLabel('Keep the results as they were published');
  await expect(keep).toBeChecked();
  await keep.uncheck();
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByText('Event saved')).toBeVisible();
  await expect(keep).toHaveCount(0);
  expect(outsideRequests).toEqual([]);
});
