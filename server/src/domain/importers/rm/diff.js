// SPDX-License-Identifier: AGPL-3.0-only

// Compares the results rm stored in a backup with RM 3's rescore of the same runs (conversion/
// phase-09-rm-import.md, P9.3), and says why each difference happened when the cause is known.
// The reasons follow server/test/fixtures/golden/KNOWN_DIFFERENCES.md. Pure.

import { toMs } from './map.js';
import { storedResult } from './settled.js';

/** @typedef {import('./read.js').RmParticipant} RmParticipant */
/** @typedef {import('./read.js').RmRun} RmRun */
/** @typedef {import('./read.js').RmEvent} RmEvent */

/**
 * What a difference is put down to. `others` covers places and points that moved because another
 * driver's result changed (or rm still counted a deleted driver).
 */
export const REASONS = Object.freeze({
  pax_rounding:
    'rm worked out PAX times in seconds with fractions and cut them down, so some came out 1 ms low. RM 3 uses exact milliseconds.',
  sub_ms:
    'rm kept fractions of a millisecond in this raw time. RM 3 rounds times to the millisecond.',
  cone_penalty:
    "The event's cone penalty setting differs from the penalty its results were scored with. rm didn't rescore after the setting was changed.",
  run_limit:
    "rm's stored best time ignores the event's limit on runs (it was stored before the limit or the runs were changed, and not rescored). RM 3 applies the limit.",
  no_time:
    'Every run of this driver is now a DNF, off course or rerun. rm kept the old place and points; RM 3 clears them.',
  stale:
    "rm's stored result doesn't match this driver's runs in the backup: a run was changed or deleted without a rescore.",
  others:
    "This driver's own time is unchanged. The place or points moved because another driver's result changed, or rm still counted a deleted driver.",
  unexplained: 'No known cause. Check this result by hand.',
});

/** @typedef {keyof typeof REASONS} Reason */

/**
 * Why a season standings entry differs. rm saved standings on an event when they were worked out,
 * not after every change, so its copy is often older than the results (two 2015 boards in the
 * real backup were saved before their event had results; KNOWN_DIFFERENCES.md, P7.1).
 * `place_only`: most differences in the real backup, where a few entries moved everyone below
 * them. `member_gone`: rm's board keeps the id of a member that was later merged or deleted
 * (KNOWN_DIFFERENCES.md, `rm-relinked-member`).
 */
export const STANDINGS_REASONS = Object.freeze({
  follows_events: "Follows this driver's changed event results.",
  place_only:
    "The points match RM 2's. Only the place differs, because other drivers' entries in the standings differ.",
  member_gone:
    "RM 2's saved standings name a member who is no longer in the backup (deleted, or merged into another member).",
  old_copy:
    "RM 2's saved standings don't match the event points RM 2 itself stored for this driver: they were saved before those results, or the driver's member record, changed.",
  unexplained:
    'No known cause. rm saved its standings when they were last worked out, so its copy can be older than the results: compare with the standings the club published.',
});

/** The results compared, with the label the report shows. */
export const FIELDS = Object.freeze({
  bestMs: 'Best time',
  bestPaxMs: 'Best PAX time',
  rankOverall: 'Overall place',
  rankClass: 'Class place',
  rankPax: 'PAX place',
  classPointsE3: 'Class points',
  paxPointsE3: 'PAX points',
});

/** @typedef {keyof typeof FIELDS} Field */

/**
 * RM 3's results for one entry, as the scoring service stores them.
 * @typedef {object} NewResult
 * @property {number} bestMs
 * @property {number} bestPaxMs
 * @property {number} rankOverall
 * @property {number} rankClass
 * @property {number} rankPax
 * @property {number} classPointsE3
 * @property {number} paxPointsE3
 */

/**
 * @typedef {object} ResultChange
 * @property {string} participantRmId
 * @property {string} driver
 * @property {string} carNumber
 * @property {string} className
 * @property {Field} field
 * @property {number} rm In the field's unit: ms, a place, or points × 1000.
 * @property {number} now
 * @property {Reason} reason
 */

