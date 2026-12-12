// SPDX-License-Identifier: AGPL-3.0-only

// Loads an RM 2.x backup from disk or from uploaded bytes and reads it (conversion/
// phase-09-rm-import.md, P9.1). rm wrote a zip; clubs often kept the unzipped folder, so both work.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventStatsRepo } from '../db/repos/eventStats.js';
import { eventsRepo } from '../db/repos/events.js';
import { legacyRepo } from '../db/repos/legacy.js';
import { membersRepo } from '../db/repos/members.js';
import { participantsRepo } from '../db/repos/participants.js';
import { pointsTablesRepo } from '../db/repos/pointsTables.js';
import { DEFAULT_RUN_GROUPS, runGroupsRepo } from '../db/repos/runGroups.js';
import { runsRepo } from '../db/repos/runs.js';
import { seasonClassesRepo } from '../db/repos/seasonClasses.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { syncLinksRepo } from '../db/repos/syncLinks.js';
import { timerEventsRepo } from '../db/repos/timerEvents.js';
import { usersRepo } from '../db/repos/users.js';
import {
  conePenaltyFor,
  countStandings,
  diffEvent,
  diffReportCsv,
  diffReportHtml,
  diffStandings,
  settledText,
  standingsText,
  storedStandings,
} from '../domain/importers/rm/diff.js';
import {
  mapClub,
  mapEvent,
  mapMember,
  mapParticipant,
  mapRun,
  mapRunGroups,
  mapSeason,
  mapUser,
  penaltyOf,
  seasonFromEvents,
  toMs,
} from '../domain/importers/rm/map.js';
import { DATA_LOST, RM_BACKUP_FILES, readRmBackup } from '../domain/importers/rm/read.js';
import { settleResults } from '../domain/importers/rm/settled.js';
import { scoreEvent } from '../domain/scoring/index.js';
import { classGroupOf } from '../domain/scoring/rankings.js';
import { createPointsService } from './points.js';

/** A zip may unpack to this many times its size (JSON compresses about 10:1) plus slack. */
const EXPANSION_ALLOWED = 40;
const EXPANSION_SLACK = 16 * 1024 * 1024;
/** No real club comes near this: a 2-season backup with 18,000 runs was 29 MB unpacked. */
export const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;

const WANTED = new Set(/** @type {readonly string[]} */ (RM_BACKUP_FILES));
const NOT_A_BACKUP =
  'This file is not an RM 2.x backup (a zip with versions.json, events.json and runs.json).';

/**
 * Unpacks the backup files from a zip. Only the files the reader uses are unpacked, and they may
 * sit in one folder inside the zip (a zipped backup folder) as well as at the top.
 * @param {Uint8Array} bytes
 * @returns {{ ok: true, files: Record<string, string> } | { ok: false, problem: string }}
 */
export function rmBackupFilesFromZip(bytes) {
  /** @type {string | null} */
  let refused = null;
  /** @type {string | null} folder the backup files are in ('' = top level) */
  let folder = null;
  let expanded = 0;
  const allowed = Math.min(MAX_UNPACKED_BYTES, bytes.length * EXPANSION_ALLOWED + EXPANSION_SLACK);
  /** @type {Record<string, Uint8Array>} */
  let unpacked;
  try {
    unpacked = unzipSync(bytes, {
      filter: (entry) => {
        if (refused) return false;
        const name = entry.name.replaceAll('\\', '/');
        if (name.startsWith('__MACOSX/') || name.endsWith('/')) return false;
        const base = path.posix.basename(name);
        if (!WANTED.has(base)) return false;
        const dir = path.posix.dirname(name);
        const at = dir === '.' ? '' : dir;
        if (at.split('/').length > 1) return false;
        if (folder === null) folder = at;
        else if (folder !== at) {
          refused = 'The zip holds more than one backup. Zip one backup at a time.';
          return false;
        }
        expanded += entry.originalSize;
        if (expanded > allowed) {
          refused = 'The zip unpacks to far more than its size: it is damaged or not a backup.';
          return false;
        }
        return true;
      },
    });
  } catch {
    return { ok: false, problem: NOT_A_BACKUP };
  }
  if (refused) return { ok: false, problem: refused };
  /** @type {Record<string, string>} */
  const files = {};
  for (const [name, data] of Object.entries(unpacked)) {
    files[path.posix.basename(name.replaceAll('\\', '/'))] = Buffer.from(data).toString('utf8');
  }
  if (!files['versions.json']) return { ok: false, problem: NOT_A_BACKUP };
  return { ok: true, files };
}

/**
 * Reads the backup files from an unzipped backup folder.
 * @param {string} dir
 * @returns {{ ok: true, files: Record<string, string> } | { ok: false, problem: string }}
 */
export function rmBackupFilesFromFolder(dir) {
  /** @type {Record<string, string>} */
  const files = {};
  let total = 0;
  for (const name of readdirSync(dir)) {
    if (!WANTED.has(name)) continue;
    const file = path.join(dir, name);
    const st = statSync(file);
    if (!st.isFile()) continue;
    total += st.size;
    if (total > MAX_UNPACKED_BYTES)
      return { ok: false, problem: 'The backup folder is too large.' };
    files[name] = readFileSync(file, 'utf8');
  }
  if (!files['versions.json']) return { ok: false, problem: NOT_A_BACKUP };
  return { ok: true, files };
}

/**
 * Reads an RM 2.x backup from a zip file or an unzipped backup folder.
 * @param {string} source
 * @returns {import('../domain/importers/rm/read.js').RmReadResult}
 */
