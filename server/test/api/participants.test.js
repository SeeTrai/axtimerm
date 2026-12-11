// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { hashPassword } from '../../src/auth/password.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import {
  aClub,
  aMember,
  anEvent,
  aParticipant,
  aQueueRun,
  aSeason,
  aUser,
  someClasses,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/**
 * @param {import('node:test').TestContext} t
 * @param {{ uniqueNumberPerClass?: boolean }} [options]
 */
async function setup(t, { uniqueNumberPerClass = false } = {}) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  someClasses(db, season.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { uniqueNumberPerClass });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['reg', 'registrar', club.id],
    ['tech', 'tech_inspector', club.id],
    ['queuer', 'car_queuer', club.id],
    ['desk', 'worker_checkin', club.id],
    ['away', 'club_admin', other.id],
    ['boss', 'event_admin', club.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const audits = (/** @type {string} */ action) =>
    db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action)?.n;
  const groups = runGroupsRepo(db).list(event.id);
  return { url, db, club, other, season, event, groups, loginAs, audits };
}

test('registering a new driver: class snapshot, permissions, validation', async (t) => {
  const { url, event, loginAs, audits } = await setup(t);
  const path = `/events/${event.id}/participants`;
  const body = { firstName: 'Ada', lastName: 'Tester', carNumber: '12', className: 'ssl' };

  assert.equal((await apiClient(url).post(path, body)).status, 401);
  assert.equal((await (await loginAs('queuer')).post(path, body)).status, 403);
  assert.equal((await (await loginAs('away')).post(path, body)).status, 403);

  const reg = await loginAs('reg');
  const created = await reg.post(path, body);
  assert.equal(created.status, 201);
  const entry = created.body.participant;
  assert.equal(entry.className, 'SSL', 'stored with the season’s spelling');
  assert.equal(entry.paxClass, 'SS');
  assert.equal(entry.paxIndexE4, 8570);
  assert.equal(entry.isLadies, true);
  assert.equal(entry.memberId, null);
  assert.equal(audits('participant.create'), 1);

  const invalid = await reg.post(path, { firstName: 'Bo', carNumber: '', className: 'SS' });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.body.error.fields.carNumber);

  const missing = await reg.post(path, { firstName: 'Bo', className: 'SS' });
  assert.equal(missing.status, 400);
  assert.deepEqual(Object.keys(missing.body.error.fields).sort(), ['carNumber', 'lastName']);

  const unknownClass = await reg.post(path, { ...body, carNumber: '13', className: 'XYZ' });
  assert.equal(unknownClass.status, 400);
  assert.match(unknownClass.body.error.fields.className, /not a class/);
});

test('car numbers are unique per event, or per class when the event says so', async (t) => {
  const perEvent = await setup(t);
  const reg = await perEvent.loginAs('reg');
  const path = `/events/${perEvent.event.id}/participants`;
  const driver = (/** @type {string} */ n, /** @type {string} */ cls) => ({
    firstName: 'Driver',
    lastName: n,
    carNumber: '5',
    className: cls,
  });
  assert.equal((await reg.post(path, driver('A', 'SS'))).status, 201);
  const clash = await reg.post(path, driver('B', 'STR'));
  assert.equal(clash.status, 409);
  assert.match(clash.body.error.fields.carNumber, /Driver A/);

  const perClass = await setup(t, { uniqueNumberPerClass: true });
  const reg2 = await perClass.loginAs('reg');
  const path2 = `/events/${perClass.event.id}/participants`;
  assert.equal((await reg2.post(path2, driver('A', 'SS'))).status, 201);
  assert.equal((await reg2.post(path2, driver('B', 'STR'))).status, 201);
  assert.equal((await reg2.post(path2, driver('C', 'ss'))).status, 409);
});

