// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import {
  aClub,
  aMember,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32),
]);
const PDF = Buffer.from('%PDF-1.7\n%test\n');

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running, dataDir } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home', uniqueNumberPerClass: true });
  const other = aClub(db, { name: 'Away Solo', shortName: 'away' });
  const season = aSeason(db, club.id, { year: 2026, conePenaltyMs: 1000 });
  const otherSeason = aSeason(db, other.id, { year: 2026 });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of [
    ['admin', 'club_admin', club.id],
    ['evadmin', 'event_admin', club.id],
    ['tk', 'time_keeper', club.id],
    ['reg', 'registrar', club.id],
    ['away', 'club_admin', other.id],
  ]) {
    aUser(db, {
      clubId: /** @type {number} */ (clubId),
      username: String(username),
      role: String(role),
      passwordHash,
    });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const audits = (/** @type {string} */ action) =>
    db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action)?.n;
  return {
    url,
    db,
    dataDir,
    club,
    other,
    season,
    otherSeason,
    loginAs,
    audits,
    server: running.server,
  };
}

test('creating an event: defaults from season and club, validation, permissions', async (t) => {
  const { url, club, season, otherSeason, loginAs, audits } = await setup(t);
  const path_ = `/clubs/${club.id}/events`;
  const body = { seasonId: season.id, name: ' Round 1 ', date: '2026-05-03' };
  assert.equal((await apiClient(url).post(path_, body)).status, 401);
  assert.equal((await (await loginAs('reg')).post(path_, body)).status, 403);
  assert.equal((await (await loginAs('away')).post(path_, body)).status, 403);

  const evadmin = await loginAs('evadmin');
  const created = await evadmin.post(path_, body);
  assert.equal(created.status, 201);
  const event = created.body.event;
  assert.equal(event.name, 'Round 1');
  assert.equal(event.conePenaltyMs, 1000, 'from the season');
  assert.equal(event.uniqueNumberPerClass, true, 'from the club');
  assert.equal(event.runGroups.length, 7);
  assert.equal(audits('event.create'), 1);

  const custom = await evadmin.post(path_, {
    ...body,
    sessions: 3,
    conePenaltyMs: 2000,
    runGroups: [
      { name: 'Odd', color: '#aa0000' },
      { name: 'Even', color: '#0000aa', label: '2' },
    ],
  });
  assert.equal(custom.status, 201);
  assert.equal(custom.body.event.conePenaltyMs, 2000);
  assert.deepEqual(
    custom.body.event.runGroups.map((/** @type {any} */ g) => g.name),
    ['Odd', 'Even'],
  );

  const cases = [
    [{ ...body, seasonId: otherSeason.id }, 'seasonId'],
    [{ ...body, name: '' }, 'name'],
    [{ ...body, date: '05/03/2026' }, 'date'],
    [{ ...body, sessions: 0 }, 'sessions'],
    [{ ...body, conePenaltyMs: 1.5 }, 'conePenaltyMs'],
    [{ ...body, coneCounterMode: 'fancy' }, 'coneCounterMode'],
    [{ ...body, runGroups: [] }, 'runGroups'],
    [{ ...body, runGroups: [{ name: 'Red', color: 'red' }] }, 'runGroups.0.color'],
    [
      {
        ...body,
        runGroups: [
          { name: 'Red', color: '#ff0000' },
          { name: 'red', color: '#ff0000' },
        ],
      },
      'runGroups',
    ],
  ];
  for (const [bad, field] of cases) {
    const res = await evadmin.post(path_, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.ok(res.body.error.fields[/** @type {string} */ (field)], JSON.stringify(res.body));
  }
});

test('events are public to read and list, newest first', async (t) => {
  const { url, db, club, season } = await setup(t);
  anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Early', date: '2026-04-01' });
  const late = anEvent(
    db,
    { clubId: club.id, seasonId: season.id },
    { name: 'Late', date: '2026-09-01' },
  );
  const api = apiClient(url);
  const list = await api.get(`/clubs/${club.id}/events?seasonId=${season.id}`);
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ e) => e.name),
    ['Late', 'Early'],
  );
  aParticipant(db, late.id);
  const one = await api.get(`/events/${late.id}`);
  assert.equal(one.body.event.runGroups[0].name, 'Red');
  assert.deepEqual(one.body.counts, { registered: 1, checkedIn: 0, teched: 0, paid: 0 });
  assert.equal(one.body.event.courseMapPath, undefined, 'file paths stay on the server');
  assert.equal((await api.get('/events/999')).status, 404);
  assert.equal((await api.get('/clubs/999/events')).status, 404);
  assert.equal((await api.get(`/clubs/${club.id}/events?seasonId=x`)).status, 400);
});

