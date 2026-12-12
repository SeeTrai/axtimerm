// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { aClub, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home', defaultConePenaltyMs: 1000 });
  const other = aClub(db, { name: 'Away Solo', shortName: 'away' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  aUser(db, { clubId: club.id, username: 'reg', role: 'registrar', passwordHash });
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

test('anyone can list a club’s seasons and read a season', async (t) => {
  const { url, db, club } = await setup(t);
  const season = aSeason(db, club.id, { year: 2026 });
  aSeason(db, club.id, { year: 2027 });
  const api = apiClient(url);
  const list = await api.get(`/clubs/${club.id}/seasons`);
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ s) => s.year),
    [2027, 2026],
  );
  assert.equal((await api.get(`/seasons/${season.id}`)).body.season.year, 2026);
  assert.deepEqual((await api.get(`/seasons/${season.id}/classes`)).body, { items: [] });
  assert.deepEqual((await api.get(`/seasons/${season.id}/points-tables`)).body, {
    pointsTables: { class: [], pax: [] },
  });
  assert.equal((await api.get('/clubs/999/seasons')).status, 404);
  assert.equal((await api.get('/seasons/999')).status, 404);
});

test('creating a season: blank, from a preset or copied; permissions and validation', async (t) => {
  const { url, club, other, loginAs, audits } = await setup(t);
  const path = `/clubs/${club.id}/seasons`;
  assert.equal((await apiClient(url).post(path, { year: 2026 })).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, { year: 2026 })).status, 403);
  assert.equal((await (await loginAs('away')).post(path, { year: 2026 })).status, 403);

  const admin = await loginAs('admin');
  const blank = await admin.post(path, { year: 2025 });
  assert.equal(blank.status, 201);
  assert.equal(blank.body.season.conePenaltyMs, 1000, 'starts from the club’s cone penalty');

  const preset = await admin.post(path, { year: 2026, preset: 'scca-2026' });
  assert.equal(preset.status, 201);
  const presetClasses = (await admin.get(`/seasons/${preset.body.season.id}/classes`)).body.items;
  assert.equal(presetClasses.length, 52);
  assert.equal(presetClasses.find((/** @type {any} */ c) => c.name === 'SS').paxIndexE4, 8400);

  const copy = await admin.post(path, { year: 2027, copyFromSeasonId: preset.body.season.id });
  assert.equal(copy.status, 201);
  assert.equal((await admin.get(`/seasons/${copy.body.season.id}/classes`)).body.items.length, 52);
  assert.equal(audits('season.create'), 3);

  const dup = await admin.post(path, { year: 2026 });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.fields.year, 'The club already has a 2026 season');

  const cases = [
    [{ year: 1800 }, 'year'],
    [{}, 'year'],
    [{ year: 2030, preset: 'nope' }, 'preset'],
    [{ year: 2030, preset: 'scca-2026', copyFromSeasonId: 1 }, 'preset'],
  ];
  for (const [body, field] of cases) {
    const res = await admin.post(path, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.fields[/** @type {string} */ (field)], JSON.stringify(res.body));
  }
  const awaySeason = await (await loginAs('away')).post(`/clubs/${other.id}/seasons`, {
    year: 2026,
  });
  const foreignCopy = await admin.post(path, {
    year: 2031,
    copyFromSeasonId: awaySeason.body.season.id,
  });
  assert.equal(foreignCopy.status, 400, 'cannot copy another club’s season');
  assert.ok(foreignCopy.body.error.fields.copyFromSeasonId);
});

