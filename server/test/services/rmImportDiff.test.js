// SPDX-License-Identifier: AGPL-3.0-only
// P9.3: after importing, the results rm stored are compared with RM 3's rescore.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRmBackup } from '../../src/domain/importers/rm/read.js';
import { createHub } from '../../src/realtime/hub.js';
import {
  buildDiffReport,
  importRmModel,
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
 */
function importAndDiff(t, b, conePenalty) {
  const db = testDb(t);
  const timing = createTimingService({ db, hub: createHub({ clock: () => 0 }), clock: () => 0 });
  const read = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(read.ok);
  const result = importRmModel(db, read.model, { conePenalty });
  rescoreImport({ db, timing }, result);
  return {
    db,
    result,
    report: buildDiffReport(db, read.model, result, { now: Date.UTC(2026, 11, 8) }),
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