test('changing and deleting an event', async (t) => {
  const { db, club, season, otherSeason, loginAs, audits } = await setup(t);
  const event = anEvent(
    db,
    { clubId: club.id, seasonId: season.id },
    { name: 'Round 2', sessions: 2 },
  );
  const path_ = `/events/${event.id}`;
  assert.equal((await (await loginAs('tk')).patch(path_, { name: 'X' })).status, 403);
  assert.equal((await (await loginAs('away')).patch(path_, { name: 'X' })).status, 403);

  const admin = await loginAs('admin');
  const changed = await admin.patch(path_, { locationName: 'Test Lot', maxRunsPerDriver: 4 });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.event.locationName, 'Test Lot');
  assert.equal(changed.body.event.maxRunsPerDriver, 4);
  assert.equal(audits('event.update'), 1);
  assert.equal((await admin.patch(path_, {})).status, 400);
  assert.equal((await admin.patch(path_, { seasonId: otherSeason.id })).status, 400);

  // Can't drop below the session that's running.
  await (await loginAs('tk')).post(`${path_}/session`, { session: 2 });
  const fewer = await admin.patch(path_, { sessions: 1 });
  assert.equal(fewer.status, 400);
  assert.ok(fewer.body.error.fields.sessions);

  const wrongName = await admin.del(`${path_}?confirm=Round`);
  assert.equal(wrongName.status, 400);
  assert.ok(wrongName.body.error.fields.confirm);
  assert.equal((await (await loginAs('away')).del(`${path_}?confirm=Round%202`)).status, 403);
  assert.equal((await admin.del(`${path_}?confirm=Round%202`)).status, 204);
  assert.equal((await admin.get(path_)).status, 404);
  assert.equal(audits('event.delete'), 1);
});

test('run groups are replaced whole; the running group is cleared if removed', async (t) => {
  const { db, club, season, loginAs, audits } = await setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const admin = await loginAs('admin');
  const [red] = (await admin.get(`/events/${event.id}`)).body.event.runGroups;
  await (await loginAs('tk')).post(`/events/${event.id}/session`, {
    session: 1,
    runGroupId: red.id,
  });

  const path_ = `/events/${event.id}/run-groups`;
  const runGroups = [{ name: 'Novice', color: '#123456' }];
  assert.equal((await (await loginAs('reg')).put(path_, { runGroups })).status, 403);
  const saved = await admin.put(path_, { runGroups });
  assert.equal(saved.status, 200);
  assert.deepEqual(
    saved.body.items.map((/** @type {any} */ g) => g.name),
    ['Novice'],
  );
  assert.equal((await admin.get(`/events/${event.id}`)).body.event.currentRunGroupId, null);
  assert.equal(audits('event.run_groups.replace'), 1);
  assert.equal((await admin.put(path_, { runGroups: [] })).status, 400);
  // One id twice would save only one of the two groups.
  const [novice] = saved.body.items;
  const twice = await admin.put(path_, {
    runGroups: [
      { id: novice.id, name: 'Novice', color: '#123456' },
      { id: novice.id, name: 'Pro', color: '#654321' },
    ],
  });
  assert.equal(twice.status, 400);
  assert.deepEqual(
    (await admin.get(`/events/${event.id}`)).body.event.runGroups.map(
      (/** @type {any} */ g) => g.name,
    ),
    ['Novice'],
  );
});