export function readRmBackupFrom(source) {
  const loaded = statSync(source).isDirectory()
    ? rmBackupFilesFromFolder(source)
    : rmBackupFilesFromZip(readFileSync(source));
  if ('problem' in loaded) return { ok: false, problem: loaded.problem };
  return readRmBackup(loaded.files);
}

/**
 * Where each rm club goes: `'new'` (or left out) creates a club, or links one already created
 * in RM 3 at the first import; a number imports into that existing club (for example the club
 * made by the setup wizard). A club imported before is always found again by its rm id.
 * @typedef {Record<string, number | 'new'>} ClubTargets
 */

/**
 * Why these targets can't be used, or null. A club holds one rm club's history (its `legacy_id`
 * is that rm club's id), so two rm clubs can't share a target, a target can't already hold
 * another rm club, and a club imported before goes back where it went.
 * @param {import('../db/sqlite.js').Db} db
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {ClubTargets} targets
 * @param {string[] | null} [only]
 * @returns {{ rmId: string, message: string } | null}
 */
export function targetProblem(db, model, targets, only = null) {
  const byRmId = legacyRepo(db).idMap('clubs');
  const clubs = clubsRepo(db);
  /** @type {Map<number, string>} */
  const taken = new Map([...byRmId].map(([rmId, clubId]) => [clubId, rmId]));
  /** @type {Set<number>} */
  const chosen = new Set();
  for (const rmClub of model.clubs) {
    if (only && !only.includes(rmClub.id)) continue;
    const target = targets[rmClub.id];
    if (typeof target !== 'number') continue;
    const before = byRmId.get(rmClub.id);
    if (before !== undefined && before !== target) {
      const name = clubs.getById(before)?.name ?? 'another club';
      return {
        rmId: rmClub.id,
        message: `${rmClub.name} was imported into ${name} before; import it there again.`,
      };
    }
    const holder = taken.get(target);
    if (holder !== undefined && holder !== rmClub.id) {
      return { rmId: rmClub.id, message: 'That club already holds another RM 2 club.' };
    }
    if (chosen.has(target)) {
      return { rmId: rmClub.id, message: 'Two clubs from the backup cannot go into one club.' };
    }
    chosen.add(target);
  }
  return null;
}

/**
 * @typedef {object} ImportedClub
 * @property {string} rmId
 * @property {number} clubId
 * @property {string} name
 * @property {boolean} created
 * @property {number[]} seasonIds Seasons the import wrote, to rescore afterwards.
 * @property {number[]} eventIds
 * @property {{ rmId: string, eventId: number, conePenalty: { settingMs: number, scoredMs: number | null, usedMs: number }, settled: ReadonlyMap<number, import('../domain/importers/rm/read.js').RmStoredResult> | null }[]} events
 *   `settled`: rm's results by entry id, for an event that keeps them; null when it is scored.
 * @property {Record<string, { created: number, updated: number }>} counts
 */

/**
 * @typedef {object} ImportResult
 * @property {ImportedClub[]} clubs
 * @property {import('../domain/importers/rm/read.js').RmWarning[]} warnings
 * @property {number} settleBefore
 */

/**
 * Writes an rm backup's model into the database (P9.2): one transaction per club, so a failure
 * rolls back that whole club. Importing the same backup again finds every row by its rm id
 * (`legacy_id`) and updates it. Cached results are left at zero: call `rescoreImport` after.
 * @param {import('../db/sqlite.js').Db} db
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {{ targets?: ClubTargets, only?: string[] | null, actor?: string | null, conePenalty?: 'scored' | 'setting', settleBefore?: number }} [options]
 *   `settleBefore`: events of seasons before this year keep the results rm stored (0 = none).
 *   `only` limits the import to these rm club ids. `conePenalty` (default 'scored'): when an
 *   event's results were scored with another cone penalty than its setting says, keep the
 *   penalty the results used, so they stay as rm published them; 'setting' uses the setting.
 * @returns {ImportResult}
 */
export function importRmModel(
  db,
  model,
  { targets = {}, only = null, actor = null, conePenalty = 'scored', settleBefore = 0 } = {},
) {
  /** @type {Map<string, import('../domain/importers/rm/read.js').RmWarning>} */
  const warnings = new Map();
  /** @param {string} code @param {string} message @param {string} [example] */
  const warn = (code, message, example) => {
    let w = warnings.get(code);
    if (!w) {
      w = { code, message, count: 0, examples: [] };
      warnings.set(code, w);
    }
    w.count += 1;
    if (example !== undefined && w.examples.length < 5) w.examples.push(example);
  };

  const problem = targetProblem(db, model, targets, only);
  if (problem) throw new TypeError(problem.message);

  /** @type {ImportedClub[]} */
  const clubs = [];
  for (const rmClub of model.clubs) {
    if (only && !only.includes(rmClub.id)) continue;
    clubs.push(
      db.transaction(() =>
        importClub(db, model, rmClub, targets[rmClub.id], {
          warn,
          actor,
          conePenalty,
          settleBefore,
        }),
      ),
    );
  }
  return { clubs, warnings: [...warnings.values()], settleBefore };
}

/**
 * @param {import('../db/sqlite.js').Db} db
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {import('../domain/importers/rm/read.js').RmClub} rmClub
 * @param {number | 'new' | undefined} target
 * @param {{ warn: (code: string, message: string, example?: string) => void, actor: string | null, conePenalty: 'scored' | 'setting', settleBefore: number }} options
 * @returns {ImportedClub}
 */
