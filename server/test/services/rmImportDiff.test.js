// SPDX-License-Identifier: AGPL-3.0-only
// P9.3: after importing, the results rm stored are compared with RM 3's rescore.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { eventsRepo } from '../../src/db/repos/events.js';
import { legacyRepo } from '../../src/db/repos/legacy.js';
import { multiDayRepo } from '../../src/db/repos/multiDay.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { readRmBackup } from '../../src/domain/importers/rm/read.js';
import { storedResult } from '../../src/domain/importers/rm/settled.js';
import { createHub } from '../../src/realtime/hub.js';
import { createPointsService } from '../../src/services/points.js';
import {
  buildDiffReport,
  importRmModel,
  previewRmImport,
  rescoreImport,
  saveDiffReport,
} from '../../src/services/rmImport.js';
import { createTimingService } from '../../src/services/timing.js';
import { testDb } from '../helpers/db.js';
import { aSmallRmBackup, goldenRmBackup, rmBackupFiles } from '../helpers/rmBackup.js';
import { tempDir } from '../helpers/tmp.js';

const GOLDEN = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/golden');
const fixtures = [1, 2, 3, 4, 5].map((n) =>
  JSON.parse(readFileSync(path.join(GOLDEN, `rm-real-0${n}.json`), 'utf8')),
);

/**
 * @param {import('node:test').TestContext} t
 * @param {{ docs: import('../helpers/rmBackup.js').RmBackupDocs }} b
 * @param {'scored' | 'setting'} [conePenalty]
 * @param {number} [settleBefore]
 */
function importAndDiff(t, b, conePenalty, settleBefore) {
  const db = testDb(t);
  const timing = createTimingService({ db, hub: createHub({ clock: () => 0 }), clock: () => 0 });
  const read = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(read.ok);
  const result = importRmModel(db, read.model, { conePenalty, settleBefore });
  rescoreImport({ db, timing }, result);
  return {
    db,
    timing,
    model: read.model,
    result,
    report: buildDiffReport(db, read.model, result, {
      now: Date.UTC(2026, 11, 8),
      readWarnings: read.report.warnings,
    }),
  };
}

test('the golden events import with every difference from rm explained', (t) => {
  const { report } = importAndDiff(t, goldenRmBackup(fixtures));
  assert.equal(report.events.length, 5);
  /** @type {Record<string, Record<string, number>>} */
  const byEvent = {};
  for (const e of report.events) {
    byEvent[e.name] = {};
    for (const c of e.changes) byEvent[e.name][c.reason] = (byEvent[e.name][c.reason] ?? 0) + 1;
  }
  const unexplained = report.events.flatMap((e) =>
    e.changes
      .filter((c) => c.reason === 'unexplained')
      .map((c) => `${e.name} ${c.driver} ${c.field} ${c.rm}→${c.now}`),
  );
  assert.deepEqual(unexplained, []);
  // rm-real-03 and -05 match rm completely (KNOWN_DIFFERENCES.md).
  assert.deepEqual(byEvent['rm-real-03'], {});
  assert.deepEqual(byEvent['rm-real-05'], {});
  // rm-real-01: four best times stored before the run limit applied, and places around them.
  assert.ok(byEvent['rm-real-01'].run_limit >= 4);
  // rm-real-02: places one lower in rm for a deleted driver rm still ranked.
  assert.ok(byEvent['rm-real-02'].others > 0);
  // rm-real-04: a driver whose runs are now all DNF.
  assert.ok(byEvent['rm-real-04'].no_time > 0);
});

test('an event scored with another cone penalty than its setting keeps the published results', (t) => {
  const b = aSmallRmBackup();
  // Stored totals say 1 s per cone; the setting says 2 s (two events in the 2014 backup).
  for (const r of b.docs.runs) r.totalTime = r.rawTime + r.cones * 1;
  b.docs.participants[1].bestTime = 50.25;

  const kept = importAndDiff(t, b, 'scored').report.events[0];
  assert.deepEqual(
    [kept.conePenaltySettingMs, kept.scoredConePenaltyMs, kept.usedConePenaltyMs],
    [2000, 1000, 1000],
  );
  // The small backup stores no results for the other drivers, so only this one is checked.
  const mine = (/** @type {typeof kept} */ e) =>
    e.changes.filter((c) => c.driver === 'Driver Number2');
  assert.equal(mine(kept).filter((c) => c.field === 'bestMs').length, 0);

  const rescored = importAndDiff(t, b, 'setting').report.events[0];
  assert.equal(rescored.usedConePenaltyMs, 2000);
  const best = mine(rescored).find((c) => c.field === 'bestMs');
  assert.deepEqual(best && [best.rm, best.now, best.reason], [50250, 51250, 'cone_penalty']);
});

