// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { memberCarsRepo } from '../../src/db/repos/memberCars.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { pointsTablesRepo } from '../../src/db/repos/pointsTables.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { seasonClassesRepo } from '../../src/db/repos/seasonClasses.js';
import { seasonsRepo } from '../../src/db/repos/seasons.js';
import { syncLinksRepo } from '../../src/db/repos/syncLinks.js';
import { usersRepo } from '../../src/db/repos/users.js';
import { readRmBackup } from '../../src/domain/importers/rm/read.js';
import { createHub } from '../../src/realtime/hub.js';
import {
  importRmModel,
  readRmBackupFrom,
  rescoreImport,
  rmBackupFilesFromZip,
  targetProblem,
} from '../../src/services/rmImport.js';
import { createTimingService } from '../../src/services/timing.js';
import { testDb } from '../helpers/db.js';
import { aSmallRmBackup, rmBackupFiles, rmBackupZip } from '../helpers/rmBackup.js';
import { tempDir } from '../helpers/tmp.js';

test('reads a zip as rm wrote it, a zipped folder, and an unzipped folder', (t) => {
  const { docs } = aSmallRmBackup();
  const dir = tempDir(t);

  const flat = path.join(dir, 'axtime-backup_flat.zip');
  writeFileSync(flat, rmBackupZip(docs));
  const nested = path.join(dir, 'nested.zip');
  writeFileSync(nested, rmBackupZip(docs, { folder: 'axtime-backup_After_Round_10' }));
  const folder = path.join(dir, 'unzipped');
  mkdirSync(folder);
  for (const [name, text] of Object.entries(rmBackupFiles(docs))) {
    writeFileSync(path.join(folder, name), text);
  }
  writeFileSync(path.join(folder, 'notes.txt'), 'ignored');

  for (const source of [flat, nested, folder]) {
    const result = readRmBackupFrom(source);
    assert.ok(result.ok, source);
    assert.equal(result.report.counts.runs, 4, source);
  }
});

test('ignores Mac resource forks and other files in the zip', () => {
  const files = rmBackupFiles(aSmallRmBackup().docs);
  /** @type {Record<string, Uint8Array>} */
  const entries = { '__MACOSX/._runs.json': strToU8('junk'), 'settings.json': strToU8('{}') };
  for (const [name, text] of Object.entries(files)) entries[name] = strToU8(text);
  const loaded = rmBackupFilesFromZip(zipSync(entries));
  assert.ok(loaded.ok);
  assert.deepEqual(Object.keys(loaded.files).sort(), Object.keys(files).sort());
});

test('refuses a zip that is not a backup, holds two backups, or unpacks too far', () => {
  assert.equal(rmBackupFilesFromZip(strToU8('not a zip')).ok, false);
  assert.equal(rmBackupFilesFromZip(zipSync({ 'a.txt': strToU8('x') })).ok, false);

  const files = rmBackupFiles(aSmallRmBackup().docs);
  /** @type {Record<string, Uint8Array>} */
  const two = {};
  for (const [name, text] of Object.entries(files)) {
    two[`one/${name}`] = strToU8(text);
    two[`two/${name}`] = strToU8(text);
  }
  assert.deepEqual(rmBackupFilesFromZip(zipSync(two)), {
    ok: false,
    problem: 'The zip holds more than one backup. Zip one backup at a time.',
  });

  // 40 MB of spaces compresses to a few KB: far beyond what a real backup expands to.
  const bomb = zipSync(
    { 'versions.json': new Uint8Array(40 * 1024 * 1024).fill(32) },
    { level: 9 },
  );
  const refused = rmBackupFilesFromZip(bomb);
  assert.equal(refused.ok, false);
  assert.match('problem' in refused ? refused.problem : '', /far more than its size/);
});

// --- P9.2: writing the backup into the database ---

/** @param {ReturnType<typeof aSmallRmBackup>} b */
function modelOf(b) {
  const read = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(read.ok);
  return read.model;
}

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t);
  const timing = createTimingService({ db, hub: createHub({ clock: () => 0 }), clock: () => 0 });
  return { db, timing };
}

/** @param {import('../../src/db/sqlite.js').Db} db @param {string} sql @param {...any} args */
const rows = (db, sql, ...args) =>
  db
    .prepare(sql)
    .all(...args)
    .map((r) => ({ ...r }));