/**
 * @typedef {object} EventDiff
 * @property {string} eventRmId
 * @property {number | null} eventId
 * @property {string} name
 * @property {string} date
 * @property {number} drivers
 * @property {number} conePenaltySettingMs
 * @property {number | null} scoredConePenaltyMs The penalty every coned run implies, when it
 *   differs from the setting; null when they agree or the runs don't say.
 * @property {number} usedConePenaltyMs What the import scored with.
 * @property {ResultChange[]} changes
 */

/**
 * The cone penalty rm's stored run totals imply, in ms: `(total − raw) / cones` for every
 * finished run with cones and no penalty. Null when no run shows it or the runs disagree.
 * @param {readonly RmRun[]} runs
 * @returns {number | null}
 */
export function impliedConePenaltyMs(runs) {
  /** @type {number | null} */
  let found = null;
  for (const r of runs) {
    if (r.status !== 'F' || r.cones <= 0 || r.getsRerun || r.isDnf || r.isOff) continue;
    const perCone = Math.round((toMs(r.stored.totalTime) - toMs(r.rawTime)) / r.cones);
    // A total below the raw time is a damaged or missing stored total (the reader defaults it to
    // 0), not a penalty: then the runs don't say, and the setting stands.
    if (perCone < 0) return null;
    // Float noise in rm's stored totals is under a millisecond per run.
    if (found === null) found = perCone;
    else if (Math.abs(found - perCone) > 1) return null;
  }
  return found;
}

/**
 * The penalty to score an event with. `'scored'` keeps the results as rm published them when
 * every coned run says a different penalty from the setting (two events in the 2014 backup:
 * 2 s set, 1 s scored); `'setting'` always uses the setting.
 * @param {RmEvent} event
 * @param {readonly RmRun[]} runs
 * @param {'scored' | 'setting'} choice
 * @returns {{ settingMs: number, scoredMs: number | null, usedMs: number }}
 */
export function conePenaltyFor(event, runs, choice) {
  const settingMs = toMs(event.conePenalty);
  const implied = impliedConePenaltyMs(runs);
  const scoredMs = implied !== null && Math.abs(implied - settingMs) > 1 ? implied : null;
  return {
    settingMs,
    scoredMs,
    usedMs: choice === 'scored' && scoredMs !== null ? scoredMs : settingMs,
  };
}

/**
 * rm's best total time for a driver worked out from its stored run totals, ignoring any run
 * limit: what rm's stored best shows when it was stored before a limit applied.
 * @param {readonly RmRun[]} runs The driver's runs.
 */
function bestOfAllRuns(runs) {
  let best = 0;
  for (const r of runs) {
    if (r.status !== 'F' || r.getsRerun || r.isDnf || r.isOff || r.rawTime <= 0) continue;
    const total = toMs(r.stored.totalTime);
    if (best === 0 || total < best) best = total;
  }
  return best;
}

/**
 * Compares one event's stored results with RM 3's.
 * @param {object} input
 * @param {RmEvent} input.event
 * @param {number | null} input.eventId
 * @param {readonly RmParticipant[]} input.participants
 * @param {readonly RmRun[]} input.runs
 * @param {ReadonlyMap<string, NewResult>} input.results RM 3's results by rm participant id.
 * @param {{ settingMs: number, scoredMs: number | null, usedMs: number }} input.conePenalty
 * @returns {EventDiff}
 */
