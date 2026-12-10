// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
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

/** @param {import('node:test').TestContext} t */
async function setup(t, { uniqueNumberPerClass = false } = {}) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home', uniqueNumberPerClass });
  const other = aClub(db, { name: 'Away Solo', shortName: 'away' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  aUser(db, { clubId: club.id, username: 'reg', role: 'registrar', passwordHash });
  aUser(db, { clubId: club.id, username: 'tk', role: 'time_keeper', passwordHash });
  aUser(db, { clubId: club.id, username: 'tech', role: 'tech_inspector', passwordHash });
  aUser(db, { clubId: other.id, username: 'away', role: 'club_admin', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const audits = (/** @type {string} */ action) =>
    db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action)?.n;
  return { url, db, club, other, loginAs, audits };
}

test('search needs members.manage or registration.manage in the club', async (t) => {
  const { url, db, club, loginAs } = await setup(t);
  aMember(db, club.id, { firstName: 'Jo', lastName: 'Smith' });
  aMember(db, club.id, { firstName: 'Sam', lastName: 'Jones' });
  const path = `/clubs/${club.id}/members`;
  assert.equal((await apiClient(url).get(path)).status, 401);
  assert.equal((await (await loginAs('tech')).get(path)).status, 403);
  assert.equal((await (await loginAs('away')).get(path)).status, 403);

  const found = await (await loginAs('tk')).get(`${path}?q=jo%20smi`);
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 1);
  assert.equal(found.body.items[0].lastName, 'Smith');
  const page = await (await loginAs('reg')).get(`${path}?limit=1&offset=1`);
  assert.equal(page.body.total, 2);
  assert.equal(page.body.items[0].lastName, 'Smith');
  const bad = await (await loginAs('reg')).get(`${path}?limit=0&offset=-1`);
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['limit', 'offset']);
  assert.equal((await (await loginAs('admin')).get('/clubs/999/members')).status, 403);
});

test('create, read, change and delete a member, with validation and audit', async (t) => {
  const { db, club, other, loginAs, audits } = await setup(t);
  const path = `/clubs/${club.id}/members`;
  const body = {
    firstName: ' Avery ',
    lastName: 'Sample',
    email: 'avery@example.test',
    dedicatedNumber: '42',
    contact: {
      addresses: [{ label: 'Home', street: '1 Test Lane', city: 'Exampleville' }],
      phones: [{ label: 'Mobile', number: '555-0100' }],
    },
    cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red' }],
  };
  assert.equal((await (await loginAs('tk')).post(path, body)).status, 403);
  assert.equal((await (await loginAs('away')).post(path, body)).status, 403);

  const reg = await loginAs('reg');
  const created = await reg.post(path, body);
  assert.equal(created.status, 201);
  const member = created.body.member;
  assert.equal(member.firstName, 'Avery');
  assert.equal(member.contact.addresses[0].postalCode, '');
  assert.equal(member.contact.phones[0].number, '555-0100');
  assert.equal(member.cars[0].model, 'Roadster');
  assert.equal(audits('member.create'), 1);

  const cases = [
    [{ lastName: 'Sample' }, 'firstName'],
    [{ firstName: 'A', lastName: 'B', email: 'nope' }, 'email'],
    [{ firstName: 'A', lastName: 'B', cars: [{ year: 1800 }] }, 'cars.0.year'],
    [
      { firstName: 'A', lastName: 'B', contact: { phones: [{ number: '' }] } },
      'contact.phones.0.number',
    ],
    [{ firstName: 'A', lastName: 'B', membershipExpiresOn: '31/12/2026' }, 'membershipExpiresOn'],
  ];
  for (const [bad, field] of cases) {
    const res = await reg.post(path, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.ok(res.body.error.fields[/** @type {string} */ (field)], JSON.stringify(res.body));
  }

  const one = `/members/${member.id}`;
  assert.equal((await reg.get(one)).body.member.email, 'avery@example.test');
  assert.equal((await (await loginAs('tk')).get(one)).status, 403);
  assert.equal((await (await loginAs('away')).get(one)).status, 403);
  assert.equal((await reg.get('/members/9999')).status, 404);

  assert.equal((await (await loginAs('away')).patch(one, { region: 'X' })).status, 403);
  const changed = await reg.patch(one, { region: 'EX', isMember: true, cars: [] });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.member.region, 'EX');
  assert.equal(changed.body.member.cars.length, 0);
  assert.equal(changed.body.member.contact.phones.length, 1);
  assert.equal((await reg.patch(one, {})).status, 400);
  assert.equal((await reg.patch(one, { isMember: 'yes' })).status, 400);
  const audit = db
    .prepare("SELECT detail_json FROM audit_log WHERE action = 'member.update'")
    .get();
  assert.ok(!String(audit?.detail_json).includes('EX'), 'audit holds field names, not values');

  assert.equal((await (await loginAs('away')).del(one)).status, 403);
  assert.equal((await reg.del(one)).status, 204);
  assert.equal((await reg.get(one)).status, 404);
  assert.equal(audits('member.delete'), 1);
  assert.equal((await (await loginAs('away')).get(`/clubs/${other.id}/members`)).body.total, 0);
});

