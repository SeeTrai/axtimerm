// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointsTablesRepo } from '../../src/db/repos/pointsTables.js';
import { aClub, aMember, anEvent, aParticipant, aSeason } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db, timing } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home' });
  const season = aSeason(db, club.id, { year: 2026 });
  pointsTablesRepo(db).replace(season.id, { class: [10, 9], pax: [10, 9] });
  const ada = aMember(db, club.id, { firstName: 'Ada', lastName: 'Lane' });
  const bea = aMember(db, club.id, { firstName: 'Bea', lastName: 'Moss' });
  const who = { actor: 'keeper' };
  /** @param {string} date @param {string} name @param {[number, number]} times Ada's, Bea's */
  const anEventWith = (date, name, [adaMs, beaMs]) => {
    const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { date, name });
    aParticipant(db, event.id, {
      carNumber: '1',
      memberId: ada.id,
      firstName: 'Ada',
      lastName: 'Lane',
    });
    aParticipant(db, event.id, {
      carNumber: '2',
      memberId: bea.id,
      firstName: 'Bea',
      lastName: 'Moss',
    });
    for (const [car, rawMs] of /** @type {[string, number][]} */ ([
      ['1', adaMs],
      ['2', beaMs],
    ])) {
      timing.apply(event.id, 'queueAdd', { carNumber: car, session: 1 }, who);
      timing.apply(event.id, 'finishNext', { rawMs }, who);
    }
    return event;
  };
  const first = anEventWith('2026-04-01', 'Round 1', [45_000, 46_000]);
  const second = anEventWith('2026-05-01', 'Round 2', [47_000, 44_000]);
  return { url, db, club, season, ada, bea, first, second };
}

test('season standings are public, by board, and as of any event of the season', async (t) => {
  const { url, db, club, season, first } = await setup(t);
  const api = apiClient(url);
  const all = await api.get(`/seasons/${season.id}/standings`);
  assert.equal(all.status, 200);
  assert.equal(all.body.board, 'class');
  assert.equal(all.body.season.year, 2026);
  assert.equal(all.body.season.standingsTieRule, 'rm');
  assert.deepEqual(
    all.body.events.map((/** @type {any} */ e) => e.name),
    ['Round 1', 'Round 2'],
  );
  assert.deepEqual(
    all.body.entries.map((/** @type {any} */ e) => [e.name, e.totalWithDropsE3, e.rank]),
    [
      ['Ada Lane', 19_000, 1],
      ['Bea Moss', 19_000, 1],
    ],
  );
  // No contact details on a public read.
  assert.equal(JSON.stringify(all.body).includes('email'), false);
  assert.deepEqual(all.body.counts, { class: 2, pax: 2, ladies: 0, rookie: 0 });
  const rookie = await api.get(`/seasons/${season.id}/standings?board=rookie`);
  assert.equal(rookie.status, 200);
  assert.deepEqual(rookie.body.entries, []);

  const pax = await api.get(`/seasons/${season.id}/standings?board=pax&asOf=${first.id}`);
  assert.equal(pax.status, 200);
  assert.equal(pax.body.asOf, first.id);
  assert.equal(pax.body.events.length, 1);
  assert.deepEqual(
    pax.body.entries.map((/** @type {any} */ e) => [e.name, e.classKey, e.rank]),
    [
      ['Ada Lane', '', 1],
      ['Bea Moss', '', 2],
    ],
  );

  assert.equal((await api.get(`/seasons/${season.id}/standings?board=overall`)).status, 400);
  assert.equal((await api.get(`/seasons/${season.id}/standings?extra=1`)).status, 400);
  assert.equal((await api.get(`/seasons/${season.id}/standings?asOf=abc`)).status, 400);
  // An event of another season is refused.
  const other = aSeason(db, club.id, { year: 2027 });
  const elsewhere = anEvent(db, { clubId: club.id, seasonId: other.id });
  const wrong = await api.get(`/seasons/${season.id}/standings?asOf=${elsewhere.id}`);
  assert.equal(wrong.status, 400);
  assert.ok(wrong.body.error.fields.asOf);
  assert.equal((await api.get('/seasons/999/standings')).status, 404);
});

