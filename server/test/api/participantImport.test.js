// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import {
  aClub,
  aMember,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  someClasses,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

const CSV = [
  'First Name,Last Name,No.,Class,Paid,Car Model,Member #',
  'Avery,Sample,12,ss,Yes,2019 Testmake Roadster,',
  'Blake,Member,21,STR,no,2020 Testmake Coupe,M-7',
  'Casey,Sample,12,SS,yes,,',
  'Drew,Sample,30,ZZ,yes,,',
].join('\r\n');

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  someClasses(db, season.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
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
  return { url, db, club, event, loginAs };
}

test('import preview: permissions, validation and the plan', async (t) => {
  const { url, db, club, event, loginAs } = await setup(t);
  aMember(db, club.id, { firstName: 'Blake', lastName: 'Member', clubMemberNo: 'M-7' });
  const path = `/events/${event.id}/participants/import?mode=preview`;

  assert.equal((await apiClient(url).post(path, { csv: CSV })).status, 401);
  assert.equal((await (await loginAs('queuer')).post(path, { csv: CSV })).status, 403);
  assert.equal((await (await loginAs('away')).post(path, { csv: CSV })).status, 403);

  const reg = await loginAs('reg');
  assert.equal((await reg.post(path, { csv: '' })).status, 400);
  assert.equal((await reg.post(path, { csv: 'First Name,Last Name' })).status, 400);
  // A missing required column still previews, so the page can show the mapping controls, but
  // nothing is planned, and applying is refused.
  const partial = ['firstName', 'lastName', null, null, null, null, null];
  const badMapping = await reg.post(path, { csv: CSV, mapping: partial });
  assert.equal(badMapping.status, 200);
  assert.match(badMapping.body.mappingProblem, /car number and class/);
  assert.deepEqual(badMapping.body.items, []);
  assert.equal(badMapping.body.headers.length, 7);
  const applyPartial = await reg.post(path.replace('preview', 'apply'), {
    csv: CSV,
    mapping: partial,
  });
  assert.equal(applyPartial.status, 400);
  assert.match(applyPartial.body.error.fields.mapping, /car number and class/);
  // Headers it doesn't know (here "Given name") give the same preview with a suggested mapping.
  const unknown = await reg.post(path, {
    csv: 'Given name,Surname,No.,Class\nAvery,Sample,12,SS\n',
  });
  assert.equal(unknown.status, 200);
  assert.ok(unknown.body.mappingProblem);
  assert.deepEqual(unknown.body.mapping.slice(2), ['carNumber', 'className']);
  // A mapping that names an unknown field is still a 400.
  const wrong = await reg.post(path, {
    csv: CSV,
    mapping: ['firstName', 'lastName', 'carNumber', 'className', 'nope', null, null],
  });
  assert.equal(wrong.status, 400);

  const preview = await reg.post(path, { csv: CSV });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.counts, { register: 2, skip: 2, newMembers: 1 });
  assert.deepEqual(
    preview.body.items.map((/** @type {any} */ i) => [i.action, i.className, i.reason]),
    [
      ['register', 'SS', ''],
      ['register', 'STR', ''],
      ['skip', 'SS', 'Car 12 is also on line 2'],
      ['skip', 'ZZ', 'ZZ is not a class in this event’s season'],
    ],
  );
  assert.equal(preview.body.items[0].entry, undefined, 'row details stay on the server');
  assert.equal(participantsRepo(db).listByEvent(event.id).length, 0, 'preview changes nothing');
});

test('import apply registers drivers, creates members and adds cars', async (t) => {
  const { db, club, event, loginAs } = await setup(t);
  const blake = aMember(db, club.id, {
    firstName: 'Blake',
    lastName: 'Member',
    clubMemberNo: 'M-7',
  });
  const reg = await loginAs('reg');
  const res = await reg.post(`/events/${event.id}/participants/import?mode=apply`, { csv: CSV });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.counts, {
    registered: 2,
    skipped: 2,
    membersCreated: 1,
    carsAdded: 1,
  });

  const entries = participantsRepo(db).listByEvent(event.id);
  const avery = entries.find((e) => e.firstName === 'Avery');
  assert.equal(avery?.className, 'SS');
  assert.equal(avery?.paxIndexE4, 8570);
  assert.equal(avery?.paid, true);
  assert.equal(avery?.carYear, 2019);
  assert.ok(avery?.memberId, 'a new member was created');
  assert.equal(membersRepo(db).getById(Number(avery?.memberId))?.lastClass, 'SS');

  const blakeEntry = entries.find((e) => e.firstName === 'Blake');
  assert.equal(blakeEntry?.memberId, blake.id);
  assert.equal(blakeEntry?.paid, false);
  const updated = membersRepo(db).getById(blake.id);
  assert.equal(updated?.cars[0]?.model, 'Coupe');
  assert.equal(updated?.lastClass, 'STR');

  // A second run of the same file skips everyone already registered.
  const again = await reg.post(`/events/${event.id}/participants/import?mode=apply`, { csv: CSV });
  assert.equal(again.body.counts.registered, 0);
  assert.equal(participantsRepo(db).listByEvent(event.id).length, 2);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'participant.import'").get()?.n,
    2,
  );
});

test('import options can leave members alone', async (t) => {
  const { db, club, event, loginAs } = await setup(t);
  aParticipant(db, event.id, { carNumber: '99', className: 'STR' });
  const blake = aMember(db, club.id, {
    firstName: 'Blake',
    lastName: 'Member',
    clubMemberNo: 'M-7',
  });
  const before = membersRepo(db).listAll(club.id).length;
  const reg = await loginAs('reg');
  const res = await reg.post(`/events/${event.id}/participants/import?mode=apply`, {
    csv: CSV,
    createMembers: false,
    updateMemberCars: false,
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.counts.membersCreated, 0);
  assert.equal(res.body.counts.carsAdded, 0);
  assert.equal(membersRepo(db).listAll(club.id).length, before);
  assert.deepEqual(membersRepo(db).getById(blake.id)?.cars, []);
  const avery = participantsRepo(db)
    .listByEvent(event.id)
    .find((e) => e.firstName === 'Avery');
  assert.equal(avery?.memberId, null);
});
