// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { aSmallRmBackup, rmBackupZip } from '../helpers/rmBackup.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running, dataDir } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'bay' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, dataDir, club, loginAs };
}

/**
 * @param {string} url
 * @param {string | null} cookie
 * @param {Uint8Array} bytes
 */
async function upload(url, cookie, bytes) {
  const res = await fetch(`${url}/api/v1/rm-import/preview`, {
    method: 'POST',
    headers: { 'x-axtime-upload': '1', ...(cookie ? { cookie } : {}) },
    body: bytes,
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}

test('only the install owner may preview, import or download reports', async (t) => {
  const { url, loginAs } = await setup(t);
  const zip = rmBackupZip(aSmallRmBackup().docs);
  assert.equal((await upload(url, null, zip)).status, 401);
  const admin = await loginAs('admin');
  assert.equal((await upload(url, admin.cookie, zip)).status, 403);
  const apply = {
    token: crypto.randomUUID(),
    clubs: [{ rmId: 'abc', target: 'new' }],
    conePenalty: 'scored',
  };
  assert.equal((await admin.post('/rm-import/apply', apply)).status, 403);
  assert.equal((await admin.get('/rm-import/reports/rm-import-20261208-120000.html')).status, 403);
});

test('preview, then import into an existing club, then download the report', async (t) => {
  const { url, db, dataDir, club, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  const b = aSmallRmBackup();
  const rmId = b.docs.clubs[0]._id;

  const preview = await upload(url, owner.cookie, rmBackupZip(b.docs));
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.match(preview.body.token, /^[0-9a-f-]{36}$/);
  assert.deepEqual(preview.body.preview.counts.runs, 4);
  assert.deepEqual(
    preview.body.preview.clubs.map((/** @type {any} */ c) => [
      c.name,
      c.members,
      c.events,
      c.importedAs,
    ]),
    [['Sample Valley Autocross', 3, 1, null]],
  );
  assert.deepEqual(preview.body.clubs, [{ id: club.id, name: club.name, shortName: 'bay' }]);
  // Nothing written yet but the waiting upload.
  assert.equal(clubsRepo(db).count(), 1);

  const done = await owner.post('/rm-import/apply', {
    token: preview.body.token,
    clubs: [{ rmId, target: club.id }],
    conePenalty: 'scored',
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.clubs[0].clubId, club.id);
  assert.equal(done.body.clubs[0].shortName, 'bay');
  assert.equal(done.body.clubs[0].counts.runs.created, 4);
  assert.equal(done.body.diff.events, 1);
  assert.match(done.body.backup, /before-import\.axtbak$/);
  assert.match(done.body.report.html, /^rm-import-\d{8}-\d{6}\.html$/);
  // The upload is gone once imported.
  assert.deepEqual(
    readdirSync(path.join(dataDir, 'imports')).filter((n) => n.startsWith('pending-')),
    [],
  );
  assert.equal(
    (
      await owner.post('/rm-import/apply', {
        token: preview.body.token,
        clubs: [{ rmId, target: 'new' }],
        conePenalty: 'scored',
      })
    ).status,
    409,
  );

  const report = await fetch(`${url}/api/v1/rm-import/reports/${done.body.report.html}`, {
    headers: { cookie: /** @type {string} */ (owner.cookie) },
  });
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition') ?? '', /attachment/);
  assert.match(await report.text(), /RM 2 import: results compared/);
  assert.equal((await owner.get('/rm-import/reports/..%2Faxtime.db')).status, 404);
  assert.equal((await owner.get('/rm-import/reports/rm-import-20990101-000000.csv')).status, 404);

  // The second preview knows the club was imported before.
  const again = await upload(url, owner.cookie, rmBackupZip(b.docs));
  assert.deepEqual(again.body.preview.clubs[0].importedAs, {
    id: club.id,
    name: club.name,
    shortName: 'bay',
  });
});

test('a file that is not a backup, or a bad apply body, is refused with the field', async (t) => {
  const { url, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  const bad = await upload(url, owner.cookie, new Uint8Array([1, 2, 3]));
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.fields.file, /not an RM 2\.x backup/);

  const b = aSmallRmBackup();
  const { body } = await upload(url, owner.cookie, rmBackupZip(b.docs));
  /** @param {any} payload */
  const apply = (payload) => owner.post('/rm-import/apply', payload);
  const invalid = await apply({ token: 'x', clubs: [], conePenalty: 'maybe' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(Object.keys(invalid.body.error.fields).sort(), [
    'clubs',
    'conePenalty',
    'token',
  ]);
  const unknownClub = await apply({
    token: body.token,
    clubs: [{ rmId: 'ffff', target: 'new' }],
    conePenalty: 'scored',
  });
  assert.equal(unknownClub.status, 400);
  assert.equal(unknownClub.body.error.fields['clubs.0.rmId'], 'Not a club in this backup');
  const noTarget = await apply({
    token: body.token,
    clubs: [{ rmId: b.docs.clubs[0]._id, target: 999 }],
    conePenalty: 'scored',
  });
  assert.equal(noTarget.status, 400);
  assert.equal(noTarget.body.error.fields['clubs.0.target'], 'No such club');
  // A newer upload replaces the older one.
  const newer = await upload(url, owner.cookie, rmBackupZip(b.docs));
  assert.notEqual(newer.body.token, body.token);
  const gone = await apply({
    token: body.token,
    clubs: [{ rmId: b.docs.clubs[0]._id, target: 'new' }],
    conePenalty: 'scored',
  });
  assert.equal(gone.status, 409);
  const created = await apply({
    token: newer.body.token,
    clubs: [{ rmId: b.docs.clubs[0]._id, target: 'new' }],
    conePenalty: 'setting',
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.clubs[0].created, true);
  assert.equal(created.body.clubs[0].shortName, 'sva');
});

test('past seasons keep rm’s results: in the preview, the import, and until reopened', async (t) => {
  const { url, db, club, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  const b = aSmallRmBackup();
  Object.assign(b.docs.participants[0], { bestTime: 47, rank: 1 });
  const preview = await upload(url, owner.cookie, rmBackupZip(b.docs));
  assert.equal(preview.body.preview.settledBefore, new Date().getFullYear());
  assert.equal(preview.body.preview.clubs[0].settledEvents, 1);
  const done = await owner.post('/rm-import/apply', {
    token: preview.body.token,
    clubs: [{ rmId: b.docs.clubs[0]._id, target: club.id }],
    conePenalty: 'scored',
  });
  assert.equal(done.body.diff.events, 0);
  assert.match(done.body.diff.settled, /^1 event from before \d{4} keeps/);

  const admin = await loginAs('admin');
  const [event] = eventsRepo(db).listByClub(club.id);
  assert.equal((await admin.get(`/events/${event.id}`)).body.event.resultsSettled, true);
  const refused = await admin.post(`/events/${event.id}/recalc`, {});
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(refused.body.error.message, /reopen the results in Event setup/);

  const at = `/events/${event.id}`;
  const [entry] = participantsRepo(db).listByEvent(event.id);
  const other = participantsRepo(db)
    .listByEvent(event.id)
    .find((p) => p.className !== entry.className);
  const entryAt = `/participants/${entry.id}`;
  assert.equal((await admin.patch(entryAt, { className: other?.className })).status, 409);
  assert.equal((await admin.patch(entryAt, { notes: 'kept' })).status, 200);
  assert.equal((await admin.del(`${entryAt}?force=1`)).status, 409);
  assert.equal((await admin.post(`${at}/live`, {})).status, 409);
  assert.equal(participantsRepo(db).getById(entry.id)?.className, entry.className);
  assert.equal((await apiClient(url).patch(at, { resultsSettled: false })).status, 401);
  assert.equal((await admin.patch(at, { resultsSettled: 'no' })).status, 400);
  assert.equal((await admin.patch(at, { resultsSettled: false })).body.event.resultsSettled, false);
  assert.equal((await admin.post(`/events/${event.id}/recalc`, {})).status, 200);
});