/** @param {import('../../src/db/sqlite.js').Db} db @param {string} table */
const countOf = (db, table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n);

test('imports a club with its users, members, season, event, entries, runs and times', (t) => {
  const { db, timing } = setup(t);
  const b = aSmallRmBackup();
  const result = importRmModel(db, modelOf(b), { actor: 'owner' });
  rescoreImport({ db, timing }, result);

  assert.equal(result.clubs.length, 1);
  const [club] = result.clubs;
  assert.equal(club.created, true);
  assert.deepEqual(club.counts, {
    clubs: { created: 1, updated: 0 },
    users: { created: 1, updated: 0 },
    members: { created: 3, updated: 0 },
    seasons: { created: 1, updated: 0 },
    events: { created: 1, updated: 0 },
    participants: { created: 3, updated: 0 },
    runs: { created: 4, updated: 0 },
    times: { created: 1, updated: 0 },
  });

  const clubRow = clubsRepo(db).getById(club.clubId);
  assert.deepEqual([clubRow?.name, clubRow?.shortName], ['Sample Valley Autocross', 'sva']);

  const [user] = usersRepo(db).listForClub(club.clubId);
  assert.equal(user.role, 'club_admin');
  assert.equal(usersRepo(db).getPasswordHash(user.id), null);
  assert.equal(user.mustChangePassword, true);

  const [season] = seasonsRepo(db).listByClub(club.clubId);
  assert.equal(season.year, 2015);
  assert.equal(season.conePenaltyMs, 2000);
  const classes = seasonClassesRepo(db).list(season.id);
  assert.deepEqual(
    classes.map((c) => [c.name, c.paxIndexE4, c.isLadies, c.isFun, c.includeInPoints]),
    [
      ['SS', 8570, false, false, true],
      ['SSL', 8570, true, false, true],
      ['STR', 8380, false, false, true],
      ['FUN', 10000, false, true, false],
    ],
  );
  assert.deepEqual(pointsTablesRepo(db).get(season.id).class, [10, 9, 8, 7, 6]);

  const member = membersRepo(db).listAll(club.clubId)[0];
  assert.equal(member.email, 'driver1@example.test');
  assert.equal(memberCarsRepo(db).list(member.id)[0].make, 'Mazda');

  const [event] = eventsRepo(db).listByClub(club.clubId);
  assert.equal(event.date, '2015-07-01');
  assert.equal(event.conePenaltyMs, 2000);
  assert.equal(event.isLive, false);
  assert.deepEqual(
    runGroupsRepo(db)
      .list(event.id)
      .map((g) => [g.name, g.color]),
    [
      ['Red', '#d32f2f'],
      ['Blue', '#1976d2'],
    ],
  );

  // Rescored: best times, totals and the driver's own run numbers come from RM 3's engine.
  const results = participantsRepo(db).resultsByEvent(event.id);
  const byName = new Map(
    participantsRepo(db)
      .listByEvent(event.id)
      .map((p) => [`${p.firstName} ${p.lastName}`, results.get(p.id)]),
  );
  assert.equal(byName.get('Driver Number1')?.bestMs, 48900);
  assert.equal(byName.get('Driver Number2')?.bestMs, 51250); // 49.25 s + 1 cone at 2 s
  assert.equal(byName.get('Driver Number2')?.bestPaxMs, Math.floor((51250 * 8380) / 10000));
  assert.equal(byName.get('Second Number3')?.bestMs, 0); // only a DNF
  const runs = runsRepo(db).listByEvent(event.id);
  assert.deepEqual(
    runs.map((r) => [r.runNumber, r.driverRunNumber, r.rawMs, r.cones, r.penalty]),
    [
      [1, 1, 50500, 0, ''],
      [2, 1, 49250, 1, ''],
      [3, 1, 52000, 0, 'dnf'],
      [4, 2, 48900, 0, ''],
    ],
  );
  const times = rows(db, 'SELECT source, kind, raw_ms, run_id FROM timer_events');
  assert.deepEqual(times, [
    { source: 'import', kind: 'finish', raw_ms: 50500, run_id: runs[0].id },
  ]);
  assert.equal(rows(db, "SELECT action FROM audit_log WHERE action = 'rm.import'").length, 1);
});