function importClub(db, model, rmClub, target, { warn, actor, conePenalty, settleBefore }) {
  const legacy = legacyRepo(db);
  const clubs = clubsRepo(db);
  /** @type {Record<string, { created: number, updated: number }>} */
  const counts = {};
  /** @param {string} kind @param {boolean} created */
  const count = (kind, created) => {
    counts[kind] ??= { created: 0, updated: 0 };
    counts[kind][created ? 'created' : 'updated'] += 1;
  };

  // The club: found by rm id, else the chosen club, else a new one.
  const mapped = mapClub(rmClub);
  let clubId = legacy.idMap('clubs').get(rmClub.id);
  let created = false;
  if (clubId === undefined && typeof target === 'number') {
    if (!clubs.getById(target)) throw new TypeError(`No club ${target} to import into`);
    clubId = target;
  }
  if (clubId === undefined) {
    let shortName = mapped.shortName;
    for (let n = 2; clubs.getByShortName(shortName); n++) {
      shortName = `${mapped.shortName.slice(0, 17)}-${n}`;
    }
    clubId = clubs.create({ ...mapped, shortName }).id;
    created = true;
  } else {
    // An existing club keeps its name and URL; only the rule rm stored is brought over.
    clubs.update(clubId, { uniqueNumberPerClass: mapped.uniqueNumberPerClass });
  }
  legacy.setLegacyId('clubs', clubId, rmClub.id);
  count('clubs', created);
  // Linking the club to live.axti.me sends it along, to claim the club's old cloud backups.
  if (rmClub.cloudKey) syncLinksRepo(db).setRm2Key(clubId, rmClub.cloudKey);

  // Users: no password (rm's were reversibly encrypted); each sets one at first login.
  const users = usersRepo(db);
  const userIds = legacy.idMap('users', clubId);
  for (const u of model.users.filter((x) => x.clubId === rmClub.id)) {
    const row = mapUser(u);
    if (!row) {
      warn('user_role', 'Users with a role RM 3 does not have were not imported.', u.username);
      continue;
    }
    const known = userIds.get(u.id);
    if (known !== undefined) {
      users.update(known, { role: row.role, displayName: row.displayName, email: row.email });
      count('users', false);
      continue;
    }
    if (users.findByUsername(clubId, row.username)) {
      warn(
        'user_exists',
        'Users whose username is already taken in this club were not imported.',
        u.username,
      );
      continue;
    }
    const user = users.create({ clubId, ...row, passwordHash: null, mustChangePassword: true });
    legacy.setLegacyId('users', user.id, u.id);
    count('users', true);
  }

  // Members.
  const members = membersRepo(db);
  const memberIds = legacy.idMap('members', clubId);
  for (const m of model.members.filter((x) => x.clubId === rmClub.id)) {
    const fields = mapMember(m);
    const known = memberIds.get(m.id);
    if (known !== undefined && members.update(known, fields)) {
      count('members', false);
      continue;
    }
    const id = members.create({ clubId, ...fields }).id;
    legacy.setLegacyId('members', id, m.id);
    memberIds.set(m.id, id);
    count('members', true);
  }

  // Seasons: rm's own, plus one for each year that has events but no settings.
  const seasons = seasonsRepo(db);
  const seasonClasses = seasonClassesRepo(db);
  const pointsTables = pointsTablesRepo(db);
  const events = eventsRepo(db);
  const clubEvents = model.events.filter((e) => e.clubId === rmClub.id);
  /** @type {Map<number, number>} year → season id */
  const seasonByYear = new Map();
  const years = new Set([
    ...model.seasons.filter((s) => s.clubId === rmClub.id).map((s) => s.year),
    ...clubEvents.map((e) => e.season),
  ]);
  const seasonIds = legacy.idMap('seasons', clubId);
  for (const year of [...years].sort()) {
    const rmSeason = model.seasons.find((s) => s.clubId === rmClub.id && s.year === year);
    const eventsOfYear = clubEvents.filter((e) => e.season === year);
    const plan = rmSeason
      ? mapSeason(rmSeason)
      : seasonFromEvents(
          year,
          model.participants
            .filter((p) => eventsOfYear.some((e) => e.id === p.eventId))
            .map((p) => p.axClass),
          eventsOfYear[0]?.conePenalty ?? 1,
        );
    if (plan.unsupportedTimeCalc) {
      warn(
        'time_calc',
        "Seasons that added up several runs per driver (rm's sum methods) are scored on best time; RM 3 doesn't have those methods yet.",
        String(year),
      );
    }
    // A season imported before (by rm id) or one the club already has for the year.
    let seasonId =
      (rmSeason ? seasonIds.get(rmSeason.id) : undefined) ?? seasons.getByYear(clubId, year)?.id;
    let seasonCreated = false;
    if (seasonId !== undefined) {
      const imported = new Set(legacy.idMap('events', clubId).values());
      const ownEvents = events.listByClub(clubId, { seasonId }).filter((e) => !imported.has(e.id));
      if (ownEvents.length > 0) {
        // A season the club already runs in RM 3: keep its settings, add rm's missing classes.
        // Checked on every import, so a re-import doesn't overwrite them either.
        warn(
          'season_kept',
          'Seasons that already had events in RM 3 kept their settings; only missing classes were added.',
          String(year),
        );
        const current = seasonClasses.list(seasonId);
        const names = new Set(current.map((c) => c.name.toUpperCase()));
        const added = plan.classes.filter((c) => !names.has(c.name.toUpperCase()));
        if (added.length > 0) seasonClasses.replaceAll(seasonId, [...current, ...added]);
        seasonByYear.set(year, seasonId);
        if (rmSeason) legacy.setLegacyId('seasons', seasonId, rmSeason.id);
        count('seasons', false);
        continue;
      }
    } else {
      seasonId = seasons.create({ clubId, year, ...plan.settings }).id;
      seasonCreated = true;
    }
    seasons.update(seasonId, plan.settings);
    seasonClasses.replaceAll(seasonId, plan.classes);
    if (plan.points.class.length > 0 || plan.points.pax.length > 0) {
      pointsTables.replace(seasonId, plan.points);
    }
    if (rmSeason) legacy.setLegacyId('seasons', seasonId, rmSeason.id);
    seasonByYear.set(year, seasonId);
    count('seasons', seasonCreated);
  }

  // Events, their run groups, entries, runs and timer times.
  const participants = participantsRepo(db);
  const runGroups = runGroupsRepo(db);
  const runs = runsRepo(db);
  const timerEvents = timerEventsRepo(db);
  const eventIds = legacy.idMap('events', clubId);
  const partsByEvent = groupBy(model.participants, (p) => p.eventId);
  const runsByEvent = groupBy(model.runs, (r) => r.eventId);
  const timesByEvent = groupBy(model.times, (t) => t.eventId);
  /** @type {number[]} */
  const importedEvents = [];
  /** @type {ImportedClub['events']} */
  const eventResults = [];
  for (const e of clubEvents) {
    const seasonId = /** @type {number} */ (seasonByYear.get(e.season));
    const eventParts = partsByEvent.get(e.id) ?? [];
    const eventRuns = runsByEvent.get(e.id) ?? [];
    const groupsWanted = mapRunGroups(
      e.runGroups,
      [...eventParts.map((p) => p.runGroup), ...eventRuns.map((r) => r.runGroup)],
      DEFAULT_RUN_GROUPS,
    );
    let eventId = eventIds.get(e.id);
    const eventCreated = eventId === undefined;
    // Runs added in RM 3 since the last import belong to the club, and deleting an entry would
    // take its runs with it: such an event keeps its entries, runs and results as they are.
    const ownRuns = eventId !== undefined && legacy.countOwnRuns(eventId) > 0;
    const settle = !ownRuns && keepsResults(e, eventParts, eventRuns, settleBefore);
    // Settled results keep the penalty they were scored with, whatever is chosen for the rest.
    const found = conePenaltyFor(e, eventRuns, settle ? 'scored' : conePenalty);
    const penalty = settle ? { ...found, scoredMs: null } : found;
    if (penalty.scoredMs !== null) {
      warn(
        'cone_penalty',
        penalty.usedMs === penalty.scoredMs
          ? "Events whose results were scored with another cone penalty than their setting keep the penalty the results used (rm didn't rescore after the setting changed)."
          : 'Events whose results were scored with another cone penalty than their setting were rescored with the setting, so their results change.',
        e.name,
      );
    }
    const eventFields = {
      ...mapEvent(e),
      conePenaltyMs: penalty.usedMs,
      // Set once rm's results are written (settleEvent), so a broken-off import locks nothing.
      ...(ownRuns ? {} : { resultsSettled: false }),
    };
    if (eventId === undefined) {
      eventId = events.create({ clubId, seasonId, ...eventFields }, groupsWanted).id;
      legacy.setLegacyId('events', eventId, e.id);
    } else {
      events.update(eventId, { seasonId, ...eventFields });
      const byName = new Map(runGroups.list(eventId).map((g) => [g.name.toLowerCase(), g.id]));
      runGroups.replaceAll(
        eventId,
        groupsWanted.map((g) => ({ ...g, id: byName.get(g.name.toLowerCase()) })),
      );
    }
    count('events', eventCreated);
    importedEvents.push(eventId);
    const groupId = new Map(runGroups.list(eventId).map((g) => [g.name.toLowerCase(), g.id]));
    const groupOf = (/** @type {string} */ name) => groupId.get(name.toLowerCase()) ?? null;
    runGroups.replaceClassGroups(
      eventId,
      e.classRunGroups.flatMap((c) => {
        const id = groupOf(c.runGroup);
        return id === null ? [] : [{ className: c.className, runGroupId: id }];
      }),
    );

    const partIds = legacy.idMap('participants', eventId);
    /** @type {Set<number>} */
    const kept = new Set();
    for (const p of eventParts) {
      const fields = mapParticipant(p, {
        memberId: p.memberId ? (memberIds.get(p.memberId) ?? null) : null,
        runGroupId: groupOf(p.runGroup),
      });
      let id = partIds.get(p.id);
      const isNew = id === undefined;
      if (id !== undefined) {
        participants.update(id, fields);
      } else {
        id = participants.create({ eventId, ...fields });
        legacy.setLegacyId('participants', id, p.id);
        partIds.set(p.id, id);
      }
      kept.add(id);
      count('participants', isNew);
    }
    if (!ownRuns) legacy.removeImportedParticipantsExcept(eventId, kept);
    eventResults.push({
      rmId: e.id,
      eventId,
      conePenalty: penalty,
      settled: settle
        ? new Map(eventParts.map((p) => [/** @type {number} */ (partIds.get(p.id)), p.stored]))
        : null,
    });

    // Runs are written again whole: the import owns an event's runs unless runs were added in
    // RM 3 since, which would clash with rm's run numbers.
    if (ownRuns) {
      warn(
        'runs_added_since',
        "Events with runs added in RM 3 after the last import kept their entries and runs; the backup's runs were not imported again.",
        e.name,
      );
    } else {
      legacy.removeImportedRuns(eventId);
      const mappedRuns = eventRuns.map((r, i) => ({
        ...mapRun(r, {
          participantId: /** @type {number} */ (partIds.get(r.participantId)),
          runGroupId: groupOf(r.runGroup),
        }),
        // A settled run keeps the totals rm showed; scoring fills in the others.
        ...(settle && r.status === 'F' && penaltyOf(r) === ''
          ? { totalMs: toMs(r.stored.totalTime), paxMs: toMs(r.stored.paxTime) }
          : {}),
        id: -(i + 1),
        eventId: /** @type {number} */ (eventId),
      }));
      const ids = runs.saveChanges(eventId, { inserted: mappedRuns, updated: [], deleted: [] });
      eventRuns.forEach((r, i) => {
        legacy.setLegacyId('runs', /** @type {number} */ (ids.get(-(i + 1))), r.id);
      });
      counts.runs ??= { created: 0, updated: 0 };
      counts.runs.created += eventRuns.length;

      // Times the timer sent, kept as history (open question 3: raw times yes, audit no).
      legacy.removeImportedTimes(eventId);
      const runIdOf = new Map(eventRuns.map((r, i) => [r.id, ids.get(-(i + 1)) ?? null]));
      for (const t of timesByEvent.get(e.id) ?? []) {
        timerEvents.record({
          eventId,
          source: 'import',
          kind: 'finish',
          rawMs: toMs(t.time),
          runId: t.runId ? (runIdOf.get(t.runId) ?? null) : null,
          at: t.at,
        });
      }
      counts.times ??= { created: 0, updated: 0 };
      counts.times.created += (timesByEvent.get(e.id) ?? []).length;
    }
  }

  auditRepo(db).record({
    actor,
    clubId,
    action: 'rm.import',
    detail: {
      rmVersion: model.version,
      dbVersion: model.dbVersion,
      counts,
      settledEvents: eventResults.filter((e) => e.settled).length,
    },
  });
  return {
    rmId: rmClub.id,
    clubId,
    name: rmClub.name,
    created,
    seasonIds: [...new Set(seasonByYear.values())],
    eventIds: importedEvents,
    events: eventResults,
    counts,
  };
}

