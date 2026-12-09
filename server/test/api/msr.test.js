// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import {
  aClub,
  aMember,
  anEvent,
  aSeason,
  aUser,
  someClasses,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { MSR_ORG, MSR_PASSWORD, MSR_USER, msrFixture, startFakeMsr } from '../helpers/fakeMsr.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';
const LOGIN = { username: MSR_USER, password: MSR_PASSWORD, organizationId: MSR_ORG };

/**
 * @param {import('node:test').TestContext} t
 * @param {{ enabled?: boolean }} [options] MSR is paused by default; these tests turn it on.
 */
async function setup(t, { enabled = true } = {}) {
  const fake = await startFakeMsr(t);
  const env = { AXTIME_MSR_URL: fake.url, ...(enabled ? { AXTIME_MSR_ENABLED: '1' } : {}) };
  const { url, running, dataDir } = await startTestServer(t, { env });
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  someClasses(db, season.id, [
    ['STR', 8300, { paxClass: 'X' }],
    ['SS', 8570],
  ]);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['admin', 'club_admin', club.id],
    ['reg', 'registrar', club.id],
    ['queuer', 'car_queuer', club.id],
    ['away', 'club_admin', other.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, dataDir, club, event, fake, loginAs };
}

test('MotorsportReg is paused unless turned on in the config: only the status reads answer', async (t) => {
  const { club, event, fake, loginAs } = await setup(t, { enabled: false });
  const admin = await loginAs('admin');
  const status = await admin.get(`/clubs/${club.id}/msr`);
  assert.equal(status.status, 200);
  assert.equal(status.body.enabled, false);
  assert.equal(status.body.msr.on, false);
  assert.equal((await (await loginAs('reg')).get(`/clubs/${club.id}/msr`)).status, 403);
  const eventStatus = await admin.get(`/events/${event.id}/msr`);
  assert.equal(eventStatus.status, 200);
  assert.deepEqual(eventStatus.body, { on: false, enabled: false });
  const membersStatus = await admin.get(`/clubs/${club.id}/msr/available`);
  assert.equal(membersStatus.status, 200);
  assert.deepEqual(membersStatus.body, { on: false, enabled: false });
  for (const res of [
    await admin.put(`/clubs/${club.id}/msr`, LOGIN),
    await admin.del(`/clubs/${club.id}/msr`),
    await admin.post(`/clubs/${club.id}/msr/test`),
    await admin.post(`/clubs/${club.id}/msr/members`, {}),
    await admin.get(`/events/${event.id}/msr/events`),
    await admin.post(`/events/${event.id}/msr/entries`, {}),
  ]) {
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'conflict');
    assert.match(res.body.error.message, /turned off until it has been checked/);
  }
  assert.equal((await admin.get(`/clubs/${club.id}/msr`)).body.msr.on, false, 'nothing saved');
  assert.equal(fake.state.requests.length, 0, 'nothing was sent to MotorsportReg');
});

test('only a club admin of that club sees or changes the MotorsportReg login', async (t) => {
  const { url, club, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get(`/clubs/${club.id}/msr`)).status, 401);
  for (const who of ['reg', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.get(`/clubs/${club.id}/msr`)).status, 403);
    assert.equal((await api.put(`/clubs/${club.id}/msr`, LOGIN)).status, 403);
    assert.equal((await api.del(`/clubs/${club.id}/msr`)).status, 403);
    assert.equal((await api.post(`/clubs/${club.id}/msr/test`)).status, 403);
  }
  const admin = await loginAs('admin');
  assert.equal((await admin.get('/clubs/9999/msr')).status, 404);
});