test('registering a member fills in from the record, once per event', async (t) => {
  const { db, club, other, event, groups, loginAs } = await setup(t);
  const member = aMember(db, club.id, {
    firstName: 'Cy',
    lastName: 'Tester',
    dedicatedNumber: '77',
    dedicatedClass: 'STR',
    cars: [{ year: 2019, make: 'Mazda', model: 'MX-5', color: 'Red', description: '' }],
  });
  db.prepare(
    'INSERT INTO event_class_run_groups (event_id, class_name, run_group_id) VALUES (?, ?, ?)',
  ).run(event.id, 'STR', groups[1].id);

  const reg = await loginAs('reg');
  const path = `/events/${event.id}/participants`;
  const created = await reg.post(path, { memberId: member.id, paid: true });
  assert.equal(created.status, 201);
  const entry = created.body.participant;
  assert.equal(entry.memberId, member.id);
  assert.equal(entry.firstName, 'Cy');
  assert.equal(entry.carNumber, '77');
  assert.equal(entry.className, 'STR');
  assert.equal(entry.carMake, 'Mazda');
  assert.equal(entry.carYear, 2019);
  assert.equal(entry.paid, true);
  assert.equal(entry.runGroupId, groups[1].id, 'run group assigned to the class');
  assert.equal(membersRepo(db).getById(member.id)?.lastClass, 'STR');

  const again = await reg.post(path, { memberId: member.id, carNumber: '78' });
  assert.equal(again.status, 409);
  assert.ok(again.body.error.fields.memberId);

  const stranger = aMember(db, other.id);
  const wrongClub = await reg.post(path, {
    memberId: stranger.id,
    carNumber: '1',
    className: 'SS',
  });
  assert.equal(wrongClub.status, 400);
  assert.ok(wrongClub.body.error.fields.memberId);
});

test('a new driver can also become a member', async (t) => {
  const { db, club, event, loginAs } = await setup(t);
  const reg = await loginAs('reg');
  const res = await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Di',
    lastName: 'Tester',
    carNumber: '3',
    className: 'SS',
    carMake: 'Honda',
    carModel: 'S2000',
    createMember: true,
  });
  assert.equal(res.status, 201);
  const member = membersRepo(db).getById(res.body.participant.memberId);
  assert.equal(member?.clubId, club.id);
  assert.equal(member?.lastClass, 'SS');
  assert.equal(member?.cars[0].model, 'S2000');
});

test('the entry list is reduced for the public and full for registration roles', async (t) => {
  const { db, url, event, loginAs } = await setup(t);
  aParticipant(db, event.id, { notes: 'owes $20' });
  const path = `/events/${event.id}/participants`;

  const anonymous = await apiClient(url).get(path);
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.body.full, false);
  assert.deepEqual(Object.keys(anonymous.body.items[0]).sort(), [
    'carColor',
    'carMake',
    'carModel',
    'carNumber',
    'className',
    'entryCode',
    'firstName',
    'id',
    'isPlaceholder',
    'lastName',
    'runGroupId',
  ]);
  const tech = await (await loginAs('tech')).get(path);
  assert.equal(tech.body.full, true);
  assert.equal(tech.body.items[0].notes, 'owes $20');
  assert.equal((await apiClient(url).get('/events/9999/participants')).status, 404);
});