test('season settings: change, validate, protect the year and delete', async (t) => {
  const { db, club, loginAs, audits } = await setup(t);
  const season = aSeason(db, club.id, { year: 2026 });
  aSeason(db, club.id, { year: 2027 });
  const path = `/seasons/${season.id}`;
  assert.equal((await (await loginAs('reg')).patch(path, { totalEvents: 8 })).status, 403);
  assert.equal((await (await loginAs('away')).patch(path, { totalEvents: 8 })).status, 403);

  const admin = await loginAs('admin');
  const changed = await admin.patch(path, {
    totalEvents: 8,
    classMaxEvents: 6,
    classPointsMethod: 'besttimediffpct',
    standingsTieRule: 'finishes',
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.season.classMaxEvents, 6);
  assert.equal(changed.body.season.standingsTieRule, 'finishes');
  assert.equal(changed.body.season.classPointsMethod, 'besttimediffpct');
  assert.equal(audits('season.update'), 1);

  assert.equal((await admin.patch(path, { year: 2027 })).status, 409);
  assert.equal((await admin.patch(path, {})).status, 400);
  const bad = await admin.patch(path, {
    conePenaltyMs: 1.5,
    classPointsMethod: 'votes',
    standingsTieRule: 'coin toss',
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), [
    'classPointsMethod',
    'conePenaltyMs',
    'standingsTieRule',
  ]);

  assert.equal((await (await loginAs('reg')).del(path)).status, 403);
  assert.equal((await admin.del(path)).status, 204);
  assert.equal((await admin.get(path)).status, 404);
  assert.equal(audits('season.delete'), 1);
});

test('class lists are replaced whole and validated row by row', async (t) => {
  const { db, club, loginAs, audits } = await setup(t);
  const season = aSeason(db, club.id);
  const path = `/seasons/${season.id}/classes`;
  const classes = [
    { name: 'STR', paxIndexE4: 8350, category: 'Street Touring' },
    { name: 'STR-L', paxClass: 'STR', paxIndexE4: 8350, isLadies: true },
    { name: 'FUN', paxIndexE4: 10000, isFun: true, includeInPoints: false },
  ];
  assert.equal((await (await loginAs('reg')).put(path, { classes })).status, 403);

  const admin = await loginAs('admin');
  const saved = await admin.put(path, { classes });
  assert.equal(saved.status, 200);
  assert.deepEqual(
    saved.body.items.map((/** @type {any} */ c) => [c.name, c.paxClass, c.isLadies, c.sortOrder]),
    [
      ['STR', '', false, 0],
      ['STR-L', 'STR', true, 1],
      ['FUN', '', false, 2],
    ],
  );
  assert.equal(audits('season.classes.replace'), 1);

  const bad = await admin.put(path, {
    classes: [
      { name: 'SS', paxIndexE4: 8400 },
      { name: 'ss', paxIndexE4: 99999 },
      { name: 'X', paxClass: 'NOPE', paxIndexE4: 9000 },
    ],
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), [
    'classes.1.name',
    'classes.1.paxIndexE4',
    'classes.2.paxClass',
  ]);
  const shape = await admin.put(path, { classes: [{ name: 'SS', paxIndexE4: '0.84' }] });
  assert.equal(shape.status, 400);
  assert.ok(shape.body.error.fields['classes.0.paxIndexE4']);
  // A refused list leaves the saved one alone.
  assert.equal((await admin.get(path)).body.items.length, 3);
  // A reference in other letter case is saved as the class's own name, so the group stays one.
  const cased = await admin.put(path, {
    classes: [
      { name: 'STR', paxIndexE4: 8350 },
      { name: 'STR-L', paxClass: 'str', paxIndexE4: 8350 },
    ],
  });
  assert.equal(cased.status, 200);
  assert.equal(cased.body.items[1].paxClass, 'STR');
});

test('points tables are replaced whole', async (t) => {
  const { db, club, loginAs } = await setup(t);
  const season = aSeason(db, club.id);
  const path = `/seasons/${season.id}/points-tables`;
  const tables = { class: [20, 17, 15], pax: [100, 99] };
  assert.equal((await (await loginAs('reg')).put(path, tables)).status, 403);
  const admin = await loginAs('admin');
  assert.deepEqual((await admin.put(path, tables)).body, { pointsTables: tables });
  const bad = await admin.put(path, { class: [-1], pax: [1.5] });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['class.0', 'pax.0']);
});

test('class presets are listed for club admins', async (t) => {
  const { url, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get('/class-presets')).status, 401);
  assert.equal((await (await loginAs('reg')).get('/class-presets')).status, 403);
  const res = await (await loginAs('admin')).get('/class-presets');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items[0], {
    id: 'scca-2026',
    name: 'SCCA national classes 2026',
    source: 'SCCA 2026 Solo PAX/RTP index',
    classCount: 52,
  });
});

test('season recalculation: club admins only, no body, rescores and audits', async (t) => {
  const { url, db, club, loginAs, audits } = await setup(t);
  const season = aSeason(db, club.id, { year: 2026 });
  const path = `/seasons/${season.id}/recalc`;
  assert.equal((await apiClient(url).post(path, {})).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, {})).status, 403);
  assert.equal((await (await loginAs('away')).post(path, {})).status, 403);
  const admin = await loginAs('admin');
  assert.equal((await admin.post(path, { force: true })).status, 400);
  assert.equal((await admin.post('/seasons/999/recalc', {})).status, 404);
  const done = await admin.post(path, {});
  assert.equal(done.status, 200);
  assert.deepEqual(done.body, { events: 0, settled: 0, members: 0 });
  assert.equal(audits('season.recalc'), 1);
});
