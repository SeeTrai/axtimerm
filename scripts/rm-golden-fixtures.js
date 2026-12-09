// SPDX-License-Identifier: AGPL-3.0-only

// Turns events from a real RM 2.x backup into anonymized golden fixtures for the scoring engine
// (conversion/phase-04a-scoring-engine.md, P4A.5). Each fixture holds the event's inputs and the
// results rm stored for it, converted to integer ms. Names, emails, cars, club, event names,
// locations, dates and car numbers never leave the backup; the fixture uses generated ids.
//
// Usage (run it where the backup is; the backup itself never goes into this repo):
//   node scripts/rm-golden-fixtures.js <backupDir> --list
//   node scripts/rm-golden-fixtures.js <backupDir> --out <dir> --event 2015-01-18=rm-real-01 [...]
// <backupDir> is an unzipped rm backup (events.json, runs.json, participants.json, ...).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const GENERATOR = 'scripts/rm-golden-fixtures.js';

/**
 * Reads one rm backup file. rm wrote some collections as a JSON array and others (events, runs)
 * as one JSON document per line.
 * @param {string} file
 * @returns {any[]}
 */
export function readCollection(file) {
  const text = readFileSync(file, 'utf8').trim();
  if (text === '') return [];
  if (text.startsWith('[')) return JSON.parse(text);
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

/**
 * @typedef {{ versions: any, events: any[], seasons: any[], participants: any[], runs: any[],
 *   ttods: any[], members: any[], clubs: any[], users: any[] }} RmBackup
 */

/**
 * @param {string} dir
 * @returns {RmBackup}
 */
export function readRmBackup(dir) {
  /** @param {string} name */
  const read = (name) => {
    try {
      return readCollection(path.join(dir, `${name}.json`));
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return [];
      throw err;
    }
  };
  const versions = JSON.parse(readFileSync(path.join(dir, 'versions.json'), 'utf8'));
  return {
    versions,
    events: read('events'),
    seasons: read('seasons'),
    participants: read('participants'),
    runs: read('runs'),
    ttods: read('ttods'),
    members: read('members'),
    clubs: read('clubs'),
    users: read('users'),
  };
}

/** rm stored times as float seconds; the new engine uses integer ms (AGENTS.md §2.3). */
const toMs = (/** @type {number | null | undefined} */ seconds) =>
  Math.round((seconds ?? 0) * 1000);

/** @param {number} n @param {number} width */
const pad = (n, width) => String(n).padStart(width, '0');

/** @param {string} a @param {string} b */
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * rm kept three booleans; the new model has one penalty field. Rerun wins, then DNF, then off.
 * @param {any} run
 */
function penaltyOf(run) {
  if (run.getsRerun) return 'rerun';
  if (run.isDnf) return 'dnf';
  if (run.isOff) return 'off';
  return '';
}

/**
 * The cone penalty the stored totals were actually computed with, when every coned run agrees.
 * rm didn't rescore when an event's cone penalty was edited later, so the setting can lie.
 * @param {any[]} runs
 * @returns {number | null} ms
 */
function impliedConePenaltyMs(runs) {
  const seen = new Set();
  for (const run of runs) {
    if (run.cones > 0 && run.rawTime > 0 && run.totalTime > 0) {
      seen.add(Math.round(((run.totalTime - run.rawTime) * 1000) / run.cones));
    }
  }
  return seen.size === 1 ? [...seen][0] : null;
}

/**
 * Builds one anonymized golden fixture from an event in the backup.
 * @param {RmBackup} backup
 * @param {string} eventId rm event _id
 * @param {{ name: string, description?: string }} options
 */
export function buildGoldenFixture(backup, eventId, { name, description = '' }) {
  const event = backup.events.find((e) => e._id === eventId);
  if (!event) throw new Error(`No event ${eventId} in the backup`);
  const season = backup.seasons.find((s) => s.seasonYear === event.season);
  /** @type {string[]} */
  const notes = [];

  // Participants in creation order (Mongo ObjectIds start with a timestamp). rm's sorts were
  // unstable and kept that order for ties, so the fixture keeps it too.
  const participants = backup.participants
    .filter((p) => p.eventId === eventId)
    .sort((a, b) => byString(a._id, b._id));
  /** @type {Map<string, string>} */
  const pid = new Map();
  participants.forEach((p, i) => {
    pid.set(p._id, `p${pad(i + 1, 3)}`);
  });

  const eventRuns = backup.runs.filter((r) => r.eventId === eventId);
  const runs = eventRuns
    .filter((r) => pid.has(r.participantId))
    .sort((a, b) => a.runNumber - b.runNumber || byString(a._id, b._id));
  const orphans = eventRuns.length - runs.length;
  if (orphans > 0) notes.push(`${orphans} run(s) without a participant were left out.`);

  const storedConeMs = toMs(event.conePenalty);
  const implied = impliedConePenaltyMs(runs);
  let conePenaltyMs = storedConeMs;
  if (implied !== null && implied !== storedConeMs) {
    conePenaltyMs = implied;
    notes.push(
      `The event setting says ${storedConeMs} ms per cone, but rm scored every coned run with ${implied} ms; the fixture uses ${implied}.`,
    );
  }

  /** @type {Map<string, any>} */
  const byRmId = new Map(participants.map((p) => [p._id, p]));
  let indexMismatches = 0;
  for (const r of runs) {
    if (r.axClass?.index !== byRmId.get(r.participantId)?.axClass?.index) indexMismatches += 1;
  }
  if (indexMismatches > 0) {
    notes.push(`${indexMismatches} run(s) carry a PAX index different from their participant's.`);
  }

  const fixtureParticipants = participants.map((p, i) => {
    const className = String(p.axClass?.name ?? '');
    return {
      id: /** @type {string} */ (pid.get(p._id)),
      firstName: 'Driver',
      lastName: pad(i + 1, 3),
      carNumber: String(i + 1),
      carDesc: '',
      className,
      paxClass: String(p.axClass?.paxClass ?? ''),
      paxIndexE4: Math.round((p.axClass?.index ?? 0) * 10000),
      isLadies: Boolean(p.axClass?.isLadies),
      isFun: /fun/i.test(className),
    };
  });

  const fixtureRuns = runs.map((r, i) => ({
    id: `r${pad(i + 1, 4)}`,
    participantId: pid.get(r.participantId),
    runNumber: r.runNumber,
    session: r.session ?? 1,
    status: r.status === 'Q' ? 'Q' : 'F',
    rawMs: toMs(r.rawTime),
    cones: r.cones ?? 0,
    penalty: penaltyOf(r),
    splits: (r.splitTimes ?? []).map(toMs),
  }));

  const expectedParticipants = participants.map((p) => ({
    id: pid.get(p._id),
    bestMs: toMs(p.bestTime),
    bestPaxMs: toMs(p.bestPaxTime),
    rankOverall: p.rankOverall ?? 0,
    rankPax: p.rankPax ?? 0,
    rankClass: p.rankClass ?? 0,
    diffOverallMs: toMs(p.diffOverall),
    diffPrevOverallMs: toMs(p.diffPrevOverall),
    diffPaxMs: toMs(p.diffPax),
    diffPrevPaxMs: toMs(p.diffPrevPax),
    diffClassMs: toMs(p.diffClass),
    diffPrevClassMs: toMs(p.diffPrevClass),
    classPoints: p.classPoints ?? 0,
    paxPoints: p.paxPoints ?? 0,
    totalRuns: p.totalRuns ?? 0,
    // rm's name: finished runs that used up a run (everything but reruns), not runs that counted.
    totalCountedRuns: p.totalCountedRuns ?? 0,
    totalCones: p.totalCones ?? 0,
    totalDnfs: p.totalDnfs ?? 0,
    totalReruns: p.totalReruns ?? 0,
  }));

  const expectedRuns = runs.map((r, i) => ({
    id: `r${pad(i + 1, 4)}`,
    driverRunNumber: r.driverRunNumber ?? 0,
    totalMs: toMs(r.totalTime),
    paxMs: toMs(r.paxTime),
  }));

  return {
    fixture: name,
    description,
    source: {
      rmVersion: String(backup.versions?.version ?? ''),
      dbVersion: String(backup.versions?.dbVersion ?? ''),
      generatedBy: GENERATOR,
    },
    notes,
    eventRules: {
      conePenaltyMs,
      maxRuns: event.maxRunsPerDriver ?? 0,
      timeCalc: 'best',
      sessions: event.sessions ?? 0,
    },
    seasonRules: seasonRulesOf(season),
    participants: fixtureParticipants,
    runs: fixtureRuns,
    expected: {
      participants: expectedParticipants,
      runs: expectedRuns,
      stats: statsOf(backup, eventId, participants, pid),
    },
  };
}

/** @param {any} season */
function seasonRulesOf(season) {
  /** @param {any[] | undefined} table */
  const points = (table) =>
    [...(table ?? [])].sort((a, b) => a.position - b.position).map((row) => row.points);
  return {
    classPoints: points(season?.classPoints),
    paxPoints: points(season?.paxPoints),
    classMethod: season?.classPointsCalcMethod === 'besttimediffpct' ? 'besttimediffpct' : 'table',
    minClassPoints: season?.minimumClassParticipationPoints ?? 0,
    minPaxPoints: season?.minimumPaxParticipationPoints ?? 0,
  };
}

/**
 * rm's TTOD record names the driver by name and car number; the fixture points at the participant.
 * @param {RmBackup} backup
 * @param {string} eventId
 * @param {any[]} participants
 * @param {Map<string, string>} pid
 */
function statsOf(backup, eventId, participants, pid) {
  const ttod = backup.ttods.find((t) => t.eventId === eventId);
  if (!ttod) return null;
  /** @type {Record<string, { participantId: string | null, ms?: number, count?: number }>} */
  const stats = {};
  for (const key of ['ttod', 'pax', 'mens', 'womens', 'fun', 'coneKiller', 'dnfs', 'reruns']) {
    const entry = ttod[key];
    if (!entry) continue;
    const match = participants.find(
      (p) =>
        String(p.driver?.carNumber) === String(entry.carNumber) && p.driver?.name === entry.driver,
    );
    const participantId = match ? (pid.get(match._id) ?? null) : null;
    stats[key] =
      'count' in entry
        ? { participantId, count: entry.count ?? 0 }
        : { participantId, ms: toMs(entry.time) };
  }
  return stats;
}

/** @param {string} s */
const wordsOf = (s) => s.toLowerCase().match(/[a-z]{3,}/g) ?? [];

/**
 * @typedef {{ exact: Set<string>, nameWords: Set<string> }} PersonalData
 * `exact`: every string that could identify a person, club or event, lowercased. `nameWords`:
 * the words of people's, clubs' and events' names only (car descriptions share words like "STR"
 * with class names, and those aren't personal).
 */

/**
 * @param {RmBackup} backup
 * @returns {PersonalData}
 */
export function personalStrings(backup) {
  /** @type {Set<string>} */
  const exact = new Set();
  /** @type {Set<string>} */
  const nameWords = new Set();
  /** @param {unknown} v */
  const add = (v) => {
    if (typeof v === 'string' && v.trim().length >= 3) exact.add(v.trim().toLowerCase());
  };
  /** @param {unknown} v */
  const addName = (v) => {
    add(v);
    if (typeof v === 'string') for (const w of wordsOf(v)) nameWords.add(w);
  };
  for (const m of backup.members) {
    for (const k of ['firstName', 'lastName']) addName(m[k]);
    for (const k of ['currentEmail', 'msrId', 'clubMemberId']) add(m[k]);
    for (const e of m.emails ?? []) add(e.address);
    for (const c of m.cars ?? [])
      for (const k of ['description', 'make', 'model', 'color']) add(c[k]);
  }
  for (const p of backup.participants) {
    for (const k of ['name', 'firstName', 'lastName']) addName(p.driver?.[k]);
    for (const k of ['currentEmail', 'car']) add(p.driver?.[k]);
  }
  for (const u of backup.users) {
    for (const k of ['firstName', 'lastName']) addName(u[k]);
    for (const k of ['username', 'email']) add(u[k]);
  }
  for (const c of backup.clubs) for (const k of ['name', 'shortName']) addName(c[k]);
  for (const e of backup.events) {
    addName(e.name);
    add(e.date);
    addName(e.location?.name);
    for (const s of e.stations ?? []) for (const a of s.assigned ?? []) addName(a?.name ?? a);
  }
  return { exact, nameWords };
}

// Words the fixture writes itself. They can collide with a real name or car model in the backup
// (someone's nickname can be "Driver"), and they are not personal, so the leak check skips them.
const GENERATED_WORDS = new Set([
  'driver',
  'best',
  'table',
  'besttimediffpct',
  'dnf',
  'off',
  'rerun',
]);

// Labels copied from the backup as they are. A club could name a class after a person
// ("FENDER-CUP"), so these are also checked word by word against names, not only as whole strings.
const COPIED_LABELS = new Set(['className', 'paxClass', 'classKey']);

/**
 * String values in the fixture that match something personal in the backup. Must be empty.
 * Pure digit strings are skipped too: the fixture's car numbers and ids are generated counters.
 * @param {unknown} fixture
 * @param {PersonalData} personal
 */
export function findPersonalData(fixture, { exact, nameWords }) {
  /** @type {string[]} */
  const hits = [];
  /** @param {unknown} v @param {string} key */
  const walk = (v, key) => {
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (GENERATED_WORDS.has(s) || /^\d+$/.test(s)) return;
      if (exact.has(s) || s.includes('@')) hits.push(v);
      else if (COPIED_LABELS.has(key) && wordsOf(s).some((w) => nameWords.has(w))) hits.push(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x, key);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(fixture, '');
  return hits;
}

/**
 * JSON with one participant or run per line, so a fixture diffs well and stays readable.
 * @param {Record<string, any>} fixture
 */
export function formatFixture(fixture) {
  /** @param {any[]} rows @param {string} indent */
  const rows = (rows, indent) =>
    rows.length === 0
      ? '[]'
      : `[\n${rows.map((r) => `${indent}  ${JSON.stringify(r)}`).join(',\n')}\n${indent}]`;
  const { participants, runs, expected, ...head } = fixture;
  const lines = Object.entries(head).map(
    ([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`,
  );
  lines.push(`  "participants": ${rows(participants, '  ')}`);
  lines.push(`  "runs": ${rows(runs, '  ')}`);
  lines.push(
    `  "expected": {\n    "participants": ${rows(expected.participants, '    ')},\n    "runs": ${rows(expected.runs, '    ')},\n    "stats": ${JSON.stringify(expected.stats)}\n  }`,
  );
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** @param {any} e */
const dateOf = (e) => {
  const d = String(e.dateInt ?? '');
  return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : '';
};

/** @param {string[]} argv */
export function main(argv) {
  const [dir, ...rest] = argv;
  if (!dir) {
    console.error(
      'Usage: rm-golden-fixtures.js <backupDir> --list | --out <dir> --event <date>=<name> ...',
    );
    return 2;
  }
  const backup = readRmBackup(dir);
  if (rest.includes('--list')) {
    for (const e of [...backup.events].sort((a, b) => a.dateInt - b.dateInt)) {
      const runs = backup.runs.filter((r) => r.eventId === e._id).length;
      const parts = backup.participants.filter((p) => p.eventId === e._id).length;
      console.log(
        `${dateOf(e)}  participants=${parts}  runs=${runs}  maxRuns=${e.maxRunsPerDriver}  cones=${e.conePenalty}s  sessions=${e.sessions}`,
      );
    }
    return 0;
  }
  const outIdx = rest.indexOf('--out');
  const out = outIdx >= 0 ? rest[outIdx + 1] : '';
  const picks = rest.flatMap((a, i) => (rest[i - 1] === '--event' ? [a] : []));
  if (!out || picks.length === 0) {
    console.error('Give --out <dir> and at least one --event <YYYY-MM-DD>=<name>.');
    return 2;
  }
  const personal = personalStrings(backup);
  mkdirSync(out, { recursive: true });
  for (const pick of picks) {
    const [date, name] = pick.split('=');
    const matches = backup.events.filter((e) => dateOf(e) === date);
    if (matches.length !== 1 || !name) {
      console.error(`--event ${pick}: expected exactly one event on ${date} and a fixture name.`);
      return 1;
    }
    const event = matches[0];
    const description = [
      `${event.sessions || 1} session(s)`,
      `max runs ${event.maxRunsPerDriver || 'unlimited'}`,
      `${backup.participants.filter((p) => p.eventId === event._id).length} participants`,
    ].join(', ');
    const fixture = buildGoldenFixture(backup, event._id, { name, description });
    const leaks = findPersonalData(fixture, personal);
    if (leaks.length > 0) {
      console.error(`${name}: ${leaks.length} value(s) match personal data; nothing written.`);
      return 1;
    }
    writeFileSync(path.join(out, `${name}.json`), formatFixture(fixture));
    console.log(
      `${name}: ${fixture.participants.length} participants, ${fixture.runs.length} runs`,
    );
    for (const note of fixture.notes) console.log(`  note: ${note}`);
  }
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
