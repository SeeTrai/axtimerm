// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { participantsRepo } from '../../../src/db/repos/participants.js';
import { runGroupsRepo } from '../../../src/db/repos/runGroups.js';
import { aClub, aMember, anEvent, aParticipant, aSeason } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  return { db, club, event, repo: participantsRepo(db) };
}

test('create, read, update and remove an entry', (t) => {
  const { db, event, repo } = setup(t);
  const id = repo.create({
    eventId: event.id,
    firstName: 'Ada',
    lastName: 'Tester',
    carNumber: '12',
    className: 'SS',
    paxIndexE4: 8570,
    paid: true,
  });
  const entry = repo.getById(id);
  assert.equal(entry?.firstName, 'Ada');
  assert.equal(entry?.paxIndexE4, 8570);
  assert.equal(entry?.paid, true);
  assert.equal(entry?.checkedIn, false);
  assert.equal(entry?.runGroupId, null);

  const [red] = runGroupsRepo(db).list(event.id);
  const updated = repo.update(id, { carNumber: '13', runGroupId: red.id, notes: 'late' });
  assert.equal(updated?.carNumber, '13');
  assert.equal(updated?.runGroupId, red.id);
  assert.equal(updated?.paid, true, 'untouched fields keep their value');
  assert.equal(repo.update(9999, { notes: 'x' }), null);

  assert.equal(repo.remove(id), true);
  assert.equal(repo.getById(id), null);
  assert.equal(repo.remove(id), false);
});

test('listByEvent sorts by car number as a number', (t) => {
  const { db, event, repo } = setup(t);
  for (const carNumber of ['100', '9', '23A', '23']) aParticipant(db, event.id, { carNumber });
  assert.deepEqual(
    repo.listByEvent(event.id).map((p) => p.carNumber),
    ['9', '23', '23A', '100'],
  );
});

test('withNumber finds a taken number, per event or per class', (t) => {
  const { db, event, repo } = setup(t);
  const id = aParticipant(db, event.id, { carNumber: '7a', className: 'SS' });
  assert.equal(repo.withNumber(event.id, ' 7A ').length, 1, 'ignores case and spaces');
  assert.equal(repo.withNumber(event.id, '7A', { excludeId: id }).length, 0);
  assert.equal(
    repo.withNumber(event.id, '7A', { className: 'STR', uniquePerClass: true }).length,
    0,
  );
  assert.equal(
    repo.withNumber(event.id, '7A', { className: 'ss', uniquePerClass: true }).length,
    1,
  );
});

test('getByMember, counts and repointMember', (t) => {
  const { db, club, event, repo } = setup(t);
  const a = aMember(db, club.id);
  const b = aMember(db, club.id);
  const id = aParticipant(db, event.id, { memberId: a.id });
  repo.update(id, { paid: true, checkedIn: true });
  assert.equal(repo.getByMember(event.id, a.id)?.id, id);
  assert.equal(repo.getByMember(event.id, b.id), null);
  assert.deepEqual(repo.countsByEvent(event.id), {
    registered: 1,
    checkedIn: 1,
    teched: 0,
    paid: 1,
  });
  assert.equal(repo.repointMember([a.id], b.id), 1);
  assert.equal(repo.countByMember(b.id), 1);
  assert.equal(repo.countByMember(a.id), 0);
});

test('historyOfMember lists the member’s events newest first with their results', (t) => {
  const { db, club, event, repo } = setup(t);
  const member = aMember(db, club.id).id;
  const later = anEvent(db, { clubId: club.id, seasonId: event.seasonId }, { date: '2026-06-01' });
  const empty = anEvent(db, { clubId: club.id, seasonId: event.seasonId }, { date: '2026-07-01' });
  const first = aParticipant(db, event.id, { memberId: member, className: 'SS', carNumber: '7' });
  aParticipant(db, event.id, { className: 'SS' });
  aParticipant(db, event.id, { className: 'STR' });
  aParticipant(db, event.id, { className: 'SS', isPlaceholder: true });
  // Placed in the same group: a class written with a colon, and the same PAX class.
  aParticipant(db, event.id, { className: 'S:S' });
  aParticipant(db, later.id, { className: 'CS', paxClass: 'Street' });
  aParticipant(db, later.id, { className: 'BS' });
  const second = aParticipant(db, later.id, {
    memberId: member,
    className: 'BS',
    paxClass: 'Street',
    carNumber: '8',
  });
  aParticipant(db, empty.id, { memberId: member, isPlaceholder: true });
  aParticipant(db, later.id, { memberId: aMember(db, club.id).id });
  const results = {
    bestMs: 45678,
    bestPaxMs: 39146,
    totalRuns: 4,
    countedRuns: 3,
    totalCones: 2,
    totalDnfs: 1,
    totalReruns: 0,
    rankOverall: 5,
    diffOverallMs: 0,
    diffPrevOverallMs: 0,
    rankPax: 3,
    diffPaxMs: 0,
    diffPrevPaxMs: 0,
    paxPointsE3: 97500,
    rankClass: 2,
    diffClassMs: 0,
    diffPrevClassMs: 0,
    classPointsE3: 98000,
  };
  repo.saveResults(first, results);

  const history = repo.historyOfMember(member);
  assert.deepEqual(
    history.map((h) => [h.eventId, h.participantId, h.className, h.carNumber, h.classSize]),
    [
      [later.id, second, 'BS', '8', 2],
      [event.id, first, 'SS', '7', 3],
    ],
    'newest first; class size counts the class group (PAX class, colons ignored), not placeholders',
  );
  assert.deepEqual(
    { ...history[1], eventName: undefined, date: undefined, seasonId: undefined },
    {
      eventId: event.id,
      eventName: undefined,
      date: undefined,
      seasonId: undefined,
      countsForPoints: true,
      participantId: first,
      className: 'SS',
      carNumber: '7',
      isFun: false,
      classSize: 3,
      bestMs: 45678,
      bestPaxMs: 39146,
      totalRuns: 4,
      totalCones: 2,
      rankOverall: 5,
      rankClass: 2,
      rankPax: 3,
      classPointsE3: 98000,
      paxPointsE3: 97500,
    },
  );
  assert.equal(history[0].rankClass, 0, 'no runs yet');
  assert.deepEqual(repo.historyOfMember(member + 1000), []);
});