test('going live: one live event per install', async (t) => {
  const { db, club, other, season, otherSeason, loginAs, audits } = await setup(t);
  const a = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'A' });
  const b = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'B' });
  const away = anEvent(db, { clubId: other.id, seasonId: otherSeason.id }, { name: 'Away' });
  const admin = await loginAs('admin');
  assert.equal((await (await loginAs('tk')).post(`/events/${a.id}/live`)).status, 403);

  assert.equal((await admin.post(`/events/${a.id}/live`)).body.event.isLive, true);
  const blocked = await admin.post(`/events/${b.id}/live`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error.message, /A is live now/);
  assert.equal(blocked.body.error.fields.canReplace, 'yes');
  const replaced = await admin.post(`/events/${b.id}/live`, { replace: true });
  assert.equal(replaced.status, 200);
  assert.equal((await admin.get(`/events/${a.id}`)).body.event.isLive, false);

  // Another club's admin can't take over this club's live event, even with replace.
  const awayAdmin = await loginAs('away');
  const refused = await awayAdmin.post(`/events/${away.id}/live`, { replace: true });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /has to end first/);
  assert.equal(refused.body.error.fields.canReplace, 'no');

  assert.equal((await admin.del(`/events/${b.id}/live`)).body.event.isLive, false);
  assert.equal((await awayAdmin.post(`/events/${away.id}/live`)).status, 200);
  assert.equal(audits('event.live'), 3);
  assert.equal((await admin.post(`/events/${a.id}/live`, { replace: 'yes' })).status, 400);
});

test('switching session and run group needs timing.manage', async (t) => {
  const { db, club, season, loginAs, audits } = await setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { sessions: 2 });
  const other = anEvent(db, { clubId: club.id, seasonId: season.id });
  const path_ = `/events/${event.id}/session`;
  assert.equal((await (await loginAs('reg')).post(path_, { session: 2 })).status, 403);
  const tk = await loginAs('tk');
  const blue = (await tk.get(`/events/${event.id}`)).body.event.runGroups[1];
  const res = await tk.post(path_, { session: 2, runGroupId: blue.id });
  assert.equal(res.status, 200);
  assert.equal(res.body.event.currentSession, 2);
  assert.equal(res.body.event.currentRunGroupId, blue.id);
  assert.equal(audits('event.session'), 1);

  const foreignGroup = (await tk.get(`/events/${other.id}`)).body.event.runGroups[0];
  const bad = await tk.post(path_, { session: 3, runGroupId: foreignGroup.id });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['runGroupId', 'session']);
});