test('number-in-use follows the club’s unique-per-class setting', async (t) => {
  for (const uniqueNumberPerClass of [false, true]) {
    const { url, db, club, loginAs } = await setup(t, { uniqueNumberPerClass });
    const member = aMember(db, club.id, { dedicatedNumber: '42', dedicatedClass: 'SS' });
    const path = `/clubs/${club.id}/members/number-in-use`;
    assert.equal((await apiClient(url).get(`${path}?number=42`)).status, 401);
    assert.equal((await (await loginAs('tech')).get(`${path}?number=42`)).status, 403);
    const tk = await loginAs('tk');
    const other = await tk.get(`${path}?number=42&className=STR`);
    assert.equal(other.status, 200);
    assert.equal(other.body.uniquePerClass, uniqueNumberPerClass);
    assert.equal(other.body.inUse, !uniqueNumberPerClass);
    const same = await tk.get(`${path}?number=42&className=SS`);
    assert.equal(same.body.inUse, true);
    assert.equal(same.body.items[0].id, member.id);
    assert.equal(
      (await tk.get(`${path}?number=42&className=SS&exceptId=${member.id}`)).body.inUse,
      false,
    );
    const bad = await tk.get(path);
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.fields.number);
  }
});

test('merge combines duplicates into one member in a single transaction', async (t) => {
  const { db, club, other, loginAs, audits } = await setup(t);
  const keep = aMember(db, club.id, {
    firstName: 'Avery',
    lastName: 'Sample',
    cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red', description: '' }],
  });
  const dup = aMember(db, club.id, {
    firstName: 'Avry',
    lastName: 'Sample',
    email: 'avery@example.test',
    contact: { addresses: [], phones: [{ label: '', number: '555-0100' }], notes: '' },
    cars: [{ year: 2021, make: 'Testmake', model: 'Coupe', color: 'Blue', description: '' }],
  });
  const foreign = aMember(db, other.id);
  const path = `/clubs/${club.id}/members/merge`;
  assert.equal(
    (await (await loginAs('reg')).post(path, { keepId: keep.id, mergeIds: [dup.id] })).status,
    403,
  );

  const admin = await loginAs('admin');
  const bad = await admin.post(path, { keepId: keep.id, mergeIds: [] });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.fields.mergeIds);
  assert.equal((await admin.post(path, { keepId: keep.id, mergeIds: [keep.id] })).status, 400);
  // A member of another club makes the whole merge fail, and nothing is changed.
  const refused = await admin.post(path, { keepId: keep.id, mergeIds: [dup.id, foreign.id] });
  assert.equal(refused.status, 404);
  assert.equal((await admin.get(`/members/${dup.id}`)).status, 200);
  assert.equal(audits('member.merge'), 0);

  const merged = await admin.post(path, { keepId: keep.id, mergeIds: [dup.id] });
  assert.equal(merged.status, 200);
  assert.equal(merged.body.member.id, keep.id);
  assert.equal(merged.body.member.firstName, 'Avery');
  assert.equal(merged.body.member.email, 'avery@example.test');
  assert.equal(merged.body.member.contact.phones[0].number, '555-0100');
  assert.deepEqual(
    merged.body.member.cars.map((/** @type {any} */ c) => c.model),
    ['Roadster', 'Coupe'],
  );
  assert.equal((await admin.get(`/members/${dup.id}`)).status, 404);
  assert.equal(audits('member.merge'), 1);
});