test('editing an entry: class change re-snapshots, numbers stay unique', async (t) => {
  const { db, url, event, groups, loginAs, audits } = await setup(t);
  const reg = await loginAs('reg');
  const path = `/events/${event.id}/participants`;
  const a = (
    await reg.post(path, { firstName: 'A', lastName: 'T', carNumber: '1', className: 'SS' })
  ).body.participant;
  await reg.post(path, { firstName: 'B', lastName: 'T', carNumber: '2', className: 'SS' });

  assert.equal((await apiClient(url).patch(`/participants/${a.id}`, { paid: true })).status, 401);
  assert.equal(
    (await (await loginAs('queuer')).patch(`/participants/${a.id}`, { paid: true })).status,
    403,
  );
  assert.equal((await reg.patch(`/participants/${a.id}`, { carNumber: '' })).status, 400);
  assert.equal((await reg.patch(`/participants/${a.id}`, { carNumber: '2' })).status, 409);
  assert.equal((await reg.patch(`/participants/${a.id}`, { runGroupId: 99999 })).status, 400);

  const res = await reg.patch(`/participants/${a.id}`, {
    className: 'FUN',
    runGroupId: groups[2].id,
    paid: true,
    notes: 'private',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.participant.className, 'FUN');
  assert.equal(res.body.participant.isFun, true);
  assert.equal(res.body.participant.paxIndexE4, 10000);
  assert.equal(res.body.participant.runGroupId, groups[2].id);
  assert.equal(audits('participant.update'), 1);
  const detail = db
    .prepare("SELECT detail_json FROM audit_log WHERE action = 'participant.update'")
    .get()?.detail_json;
  assert.doesNotMatch(String(detail), /private/, 'notes are not copied into the audit log');
  assert.equal((await reg.patch('/participants/9999', { paid: true })).status, 404);
});

test('editing an entry with its own class keeps the class snapshot', async (t) => {
  const { db, season, event, loginAs } = await setup(t);
  const reg = await loginAs('reg');
  const entry = (
    await reg.post(`/events/${event.id}/participants`, {
      firstName: 'A',
      lastName: 'T',
      carNumber: '1',
      className: 'SS',
    })
  ).body.participant;
  assert.equal(entry.paxIndexE4, 8570);
  // The season's index changes after registration, and STR is dropped.
  someClasses(db, season.id, [['SS', 8600]]);

  const res = await reg.patch(`/participants/${entry.id}`, { className: 'ss', paid: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.participant.className, 'SS');
  assert.equal(res.body.participant.paxIndexE4, 8570, 'snapshot kept');
  assert.equal(res.body.participant.paid, true);

  // A real class change still checks the class and copies the current values.
  assert.equal((await reg.patch(`/participants/${entry.id}`, { className: 'STR' })).status, 400);
});

test('deleting an entry', async (t) => {
  const { db, url, event, loginAs, audits } = await setup(t);
  const id = aParticipant(db, event.id);
  assert.equal((await apiClient(url).del(`/participants/${id}`)).status, 401);
  assert.equal((await (await loginAs('tech')).del(`/participants/${id}`)).status, 403);
  const reg = await loginAs('reg');
  const removed = await reg.del(`/participants/${id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.id, id);
  assert.equal(typeof removed.body.seq, 'number');
  assert.equal((await reg.del(`/participants/${id}`)).status, 404);
  assert.equal(audits('participant.delete'), 1);
});

/**
 * Stores runs for a driver: finished ones, then any queued ones.
 * @param {import('../../src/db/sqlite.js').Db} db
 * @param {number} eventId @param {number} participantId
 * @param {{ finished?: number, queued?: number }} counts
 */
function someRuns(db, eventId, participantId, { finished = 0, queued = 0 }) {
  const statuses = [
    ...Array.from({ length: finished }, () => /** @type {const} */ ('F')),
    ...Array.from({ length: queued }, () => /** @type {const} */ ('Q')),
  ];
  runsRepo(db).saveChanges(eventId, {
    inserted: statuses.map((status, i) => ({
      // Run numbers are unique per event: each driver gets their own hundred.
      ...aQueueRun(-(i + 1), participantId, participantId * 100 + i, { status, runGroupId: null }),
      eventId,
      driverRunNumber: status === 'F' ? i + 1 : 0,
      totalMs: status === 'F' ? 45000 : 0,
      paxMs: 0,
      rankOverall: 0,
      rankClass: 0,
      rankPax: 0,
      rankOverallChange: 0,
      rankClassChange: 0,
      rankPaxChange: 0,
      timeOffBestMs: 0,
      timeOffPaxMs: 0,
    })),
    updated: [],
    deleted: [],
  });
}

test('an entry with finished runs is removed only on purpose, by an event manager', async (t) => {
  const { db, event, loginAs, audits } = await setup(t);
  const queuedOnly = aParticipant(db, event.id, { carNumber: '5' });
  someRuns(db, event.id, queuedOnly, { queued: 1 });
  const ran = aParticipant(db, event.id, { carNumber: '6' });
  someRuns(db, event.id, ran, { finished: 2, queued: 1 });
  const reg = await loginAs('reg');

  // A driver only waiting in the queue goes as before.
  assert.equal((await reg.del(`/participants/${queuedOnly}`)).status, 200);

  const refused = await reg.del(`/participants/${ran}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'conflict');
  assert.match(refused.body.error.message, /Car 6 has 2 finished runs/);
  // A registrar can't force it.
  const forced = await reg.del(`/participants/${ran}?force=1`);
  assert.equal(forced.status, 403);
  assert.match(forced.body.error.message, /Only an event manager/);
  assert.equal(runsRepo(db).finishedIds(ran).length, 2, 'the times are still there');
  // Anything but 1 isn't a force.
  const boss = await loginAs('boss');
  assert.equal((await boss.del(`/participants/${ran}?force=true`)).status, 409);

  assert.equal((await boss.del(`/participants/${ran}?force=1`)).status, 200);
  assert.equal(runsRepo(db).listByEvent(event.id).length, 0);
  const detail = db
    .prepare(
      "SELECT detail_json FROM audit_log WHERE action = 'participant.delete' ORDER BY id DESC",
    )
    .get()?.detail_json;
  assert.equal(JSON.parse(String(detail)).finishedRuns, 2);
  assert.equal(audits('participant.delete'), 2);
});

test('car number check reports entries and dedicated member numbers', async (t) => {
  const { db, club, event, loginAs, url } = await setup(t);
  const owner = aMember(db, club.id, { dedicatedNumber: '42', dedicatedClass: 'SS' });
  const entryId = aParticipant(db, event.id, { carNumber: '9' });
  const path = `/events/${event.id}/car-number-check`;
  assert.equal((await apiClient(url).get(`${path}?number=9`)).status, 401);
  const reg = await loginAs('reg');
  assert.equal((await reg.get(path)).status, 400);

  const taken = await reg.get(`${path}?number=9`);
  assert.equal(taken.body.available, false);
  assert.equal(taken.body.taken[0].id, entryId);
  assert.equal((await reg.get(`${path}?number=9&excludeId=${entryId}`)).body.available, true);

  const dedicated = await reg.get(`${path}?number=42`);
  assert.equal(dedicated.body.available, true);
  assert.equal(dedicated.body.dedicated[0].id, owner.id);
  assert.equal(
    (await reg.get(`${path}?number=42&memberId=${owner.id}`)).body.dedicated.length,
    0,
    'the owner of the number is not a conflict',
  );
});

test('check-in, paid and tech toggles: permissions, validation, audit', async (t) => {
  const { url, db, event, loginAs, audits } = await setup(t);
  const id = aParticipant(db, event.id, { className: 'SS' });
  const path = (/** @type {string} */ what) => `/participants/${id}/${what}`;

  assert.equal((await apiClient(url).post(path('check-in'), { value: true })).status, 401);
  const queuer = await loginAs('queuer');
  for (const what of ['check-in', 'paid', 'tech']) {
    assert.equal((await queuer.post(path(what), { value: true })).status, 403, what);
  }
  const away = await loginAs('away');
  assert.equal((await away.post(path('check-in'), { value: true })).status, 403);

  const desk = await loginAs('desk');
  assert.equal((await desk.post(path('check-in'), { value: 'yes' })).status, 400);
  assert.equal((await desk.post(path('check-in'), {})).status, 400);
  const checkedIn = await desk.post(path('check-in'), { value: true });
  assert.equal(checkedIn.status, 200);
  assert.equal(checkedIn.body.participant.checkedIn, true);
  assert.equal(typeof checkedIn.body.seq, 'number');
  assert.equal((await desk.post(path('paid'), { value: true })).body.participant.paid, true);
  // The check-in desk doesn't do tech.
  assert.equal((await desk.post(path('tech'), { value: true })).status, 403);

  const tech = await loginAs('tech');
  assert.equal((await tech.post(path('check-in'), { value: true })).status, 403);
  assert.equal((await tech.post(path('tech'), { value: true, note: 'x'.repeat(201) })).status, 400);
  const teched = await tech.post(path('tech'), { value: true, note: 'Loose battery, fixed' });
  assert.equal(teched.status, 200);
  assert.equal(teched.body.participant.teched, true);
  assert.equal(teched.body.participant.techNote, 'Loose battery, fixed');
  // Without a note the earlier one stays.
  const untick = await tech.post(path('tech'), { value: false });
  assert.equal(untick.body.participant.teched, false);
  assert.equal(untick.body.participant.techNote, 'Loose battery, fixed');

  assert.equal(audits('participant.check_in'), 1);
  assert.equal(audits('participant.paid'), 1);
  assert.equal(audits('participant.tech'), 2);
  assert.equal((await desk.post('/participants/99999/check-in', { value: true })).status, 404);

  // The public list never shows check-in state or the tech note.
  const pub = await apiClient(url).get(`/events/${event.id}/participants`);
  assert.equal(pub.body.full, false);
  assert.equal(pub.body.items[0].techNote, undefined);
});

test('the check-in desk may fix car, number, class, run group and worker role only', async (t) => {
  const { db, club, event, groups, loginAs } = await setup(t);
  const memberId = aMember(db, club.id, {
    firstName: 'Avery',
    lastName: 'Sample',
    cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red', description: '' }],
  }).id;
  const id = aParticipant(db, event.id, { className: 'SS', memberId, carNumber: '5' });
  aParticipant(db, event.id, { className: 'SS', carNumber: '6' });
  const desk = await loginAs('desk');

  const fixed = await desk.patch(`/participants/${id}`, {
    carNumber: '55',
    className: 'STR',
    carYear: 2020,
    carMake: 'Testmake',
    carModel: 'Coupe',
    carColor: 'Blue',
    runGroupId: groups[1].id,
    workerRole: 'Course worker',
  });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.participant.className, 'STR');
  assert.equal(fixed.body.participant.workerRole, 'Course worker');
  // Same uniqueness check as registration.
  assert.equal((await desk.patch(`/participants/${id}`, { carNumber: '6' })).status, 409);
  for (const changes of [{ notes: 'x' }, { paid: true }, { firstName: 'Bo' }, { isRookie: true }]) {
    const res = await desk.patch(`/participants/${id}`, changes);
    assert.equal(res.status, 403, Object.keys(changes)[0]);
  }
  const check = await desk.get(`/events/${event.id}/car-number-check?number=6`);
  assert.equal(check.status, 200);
  assert.equal(check.body.available, false);

  const cars = await desk.get(`/participants/${id}/cars`);
  assert.equal(cars.status, 200);
  assert.deepEqual(
    cars.body.items.map((/** @type {any} */ c) => c.model),
    ['Roadster'],
  );
  assert.equal((await (await loginAs('queuer')).get(`/participants/${id}/cars`)).status, 403);
});

test('registration changes refresh the public results stream', async (t) => {
  const { url, event, loginAs } = await setup(t);
  const viewer = connect(url, { transports: ['websocket'], reconnection: false });
  t.after(() => viewer.close());
  await new Promise((resolve) => viewer.once('connect', () => resolve(undefined)));
  /** @returns {Promise<any>} */
  const nextSnapshot = () => new Promise((resolve) => viewer.once(EVENTS.RESULTS_INIT, resolve));
  const first = nextSnapshot();
  await viewer
    .timeout(2000)
    .emitWithAck(EVENTS.STREAM_JOIN, { eventId: event.id, stream: STREAMS.RESULTS });
  assert.deepEqual((await first).items, []);

  const reg = await loginAs('reg');
  let snapshot = nextSnapshot();
  const path = `/events/${event.id}/participants`;
  const body = { firstName: 'Ada', lastName: 'Tester', carNumber: '12', className: 'SS' };
  const { id } = (await reg.post(path, body)).body.participant;
  let message = await snapshot;
  assert.deepEqual(
    message.items.map((/** @type {any} */ p) => [p.id, p.carNumber]),
    [[id, '12']],
    'a new driver shows up',
  );
  assert.equal('email' in message.items[0], false, 'no contact details');

  snapshot = nextSnapshot();
  assert.equal((await reg.patch(`/participants/${id}`, { carNumber: '21' })).status, 200);
  message = await snapshot;
  assert.equal(message.items[0].carNumber, '21', 'an edit shows up');

  snapshot = nextSnapshot();
  assert.equal((await reg.del(`/participants/${id}`)).status, 200);
  assert.deepEqual((await snapshot).items, [], 'a removed driver goes away');
});

test('an entry code finds the entry in its own event only', async (t) => {
  const { db, url, club, season, event, other, loginAs } = await setup(t);
  const repo = participantsRepo(db);
  const id = aParticipant(db, event.id, { carNumber: '12', notes: 'owes $20' });
  const code = repo.getById(id)?.entryCode ?? '';
  assert.match(code, new RegExp(`^AXT-${event.id}-${id}-[0-9A-Z]{5}$`));
  const check = code.split('-')[3];
  const nextWeek = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Event 2' });
  const elsewhere = anEvent(db, { clubId: other.id, seasonId: aSeason(db, other.id).id });
  const lookup = (/** @type {string} */ text, api = apiClient(url), eventId = event.id) =>
    api.get(`/events/${eventId}/entry-code?code=${encodeURIComponent(text)}`);

  const found = await lookup(code);
  assert.equal(found.status, 200, JSON.stringify(found.body));
  assert.equal(found.body.code, code);
  assert.equal(found.body.full, false);
  assert.equal(found.body.entry.id, id);
  assert.equal(found.body.entry.entryCode, code, 'the public entry carries its code');
  assert.equal(found.body.entry.notes, undefined, 'the public see only the public entry');
  assert.equal(found.body.queuedRunId, null);

  // Scanners may flip case or type another separator.
  const lenient = await lookup(
    ` ${code.toLowerCase().replaceAll('-', ':')} `,
    await loginAs('desk'),
  );
  assert.equal(lenient.status, 200);
  assert.equal(lenient.body.full, true);
  assert.equal(lenient.body.entry.notes, 'owes $20');

  someRuns(db, event.id, id, { finished: 1, queued: 1 });
  const queued = await lookup(code);
  assert.ok(Number.isInteger(queued.body.queuedRunId));

  const otherEvent = await lookup(`AXT-${nextWeek.id}-${id}-${check}`);
  assert.equal(otherEvent.status, 409);
  assert.match(otherEvent.body.error.message, /another event \(Event 2,/);
  const otherClub = await lookup(`AXT-${elsewhere.id}-1-00000`);
  assert.equal(otherClub.status, 409);
  assert.equal(otherClub.body.error.message, 'This code is for another event');

  // An entry of another event, with this event's number in front of it.
  const stranger = aParticipant(db, nextWeek.id, { carNumber: '7' });
  assert.equal((await lookup(`AXT-${event.id}-${stranger}-${check}`)).status, 404);
  assert.equal((await lookup(`AXT-${event.id}-99999-${check}`)).status, 404);

  // SQLite gives the newest entry's id to the next one after it is removed: that driver's old
  // label must not find the new driver.
  const newest = aParticipant(db, event.id, { carNumber: '33' });
  const oldLabel = repo.getById(newest)?.entryCode ?? '';
  repo.remove(newest);
  const reused = repo.create({
    eventId: event.id,
    firstName: 'New',
    lastName: 'Driver',
    carNumber: '34',
    className: 'SS',
  });
  assert.equal(reused, newest, 'the id was reused');
  db.prepare('UPDATE participants SET created_at = created_at + 1 WHERE id = ?').run(reused);
  assert.equal((await lookup(oldLabel)).status, 404);
  assert.equal((await lookup(repo.getById(reused)?.entryCode ?? '')).status, 200);

  for (const bad of ['12', 'AXT-', 'hello', `AXT-${event.id}-${id}`, '']) {
    const res = await lookup(bad);
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.error.code, 'validation');
  }
  assert.equal((await apiClient(url).get(`/events/${event.id}/entry-code`)).status, 400);
  assert.equal((await lookup(`AXT-9999-${id}-${check}`, apiClient(url), 9999)).status, 404);
});