export function diffEvent({ event, eventId, participants, runs, results, conePenalty }) {
  /** @type {Map<string, RmRun[]>} */
  const runsOf = new Map();
  for (const r of runs) {
    const list = runsOf.get(r.participantId);
    if (list) list.push(r);
    else runsOf.set(r.participantId, [r]);
  }
  const penaltyChanged =
    conePenalty.usedMs !== conePenalty.scoredMs && conePenalty.scoredMs !== null;

  /** @type {ResultChange[]} */
  const changes = [];
  for (const p of participants) {
    const now = results.get(p.id);
    if (!now) continue;
    const own = runsOf.get(p.id) ?? [];
    /** @type {Record<Field, number>} */
    const stored = storedResult(p.stored);
    const timeSame = stored.bestMs === now.bestMs;
    const paxSame = Math.abs(stored.bestPaxMs - now.bestPaxMs) <= 1;
    const hasCones = own.some((r) => r.cones > 0 && r.status === 'F');
    const noValidRun = own.every((r) => r.status !== 'F' || r.isDnf || r.isOff || r.getsRerun);
    const limitIgnored =
      !timeSame &&
      event.maxRunsPerDriver > 0 &&
      own.filter((r) => r.status === 'F' && !r.getsRerun).length > event.maxRunsPerDriver &&
      bestOfAllRuns(own) === stored.bestMs;
    const staleBest = !timeSame && bestOfAllRuns(own) !== stored.bestMs;

    /** @param {Field} field @returns {Reason} */
    const reasonFor = (field) => {
      if (penaltyChanged && hasCones) return 'cone_penalty';
      if (field === 'bestMs' || field === 'bestPaxMs') {
        if (now.bestMs === 0 && noValidRun) return 'no_time';
        if (limitIgnored) return 'run_limit';
        if (field === 'bestMs' && Math.abs(stored.bestMs - now.bestMs) <= 1) return 'sub_ms';
        if (field === 'bestPaxMs' && timeSame && now.bestPaxMs - stored.bestPaxMs === 1) {
          return 'pax_rounding';
        }
        if (field === 'bestPaxMs' && Math.abs(stored.bestMs - now.bestMs) <= 1 && paxSame)
          return 'sub_ms';
        if (staleBest) return 'stale';
        return 'unexplained';
      }
      if (now.bestMs === 0 && noValidRun) return 'no_time';
      if (limitIgnored) return 'run_limit';
      if (Math.abs(stored.bestMs - now.bestMs) <= 1 && paxSame) return 'others';
      if (staleBest) return 'stale';
      return 'unexplained';
    };

    for (const field of /** @type {Field[]} */ (Object.keys(FIELDS))) {
      if (stored[field] === now[field]) continue;
      changes.push({
        participantRmId: p.id,
        driver: `${p.firstName} ${p.lastName}`.trim(),
        carNumber: p.carNumber,
        className: p.axClass.name,
        field,
        rm: stored[field],
        now: now[field],
        reason: reasonFor(field),
      });
    }
  }
  return {
    eventRmId: event.id,
    eventId,
    name: event.name,
    date: event.date,
    drivers: participants.length,
    conePenaltySettingMs: conePenalty.settingMs,
    scoredConePenaltyMs: conePenalty.scoredMs,
    usedConePenaltyMs: conePenalty.usedMs,
    changes,
  };
}

/**
 * @typedef {object} StandingsChange
 * @property {'class' | 'pax'} board
 * @property {string} classKey '' on the PAX board.
 * @property {string} memberRmId
 * @property {string} driver
 * @property {'rank' | 'totalE3'} field
 * @property {number | null} rm null when rm had no entry for the driver.
 * @property {number | null} now null when RM 3 has none.
 * @property {keyof typeof STANDINGS_REASONS} reason
 */

/**
 * @typedef {object} StandingsEntry
 * @property {string} memberRmId
 * @property {string} driver
 * @property {string} classKey
 * @property {number} rank
 * @property {number} totalE3 Total after drops, points × 1000.
 * @property {Map<number, number>} [eventPointsE3] rm's boards only: points × 1000 by event number,
 *   for the events the driver scored in.
 */

/**
 * The points per event in one row of rm's boards (`event1`, `event2`, …; -1 = didn't run).
 * @param {Record<string, unknown>} row
 */
function eventPoints(row) {
  /** @type {Map<number, number>} */
  const out = new Map();
  for (const [key, value] of Object.entries(row)) {
    const n = /^event(\d+)$/.exec(key);
    const points = Number(value);
    if (n && points > 0) out.set(Number(n[1]), Math.round(points * 1000));
  }
  return out;
}

