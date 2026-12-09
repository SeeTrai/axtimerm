// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointsTablesRepo } from '../../../src/db/repos/pointsTables.js';
import { seasonClassesRepo } from '../../../src/db/repos/seasonClasses.js';
import { seasonsRepo } from '../../../src/db/repos/seasons.js';
import { normalizeClass } from '../../../src/domain/classes/validate.js';
import { aClub, aSeason } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

test('create uses defaults, and list is newest first', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const seasons = seasonsRepo(db);
  const s2026 = seasons.create({ clubId: club.id, year: 2026 });
  seasons.create({
    clubId: club.id,
    year: 2027,
    conePenaltyMs: 1000,
    classPointsMethod: 'besttimediffpct',
  });
  assert.deepEqual(s2026, {
    id: s2026.id,
    clubId: club.id,
    year: 2026,
    conePenaltyMs: 2000,
    totalEvents: 0,
    classMaxEvents: 0,
    paxMaxEvents: 0,
    eventsToQualify: 0,
    classPointsMethod: 'table',
    timeCalcMethod: 'best',
    minClassPoints: 0,
    minPaxPoints: 0,
    standingsTieRule: 'rm',
  });
  assert.deepEqual(
    seasons.listByClub(club.id).map((s) => [s.year, s.conePenaltyMs, s.classPointsMethod]),
    [
      [2027, 1000, 'besttimediffpct'],
      [2026, 2000, 'table'],
    ],
  );
  assert.deepEqual(seasons.getByYear(club.id, 2026), s2026);
  assert.equal(seasons.getByYear(club.id, 1999), null);
});

test('a club has one season per year, but two clubs can share a year', (t) => {
  const db = testDb(t);
  const [a, b] = [aClub(db), aClub(db)];
  aSeason(db, a.id, { year: 2026 });
  aSeason(db, b.id, { year: 2026 });
  assert.throws(() => aSeason(db, a.id, { year: 2026 }), /UNIQUE/);
});

test('update changes only the given fields; remove deletes classes too', (t) => {
  const db = testDb(t);
  const season = aSeason(db, aClub(db).id, { year: 2026 });
  const seasons = seasonsRepo(db);
  const updated = seasons.update(season.id, { classMaxEvents: 6, year: 2027 });
  assert.equal(updated?.classMaxEvents, 6);
  assert.equal(updated?.year, 2027);
  assert.equal(updated?.conePenaltyMs, 2000);
  assert.deepEqual(seasons.update(season.id, {}), updated);
  seasonClassesRepo(db).replaceAll(season.id, [normalizeClass({ name: 'SS' })]);
  assert.equal(seasons.remove(season.id), true);
  assert.equal(seasons.remove(season.id), false);
  assert.deepEqual(seasonClassesRepo(db).list(season.id), []);
});

test('replaceAll keeps list order and replaces the previous list', (t) => {
  const db = testDb(t);
  const season = aSeason(db, aClub(db).id);
  const classes = seasonClassesRepo(db);
  classes.replaceAll(season.id, [normalizeClass({ name: 'OLD' })]);
  const saved = classes.replaceAll(season.id, [
    normalizeClass({ name: 'STR', paxIndexE4: 8350, category: 'Street Touring' }),
    normalizeClass({ name: 'STR-L', paxClass: 'STR', paxIndexE4: 8350, isLadies: true }),
    normalizeClass({ name: 'FUN', isFun: true, includeInPoints: false }),
  ]);
  assert.deepEqual(
    saved.map(({ name, sortOrder, isLadies, isFun, includeInPoints, paxClass }) => ({
      name,
      sortOrder,
      isLadies,
      isFun,
      includeInPoints,
      paxClass,
    })),
    [
      {
        name: 'STR',
        sortOrder: 0,
        isLadies: false,
        isFun: false,
        includeInPoints: true,
        paxClass: '',
      },
      {
        name: 'STR-L',
        sortOrder: 1,
        isLadies: true,
        isFun: false,
        includeInPoints: true,
        paxClass: 'STR',
      },
      {
        name: 'FUN',
        sortOrder: 2,
        isLadies: false,
        isFun: true,
        includeInPoints: false,
        paxClass: '',
      },
    ],
  );
});

test('replaceAll is all or nothing', (t) => {
  const db = testDb(t);
  const season = aSeason(db, aClub(db).id);
  const classes = seasonClassesRepo(db);
  classes.replaceAll(season.id, [normalizeClass({ name: 'KEEP' })]);
  assert.throws(
    () =>
      classes.replaceAll(season.id, [normalizeClass({ name: 'A' }), normalizeClass({ name: 'A' })]),
    /UNIQUE/,
  );
  assert.deepEqual(
    classes.list(season.id).map((c) => c.name),
    ['KEEP'],
  );
});

test('points tables round-trip by position', (t) => {
  const db = testDb(t);
  const season = aSeason(db, aClub(db).id);
  const points = pointsTablesRepo(db);
  assert.deepEqual(points.get(season.id), { class: [], pax: [] });
  points.replace(season.id, { class: [20, 17, 15], pax: [100, 99] });
  assert.deepEqual(points.replace(season.id, { class: [10, 8], pax: [] }), {
    class: [10, 8],
    pax: [],
  });
});

test('copyFrom duplicates settings, classes and points tables into a new year', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const seasons = seasonsRepo(db);
  const source = seasons.create({
    clubId: club.id,
    year: 2026,
    conePenaltyMs: 1000,
    paxMaxEvents: 5,
  });
  seasonClassesRepo(db).replaceAll(source.id, [
    normalizeClass({ name: 'SS', paxIndexE4: 8400 }),
    normalizeClass({ name: 'FUN', isFun: true }),
  ]);
  pointsTablesRepo(db).replace(source.id, { class: [20, 17], pax: [100] });

  const copy = seasons.copyFrom(source.id, 2027);
  assert.equal(copy.year, 2027);
  assert.equal(copy.conePenaltyMs, 1000);
  assert.equal(copy.paxMaxEvents, 5);
  const full = seasons.getWithClasses(copy.id);
  assert.deepEqual(
    full?.classes.map((c) => [c.name, c.paxIndexE4, c.isFun]),
    [
      ['SS', 8400, false],
      ['FUN', 10000, true],
    ],
  );
  assert.deepEqual(full?.pointsTables, { class: [20, 17], pax: [100] });
  // The copy is independent of the source.
  seasonClassesRepo(db).replaceAll(copy.id, []);
  assert.equal(seasonClassesRepo(db).list(source.id).length, 2);
  assert.throws(() => seasons.copyFrom(source.id, 2027), /UNIQUE/);
  assert.throws(() => seasons.copyFrom(999, 2030), /not found/);
});