test('the report is saved as HTML and CSV in the data folder', (t) => {
  const b = aSmallRmBackup();
  b.docs.participants[0].bestTime = 49.0; // rm's stored best is stale: the runs say 48.9
  b.docs.participants[0].driver.firstName = '=SUM(1)';
  const { report } = importAndDiff(t, b);
  const dir = tempDir(t);
  const files = saveDiffReport(dir, report);
  assert.equal(path.dirname(files.html), path.join(dir, 'imports'));
  assert.match(path.basename(files.html), /^rm-import-20261208-000000\.html$/);
  const html = readFileSync(files.html, 'utf8');
  assert.match(html, /<title>RM 2 import: results compared<\/title>/);
  assert.match(html, /49\.000<\/td><td class="n">48\.900/);
  assert.doesNotMatch(html, /https?:\/\//);
  const csv = readFileSync(files.csv, 'utf8').split('\r\n');
  assert.equal(csv[0], 'Event date,Event,Driver,Car,Class,What,RM 2,RM 3,Why');
  const line = csv.find((l) => l.includes('Best time'));
  assert.ok(line?.includes(",'=SUM(1) Number1,"), line); // never a spreadsheet formula
  assert.ok(line?.includes('49.000,48.900'));
});

/** One driver with 10 points at event #1, and rm's standings saying so. */
function aSeasonWithStandings() {
  const b = aSmallRmBackup();
  const [member] = b.docs.members;
  b.docs.events[0].paxLeaderBoard = [
    { driver: 'Driver Number1', memberId: member._id, rank: 1, totalwDrops: 10, event1: 10 },
  ];
  return b;
}

test('standings that count events the backup has lost are named, not compared', (t) => {
  const b = aSeasonWithStandings();
  const last = b.event(b.docs.clubs[0], { eventNumber: 3, actualEventNumber: 3 });
  last.paxLeaderBoard = [{ ...b.docs.events[0].paxLeaderBoard[0], event2: 9, event3: 8 }];
  const lost = b.event(b.docs.clubs[0], { eventNumber: 2 });
  b.docs.events.pop();
  b.participant(lost, b.docs.members[0]);

  const { report } = importAndDiff(t, b);
  assert.deepEqual(
    report.standings.map((s) => [s.seasonYear, s.eventName, s.missingEvents, s.changes]),
    [[2015, last.name, [2], []]],
  );
  assert.equal(report.notes.length, 1);

  const files = saveDiffReport(tempDir(t), report);
  const csv = readFileSync(files.csv, 'utf8').split('\r\n');
  assert.match(csv[1], /^,Whole backup,,,,Read this first,,,.*Events are missing/);
  assert.equal(csv.filter((l) => l.includes('Not compared')).length, 1);
  assert.equal(csv.filter((l) => /standings.*: (place|points)/.test(l)).length, 0);
  const html = readFileSync(files.html, 'utf8');
  assert.match(html, /Events are missing/);
  assert.match(html, /Not compared\..*\(#2\)/);
});

test('standings are compared on the last points event, not on a later test day', (t) => {
  const b = aSeasonWithStandings();
  const testDay = b.event(b.docs.clubs[0], { eventNumber: 0, countForPoints: false });
  testDay.paxLeaderBoard = [
    { driver: 'Driver Number2', memberId: b.docs.members[1]._id, rank: 1, totalwDrops: 1 },
  ];
  const { report } = importAndDiff(t, b);
  assert.equal(report.standings.length, 1);
  assert.equal(report.standings[0].eventName, b.docs.events[0].name);
});

test("a test day with the lost event's number does not stand in for it", (t) => {
  const b = aSeasonWithStandings();
  b.docs.events[0].paxLeaderBoard[0].event2 = 9;
  b.event(b.docs.clubs[0], { eventNumber: 2, actualEventNumber: 2, countForPoints: false });
  const { report } = importAndDiff(t, b);
  assert.deepEqual(report.standings[0].missingEvents, [2]);
});

test('a gap in the event numbers is not a lost event: rm numbers its standings by date', (t) => {
  const b = aSeasonWithStandings();
  const [first] = b.docs.events;
  // Event #2 was deleted in rm and the season worked out again: #3 is the boards' second event.
  const third = b.event(b.docs.clubs[0], { eventNumber: 3, actualEventNumber: 2 });
  third.paxLeaderBoard = [{ ...first.paxLeaderBoard[0], event2: 9, totalwDrops: 19 }];
  const { report } = importAndDiff(t, b);
  assert.deepEqual(report.standings[0].missingEvents, []);
  assert.ok(report.standings[0].changes.length > 0);
});

test("a changed result in one season does not explain another season's standings", (t) => {
  const b = aSeasonWithStandings();
  const [club] = b.docs.clubs;
  const [member] = b.docs.members;
  b.docs.participants[0].paxPoints = 10;
  // 2014: rm stored points for the driver that the rescore doesn't give (no runs).
  b.season(club, { seasonYear: 2014 });
  const before = b.event(club, { season: 2014, date: '7/1/2014', dateInt: 20140701 });
  b.participant(before, member, { paxPoints: 10 });
  // 2015's board predates its results.
  b.docs.events[0].paxLeaderBoard[0].totalwDrops = 5;
  b.docs.events[0].paxLeaderBoard[0].event1 = 5;
  const { report } = importAndDiff(t, b);
  const total = report.standings
    .find((s) => s.seasonYear === 2015)
    ?.changes.find(
      (c) => c.memberRmId === member._id && c.board === 'pax' && c.field === 'totalE3',
    );
  assert.equal(total?.reason, 'old_copy');
});

/** @param {import('../../src/db/sqlite.js').Db} db @param {number} eventId */
const resultsOf = (db, eventId) =>
  [...participantsRepo(db).resultsByEvent(eventId)]
    .sort(([a], [b]) => a - b)
    .map(([, r]) => ({
      bestMs: r.bestMs,
      bestPaxMs: r.bestPaxMs,
      rankOverall: r.rankOverall,
      rankClass: r.rankClass,
      rankPax: r.rankPax,
      classPointsE3: r.classPointsE3,
      paxPointsE3: r.paxPointsE3,
    }));

test('events of past seasons keep every result rm stored, through recalculations too', (t) => {
  const { db, timing, model, result, report } = importAndDiff(
    t,
    goldenRmBackup(fixtures),
    'setting',
    2026,
  );
  assert.deepEqual(report.events, []);
  assert.deepEqual(report.settled, { events: 5, beforeYear: 2026 });
  for (const { rmId, eventId, conePenalty } of result.clubs[0].events) {
    assert.equal(eventsRepo(db).getById(eventId)?.resultsSettled, true);
    assert.equal(conePenalty.scoredMs, null);
    const sort = (/** @type {object[]} */ list) => list.map((x) => JSON.stringify(x)).sort();
    const stored = model.participants
      .filter((p) => p.eventId === rmId)
      .map((p) => storedResult(p.stored));
    assert.deepEqual(sort(resultsOf(db, eventId)), sort(stored));
    const before = resultsOf(db, eventId);
    const refused = timing.apply(eventId, 'recalc', {}, { actor: null });
    assert.equal(refused.ok, false);
    assert.equal(!refused.ok && refused.code, 'conflict');
    assert.deepEqual(resultsOf(db, eventId), before);
  }
  const done = createPointsService({ db }).recalcSeason(result.clubs[0].seasonIds[0], {
    timing,
    actor: null,
  });
  assert.deepEqual([done?.events, done?.settled], [0, 1]);
});

test('only seasons before the given year are settled; the current one is scored', (t) => {
  const b = aSmallRmBackup();
  const [club] = b.docs.clubs;
  // A published best that no run explains.
  Object.assign(b.docs.participants[0], { bestTime: 47, rank: 1, classPoints: 12.5 });
  b.season(club, { seasonYear: 2016 });
  const now = b.event(club, { season: 2016, date: '7/1/2016', dateInt: 20160701 });
  const entry = b.participant(now, b.docs.members[0], { bestTime: 47 });
  b.run(entry, { rawTime: 48.9 });

  const { db, result, report } = importAndDiff(t, b, 'scored', 2016);
  const [past, current] = result.clubs[0].events.map((e) => e.eventId);
  assert.deepEqual(
    [eventsRepo(db).getById(past)?.resultsSettled, resultsOf(db, past)[0].bestMs],
    [true, 47000],
  );
  assert.equal(resultsOf(db, past)[0].classPointsE3, 12500);
  assert.equal([...participantsRepo(db).resultsByEvent(past)][0][1].totalRuns, 2);
  assert.ok(
    runsRepo(db)
      .listByEvent(past)
      .every((r) => r.totalMs > 0 || r.penalty !== ''),
  );
  assert.deepEqual(
    [eventsRepo(db).getById(current)?.resultsSettled, resultsOf(db, current)[0].bestMs],
    [false, 48900],
  );
  assert.deepEqual(
    report.events.map((e) => e.eventId),
    [current],
  );
  const files = saveDiffReport(tempDir(t), report);
  assert.match(readFileSync(files.csv, 'utf8'), /Results kept,,,"1 event from before 2016 keeps/);
  assert.match(readFileSync(files.html, 'utf8'), /scored the other events again/);
});

test('reopened results are scored again, and importing again settles them', (t) => {
  const b = aSmallRmBackup();
  Object.assign(b.docs.participants[0], { bestTime: 47, rank: 1 });
  const { db, timing, model, result } = importAndDiff(t, b, 'scored', 2016);
  const [{ eventId }] = result.clubs[0].events;
  eventsRepo(db).update(eventId, { resultsSettled: false });
  assert.equal(timing.apply(eventId, 'recalc', {}, { actor: null }).ok, true);
  assert.equal(resultsOf(db, eventId)[0].bestMs, 48900);

  const again = () => {
    const r = importRmModel(db, model, {
      targets: { [b.docs.clubs[0]._id]: result.clubs[0].clubId },
      settleBefore: 2016,
    });
    rescoreImport({ db, timing }, r);
    return r;
  };
  assert.ok(again().clubs[0].events[0].settled);
  assert.equal(resultsOf(db, eventId)[0].bestMs, 47000);

  // Runs added in RM 3 after reopening are the club's correction: not settled over.
  eventsRepo(db).update(eventId, { resultsSettled: false });
  const run = runsRepo(db).listByEvent(eventId)[0];
  db.prepare('UPDATE runs SET legacy_id = NULL WHERE id = ?').run(run.id);
  assert.equal(legacyRepo(db).countOwnRuns(eventId), 1);
  const year2016 = { clock: () => Date.UTC(2016, 6, 1) };
  const read = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(read.ok);
  assert.equal(previewRmImport(db, model, read.report, year2016).clubs[0].settledEvents, 0);
  assert.equal(again().clubs[0].events[0].settled, null);
  assert.equal(eventsRepo(db).getById(eventId)?.resultsSettled, false);
  assert.equal(resultsOf(db, eventId)[0].bestMs, 48900);
});

test('a past event rm never scored is scored by RM 3', (t) => {
  const { db, result } = importAndDiff(t, aSmallRmBackup(), 'scored', 2016);
  const [{ eventId, settled }] = result.clubs[0].events;
  assert.equal(settled, null);
  assert.equal(resultsOf(db, eventId)[0].bestMs, 48900);
});

test('an import that stops before the results are written leaves nothing settled', (t) => {
  const db = testDb(t);
  const b = aSmallRmBackup();
  Object.assign(b.docs.participants[0], { bestTime: 47, rank: 1 });
  const read = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(read.ok);
  const [club] = importRmModel(db, read.model, { settleBefore: 2016 }).clubs;
  assert.ok(club.events[0].settled);
  assert.equal(eventsRepo(db).getById(club.events[0].eventId)?.resultsSettled, false);
});

test('settling a day again works out its multi-day event again', (t) => {
  const b = aSmallRmBackup();
  const [m1] = b.docs.members;
  Object.assign(b.docs.participants[0], { bestTime: 47, bestPaxTime: 40, rank: 1 });
  const day2 = b.event(b.docs.clubs[0], { date: '12/30/2015', dateInt: 20151230 });
  b.run(b.participant(day2, m1, { bestTime: 46, bestPaxTime: 39, rank: 1, axClass: 'SS' }), {
    rawTime: 46,
  });
  const { db, timing, model, result } = importAndDiff(t, b, 'scored', 2016);
  const [club] = result.clubs;
  const [first, second] = club.events.map((e) => e.eventId);
  const group = multiDayRepo(db).create({
    eventId: first,
    clubId: club.clubId,
    seasonId: club.seasonIds[0],
    name: 'Two days',
  });
  multiDayRepo(db).appendDay(group.id, second);
  const entries = participantsRepo(db);
  const entryOn = (/** @type {number} */ id) =>
    /** @type {number} */ (entries.listByEvent(id).find((p) => p.className === 'SS')?.id);
  entries.setPreviousDay(entryOn(second), entryOn(first));
  const combined = () => JSON.stringify([...entries.combinedByEvent(second)]);
  timing.recombine(group.id);
  const published = combined();
  assert.match(published, /93000/);

  eventsRepo(db).update(first, { resultsSettled: false });
  timing.apply(first, 'recalc', {}, { actor: null });
  timing.recombine(group.id);
  assert.notEqual(combined(), published);
  const r = importRmModel(db, model, {
    targets: { [b.docs.clubs[0]._id]: club.clubId },
    settleBefore: 2016,
  });
  rescoreImport({ db, timing }, r);
  assert.equal(combined(), published);
});