test('course map: upload checks the file’s bytes, serves it back, and is removed with the event', async (t) => {
  const { url, db, dataDir, club, season, loginAs, audits } = await setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Mapped' });
  const admin = await loginAs('admin');
  /** @param {Buffer} body @param {Record<string, string>} [headers] @param {string | null} [cookie] */
  const upload = (body, headers = {}, cookie = admin.cookie) =>
    fetch(`${url}/api/v1/events/${event.id}/course-map`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-axtime-upload': '1',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body,
    });

  assert.equal((await upload(PNG, {}, null)).status, 401);
  assert.equal((await upload(PNG, {}, (await loginAs('reg')).cookie)).status, 403);
  // Without the upload header, a non-JSON write is refused (CSRF protection).
  assert.equal((await upload(PNG, { 'x-axtime-upload': '' })).status, 415);
  // The bytes decide the type, not the Content-Type header or a name.
  const fake = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), {
    'content-type': 'image/png',
  });
  assert.equal(fake.status, 400);
  assert.ok(/** @type {any} */ (await fake.json()).error.fields.file);
  assert.equal((await upload(Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);

  const saved = await upload(PNG, { 'content-type': 'image/png' });
  assert.equal(saved.status, 201);
  const savedEvent = /** @type {any} */ (await saved.json()).event;
  assert.equal(savedEvent.hasCourseMap, true);
  assert.equal(savedEvent.courseMapIsPdf, false);
  const served = await fetch(`${url}/api/v1/events/${event.id}/course-map`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), PNG);

  // A new map replaces the old file.
  const pdf = await upload(PDF);
  assert.equal(pdf.status, 201);
  assert.equal(/** @type {any} */ (await pdf.json()).event.courseMapIsPdf, true);
  const folder = path.join(dataDir, 'uploads', 'events', String(event.id));
  // The new file gets a new name; the old one is removed only after the new one is saved.
  assert.deepEqual(
    readdirSync(folder).map((name) => name.replace(/-[0-9a-f-]{36}/, '')),
    ['course-map.pdf'],
  );
  assert.equal(
    (await fetch(`${url}/api/v1/events/${event.id}/course-map`)).headers.get('content-type'),
    'application/pdf',
  );
  assert.equal(audits('event.course_map.upload'), 2);

  assert.equal((await admin.del(`/events/${event.id}/course-map`)).status, 204);
  assert.equal(existsSync(folder), false);
  assert.equal((await fetch(`${url}/api/v1/events/${event.id}/course-map`)).status, 404);

  assert.equal((await upload(PNG)).status, 201);
  assert.equal((await admin.del(`/events/${event.id}?confirm=Mapped`)).status, 204);
  assert.equal(existsSync(folder), false, 'deleting the event deletes its files');
});

test('course map: permission is checked again after the upload body arrives', async (t) => {
  const { url, db, club, other, season, otherSeason, loginAs, server } = await setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Gone' });
  const admin = await loginAs('admin');
  // A slow upload: the first bytes go now, the rest after the event is replaced.
  /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
  let sender;
  const stream = new ReadableStream({
    start(controller) {
      sender = controller;
    },
  });
  const arrived = once(server, 'request');
  const pending = fetch(`${url}/api/v1/events/${event.id}/course-map`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-axtime-upload': '1',
      cookie: String(admin.cookie),
    },
    body: stream,
    // Node's fetch needs this for a streamed body.
    duplex: 'half',
  });
  sender?.enqueue(PNG.subarray(0, 4));
  // The request is in and its permission check has run; the handler waits for the rest.
  await arrived;
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  eventsRepo(db).remove(event.id);
  const taken = anEvent(db, { clubId: other.id, seasonId: otherSeason.id }, { name: 'Other' });
  assert.equal(taken.id, event.id, 'the id is reused');
  sender?.enqueue(PNG.subarray(4));
  sender?.close();
  assert.equal((await pending).status, 403);
  assert.equal(eventsRepo(db).courseMapPath(taken.id), null);
});

test('seasons with events and members with entries are protected; merge moves entries', async (t) => {
  const { db, club, season, loginAs } = await setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const keep = aMember(db, club.id);
  const dup = aMember(db, club.id);
  aParticipant(db, event.id, { memberId: dup.id });
  const admin = await loginAs('admin');

  const season409 = await admin.del(`/seasons/${season.id}`);
  assert.equal(season409.status, 409);
  assert.match(season409.body.error.message, /has 1 event/);

  const member409 = await admin.del(`/members/${dup.id}`);
  assert.equal(member409.status, 409);
  assert.match(member409.body.error.message, /Merge them/);

  const merged = await admin.post(`/clubs/${club.id}/members/merge`, {
    keepId: keep.id,
    mergeIds: [dup.id],
  });
  assert.equal(merged.status, 200);
  const moved = db
    .prepare('SELECT member_id FROM participants WHERE event_id = ?')
    .get(event.id)?.member_id;
  assert.equal(moved, keep.id);
});
