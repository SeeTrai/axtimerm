// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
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

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home' });
  const season = aSeason(db, club.id, { year: 2026 });
  someClasses(db, season.id);
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role] of [
    ['admin', 'club_admin'],
    ['reg', 'registrar'],
    ['desk', 'worker_checkin'],
  ]) {
    aUser(db, { clubId: club.id, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const admin = await loginAs('admin');
  const sat = anEvent(db, { clubId: club.id, seasonId: season.id }, { date: '2026-05-02' });
  const repo = participantsRepo(db);
  return { url, db, club, season, loginAs, admin, sat, repo };
}

test('Add next day can carry the entries: linked, check-in reset, paid and tech kept', async (t) => {
  const { db, club, admin, sat, repo } = await setup(t);
  const member = aMember(db, club.id, { firstName: 'Ann', lastName: 'Apex' });
  const groups = runGroupsRepo(db).list(sat.id);
  const ann = aParticipant(db, sat.id, {
    memberId: member.id,
    firstName: 'Ann',
    lastName: 'Apex',
    carNumber: '7',
    runGroupId: groups[2].id,
    checkedIn: true,
    paid: true,
    teched: true,
    techNote: 'helmet ok',
    isRookie: true,
  });
  const bob = aParticipant(db, sat.id, { firstName: 'Bob', carNumber: '8', className: 'STR' });
  aParticipant(db, sat.id, { firstName: 'Unknown', carNumber: '99', isPlaceholder: true });

  const res = await admin.post(`/events/${sat.id}/next-day`, { carryEntries: true });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.carried, { created: 2, linked: 0, skipped: [] });
  const sun = res.body.event;
  const entries = repo.listByEvent(sun.id);
  assert.equal(entries.length, 2);
  const ann2 = /** @type {any} */ (entries.find((e) => e.firstName === 'Ann'));
  assert.equal(ann2.previousDayParticipantId, ann);
  assert.equal(ann2.memberId, member.id);
  assert.deepEqual(
    [ann2.checkedIn, ann2.paid, ann2.teched, ann2.techNote, ann2.isRookie, ann2.carNumber],
    [false, true, true, 'helmet ok', true, '7'],
  );
  assert.equal(
    runGroupsRepo(db)
      .list(sun.id)
      .find((g) => g.id === ann2.runGroupId)?.name,
    groups[2].name,
  );
  const bob2 = /** @type {any} */ (entries.find((e) => e.firstName === 'Bob'));
  assert.equal(bob2.previousDayParticipantId, bob);
  assert.equal(bob2.className, 'STR');
});

test('carry-over route: links, copies, skips taken numbers, runs once; permissions', async (t) => {
  const { url, db, admin, sat, repo, loginAs } = await setup(t);
  const a = aParticipant(db, sat.id, {
    firstName: 'Ann',
    carNumber: '1',
    paid: true,
    teched: true,
  });
  const b = aParticipant(db, sat.id, { firstName: 'Bob', carNumber: '2' });
  const c = aParticipant(db, sat.id, { firstName: 'Cy', carNumber: '3' });
  const sun = (await admin.post(`/events/${sat.id}/next-day`, {})).body.event;
  // Bob registered again by hand already (and was linked when he did); Dee took number 3.
  const bobHere = aParticipant(db, sun.id, {
    firstName: 'Bob',
    lastName: repo.getById(b)?.lastName,
    carNumber: '2',
  });
  aParticipant(db, sun.id, { firstName: 'Dee', carNumber: '3' });

  const path = `/events/${sun.id}/carry-over`;
  assert.equal((await apiClient(url).post(path, {})).status, 401);
  assert.equal((await (await loginAs('desk')).post(path, {})).status, 403);
  assert.equal((await admin.post(path, { keepPaid: 'yes' })).status, 400);
  assert.equal((await admin.post(`/events/${sat.id}/carry-over`, {})).status, 409);

  const res = await admin.post(path, { keepPaid: false, keepTech: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.created, 1);
  assert.equal(res.body.linked, 1);
  assert.equal(res.body.skipped.length, 1);
  assert.match(res.body.skipped[0].reason, /Car 3 is already/);
  assert.equal(repo.getById(bobHere)?.previousDayParticipantId, b);
  const ann = /** @type {any} */ (repo.listByEvent(sun.id).find((e) => e.firstName === 'Ann'));
  assert.equal(ann.previousDayParticipantId, a);
  assert.deepEqual([ann.paid, ann.teched], [false, false]);
  assert.equal(
    repo.listByEvent(sun.id).some((e) => e.previousDayParticipantId === c),
    false,
  );
  // Again: nothing new.
  const again = await admin.post(path, {});
  assert.deepEqual([again.body.created, again.body.linked], [0, 0]);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'participant.carry_over'").get()
      ?.n,
    2,
  );
});

test('a new entry on day 2 links to the same member, or the same name and number', async (t) => {
  const { db, club, admin, sat, repo } = await setup(t);
  const member = aMember(db, club.id, { firstName: 'Ann', lastName: 'Apex' });
  const ann = aParticipant(db, sat.id, {
    memberId: member.id,
    firstName: 'Ann',
    lastName: 'Apex',
    carNumber: '7',
  });
  const bob = aParticipant(db, sat.id, { firstName: 'Bob', lastName: 'Brake', carNumber: '8' });
  const sun = (await admin.post(`/events/${sat.id}/next-day`, {})).body.event;

  const one = await admin.post(`/events/${sun.id}/participants`, {
    memberId: member.id,
    carNumber: '77',
    className: 'SS',
  });
  assert.equal(one.status, 201);
  assert.equal(one.body.participant.previousDayParticipantId, ann);
  const two = await admin.post(`/events/${sun.id}/participants`, {
    firstName: 'bob',
    lastName: 'BRAKE',
    carNumber: '8',
    className: 'SS',
  });
  assert.equal(two.body.participant.previousDayParticipantId, bob);
  const three = await admin.post(`/events/${sun.id}/participants`, {
    firstName: 'Cy',
    lastName: 'Clutch',
    carNumber: '9',
    className: 'SS',
  });
  assert.equal(three.body.participant.previousDayParticipantId, null);
  // Day 1 links to nothing.
  const day1 = await admin.post(`/events/${sat.id}/participants`, {
    firstName: 'Cy',
    lastName: 'Clutch',
    carNumber: '9',
    className: 'SS',
  });
  assert.equal(day1.body.participant.previousDayParticipantId, null);

  // A CSV import links too.
  const csv = 'First,Last,Number,Class\nDee,Diff,10,SS\n';
  const dee = aParticipant(db, sat.id, { firstName: 'Dee', lastName: 'Diff', carNumber: '10' });
  const imported = await admin.post(`/events/${sun.id}/participants/import?mode=apply`, { csv });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  const deeHere = repo.listByEvent(sun.id).find((e) => e.firstName === 'Dee');
  assert.equal(deeHere?.previousDayParticipantId, dee);
});

test('linking by hand: an entry of the day before, not taken; registration only', async (t) => {
  const { url, db, admin, sat, loginAs } = await setup(t);
  const a = aParticipant(db, sat.id, { firstName: 'Ann', carNumber: '1' });
  const b = aParticipant(db, sat.id, { firstName: 'Bob', carNumber: '2' });
  const sun = (await admin.post(`/events/${sat.id}/next-day`, { carryEntries: true })).body.event;
  const other = anEvent(db, { clubId: sat.clubId, seasonId: sat.seasonId }, { date: '2026-06-01' });
  const elsewhere = aParticipant(db, other.id);
  const here = aParticipant(db, sun.id, { firstName: 'Zed', carNumber: '50' });

  const path = `/participants/${here}`;
  assert.equal((await apiClient(url).patch(path, { previousDayParticipantId: b })).status, 401);
  assert.equal(
    (await (await loginAs('desk')).patch(path, { previousDayParticipantId: b })).status,
    403,
  );
  assert.equal((await admin.patch(path, { previousDayParticipantId: 'b' })).status, 400);
  assert.equal((await admin.patch(path, { previousDayParticipantId: elsewhere })).status, 400);
  const taken = await admin.patch(path, { previousDayParticipantId: a });
  assert.equal(taken.status, 409);
  assert.match(taken.body.error.fields.previousDayParticipantId, /Already linked/);

  // Free Bob, then link Zed to him; then unlink.
  const bob2 = db
    .prepare('SELECT id FROM participants WHERE previous_day_participant_id = ?')
    .get(b)?.id;
  assert.equal(
    (await admin.patch(`/participants/${bob2}`, { previousDayParticipantId: null })).status,
    200,
  );
  const linked = await admin.patch(path, { previousDayParticipantId: b });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.participant.previousDayParticipantId, b);
  const day1 = await admin.patch(`/participants/${a}`, { previousDayParticipantId: b });
  assert.equal(day1.status, 400, 'day 1 has no day before');

  // The day before's list, for the registration screen.
  const list = await admin.get(`/events/${sun.id}/previous-day`);
  assert.equal(list.status, 200);
  assert.equal(list.body.event.id, sat.id);
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ i) => [i.id, i.linkedFromId]),
    [
      [
        a,
        db.prepare('SELECT id FROM participants WHERE previous_day_participant_id = ?').get(a)?.id,
      ],
      [b, here],
    ],
  );
  assert.equal((await apiClient(url).get(`/events/${sun.id}/previous-day`)).status, 401);
  assert.deepEqual((await admin.get(`/events/${sat.id}/previous-day`)).body, {
    event: null,
    items: [],
  });
});
