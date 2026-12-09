// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsRepo } from '../../../src/db/repos/events.js';
import { participantsRepo } from '../../../src/db/repos/participants.js';
import { runGroupsRepo } from '../../../src/db/repos/runGroups.js';
import { aClub, aMember, anEvent, aParticipant, aSeason } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

test('create uses the column defaults and rm’s seven run groups', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Round 1' });
  assert.equal(event.name, 'Round 1');
  assert.equal(event.sessions, 1);
  assert.equal(event.currentSession, 1);
  assert.equal(event.coneCounterMode, 'advanced');
  assert.equal(event.countsForPoints, true);
  assert.equal(event.isLive, false);
  assert.equal(event.hasCourseMap, false);
  assert.equal(event.courseMapIsPdf, false);
  assert.deepEqual(
    runGroupsRepo(db)
      .list(event.id)
      .map((g) => g.name),
    ['Red', 'Blue', 'Green', 'Yellow', 'Orange', 'Purple', 'Cyan'],
  );
});

test('only one event is live at a time', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const events = eventsRepo(db);
  const a = anEvent(db, { clubId: club.id, seasonId: season.id });
  const b = anEvent(db, { clubId: club.id, seasonId: season.id });
  assert.equal(events.setLive(a.id)?.isLive, true);
  assert.equal(events.setLive(b.id)?.isLive, true);
  assert.equal(events.getById(a.id)?.isLive, false);
  assert.equal(events.getLive()?.id, b.id);
  assert.throws(
    () => db.prepare('UPDATE events SET is_live = 1 WHERE id = ?').run(a.id),
    /UNIQUE/,
    'the database refuses a second live event too',
  );
  events.endLive(b.id);
  assert.equal(events.getLive(), null);
});

test('replacing run groups keeps the ids of groups that stay', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const groups = runGroupsRepo(db);
  const [red, blue] = groups.list(event.id);
  const saved = groups.replaceAll(event.id, [
    { id: blue.id, name: 'Blue', color: '#0000ff', label: 'B' },
    { id: red.id, name: 'Red', color: '#ff0000' },
    { name: 'Novice', color: '#888888' },
  ]);
  assert.deepEqual(
    saved.map((g) => [g.name, g.sortOrder, g.label]),
    [
      ['Blue', 0, 'B'],
      ['Red', 1, ''],
      ['Novice', 2, ''],
    ],
  );
  assert.equal(saved[0].id, blue.id);
  assert.equal(saved[1].id, red.id);
});

test('deleting an event deletes its run groups and entries; members stay', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const member = aMember(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  aParticipant(db, event.id, { memberId: member.id });
  const events = eventsRepo(db);
  const participants = participantsRepo(db);
  assert.equal(events.countBySeason(season.id), 1);
  assert.equal(participants.countByMember(member.id), 1);
  assert.equal(events.remove(event.id), true);
  assert.equal(runGroupsRepo(db).list(event.id).length, 0);
  assert.equal(participants.countByEvent(event.id), 0);
  assert.equal(participants.countByMember(member.id), 0);
  assert.equal(events.countBySeason(season.id), 0);
});

test('listByClub is newest first and can filter by season', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const s1 = aSeason(db, club.id);
  const s2 = aSeason(db, club.id);
  anEvent(db, { clubId: club.id, seasonId: s1.id }, { name: 'A', date: '2026-04-01' });
  anEvent(db, { clubId: club.id, seasonId: s1.id }, { name: 'B', date: '2026-06-01' });
  anEvent(db, { clubId: club.id, seasonId: s2.id }, { name: 'C', date: '2027-04-01' });
  const events = eventsRepo(db);
  assert.deepEqual(
    events.listByClub(club.id).map((e) => e.name),
    ['C', 'B', 'A'],
  );
  assert.deepEqual(
    events.listByClub(club.id, { seasonId: s1.id }).map((e) => e.name),
    ['B', 'A'],
  );
});

test('repointMember moves entries to the kept member', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const keep = aMember(db, club.id);
  const dup = aMember(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  aParticipant(db, event.id, { memberId: dup.id });
  const participants = participantsRepo(db);
  assert.equal(participants.repointMember([dup.id], keep.id), 1);
  assert.equal(participants.countByMember(keep.id), 1);
  assert.equal(participants.repointMember([], keep.id), 0);
});
