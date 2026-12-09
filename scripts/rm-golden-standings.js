// SPDX-License-Identifier: AGPL-3.0-only

// Turns one season of a real RM 2.x backup into an anonymized golden fixture for the season
// standings (conversion/phase-07-season-championship.md, P7.1). The fixture holds what each
// member earned at each counting event (as rm stored it on the participants) and the standings rm
// stored on the season's last counting event (classLeaderBoard, paxLeaderBoard). Names, member
// ids, dates and event names never leave the backup; members become 1, 2, … in the order rm
// created them.
//
// Usage (run it where the backup is; the backup itself never goes into this repo):
//   node scripts/rm-golden-standings.js <backupDir> --list
//   node scripts/rm-golden-standings.js <backupDir> --out <dir> --season 2015=rm-season-01
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findPersonalData, personalStrings, readRmBackup } from './rm-golden-fixtures.js';

const GENERATOR = 'scripts/rm-golden-standings.js';

/** rm stored points as floats with up to 3 decimals; the new model keeps points × 1000. */
const toE3 = (/** @type {number | null | undefined} */ points) => Math.round((points ?? 0) * 1000);

/** @param {string} a @param {string} b */
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {number} n */
const pad3 = (n) => String(n).padStart(3, '0');

/**
 * The season's counting events in rm's order (date, as rm sorted them).
 * @param {import('./rm-golden-fixtures.js').RmBackup} backup
 * @param {number} year
 */
const countingEvents = (backup, year) =>
  backup.events
    .filter((e) => e.season === year && e.countForPoints)
    .sort((a, b) => a.dateInt - b.dateInt || byString(a._id, b._id));

/**
 * @param {import('./rm-golden-fixtures.js').RmBackup} backup
 * @param {number} year
 * @param {{ name: string }} options
 */
export function buildStandingsFixture(backup, year, { name }) {
  const season = backup.seasons.find((s) => s.seasonYear === year);
  if (!season) throw new Error(`No season ${year} in the backup`);
  const events = countingEvents(backup, year);
  if (events.length === 0) throw new Error(`No counting events in ${year}`);
  /** @type {string[]} */
  const notes = [];

  const eventId = new Map(events.map((e, i) => [e._id, i + 1]));
  const parts = backup.participants
    .filter((p) => eventId.has(p.eventId))
    .sort(
      (a, b) =>
        byString(String(a.memberId ?? ''), String(b.memberId ?? '')) || byString(a._id, b._id),
    );
  // Members in creation order (Mongo ObjectIds start with a timestamp).
  const memberIds = [
    ...new Set(
      parts
        .map((p) => p.memberId)
        .filter((m) => m != null)
        .map(String),
    ),
  ].sort(byString);
  const mid = new Map(memberIds.map((m, i) => [m, i + 1]));
  const nonMembers = parts.filter((p) => p.memberId == null).length;
  if (nonMembers > 0)
    notes.push(`${nonMembers} participant(s) without a member (they never score).`);

  const rows = parts
    .map((p) => {
      const memberId = p.memberId == null ? null : (mid.get(String(p.memberId)) ?? null);
      const className = String(p.axClass?.name ?? '');
      return {
        eventId: /** @type {number} */ (eventId.get(p.eventId)),
        memberId,
        name: memberId === null ? 'Non-member' : `Driver ${pad3(memberId)}`,
        className,
        paxClass: String(p.axClass?.paxClass ?? '').trim(),
        // rm's own test for FUN (lib/leaderboard2.js): "fun" anywhere in the class name.
        isFun: className.toLowerCase().includes('fun'),
        classPointsE3: toE3(p.classPoints),
        paxPointsE3: toE3(p.paxPoints),
        classPlace: Number(p.rankClass) || 0,
        paxPlace: Number(p.rankPax) || 0,
      };
    })
    .sort((a, b) => a.eventId - b.eventId || (a.memberId ?? 0) - (b.memberId ?? 0));

  const last = events[events.length - 1];
  // A golden test needs rm's own answer: a last event without stored boards has none.
  if (!Array.isArray(last.classLeaderBoard) || !Array.isArray(last.paxLeaderBoard)) {
    throw new Error(`The last counting event of ${year} has no stored standings`);
  }
  /** @param {any[]} board @param {boolean} isClass */
  const expectedOf = (board, isClass) =>
    board
      .map((r) => {
        /** @type {Record<number, number>} */
        const perEventE3 = {};
        for (let i = 1; i <= events.length; i++) {
          const v = r[`event${i}`];
          if (typeof v === 'number' && v >= 0) perEventE3[i] = toE3(v);
        }
        return {
          memberId: mid.get(String(r.memberId)) ?? null,
          classKey: isClass ? String(r.axClass ?? '') : '',
          perEventE3,
          totalE3: toE3(r.total),
          totalWithDropsE3: toE3(r.totalwDrops),
          eventCount: r.eventCount ?? 0,
          rank: r.rank ?? 0,
          priorRank: r.priorRank ?? -1,
        };
      })
      .sort(
        (a, b) =>
          byString(a.classKey, b.classKey) ||
          a.rank - b.rank ||
          (a.memberId ?? 0) - (b.memberId ?? 0),
      );

  return {
    fixture: name,
    description: `${events.length} counting events, ${memberIds.length} members`,
    source: `${GENERATOR} from an rm ${backup.versions?.version ?? '2.x'} backup`,
    notes,
    season: {
      classMaxEvents: season.classMaxEvents ?? 0,
      paxMaxEvents: season.paxMaxEvents ?? 0,
      eventsToQualify: season.eventsToQualify ?? 0,
    },
    // Dates are not copied; the order is what counts.
    events: events.map((_, i) => ({ id: i + 1, date: `e${pad3(i + 1)}` })),
    rows,
    expected: {
      class: expectedOf(last.classLeaderBoard, true),
      pax: expectedOf(last.paxLeaderBoard, false),
    },
  };
}