/**
 * rm's season standings as stored on an event (`classLeaderBoard`, `paxLeaderBoard`).
 * @param {readonly any[]} board
 * @param {'class' | 'pax'} kind
 * @returns {StandingsEntry[]}
 */
export function storedStandings(board, kind) {
  return board
    .filter(
      (r) => r && typeof r === 'object' && typeof r.memberId === 'string' && r.memberId !== '',
    )
    .map((r) => ({
      memberRmId: r.memberId,
      driver: typeof r.driver === 'string' ? r.driver : '',
      classKey: kind === 'class' ? String(r.axClass ?? '') : '',
      rank: Number(r.rank) || 0,
      totalE3: Math.round((Number(r.totalwDrops) || 0) * 1000),
      eventPointsE3: eventPoints(r),
    }));
}

/**
 * Whether rm's standings entry disagrees with the event points rm stored on the driver's entries.
 * An entry only RM 3 has carries no board points, so any stored points disagree with it.
 * @param {StandingsEntry} entry
 * @param {ReadonlyMap<number, readonly number[]>} stored Points × 1000 by event number; a list,
 *   since a driver can have two entries in an event.
 */
function isOldCopy(entry, stored) {
  const board = entry.eventPointsE3 ?? new Map();
  for (const n of new Set([...board.keys(), ...stored.keys()])) {
    const onBoard = board.get(n) ?? 0;
    const points = stored.get(n) ?? [];
    if (onBoard > 0 ? !points.includes(onBoard) : points.some((p) => p > 0)) return true;
  }
  return false;
}

/** @param {string} name */
const sameName = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * rm's entries whose member is gone from the backup, given the member id of the only driver with
 * that name in the same class that rm's board doesn't list: after a merge in rm the results moved
 * to another member, but the saved board kept the old id.
 * @param {readonly StandingsEntry[]} rm
 * @param {readonly StandingsEntry[]} now
 * @param {ReadonlySet<string>} memberIds
 * @param {(e: StandingsEntry) => string} key
 * @returns {StandingsEntry[]}
 */
function relinkMembers(rm, now, memberIds, key) {
  const listed = new Set(rm.map(key));
  const nameKey = (/** @type {StandingsEntry} */ e) =>
    `${sameName(e.driver)}\u0000${e.classKey.toUpperCase()}`;
  /** @param {readonly StandingsEntry[]} list */
  const byName = (list) => {
    /** @type {Map<string, StandingsEntry[]>} */
    const out = new Map();
    for (const e of list) out.set(nameKey(e), [...(out.get(nameKey(e)) ?? []), e]);
    return out;
  };
  const gone = byName(rm.filter((e) => !memberIds.has(e.memberRmId)));
  const unlisted = byName(now.filter((e) => !listed.has(key(e))));
  return rm.map((e) => {
    if (memberIds.has(e.memberRmId) || sameName(e.driver) === '') return e;
    const match = unlisted.get(nameKey(e)) ?? [];
    if (match.length !== 1 || gone.get(nameKey(e))?.length !== 1) return e;
    return { ...e, memberRmId: match[0].memberRmId };
  });
}

/**
 * Compares a season's final standings as rm stored them with RM 3's.
 * @param {object} input
 * @param {'class' | 'pax'} input.board
 * @param {readonly StandingsEntry[]} input.rm
 * @param {readonly StandingsEntry[]} input.now Same shape, member ids mapped back to rm's.
 * @param {(memberRmId: string, classKey: string) => boolean} input.pointsChanged Whether the
 *   rescore changed the member's points for this board in an event it covers.
 * @param {ReadonlySet<string>} input.memberIds Every rm member id in the backup.
 * @param {(memberRmId: string, classKey: string) => ReadonlyMap<number, readonly number[]>} input.storedPoints
 *   The event points (× 1000) rm stored on the member's entries, by event number.
 * @returns {StandingsChange[]}
 */