test('a bad login body is a 400 with the field named', async (t) => {
  const { club, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  for (const [body, field] of /** @type {const} */ ([
    [{ ...LOGIN, username: ' ' }, 'username'],
    [{ ...LOGIN, password: '' }, 'password'],
    [{ ...LOGIN, organizationId: 'has spaces in it' }, 'organizationId'],
    [{ ...LOGIN, organizationId: 'short' }, 'organizationId'],
    [{ username: MSR_USER, organizationId: MSR_ORG }, 'password'],
  ])) {
    const res = await admin.put(`/clubs/${club.id}/msr`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.fields[field], field);
  }
  assert.equal((await admin.put(`/clubs/${club.id}/msr`, { ...LOGIN, extra: 1 })).status, 400);
  const keep = await admin.put(`/clubs/${club.id}/msr`, { ...LOGIN, password: null });
  assert.equal(keep.status, 400, 'nothing saved to keep yet');
  assert.ok(keep.body.error.fields.password);
});

test('turn on, check, change and turn off; the password is sealed and never sent back', async (t) => {
  const { db, dataDir, club, fake, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const off = await admin.get(`/clubs/${club.id}/msr`);
  assert.deepEqual(off.body.msr, {
    on: false,
    username: '',
    organizationId: '',
    passwordReadable: false,
    keyProblem: '',
  });
  assert.equal((await admin.post(`/clubs/${club.id}/msr/test`)).status, 409);

  const on = await admin.put(`/clubs/${club.id}/msr`, LOGIN);
  assert.equal(on.status, 200);
  assert.deepEqual(on.body.msr, {
    on: true,
    username: MSR_USER,
    organizationId: MSR_ORG,
    passwordReadable: true,
    keyProblem: '',
  });
  const stored = db.prepare('SELECT * FROM msr_clubs').all();
  assert.equal(stored.length, 1);
  assert.ok(!JSON.stringify(stored).includes(MSR_PASSWORD), 'not in the database in the clear');
  assert.ok(readFileSync(path.join(dataDir, 'secret.key'), 'utf8').trim().length > 0);

  const checked = await admin.post(`/clubs/${club.id}/msr/test`);
  assert.equal(checked.body.ok, true);
  assert.equal(checked.body.events, 3);
  assert.equal(typeof checked.body.next.name, 'string');
  // Between seasons the calendar holds only past events: none of them is "next".
  const calendar = `/calendars/organization/${MSR_ORG}`;
  const full = fake.state.answers[calendar];
  fake.state.answers[calendar] = {
    response: { events: [{ id: 'E-OLD', name: 'Old', start: '2001-05-01' }] },
  };
  const pastOnly = await admin.post(`/clubs/${club.id}/msr/test`);
  assert.deepEqual({ ...pastOnly.body }, { ok: true, events: 1, next: null });
  fake.state.answers[calendar] = full;

  // A null password keeps the saved one.
  const changed = await admin.put(`/clubs/${club.id}/msr`, {
    ...LOGIN,
    username: 'other@example.test',
    password: null,
  });
  assert.equal(changed.body.msr.username, 'other@example.test');
  const refused = await admin.post(`/clubs/${club.id}/msr/test`);
  assert.deepEqual(refused.body, {
    ok: false,
    message: 'MotorsportReg did not accept the username or password.',
  });
  await admin.put(`/clubs/${club.id}/msr`, { ...LOGIN, password: null });
  assert.equal((await admin.post(`/clubs/${club.id}/msr/test`)).body.ok, true, 'password kept');

  fake.state.down = true;
  const offline = await admin.post(`/clubs/${club.id}/msr/test`);
  assert.equal(offline.body.ok, false);
  assert.match(offline.body.message, /could not be reached/);

  for (const res of [
    await admin.get(`/clubs/${club.id}/msr`),
    await admin.put(`/clubs/${club.id}/msr`, LOGIN),
    checked,
  ]) {
    assert.ok(!JSON.stringify(res.body).includes(MSR_PASSWORD));
  }
  assert.equal((await admin.del(`/clubs/${club.id}/msr`, { all: true })).status, 400);
  assert.equal((await admin.get(`/clubs/${club.id}/msr`)).body.msr.on, true, 'still on');
  const turnedOff = await admin.del(`/clubs/${club.id}/msr`);
  assert.equal(turnedOff.body.msr.on, false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM msr_clubs').get()?.n, 0);
  const actions = db
    .prepare("SELECT action FROM audit_log WHERE action LIKE 'msr.%' ORDER BY id")
    .all()
    .map((r) => r.action);
  assert.deepEqual(actions, [
    'msr.on',
    'msr.login.change',
    'msr.login.change',
    'msr.login.change',
    'msr.off',
  ]);
});

test('a password sealed on another computer must be entered again', async (t) => {
  const { db, club, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  await admin.put(`/clubs/${club.id}/msr`, LOGIN);
  // As after restoring a backup made elsewhere: the sealed text no longer opens with this key.
  db.prepare(
    "UPDATE msr_clubs SET password_sealed = 'v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'",
  ).run();
  const status = await admin.get(`/clubs/${club.id}/msr`);
  assert.equal(status.body.msr.passwordReadable, false);
  const tested = await admin.post(`/clubs/${club.id}/msr/test`);
  assert.equal(tested.body.ok, false);
  assert.match(tested.body.message, /Enter it again/);
  assert.equal(
    (await admin.put(`/clubs/${club.id}/msr`, { ...LOGIN, password: null })).status,
    400,
  );
  assert.equal((await admin.put(`/clubs/${club.id}/msr`, LOGIN)).body.msr.passwordReadable, true);
});

const MSR_EVENT = 'E0000000-0000-0000-0000000000000001';

/** @param {Awaited<ReturnType<typeof startFakeMsr>>} fake */
function withEntries(fake) {
  fake.state.answers[`/events/${MSR_EVENT}/assignments`] = msrFixture('assignments.json');
  fake.state.answers[`/events/${MSR_EVENT}/attendees`] = msrFixture('attendees.json');
}

test('who may import registrations sees MSR events and entries; others get 403', async (t) => {
  const { url, event, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get(`/events/${event.id}/msr`)).status, 401);
  for (const who of ['queuer', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.get(`/events/${event.id}/msr`)).status, 403);
    assert.equal((await api.get(`/events/${event.id}/msr/events`)).status, 403);
    const body = { msrEventId: MSR_EVENT };
    assert.equal((await api.post(`/events/${event.id}/msr/entries`, body)).status, 403);
  }
  const reg = await loginAs('reg');
  assert.equal((await reg.get('/events/9999/msr')).status, 404);
  assert.deepEqual((await reg.get(`/events/${event.id}/msr`)).body, { on: false, enabled: true });
  assert.equal((await reg.get(`/events/${event.id}/msr/events`)).status, 409, 'off');
  for (const body of [{}, { msrEventId: '' }, { msrEventId: '../members' }, { msrEventId: 1 }]) {
    const res = await reg.post(`/events/${event.id}/msr/entries`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.fields.msrEventId);
  }
  assert.equal(
    (await reg.post(`/events/${event.id}/msr/entries`, { msrEventId: MSR_EVENT })).status,
    409,
    'off',
  );
});

test("an MSR event's entries go through the registration import, matched by MSR ID", async (t) => {
  const { db, club, event, fake, loginAs } = await setup(t);
  withEntries(fake);
  const admin = await loginAs('admin');
  await admin.put(`/clubs/${club.id}/msr`, LOGIN);
  const known = aMember(db, club.id, {
    firstName: 'Testa',
    lastName: 'Driverson',
    msrId: 'P0000000-0000-0000-0000000000000001',
  });
  const reg = await loginAs('reg');
  assert.deepEqual((await reg.get(`/events/${event.id}/msr`)).body, { on: true, enabled: true });
  const listed = await reg.get(`/events/${event.id}/msr/events`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.events.length, 3);
  const fetched = await reg.post(`/events/${event.id}/msr/entries`, { msrEventId: MSR_EVENT });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.entries, 3);
  assert.equal(fetched.body.notComing, 1);
  assert.ok(!fetched.body.csv.includes('Ledger'), 'the cancelled registration is left out');

  const preview = await reg.post(`/events/${event.id}/participants/import?mode=preview`, {
    csv: fetched.body.csv,
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.mappingProblem, undefined);
  assert.deepEqual(
    preview.body.items.map((/** @type {any} */ i) => [i.name, i.action, i.className, i.memberId]),
    [
      ['Testa Driverson', 'register', 'STR', known.id],
      ['Sample Racer', 'register', 'STR', null],
      ['Newby Novice', 'skip', 'Unknown Class', null],
    ],
  );
  const applied = await reg.post(`/events/${event.id}/participants/import?mode=apply`, {
    csv: fetched.body.csv,
  });
  assert.equal(applied.body.counts.registered, 2);
  const created = db.prepare("SELECT msr_id FROM members WHERE first_name = 'Sample'").get();
  assert.equal(
    created?.msr_id,
    'P0000000-0000-0000-0000000000000002',
    'new member keeps the MSR ID',
  );
});

test('MSR trouble while importing is a 502 with words to act on', async (t) => {
  const { club, event, fake, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  await admin.put(`/clubs/${club.id}/msr`, LOGIN);
  const reg = await loginAs('reg');
  const missing = await reg.post(`/events/${event.id}/msr/entries`, { msrEventId: MSR_EVENT });
  assert.equal(missing.status, 502);
  assert.match(missing.body.error.message, /does not know that organization or event/);
  fake.state.down = true;
  const offline = await reg.get(`/events/${event.id}/msr/events`);
  assert.equal(offline.status, 502);
  assert.match(offline.body.error.message, /could not be reached/);
});

test("the organization's members go through the member import, matched by MSR ID", async (t) => {
  const { url, db, club, fake, loginAs } = await setup(t);
  fake.state.answers['/members'] = msrFixture('members.json');
  assert.equal((await apiClient(url).get(`/clubs/${club.id}/msr/available`)).status, 401);
  for (const who of ['queuer', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.get(`/clubs/${club.id}/msr/available`)).status, 403);
    assert.equal((await api.post(`/clubs/${club.id}/msr/members`)).status, 403);
  }
  const reg = await loginAs('reg');
  assert.deepEqual((await reg.get(`/clubs/${club.id}/msr/available`)).body, {
    on: false,
    enabled: true,
  });
  assert.equal((await reg.post(`/clubs/${club.id}/msr/members`)).status, 409, 'off');
  assert.equal((await reg.post(`/clubs/${club.id}/msr/members`, { all: true })).status, 400);

  const admin = await loginAs('admin');
  await admin.put(`/clubs/${club.id}/msr`, LOGIN);
  // Known under another name and number: the MSR ID still finds them.
  const known = aMember(db, club.id, {
    firstName: 'Testa',
    lastName: 'Renamed',
    clubMemberNo: '9999',
    msrId: 'P0000000-0000-0000-0000000000000001',
  });
  assert.deepEqual((await reg.get(`/clubs/${club.id}/msr/available`)).body, {
    on: true,
    enabled: true,
  });
  const fetched = await reg.post(`/clubs/${club.id}/msr/members`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.members, 2);

  const preview = await reg.post(`/clubs/${club.id}/members/import?mode=preview`, {
    csv: fetched.body.csv,
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(
    preview.body.items.map((/** @type {any} */ i) => [i.name, i.action, i.memberId]),
    [
      ['Testa Driverson', 'update', known.id],
      ['Brand Newmember', 'create', null],
    ],
  );
  const applied = await reg.post(`/clubs/${club.id}/members/import?mode=apply`, {
    csv: fetched.body.csv,
  });
  assert.equal(applied.status, 200);
  const created = db
    .prepare("SELECT msr_id, club_member_no FROM members WHERE last_name = 'Newmember'")
    .get();
  assert.deepEqual(
    { ...created },
    {
      msr_id: 'P0000000-0000-0000-0000000000000005',
      club_member_no: '1005',
    },
  );

  fake.state.down = true;
  const offline = await reg.post(`/clubs/${club.id}/msr/members`);
  assert.equal(offline.status, 502);
  assert.match(offline.body.error.message, /could not be reached/);
});