/**
 * One row per line, so the fixture diffs well.
 * @param {ReturnType<typeof buildStandingsFixture>} f
 */
export function formatStandingsFixture(f) {
  /** @param {any[]} rows @param {string} indent */
  const list = (rows, indent) =>
    rows.length === 0
      ? '[]'
      : `[\n${rows.map((r) => `${indent}  ${JSON.stringify(r)}`).join(',\n')}\n${indent}]`;
  const { rows, expected, ...head } = f;
  const lines = Object.entries(head).map(
    ([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`,
  );
  lines.push(`  "rows": ${list(rows, '  ')}`);
  lines.push(
    `  "expected": {\n    "class": ${list(expected.class, '    ')},\n    "pax": ${list(expected.pax, '    ')}\n  }`,
  );
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** @param {string[]} argv */
export function main(argv) {
  const [dir, ...rest] = argv;
  if (!dir) {
    console.error(
      'Usage: rm-golden-standings.js <backupDir> --list | --out <dir> --season <year>=<name> [--allow-class <label>]',
    );
    return 2;
  }
  const backup = readRmBackup(dir);
  if (rest.includes('--list')) {
    for (const s of [...backup.seasons].sort((a, b) => a.seasonYear - b.seasonYear)) {
      const events = countingEvents(backup, s.seasonYear);
      const withBoards = events.filter((e) => (e.classLeaderBoard ?? []).length > 0).length;
      console.log(
        `${s.seasonYear}  counting events=${events.length} (with stored standings: ${withBoards})  classMax=${s.classMaxEvents ?? 0}  paxMax=${s.paxMaxEvents ?? 0}  toQualify=${s.eventsToQualify ?? 0}`,
      );
    }
    return 0;
  }
  const outIdx = rest.indexOf('--out');
  const out = outIdx >= 0 ? rest[outIdx + 1] : '';
  const picks = rest.flatMap((a, i) => (rest[i - 1] === '--season' ? [a] : []));
  if (!out || picks.length === 0) {
    console.error('Give --out <dir> and at least one --season <year>=<name>.');
    return 2;
  }
  // A class label that happens to equal something personal (a common class like SSM matching
  // someone's initials or user name) can be let through after a person has looked at it.
  const allowed = new Set(
    rest.flatMap((a, i) => (rest[i - 1] === '--allow-class' ? [a.trim().toLowerCase()] : [])),
  );
  const personal = personalStrings(backup);
  mkdirSync(out, { recursive: true });
  for (const pick of picks) {
    const [year, name] = pick.split('=');
    if (!name) {
      console.error(`--season ${pick}: expected <year>=<name>.`);
      return 1;
    }
    const fixture = buildStandingsFixture(backup, Number(year), { name });
    const labels = new Set(fixture.rows.flatMap((r) => [r.className, r.paxClass]));
    const leaks = findPersonalData(fixture, personal).filter(
      (v) => !(labels.has(v) && allowed.has(v.trim().toLowerCase())),
    );
    if (leaks.length > 0) {
      const shown = [...new Set(leaks.filter((v) => labels.has(v)))];
      console.error(`${name}: ${leaks.length} value(s) match personal data; nothing written.`);
      if (shown.length > 0) {
        console.error(
          `  class labels among them: ${shown.join(', ')}. If a label is only a class name, check it and pass --allow-class <label>.`,
        );
      }
      return 1;
    }
    writeFileSync(path.join(out, `${name}.json`), formatStandingsFixture(fixture));
    console.log(`${name}: ${fixture.description}, ${fixture.rows.length} rows`);
    for (const note of fixture.notes) console.log(`  note: ${note}`);
  }
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