export function diffStandings({ board, rm, now, pointsChanged, memberIds, storedPoints }) {
  const key = (/** @type {StandingsEntry} */ e) =>
    `${e.memberRmId}\u0000${e.classKey.toUpperCase()}`;
  const ours = new Map(now.map((e) => [key(e), e]));
  const theirs = new Map(relinkMembers(rm, now, memberIds, key).map((e) => [key(e), e]));
  /** @type {StandingsChange[]} */
  const changes = [];
  for (const k of new Set([...theirs.keys(), ...ours.keys()])) {
    const a = theirs.get(k);
    const b = ours.get(k);
    const e = /** @type {StandingsEntry} */ (a ?? b);
    /** @type {StandingsChange['reason']} */
    let reason = 'unexplained';
    if (a && b && a.totalE3 === b.totalE3) reason = 'place_only';
    else if (pointsChanged(e.memberRmId, e.classKey)) reason = 'follows_events';
    else if (a && !memberIds.has(a.memberRmId)) reason = 'member_gone';
    else if (isOldCopy(e, storedPoints(e.memberRmId, e.classKey))) reason = 'old_copy';
    for (const field of /** @type {const} */ (['rank', 'totalE3'])) {
      const before = a ? a[field] : null;
      const after = b ? b[field] : null;
      if (before === after) continue;
      changes.push({
        board,
        classKey: e.classKey,
        memberRmId: e.memberRmId,
        driver: e.driver,
        field,
        rm: before,
        now: after,
        reason,
      });
    }
  }
  return changes.sort(
    (x, y) => x.classKey.localeCompare(y.classKey) || x.driver.localeCompare(y.driver),
  );
}

/**
 * @typedef {object} DiffReport
 * @property {string} createdAt ISO time.
 * @property {string} rmVersion
 * @property {EventDiff[]} events The events RM 3 scored again, in date order.
 * @property {{ events: number, beforeYear: number }} settled Events of seasons before this year,
 *   which keep rm's results and so have nothing to compare.
 * @property {StandingsDiff[]} standings
 * @property {{ count: number, message: string }[]} notes What the backup had lost (DATA_LOST).
 */

/**
 * @typedef {object} StandingsDiff
 * @property {number} seasonYear
 * @property {string} eventName The event rm's copy was saved on.
 * @property {number[]} missingEvents Numbers of points events rm's copy counts that the backup
 *   doesn't have. Then the two can't be compared and `changes` is empty.
 * @property {StandingsChange[]} changes
 */

/** @param {{ missingEvents: number[] }} s */
const notCompared = (s) =>
  `Not compared. RM 2's standings count ${s.missingEvents.length === 1 ? 'a points event' : 'points events'} this backup doesn't have (${s.missingEvents.map((n) => `#${n}`).join(', ')}), so RM 3's standings for this season are incomplete.`;

/**
 * How many standings entries differ, and how.
 * @param {StandingsDiff} s
 */
export function countStandings(s) {
  const entry = (/** @type {StandingsChange} */ c) =>
    `${c.board}\u0000${c.classKey}\u0000${c.memberRmId}`;
  const count = (/** @type {StandingsChange[]} */ list) => new Set(list.map(entry)).size;
  const entries = count(s.changes);
  const points = count(s.changes.filter((c) => c.reason !== 'place_only'));
  return {
    entries,
    /** Entries whose points differ, or that only one side has; the rest differ in place only. */
    points,
    placeOnly: entries - points,
    followEvents: count(s.changes.filter((c) => c.reason === 'follows_events')),
  };
}

/** @param {Field} field @param {number | null} value */
function show(field, value) {
  if (value === null) return '';
  if (field === 'bestMs' || field === 'bestPaxMs') return (value / 1000).toFixed(3);
  if (field === 'classPointsE3' || field === 'paxPointsE3') return String(value / 1000);
  return String(value);
}