test('importing the same backup again updates rows instead of adding copies', (t) => {
  const { db, timing } = setup(t);
  const b = aSmallRmBackup();
  rescoreImport({ db, timing }, importRmModel(db, modelOf(b)));
  const before = [
    'clubs',
    'users',
    'members',
    'seasons',
    'events',
    'participants',
    'runs',
    'timer_events',
  ].map((table) => countOf(db, table));

  // The newer backup: a renamed driver, one more run, one entry gone.
  b.docs.participants[0].driver.lastName = 'Renamed';
  b.run(b.docs.participants[1], { rawTime: 47.5 });
  const gone = b.docs.participants.pop();
  b.docs.runs = b.docs.runs.filter((r) => r.participantId !== gone?._id);
  const again = importRmModel(db, modelOf(b));
  rescoreImport({ db, timing }, again);

  const [club] = again.clubs;
  assert.equal(club.created, false);
  assert.equal(club.counts.members.updated, 3);
  assert.equal(club.counts.participants.updated, 2);
  const after = [
    'clubs',
    'users',
    'members',
    'seasons',
    'events',
    'participants',
    'runs',
    'timer_events',
  ].map((table) => countOf(db, table));
  assert.deepEqual(after, [before[0], before[1], before[2], before[3], before[4], 2, 4, 1]);
  const [event] = eventsRepo(db).listByClub(club.clubId);
  assert.ok(
    participantsRepo(db)
      .listByEvent(event.id)
      .some((p) => p.lastName === 'Renamed'),
  );
});

test('an event with runs added in RM 3 keeps its entries and runs when a newer backup drops a driver', (t) => {
  const { db, timing } = setup(t);
  const b = aSmallRmBackup();
  rescoreImport({ db, timing }, importRmModel(db, modelOf(b)));
  // Stands for a run entered in RM 3 after the import: it has no rm id.
  const first = b.docs.participants[0];
  const [own] = rows(
    db,
    'SELECT r.id FROM runs r JOIN participants p ON p.id = r.participant_id WHERE p.legacy_id = ?',
    first._id,
  );
  db.prepare('UPDATE runs SET legacy_id = NULL WHERE id = ?').run(own.id);

  b.docs.participants.shift();
  b.docs.runs = b.docs.runs.filter((r) => r.participantId !== first._id);
  const again = importRmModel(db, modelOf(b));
  assert.equal(again.warnings.find((w) => w.code === 'runs_added_since')?.count, 1);
  assert.equal(rows(db, 'SELECT id FROM runs WHERE id = ?', own.id).length, 1);
  assert.equal(rows(db, 'SELECT id FROM participants WHERE legacy_id = ?', first._id).length, 1);
});

test('a club holds one rm club: conflicting targets are refused before anything is written', (t) => {
  const { db } = setup(t);
  const own = clubsRepo(db).create({ name: 'My Club', shortName: 'mine' });
  const other = clubsRepo(db).create({ name: 'Other Club', shortName: 'other' });
  const b = aSmallRmBackup();
  const second = b.club({ name: 'Second Club', shortName: 'SC' });
  const rmId = b.docs.clubs[0]._id;
  const model = modelOf(b);

  // Two rm clubs into one club.
  assert.equal(
    targetProblem(db, model, { [rmId]: own.id, [second._id]: own.id })?.rmId,
    second._id,
  );
  assert.throws(
    () => importRmModel(db, model, { targets: { [rmId]: own.id, [second._id]: own.id } }),
    /cannot go into one club/,
  );
  assert.equal(countOf(db, 'events'), 0);

  importRmModel(db, model, { targets: { [rmId]: own.id }, only: [rmId] });
  // A club that holds another rm club, and an rm club sent somewhere else than before.
  assert.match(
    targetProblem(db, model, { [second._id]: own.id }, [second._id])?.message ?? '',
    /already holds another/,
  );
  assert.match(targetProblem(db, model, { [rmId]: other.id })?.message ?? '', /before/);
  assert.equal(targetProblem(db, model, { [rmId]: own.id }), null);
});