/**
 * @template T
 * @param {readonly T[]} list
 * @param {(item: T) => string} key
 * @returns {Map<string, T[]>}
 */
function groupBy(list, key) {
  /** @type {Map<string, T[]>} */
  const out = new Map();
  for (const item of list) {
    const k = key(item);
    const bucket = out.get(k);
    if (bucket) bucket.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/**
 * Whether an event keeps the results rm stored: it belongs to a season before `settleBefore`,
 * unless it has runs that rm never scored (then scoring it can't change anything published).
 * @param {import('../domain/importers/rm/read.js').RmEvent} event
 * @param {readonly import('../domain/importers/rm/read.js').RmParticipant[]} entries
 * @param {readonly import('../domain/importers/rm/read.js').RmRun[]} runs
 * @param {number} settleBefore
 */
const keepsResults = (event, entries, runs, settleBefore) =>
  event.season < settleBefore &&
  (runs.length === 0 || entries.some((p) => p.stored.bestTime > 0 || p.stored.rankOverall > 0));

/**
 * Writes rm's stored results on a settled event's entries. RM 3 still counts each driver's runs,
 * cones and DNFs, because rm's counters were unreliable (KNOWN_DIFFERENCES.md).
 * @param {import('../db/sqlite.js').Db} db
 * @param {number} eventId
 * @param {ReadonlyMap<number, import('../domain/importers/rm/read.js').RmStoredResult>} stored
 */
function settleEvent(db, eventId, stored) {
  const participants = participantsRepo(db);
  const runs = runsRepo(db);
  const event = /** @type {import('../db/repos/events.js').Event} */ (
    eventsRepo(db).getById(eventId)
  );
  const scored = scoreEvent({
    participants: participants.listByEvent(eventId),
    runs: runs.listByEvent(eventId),
    eventRules: { conePenaltyMs: event.conePenaltyMs, maxRuns: event.maxRunsPerDriver },
    // Points come from rm, so no points tables are needed.
    seasonRules: {
      classPoints: [],
      paxPoints: [],
      classMethod: 'table',
      minClassPoints: 0,
      minPaxPoints: 0,
    },
  });
  const kept = new Map(runs.listByEvent(eventId).map((r) => [r.id, r]));
  const { participants: settled, stats } = settleResults(scored.participants, stored);
  db.transaction(() => {
    for (const p of settled) participants.saveResults(p.id, p);
    runs.saveChanges(eventId, {
      inserted: [],
      updated: scored.runs.map((r) => ({
        ...r,
        totalMs: kept.get(r.id)?.totalMs || r.totalMs,
        paxMs: kept.get(r.id)?.paxMs || r.paxMs,
      })),
      deleted: [],
    });
    eventStatsRepo(db).save(eventId, stats);
    eventsRepo(db).update(eventId, { resultsSettled: true });
  });
}

/**
 * Scores what an import wrote: rm's stored results on settled events, then a rescore of every
 * other event of every season it touched, then member totals (P9.2; the diff against rm's stored
 * results is P9.3).
 * @param {{ db: import('../db/sqlite.js').Db, timing: ReturnType<typeof import('./timing.js').createTimingService> }} deps
 * @param {ImportResult} result
 * @param {{ actor?: string | null }} [options]
 */
export function rescoreImport({ db, timing }, result, { actor = null } = {}) {
  const points = createPointsService({ db });
  for (const club of result.clubs) {
    for (const e of club.events) if (e.settled) settleEvent(db, e.eventId, e.settled);
    for (const seasonId of club.seasonIds) points.recalcSeason(seasonId, { timing, actor });
    // A settled day isn't rescored, so the combined results of its multi-day event are worked out
    // here from the results it keeps.
    const multiDays = new Set(
      club.events
        .filter((e) => e.settled)
        .map((e) => eventsRepo(db).getById(e.eventId)?.multiDayId ?? null),
    );
    for (const id of multiDays) if (id !== null) timing.recombine(id);
    // Entries were written straight to the database (renamed, added or removed on a re-import),
    // which the rescore's incremental updates don't carry: open results pages get a fresh list.
    for (const e of club.events) timing.publishResults(e.eventId);
  }
}

/**
 * Compares what rm stored with RM 3's rescore (P9.3): every imported event's results, then each
 * season's final standings as rm stored them on its last points event that had them. A season
 * whose stored standings count events the backup has lost is named but not compared. Call after
 * `rescoreImport`.
 * @param {import('../db/sqlite.js').Db} db
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {ImportResult} result
 * @param {{ now?: number, readWarnings?: readonly import('../domain/importers/rm/read.js').RmWarning[] }} [options]
 *   `readWarnings`: what reading the backup warned about.
 * @returns {import('../domain/importers/rm/diff.js').DiffReport}
 */
export function buildDiffReport(db, model, result, { now = Date.now(), readWarnings = [] } = {}) {
  const legacy = legacyRepo(db);
  const participants = participantsRepo(db);
  const points = createPointsService({ db });
  const events = eventsRepo(db);
  const partsByEvent = groupBy(model.participants, (p) => p.eventId);
  const runsByEvent = groupBy(model.runs, (r) => r.eventId);
  const rmEvents = new Map(model.events.map((e) => [e.id, e]));
  const partsById = new Map(model.participants.map((p) => [p.id, p]));

  /** @type {import('../domain/importers/rm/diff.js').EventDiff[]} */
  const eventDiffs = [];
  /** @type {import('../domain/importers/rm/diff.js').DiffReport['standings']} */
  const standings = [];
  for (const club of result.clubs) {
    const allMembers = new Set(model.members.map((m) => m.id));
    /** @type {import('../domain/importers/rm/diff.js').EventDiff[]} */
    const clubDiffs = [];
    for (const imported of club.events) {
      if (imported.settled) continue;
      const e = /** @type {import('../domain/importers/rm/read.js').RmEvent} */ (
        rmEvents.get(imported.rmId)
      );
      const ids = legacy.idMap('participants', imported.eventId);
      const stored = participants.resultsByEvent(imported.eventId);
      /** @type {Map<string, import('../domain/importers/rm/diff.js').NewResult>} */
      const results = new Map();
      for (const [rmId, id] of ids) {
        const r = stored.get(id);
        if (r) results.set(rmId, r);
      }
      const diff = diffEvent({
        event: e,
        eventId: imported.eventId,
        participants: partsByEvent.get(e.id) ?? [],
        runs: runsByEvent.get(e.id) ?? [],
        results,
        conePenalty: imported.conePenalty,
      });
      eventDiffs.push(diff);
      clubDiffs.push(diff);
    }

    const rmOfMember = new Map(
      [...legacy.idMap('members', club.clubId)].map(([rm, id]) => [id, rm]),
    );
    for (const seasonId of club.seasonIds) {
      const season = seasonsRepo(db).getById(seasonId);
      if (!season) continue;
      // rm stored the standings on each event; the last points event that has them is the final
      // word. An event that doesn't count (a test day) has a board of its own entries only.
      const withBoards = club.events
        .map((x) => ({
          x,
          e: /** @type {import('../domain/importers/rm/read.js').RmEvent} */ (rmEvents.get(x.rmId)),
        }))
        .filter(
          ({ e }) =>
            e.season === season.year &&
            e.countForPoints &&
            e.storedStandings.class.length + e.storedStandings.pax.length > 0,
        )
        .sort((a, b) => (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : 0));
      const last = withBoards.at(-1);
      if (!last) continue;
      const rmBoards = {
        class: storedStandings(last.e.storedStandings.class, 'class'),
        pax: storedStandings(last.e.storedStandings.pax, 'pax'),
      };
      const seasonEvents = club.events
        .map(
          (x) =>
            /** @type {import('../domain/importers/rm/read.js').RmEvent} */ (rmEvents.get(x.rmId)),
        )
        .filter((e) => e.season === season.year && e.countForPoints);
      const numbers = new Set(seasonEvents.map((e) => e.standingsNumber));
      const counted = new Set(
        [...rmBoards.class, ...rmBoards.pax].flatMap((x) => [...(x.eventPointsE3?.keys() ?? [])]),
      );
      const missingEvents = [...counted].filter((n) => !numbers.has(n)).sort((a, b) => a - b);
      if (missingEvents.length > 0) {
        standings.push({
          seasonYear: season.year,
          eventName: last.e.name,
          missingEvents,
          changes: [],
        });
        continue;
      }
      const covered = seasonEvents.filter((e) => e.date <= last.e.date);
      const storedPoints = storedEventPoints(covered, partsByEvent);
      const coveredIds = new Set(covered.map((e) => e.id));
      const pointsChanged = changedPoints(
        clubDiffs.filter((d) => coveredIds.has(d.eventRmId)),
        partsById,
      );
      const event = events.getById(last.x.eventId);
      const ours = event
        ? points.standings(seasonId, { asOf: { id: event.id, date: event.date } })
        : null;
      if (!ours) continue;
      /** @param {{ memberId: number, name: string, classKey: string, rank: number, totalWithDropsE3: number }[]} list */
      const mapped = (list) =>
        list.flatMap((x) => {
          const rm = rmOfMember.get(x.memberId);
          return rm
            ? [
                {
                  memberRmId: rm,
                  driver: x.name,
                  classKey: x.classKey,
                  rank: x.rank,
                  totalE3: x.totalWithDropsE3,
                },
              ]
            : [];
        });
      standings.push({
        seasonYear: season.year,
        eventName: last.e.name,
        missingEvents,
        changes: /** @type {const} */ (['class', 'pax']).flatMap((board) =>
          diffStandings({
            board,
            rm: rmBoards[board],
            now: mapped(ours[board]),
            pointsChanged: pointsChanged[board],
            memberIds: allMembers,
            storedPoints: storedPoints[board],
          }),
        ),
      });
    }
  }
  eventDiffs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    createdAt: new Date(now).toISOString(),
    rmVersion: model.version,
    events: eventDiffs,
    settled: {
      events: result.clubs.flatMap((c) => c.events).filter((e) => e.settled).length,
      beforeYear: result.settleBefore,
    },
    standings,
    notes: readWarnings
      .filter((w) => DATA_LOST.includes(w.code))
      .map((w) => ({ count: w.count, message: w.message })),
  };
}

/** @param {string} member @param {string} classKey */
const memberClass = (member, classKey) => `${member}\u0000${classKey.toUpperCase()}`;

/** The class group an entry scores in. @param {import('../domain/importers/rm/read.js').RmParticipant} p */
const entryGroup = (p) => classGroupOf({ className: p.axClass.name, paxClass: p.axClass.paxClass });

/**
 * Whose points the rescore changed in these events, per board, for `diffStandings`.
 * @param {import('../domain/importers/rm/diff.js').EventDiff[]} diffs
 * @param {ReadonlyMap<string, import('../domain/importers/rm/read.js').RmParticipant>} partsById
 */
function changedPoints(diffs, partsById) {
  /** @type {Set<string>} */
  const inClass = new Set();
  /** @type {Set<string>} */
  const inPax = new Set();
  for (const c of diffs.flatMap((d) => d.changes)) {
    const p = partsById.get(c.participantRmId);
    if (!p?.memberId) continue;
    if (c.field === 'classPointsE3') inClass.add(memberClass(p.memberId, entryGroup(p)));
    if (c.field === 'paxPointsE3') inPax.add(p.memberId);
  }
  return {
    class: (/** @type {string} */ member, /** @type {string} */ classKey) =>
      inClass.has(memberClass(member, classKey)),
    pax: (/** @type {string} */ member) => inPax.has(member),
  };
}

/**
 * The points rm stored on each member's entries, by event number, for `diffStandings`.
 * @param {import('../domain/importers/rm/read.js').RmEvent[]} events
 * @param {ReadonlyMap<string, import('../domain/importers/rm/read.js').RmParticipant[]>} partsByEvent
 */
function storedEventPoints(events, partsByEvent) {
  /** @type {Map<string, Map<number, number[]>>} */
  const byKey = new Map();
  for (const e of events) {
    for (const p of partsByEvent.get(e.id) ?? []) {
      if (!p.memberId) continue;
      for (const [key, points] of /** @type {[string, number][]} */ ([
        [memberClass(p.memberId, entryGroup(p)), p.stored.classPoints],
        [p.memberId, p.stored.paxPoints],
      ])) {
        const byEvent = byKey.get(key) ?? new Map();
        byKey.set(key, byEvent);
        byEvent.set(e.standingsNumber, [
          ...(byEvent.get(e.standingsNumber) ?? []),
          Math.round(points * 1000),
        ]);
      }
    }
  }
  /** @type {Map<number, number[]>} */
  const none = new Map();
  return {
    class: (/** @type {string} */ member, /** @type {string} */ classKey) =>
      byKey.get(memberClass(member, classKey)) ?? none,
    pax: (/** @type {string} */ member) => byKey.get(member) ?? none,
  };
}

/**
 * Saves the report as HTML and CSV in `<dataDir>/imports/`, named by time. The data folder is
 * the club's own; the report names drivers, so it never goes anywhere else.
 * @param {string} dataDir
 * @param {import('../domain/importers/rm/diff.js').DiffReport} report
 * @param {string} [folder] Folder inside the data folder.
 * @returns {{ html: string, csv: string }} The two files' paths.
 */
export function saveDiffReport(dataDir, report, folder = 'imports') {
  const dir = path.join(dataDir, folder);
  mkdirSync(dir, { recursive: true });
  const stamp = report.createdAt.replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
  // Two imports in the same second get numbered names rather than overwrite each other.
  let base = `rm-import-${stamp}`;
  for (let n = 2; existsSync(path.join(dir, `${base}.html`)); n++) base = `rm-import-${stamp}-${n}`;
  const html = path.join(dir, `${base}.html`);
  const csv = path.join(dir, `${base}.csv`);
  writeFileSync(html, diffReportHtml(report));
  writeFileSync(csv, diffReportCsv(report));
  return { html, csv };
}

/**
 * @typedef {object} PreviewClub
 * @property {string} rmId
 * @property {string} name
 * @property {string} shortName
 * @property {{ id: number, name: string, shortName: string } | null} importedAs The RM 3 club an
 *   earlier import of this backup wrote to; importing again updates it.
 * @property {number} members
 * @property {number} events
 * @property {number} runs
 * @property {string | null} firstDate
 * @property {string | null} lastDate
 * @property {number} conePenaltyEvents Events to score again that rm scored with another cone
 *   penalty than their setting.
 * @property {number} settledEvents Events of past seasons, which keep the results rm stored.
 */

/**
 * Seasons before this one are settled: their results were published long ago.
 * @param {() => number} clock
 */
const currentYear = (clock) => new Date(clock()).getFullYear();

/**
 * What an import would do, without writing anything (P9.4 preview, `axtime import-rm --dry-run`).
 * @param {import('../db/sqlite.js').Db} db
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {import('../domain/importers/rm/read.js').RmReadReport} report
 * @param {{ clock?: () => number }} [options]
 */
export function previewRmImport(db, model, report, { clock = Date.now } = {}) {
  const settledBefore = currentYear(clock);
  const partsByEvent = groupBy(model.participants, (p) => p.eventId);
  const legacy = legacyRepo(db);
  const known = legacy.idMap('clubs');
  const clubs = clubsRepo(db);
  const runsByEvent = groupBy(model.runs, (r) => r.eventId);
  /** @type {PreviewClub[]} */
  const list = model.clubs.map((c) => {
    const events = model.events.filter((e) => e.clubId === c.id);
    const id = known.get(c.id);
    const importedEvents = id === undefined ? new Map() : legacy.idMap('events', id);
    // As importClub: an event with runs added in RM 3 since the last import isn't settled.
    const ownRuns = (/** @type {string} */ rmId) =>
      importedEvents.has(rmId) && legacy.countOwnRuns(importedEvents.get(rmId)) > 0;
    const settled = new Set(
      events.filter(
        (e) =>
          !ownRuns(e.id) &&
          keepsResults(e, partsByEvent.get(e.id) ?? [], runsByEvent.get(e.id) ?? [], settledBefore),
      ),
    );
    const dates = events.map((e) => e.date).sort();
    const existing = id === undefined ? null : clubs.getById(id);
    return {
      rmId: c.id,
      name: c.name,
      shortName: c.shortName,
      importedAs: existing
        ? { id: existing.id, name: existing.name, shortName: existing.shortName }
        : null,
      members: model.members.filter((m) => m.clubId === c.id).length,
      events: events.length,
      runs: events.reduce((n, e) => n + (runsByEvent.get(e.id)?.length ?? 0), 0),
      firstDate: dates[0] ?? null,
      lastDate: dates.at(-1) ?? null,
      conePenaltyEvents: events.filter(
        (e) =>
          !settled.has(e) &&
          conePenaltyFor(e, runsByEvent.get(e.id) ?? [], 'scored').scoredMs !== null,
      ).length,
      settledEvents: settled.size,
    };
  });
  return {
    version: report.version,
    dbVersion: report.dbVersion,
    counts: report.counts,
    warnings: report.warnings,
    settledBefore,
    clubs: list,
  };
}

/** @param {import('../domain/importers/rm/diff.js').StandingsDiff} s */
function standingsSummary(s) {
  const summary = {
    seasonYear: s.seasonYear,
    missingEvents: s.missingEvents,
    ...countStandings(s),
  };
  return { ...summary, text: standingsText(summary) };
}

/**
 * A short account of a diff report, for the screen and the command line.
 * @param {import('../domain/importers/rm/diff.js').DiffReport} report
 */
export function summarizeDiff(report) {
  /** @type {Record<string, number>} */
  const reasons = {};
  for (const e of report.events) {
    for (const c of e.changes) reasons[c.reason] = (reasons[c.reason] ?? 0) + 1;
  }
  return {
    settled: report.settled.events > 0 ? settledText(report.settled) : null,
    events: report.events.length,
    eventsMatching: report.events.filter((e) => e.changes.length === 0).length,
    changes: report.events.reduce((n, e) => n + e.changes.length, 0),
    reasons,
    differing: report.events
      .filter((e) => e.changes.length > 0 || e.scoredConePenaltyMs !== null)
      .map((e) => ({
        eventId: e.eventId,
        date: e.date,
        name: e.name,
        drivers: e.drivers,
        changes: e.changes.length,
        reasons: [...new Set(e.changes.map((c) => c.reason))],
        conePenalty:
          e.scoredConePenaltyMs === null
            ? null
            : {
                settingMs: e.conePenaltySettingMs,
                scoredMs: e.scoredConePenaltyMs,
                usedMs: e.usedConePenaltyMs,
              },
      })),
    standings: report.standings.map(standingsSummary),
  };
}

/**
 * The whole import (P9.4): write, rescore, compare, save the report. The caller makes a backup
 * first. Returns what the screen and the command line show.
 * @param {{ db: import('../db/sqlite.js').Db, timing: ReturnType<typeof import('./timing.js').createTimingService>, importsDir: string, clock?: () => number }} deps
 * @param {import('../domain/importers/rm/read.js').RmModel} model
 * @param {{ targets?: ClubTargets, only?: string[] | null, conePenalty?: 'scored' | 'setting', actor?: string | null, readWarnings?: readonly import('../domain/importers/rm/read.js').RmWarning[] }} options
 *   `readWarnings`: `report.warnings` from reading the backup, so lost data is named again here.
 */
export function runRmImport({ db, timing, importsDir, clock = Date.now }, model, options) {
  const result = importRmModel(db, model, { ...options, settleBefore: currentYear(clock) });
  rescoreImport({ db, timing }, result, { actor: options.actor ?? null });
  const { readWarnings = [] } = options;
  const report = buildDiffReport(db, model, result, { now: clock(), readWarnings });
  const files = saveReportFiles(importsDir, report);
  return {
    clubs: result.clubs.map((c) => ({
      rmId: c.rmId,
      clubId: c.clubId,
      name: c.name,
      created: c.created,
      shortName: clubsRepo(db).getById(c.clubId)?.shortName ?? '',
      counts: c.counts,
    })),
    warnings: [...readWarnings.filter((w) => DATA_LOST.includes(w.code)), ...result.warnings],
    diff: summarizeDiff(report),
    report: { html: path.basename(files.html), csv: path.basename(files.csv) },
  };
}

/**
 * @param {string} importsDir
 * @param {import('../domain/importers/rm/diff.js').DiffReport} report
 */
function saveReportFiles(importsDir, report) {
  return saveDiffReport(path.dirname(importsDir), report, path.basename(importsDir));
}

/** Report files are named `rm-import-<YYYYMMDD>-<HHMMSS>.html|csv`; nothing else is served. */
export const REPORT_FILE = /^rm-import-\d{8}-\d{6}(?:-\d+)?\.(?:html|csv)$/;