test('merge is refused when the result would break the edit limits, so it stays editable', async (t) => {
  const { db, club, loginAs, audits } = await setup(t);
  const phones = (/** @type {number} */ from) =>
    Array.from({ length: 4 }, (_, i) => ({ label: '', number: `555-01${from + i}` }));
  const keep = aMember(db, club.id, { contact: { addresses: [], phones: phones(10), notes: '' } });
  const dup = aMember(db, club.id, { contact: { addresses: [], phones: phones(20), notes: '' } });
  const admin = await loginAs('admin');
  const res = await admin.post(`/clubs/${club.id}/members/merge`, {
    keepId: keep.id,
    mergeIds: [dup.id],
  });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /8 phone numbers \(at most 5\)/);
  assert.equal((await admin.get(`/members/${dup.id}`)).status, 200);
  assert.equal(audits('member.merge'), 0);
});

test('export.csv lists the club’s members for members.manage only', async (t) => {
  const { url, db, club, loginAs, audits } = await setup(t);
  aMember(db, club.id, {
    firstName: 'Avery',
    lastName: 'Sample',
    dedicatedNumber: '42',
    isMember: true,
    contact: {
      addresses: [
        {
          label: '',
          street: '1 Test Lane',
          city: 'Exampleville',
          region: 'EX',
          postalCode: '00000',
          country: '',
        },
      ],
      phones: [{ label: '', number: '555-0100' }],
      notes: '',
    },
  });
  aMember(db, club.id, { firstName: '=cmd', lastName: 'Baker, Jr' });
  const path = `/clubs/${club.id}/members/export.csv`;
  assert.equal((await (await loginAs('tk')).get(path)).status, 403);

  const reg = await loginAs('reg');
  const res = await fetch(`${url}/api/v1${path}`, { headers: { cookie: String(reg.cookie) } });
  assert.equal(res.status, 200);
  assert.match(String(res.headers.get('content-type')), /^text\/csv/);
  assert.match(String(res.headers.get('content-disposition')), /home-members\.csv/);
  const lines = (await res.text()).replace(/^﻿/, '').split('\r\n');
  assert.equal(lines[0].split(',')[0], 'First name');
  assert.equal(lines[1], `"'=cmd","Baker, Jr",,no,,,,,,,,,,,,,,,,,0,0`);
  assert.match(lines[2], /^Avery,Sample,,yes,,42,,,,555-0100,1 Test Lane,Exampleville,EX,00000,/);
  assert.equal(lines.at(-1), '');
  assert.equal(audits('member.export'), 1);
});

test('import: preview changes nothing, apply saves the same plan', async (t) => {
  const { url, db, club, loginAs, audits } = await setup(t);
  aMember(db, club.id, { firstName: 'Avery', lastName: 'Sample', clubMemberNo: 'M1' });
  const csv = [
    'First Name\tLast Name\tMember #\tEmail\tCell\tCar Model\tPaid',
    'Avery\tSample\tM1\tavery@example.test\t\t\tyes',
    'Jo\tSmith\t\t\t555-0100\t2019 Testmake Roadster\tno',
    '\tNameless\t\t\t\t\t',
  ].join('\r\n');
  const path = `/clubs/${club.id}/members/import`;
  assert.equal((await apiClient(url).post(path, { csv })).status, 401);
  assert.equal((await (await loginAs('tk')).post(path, { csv })).status, 403);

  const reg = await loginAs('reg');
  const preview = await reg.post(`${path}?mode=preview`, { csv });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.separator, '\t');
  assert.deepEqual(preview.body.mapping, [
    'firstName',
    'lastName',
    'clubMemberNo',
    'email',
    'phoneMobile',
    'carModel',
    null,
  ]);
  assert.deepEqual(preview.body.sample[0], 'Avery');
  assert.deepEqual(preview.body.counts, { create: 1, update: 1, skip: 1 });
  assert.equal(preview.body.items[0].changes[0], 'email');
  assert.equal(preview.body.items[0].member, undefined, 'only the summary is sent back');
  assert.ok(preview.body.fields.length > 20);
  assert.equal((await reg.get(`/clubs/${club.id}/members`)).body.total, 1, 'nothing saved');

  // The mapping can be changed: here the email column is left out.
  const remapped = await reg.post(path, {
    csv,
    mapping: ['firstName', 'lastName', 'clubMemberNo', null, 'phoneMobile', 'carModel', null],
  });
  assert.deepEqual(remapped.body.counts, { create: 1, update: 0, skip: 2 });

  const applied = await reg.post(`${path}?mode=apply`, { csv });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body.counts, { create: 1, update: 1, skip: 1 });
  assert.equal(audits('member.import'), 1);
  const list = (await reg.get(`/clubs/${club.id}/members`)).body;
  assert.equal(list.total, 2);
  const jo = list.items.find((/** @type {any} */ m) => m.lastName === 'Smith');
  assert.deepEqual(jo.contact.phones, [{ label: 'Mobile', number: '555-0100' }]);
  assert.equal(jo.cars[0].make, 'Testmake');
  const avery = list.items.find((/** @type {any} */ m) => m.lastName === 'Sample');
  assert.equal(avery.email, 'avery@example.test');

  // Running it again finds nothing to do.
  const again = await reg.post(`${path}?mode=apply`, { csv });
  assert.deepEqual(again.body.counts, { create: 0, update: 0, skip: 3 });
});