test('imports into a club made by the setup wizard and keeps its name and URL', (t) => {
  const { db } = setup(t);
  const own = clubsRepo(db).create({ name: 'My Club', shortName: 'mine' });
  const b = aSmallRmBackup();
  const result = importRmModel(db, modelOf(b), { targets: { [b.docs.clubs[0]._id]: own.id } });
  assert.equal(result.clubs[0].clubId, own.id);
  assert.equal(result.clubs[0].created, false);
  assert.equal(clubsRepo(db).getById(own.id)?.shortName, 'mine');
  assert.equal(countOf(db, 'clubs'), 1);
  // A second import finds the club by its rm id, whatever the targets say.
  assert.equal(importRmModel(db, modelOf(b)).clubs[0].clubId, own.id);
});

test('a new club whose short name is taken gets a numbered one', (t) => {
  const { db } = setup(t);
  clubsRepo(db).create({ name: 'Someone Else', shortName: 'sva' });
  const result = importRmModel(db, modelOf(aSmallRmBackup()));
  assert.equal(clubsRepo(db).getById(result.clubs[0].clubId)?.shortName, 'sva-2');
});

test('a season already used in RM 3 keeps its settings; only missing classes are added', (t) => {
  const { db } = setup(t);
  const own = clubsRepo(db).create({ name: 'My Club', shortName: 'mine' });
  const season = seasonsRepo(db).create({ clubId: own.id, year: 2015, conePenaltyMs: 1000 });
  seasonClassesRepo(db).replaceAll(season.id, [
    {
      name: 'SS',
      paxClass: '',
      paxIndexE4: 8200,
      category: '',
      description: '',
      isLadies: false,
      isStock: false,
      isFun: false,
      includeInPoints: true,
    },
  ]);
  eventsRepo(db).create({
    clubId: own.id,
    seasonId: season.id,
    name: 'Own',
    date: '2015-12-01',
    conePenaltyMs: 1000,
  });
  const b = aSmallRmBackup();
  const result = importRmModel(db, modelOf(b), { targets: { [b.docs.clubs[0]._id]: own.id } });
  assert.equal(seasonsRepo(db).getById(season.id)?.conePenaltyMs, 1000);
  const classes = seasonClassesRepo(db).list(season.id);
  assert.deepEqual(
    classes.map((c) => [c.name, c.paxIndexE4]),
    [
      ['SS', 8200],
      ['SSL', 8570],
      ['STR', 8380],
      ['FUN', 10000],
    ],
  );
  assert.equal(result.warnings.find((w) => w.code === 'season_kept')?.count, 1);

  // Importing again finds the season by its rm id now, and still keeps its settings.
  importRmModel(db, modelOf(b));
  assert.equal(seasonsRepo(db).getById(season.id)?.conePenaltyMs, 1000);
  assert.equal(seasonClassesRepo(db).list(season.id)[0].paxIndexE4, 8200);
});

test('a year with events but no season settings gets a season with the classes driven', (t) => {
  const { db } = setup(t);
  const b = aSmallRmBackup();
  b.docs.seasons = [];
  const result = importRmModel(db, modelOf(b));
  const [season] = seasonsRepo(db).listByClub(result.clubs[0].clubId);
  assert.equal(season.year, 2015);
  assert.deepEqual(
    seasonClassesRepo(db)
      .list(season.id)
      .map((c) => c.name),
    ['SS', 'SSL', 'STR'],
  );
});

test('a failure rolls back the whole club', (t) => {
  const { db } = setup(t);
  const model = modelOf(aSmallRmBackup());
  // A run pointing at a driver the import doesn't know: the insert fails late, after the club,
  // members, season, event and entries were written.
  model.runs.push({
    ...model.runs[0],
    id: 'f'.repeat(24),
    participantId: 'missing',
    runNumber: 99,
  });
  assert.throws(() => importRmModel(db, model));
  for (const table of ['clubs', 'users', 'members', 'seasons', 'events', 'participants', 'runs']) {
    assert.equal(countOf(db, table), 0, table);
  }
});

test('the club’s RM 2.3 cloud key is kept, to claim its old cloud backups when it links to live', (t) => {
  const { db } = setup(t);
  const b = aSmallRmBackup();
  b.docs.clubs[0].cloudKey = ' old-cloud-key-123 ';
  const [club] = importRmModel(db, modelOf(b)).clubs;
  assert.equal(syncLinksRepo(db).rm2Key(club.clubId), 'old-cloud-key-123');

  const { db: other } = setup(t);
  const none = aSmallRmBackup();
  const [plain] = importRmModel(other, modelOf(none)).clubs;
  assert.equal(syncLinksRepo(other).rm2Key(plain.clubId), null);
});