test('standings CSV is public, named by club, year and board, and escapes formulae', async (t) => {
  const { url, db, season, ada } = await setup(t);
  // A name a spreadsheet would run as a formula.
  db.prepare('UPDATE participants SET first_name = ? WHERE member_id = ?').run('=Ada', ada.id);
  const res = await fetch(`${url}/api/v1/seasons/${season.id}/standings.csv?board=class`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/csv/);
  assert.equal(
    res.headers.get('content-disposition'),
    'attachment; filename="home-2026-class-standings.csv"',
  );
  const text = await res.text();
  const lines = text.replace(/^﻿/, '').split('\r\n');
  assert.equal(
    lines[0],
    'Class,Rank,Prior rank,Driver,Events,Qualified,Total with drops,Total,2026-04-01 Round 1,2026-05-01 Round 2,Dropped',
  );
  assert.ok(lines.some((l) => l.includes(`"'=Ada Lane"`)));
  const pax = await fetch(`${url}/api/v1/seasons/${season.id}/standings.csv?board=pax`);
  assert.match(pax.headers.get('content-disposition') ?? '', /pax-standings\.csv/);
  assert.equal((await fetch(`${url}/api/v1/seasons/999/standings.csv`)).status, 404);
});

test('a member’s season summary is public and shows only the name from the member record', async (t) => {
  const { url, db, season, ada } = await setup(t);
  const api = apiClient(url);
  const res = await api.get(`/members/${ada.id}/season-summary?seasonId=${season.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.member, { id: ada.id, name: 'Ada Lane' });
  assert.equal(res.body.events.length, 2);
  assert.deepEqual(
    res.body.class.map((/** @type {any} */ e) => [e.classKey, e.totalE3, e.rank]),
    [['SS', 19_000, 1]],
  );
  assert.equal(res.body.pax.totalE3, 19_000);
  assert.deepEqual([res.body.ladies, res.body.rookie], [null, null]);
  assert.equal((await api.get(`/members/${ada.id}/season-summary`)).status, 400);
  assert.equal((await api.get(`/members/999/season-summary?seasonId=${season.id}`)).status, 404);
  // A season of another club is not this member's.
  const away = aClub(db, { name: 'Away', shortName: 'away' });
  const awaySeason = aSeason(db, away.id, { year: 2026 });
  assert.equal(
    (await api.get(`/members/${ada.id}/season-summary?seasonId=${awaySeason.id}`)).status,
    404,
  );
  // A member with no events this season has empty boards.
  const cal = aMember(db, ada.clubId, { firstName: 'Cal', lastName: 'Reed' });
  const none = await api.get(`/members/${cal.id}/season-summary?seasonId=${season.id}`);
  assert.deepEqual([none.body.class, none.body.pax], [[], null]);
});

test('season ranks of an event are public and as of that event', async (t) => {
  const { url, season, first, second } = await setup(t);
  const api = apiClient(url);
  const one = await api.get(`/events/${first.id}/season-ranks`);
  assert.equal(one.status, 200);
  assert.equal(one.body.seasonId, season.id);
  assert.deepEqual(
    one.body.items.map((/** @type {any} */ r) => [r.classRank, r.classTotalE3, r.paxRank]),
    [
      [1, 10_000, 1],
      [2, 9_000, 2],
    ],
  );
  const two = await api.get(`/events/${second.id}/season-ranks`);
  assert.deepEqual(
    two.body.items.map((/** @type {any} */ r) => r.classTotalE3),
    [19_000, 19_000],
  );
  assert.equal((await api.get(`/events/${first.id}/season-ranks?x=1`)).status, 400);
  assert.equal((await api.get('/events/999/season-ranks')).status, 404);
});