/**
 * One CSV cell, quoted when needed and guarded against spreadsheet formulas.
 * @param {unknown} value
 * @returns {string}
 */
export function csvCell(value) {
  const s = String(value ?? '');
  // A leading = + - @ would run as a formula in a spreadsheet.
  // Plain numbers such as -0.25 stay numbers; anything else that starts like one is guarded.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * Which events kept rm's results, in words.
 * @param {DiffReport['settled']} s
 */
export const settledText = (s) =>
  `${s.events} ${s.events === 1 ? 'event' : 'events'} from before ${s.beforeYear} ${s.events === 1 ? 'keeps' : 'keep'} the times, places and points RM 2 stored. RM 3 doesn't score them again. Season standings are added up from those points.`;

/**
 * One season's standings comparison in a sentence or two, for the command line and the page.
 * @param {{ seasonYear: number, missingEvents: number[], points: number, placeOnly: number }} s
 */
export function standingsText(s) {
  const title = `Season ${s.seasonYear} standings:`;
  if (s.missingEvents.length > 0) return `${title} ${lowerFirst(notCompared(s))}`;
  if (s.points + s.placeOnly === 0) return `${title} the same as RM 2's saved copy.`;
  return `${title} ${s.points} entries have different points from RM 2's saved copy (or are in only one of the two), and ${s.placeOnly} more differ only in place. RM 2 saved its standings only when they were last worked out, so its copy can be out of date.`;
}

/** @param {string} s */
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The report as CSV: what the backup had lost, then one line per changed result, then one per
 * changed standings entry.
 * @param {DiffReport} report
 */
export function diffReportCsv(report) {
  const lines = [['Event date', 'Event', 'Driver', 'Car', 'Class', 'What', 'RM 2', 'RM 3', 'Why']];
  for (const n of report.notes) {
    lines.push([
      '',
      'Whole backup',
      '',
      '',
      '',
      'Read this first',
      '',
      '',
      `${n.count}: ${n.message}`,
    ]);
  }
  if (report.settled.events > 0) {
    lines.push([
      '',
      'Past seasons',
      '',
      '',
      '',
      'Results kept',
      '',
      '',
      settledText(report.settled),
    ]);
  }
  for (const e of report.events) {
    for (const c of e.changes) {
      lines.push([
        e.date,
        e.name,
        c.driver,
        c.carNumber,
        c.className,
        FIELDS[c.field],
        show(c.field, c.rm),
        show(c.field, c.now),
        REASONS[c.reason],
      ]);
    }
  }
  for (const s of report.standings) {
    const title = `Season standings (RM 2's copy saved on ${s.eventName})`;
    if (s.missingEvents.length > 0) {
      lines.push([
        String(s.seasonYear),
        title,
        '',
        '',
        '',
        'Season standings',
        '',
        '',
        notCompared(s),
      ]);
    }
    for (const c of s.changes) {
      const what = `${c.board === 'class' ? `Season class standings ${c.classKey}` : 'Season PAX standings'}: ${c.field === 'rank' ? 'place' : 'points'}`;
      const fmt = (/** @type {number | null} */ v) =>
        v === null ? '' : c.field === 'rank' ? String(v) : String(v / 1000);
      lines.push([
        String(s.seasonYear),
        title,
        c.driver,
        '',
        c.classKey,
        what,
        fmt(c.rm),
        fmt(c.now),
        STANDINGS_REASONS[c.reason],
      ]);
    }
  }
  return `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** @param {unknown} value */
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The report as a self-contained HTML page (no outside files: it is opened offline).
 * @param {DiffReport} report
 */
export function diffReportHtml(report) {
  const changed = report.events.filter(
    (e) => e.changes.length > 0 || e.scoredConePenaltyMs !== null,
  );
  const total = report.events.reduce((n, e) => n + e.changes.length, 0);
  const parts = [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>RM 2 import: results compared</title>',
    '<style>body{font:15px/1.4 system-ui,sans-serif;margin:1.5rem;color:#222}table{border-collapse:collapse;margin:.5rem 0 1.5rem}th,td{border:1px solid #ccc;padding:.25rem .5rem;text-align:left;vertical-align:top}th{background:#f3f3f3}td.n{text-align:right;font-variant-numeric:tabular-nums}.note{background:#fff7e0;padding:.5rem;border-left:4px solid #e0a800}</style>',
    '</head><body>',
    '<h1>RM 2 import: results compared</h1>',
    `<p>Made ${esc(report.createdAt)} from an RM ${esc(report.rmVersion)} backup.${report.settled.events > 0 ? ` ${esc(settledText(report.settled))}` : ''}</p>`,
    report.events.length === 0
      ? ''
      : `<p>RM 3 scored the ${report.settled.events > 0 ? 'other' : 'imported'} events again from their runs. ${report.events.length} events checked; ${total === 0 ? 'every result matches what RM 2 showed.' : `${total} results differ in ${changed.length} events, listed below with the reason.`}</p>`,
    ...report.notes.map((n) => `<p class="note"><b>${n.count}</b> · ${esc(n.message)}</p>`),
  ];
  for (const e of changed) {
    parts.push(`<h2>${esc(e.date)} ${esc(e.name)}</h2>`);
    if (e.scoredConePenaltyMs !== null) {
      parts.push(
        `<p class="note">The event's cone penalty is set to ${e.conePenaltySettingMs / 1000} s, but its results were scored with ${e.scoredConePenaltyMs / 1000} s. The import scored it with ${e.usedConePenaltyMs / 1000} s.</p>`,
      );
    }
    if (e.changes.length === 0) continue;
    parts.push(
      '<table><tr><th>Driver</th><th>Car</th><th>Class</th><th>What</th><th>RM 2</th><th>RM 3</th><th>Why</th></tr>',
    );
    for (const c of e.changes) {
      parts.push(
        `<tr><td>${esc(c.driver)}</td><td>${esc(c.carNumber)}</td><td>${esc(c.className)}</td><td>${esc(FIELDS[c.field])}</td><td class="n">${esc(show(c.field, c.rm))}</td><td class="n">${esc(show(c.field, c.now))}</td><td>${esc(REASONS[c.reason])}</td></tr>`,
      );
    }
    parts.push('</table>');
  }
  for (const s of report.standings) {
    if (s.missingEvents.length > 0) {
      parts.push(
        `<h2>${esc(s.seasonYear)} season standings</h2>`,
        `<p class="note">${esc(notCompared(s))}</p>`,
      );
    }
    if (s.changes.length === 0) continue;
    const n = countStandings(s);
    parts.push(
      `<h2>${esc(s.seasonYear)} season standings (as rm saved them on ${esc(s.eventName)})</h2>`,
      `<p>${n.points} standings entries have different points, or are in only one of the two; ${n.placeOnly} more differ only in place. ${esc(STANDINGS_REASONS.unexplained.replace('No known cause. ', ''))}</p>`,
      `<details><summary>Show the ${s.changes.length} differences</summary>`,
      '<table><tr><th>Board</th><th>Driver</th><th>What</th><th>RM 2</th><th>RM 3</th><th>Why</th></tr>',
    );
    for (const c of s.changes) {
      const fmt = (/** @type {number | null} */ v) =>
        v === null ? '–' : c.field === 'rank' ? String(v) : String(v / 1000);
      parts.push(
        `<tr><td>${esc(c.board === 'class' ? `Class ${c.classKey}` : 'PAX')}</td><td>${esc(c.driver)}</td><td>${c.field === 'rank' ? 'Place' : 'Points'}</td><td class="n">${esc(fmt(c.rm))}</td><td class="n">${esc(fmt(c.now))}</td><td>${esc(c.reason === 'unexplained' ? 'No known cause.' : STANDINGS_REASONS[c.reason])}</td></tr>`,
      );
    }
    parts.push('</table></details>');
  }
  parts.push('</body></html>\n');
  return parts.join('\n');
}