test('import: bad files and mappings are refused', async (t) => {
  const { club, loginAs } = await setup(t);
  const reg = await loginAs('reg');
  const path = `/clubs/${club.id}/members/import`;
  const csv = 'First,Last\nAvery,Sample';
  const cases = [
    [{}, 'csv'],
    [{ csv: '' }, 'csv'],
    [{ csv: 'First,Last' }, 'csv'],
    [{ csv, mapping: ['firstName'] }, 'mapping'],
    [{ csv, mapping: ['firstName', 'shoeSize'] }, 'mapping'],
    [{ csv, mapping: ['firstName', 'firstName'] }, 'mapping'],
  ];
  for (const [body, field] of cases) {
    const res = await reg.post(path, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.fields[/** @type {string} */ (field)], JSON.stringify(res.body));
  }
  assert.equal((await reg.post(`${path}?mode=later`, { csv })).status, 400);

  // Unfamiliar headers: the preview still shows the columns so the names can be chosen, but
  // nothing can be applied until they are.
  const unknown = { csv: 'Driver first,Driver last\nAvery,Sample' };
  const preview = await reg.post(`${path}?mode=preview`, unknown);
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.headers, ['Driver first', 'Driver last']);
  assert.deepEqual(preview.body.items, []);
  assert.equal(preview.body.mappingProblem, 'Choose the first name and last name columns');
  const apply = await reg.post(`${path}?mode=apply`, unknown);
  assert.equal(apply.status, 400);
  assert.ok(apply.body.error.fields.mapping);
});

test('import: apply saves every row or none', async (t) => {
  const { db, club, loginAs, audits } = await setup(t);
  // Make the database refuse one row, as a disk or constraint error would.
  db.exec(`CREATE TRIGGER refuse_boom BEFORE INSERT ON members WHEN NEW.first_name = 'Boom'
    BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  const reg = await loginAs('reg');
  const csv = 'First,Last\nAvery,Sample\nBoom,Driver\nJo,Smith';
  const res = await reg.post(`/clubs/${club.id}/members/import?mode=apply`, { csv });
  assert.equal(res.status, 500);
  assert.equal((await reg.get(`/clubs/${club.id}/members`)).body.total, 0);
  assert.equal(audits('member.import'), 0);
});

test('a member’s event history, for members.manage in their club', async (t) => {
  const { url, db, club, loginAs } = await setup(t);
  const member = aMember(db, club.id);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Spring Solo' });
  aParticipant(db, event.id, { memberId: member.id, carNumber: '7' });
  const path = `/members/${member.id}/events`;
  assert.equal((await apiClient(url).get(path)).status, 401);
  assert.equal((await (await loginAs('tech')).get(path)).status, 403);
  assert.equal((await (await loginAs('away')).get(path)).status, 403);
  assert.equal((await (await loginAs('admin')).get('/members/99999/events')).status, 404);
  const res = await (await loginAs('reg')).get(path);
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.items.map((/** @type {any} */ h) => [h.eventName, h.carNumber]),
    [['Spring Solo', '7']],
  );
});
