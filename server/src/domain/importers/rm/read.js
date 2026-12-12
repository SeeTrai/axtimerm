// SPDX-License-Identifier: AGPL-3.0-only

// Reads an RM 2.x backup (conversion/phase-09-rm-import.md, P9.1). rm wrote Mongoose documents as
// JSON: events.json and runs.json hold one document per line, the other files a JSON array. This
// module checks every document leniently, keeps the fields the import needs (still in rm's units:
// seconds, rm's names), and reports what it had to skip or guess. Pure: the caller loads the files.
//
// Secrets in the backup are dropped here and never reach the model: user passwords (reversibly
// encrypted), event worker-role passwords, the club's guest password and MSR/AXR credentials
// (rm-findings.md §3).

/** The database version rm 2.3.6 and 2.3.7 wrote. Older ones are read with a warning. */
export const SUPPORTED_DB_VERSION = '1.0.2';

/** Files the reader uses. Others in the backup (settings.json, ttods.json) are ignored. */
export const RM_BACKUP_FILES = /** @type {const} */ ([
  'versions.json',
  'clubs.json',
  'users.json',
  'seasons.json',
  'members.json',
  'events.json',
  'participants.json',
  'runs.json',
  'times.json',
]);

/** Files every backup must have. users.json and times.json may be missing in hand-made copies. */
const REQUIRED = ['versions.json', 'clubs.json', 'events.json', 'participants.json', 'runs.json'];
/**
 * Files whose loss costs no results: a damaged one is left out with a warning. Any other damaged
 * file refuses the backup, since members and seasons carry what results and standings rest on.
 */
const OPTIONAL = ['users.json', 'times.json'];

/**
 * Warnings that mean part of the history is gone, not just tidied. They are shown again after the
 * import and at the top of the diff report, where numbers would otherwise look wrong for no reason.
 */
export const DATA_LOST = ['missing_events', 'bad_line', 'damaged_file'];

/**
 * @typedef {object} RmCar
 * @property {number | null} year
 * @property {string} make
 * @property {string} model
 * @property {string} color
 * @property {string} description
 */

/**
 * @typedef {object} RmClass
 * @property {string} name
 * @property {string} paxClass
 * @property {number} index PAX index as rm stored it (float, e.g. 0.857).
 * @property {string} category
 * @property {string} description
 * @property {boolean} isLadies
 * @property {boolean} isStock
 * @property {boolean} include
 */

/**
 * @typedef {object} RmClub
 * @property {string} id
 * @property {string} name
 * @property {string} shortName
 * @property {boolean} uniqueNumberPerClass
 * @property {string} cloudKey The club's RM 2.3 cloud key, or ''. Kept so that linking the club
 *   to live.axti.me can claim its old cloud backups without anyone typing it (P10.7c).
 */

/**
 * @typedef {object} RmUser
 * @property {string} id
 * @property {string} clubId
 * @property {string} username
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} email
 * @property {string} role rm role name, e.g. 'Club Admin'.
 */

/**
 * @typedef {object} RmSeason
 * @property {string} id
 * @property {string} clubId
 * @property {number} year
 * @property {number} conePenalty Seconds.
 * @property {number} totalEvents
 * @property {number} classMaxEvents
 * @property {number} paxMaxEvents
 * @property {number} eventsToQualify
 * @property {string} classPointsCalcMethod 'default' | 'besttimediffpct'
 * @property {string} timeCalcMethod 'default' | 'multiheatsumbest' | 'sumallruns'
 * @property {number} minClassPoints
 * @property {number} minPaxPoints
 * @property {RmClass[]} classes
 * @property {{ name: string, description: string, category: string, isLadies: boolean, isStock: boolean }[]} paxClasses
 *   rm's PAX class definitions. RM 3 keeps only the grouping name on each class
 *   (`season_classes.pax_class`), so these are read for the report, not stored.
 * @property {{ position: number, points: number }[]} classPoints
 * @property {{ position: number, points: number }[]} paxPoints
 */

/**
 * @typedef {object} RmMember
 * @property {string} id
 * @property {string} clubId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} clubMemberId
 * @property {boolean} isMember
 * @property {string | null} membershipExpiresOn YYYY-MM-DD
 * @property {string} msrId
 * @property {string} dedicatedNumber
 * @property {string} dedicatedClass
 * @property {string} lastClass
 * @property {string} region
 * @property {string} email The member's current email (rm `currentEmail`, else the first one).
 * @property {string[]} emails
 * @property {{ type: string, number: string }[]} phones
 * @property {{ type: string, street: string, street2: string, city: string, state: string, zip: string }[]} addresses
 * @property {RmCar[]} cars
 * @property {number | null} createdAt Epoch ms.
 * @property {number | null} updatedAt Epoch ms.
 */

/**
 * @typedef {object} RmRunGroup
 * @property {string} name
 * @property {string} color
 * @property {string} label
 */

/**
 * @typedef {object} RmEvent
 * @property {string} id
 * @property {string} clubId
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {number} season Season year.
 * @property {number} eventNumber
 * @property {number} standingsNumber The event's column in rm's standings boards (`event3`). A season
 *   recalculation numbers points events by date, whatever `eventNumber` says.
 * @property {boolean} countForPoints
 * @property {string} location
 * @property {number} sessions
 * @property {number} currentSession
 * @property {number} conePenalty Seconds.
 * @property {number} maxRunsPerDriver
 * @property {number} numberOfSplits
 * @property {boolean} coneCounterAdvancedMode
 * @property {boolean} uniqueNumberPerClass
 * @property {string} courseDesigner
 * @property {RmRunGroup[]} runGroups
 * @property {{ runGroup: string, className: string }[]} classRunGroups
 * @property {{ class: any[], pax: any[] }} storedStandings rm's season standings after this event,
 *   kept as stored for the diff report (P9.3).
 */

/**
 * @typedef {object} RmStoredResult What rm stored for a participant; compared after rescoring.
 * @property {number} bestTime Seconds.
 * @property {number} bestPaxTime
 * @property {number} rankOverall
 * @property {number} rankClass
 * @property {number} rankPax
 * @property {number} classPoints
 * @property {number} paxPoints
 * @property {number} totalRuns
 * @property {number} totalCones
 * @property {number} totalDnfs
 * @property {number} totalReruns
 */

/**
 * @typedef {object} RmParticipant
 * @property {string} id
 * @property {string} eventId
 * @property {string | null} memberId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {RmCar} car
 * @property {RmClass} axClass
 * @property {string} runGroup Run group name ('' = none).
 * @property {boolean} checkedIn
 * @property {boolean} teched
 * @property {boolean} paid
 * @property {boolean} isRookie
 * @property {string} workerRole
 * @property {string} station
 * @property {string} externalId
 * @property {RmStoredResult} stored
 */

/**
 * @typedef {object} RmRun
 * @property {string} id
 * @property {string} eventId
 * @property {string} participantId
 * @property {number} runNumber
 * @property {number} driverRunNumber As stored (stale on about 1 run in 50; recomputed on import).
 * @property {number} session
 * @property {string} runGroup
 * @property {'Q' | 'F'} status
 * @property {number} rawTime Seconds (float).
 * @property {number} cones
 * @property {{ station: number, cones: number }[]} coneHits
 * @property {boolean} isDnf
 * @property {boolean} isOff
 * @property {boolean} getsRerun
 * @property {number[]} splitTimes Seconds.
 * @property {number | null} finishedAt Epoch ms.
 * @property {{ totalTime: number, paxTime: number }} stored
 */

/**
 * @typedef {object} RmTime A time the timer sent (rm `times`).
 * @property {string} id
 * @property {string} eventId
 * @property {number} time Seconds.
 * @property {number} at Epoch ms.
 * @property {string | null} runId
 */

/**
 * @typedef {object} RmModel
 * @property {string} version
 * @property {string} dbVersion
 * @property {RmClub[]} clubs
 * @property {RmUser[]} users
 * @property {RmSeason[]} seasons
 * @property {RmMember[]} members
 * @property {RmEvent[]} events
 * @property {RmParticipant[]} participants
 * @property {RmRun[]} runs
 * @property {RmTime[]} times
 */

/**
 * @typedef {object} RmWarning
 * @property {string} code Stable id, e.g. 'orphan_run'.
 * @property {string} message What happened, in words a club admin understands.
 * @property {number} count
 * @property {string[]} examples Up to five rm ids (or field names) it happened to.
 */

/**
 * @typedef {object} RmReadReport
 * @property {string} version
 * @property {string} dbVersion
 * @property {Record<string, number>} counts Documents kept, per collection.
 * @property {RmWarning[]} warnings
 */

/** @typedef {{ ok: true, model: RmModel, report: RmReadReport } | { ok: false, problem: string }} RmReadResult */

/**
 * Fields rm 2.3.x wrote, per file. Anything else is reported once as an unknown field, which
 * usually means a newer or hand-edited backup. Fields here that the model doesn't keep are
 * dropped on purpose (cached totals, leaderboard snapshots, credentials, cloud settings other
 * than the club's cloud key).
 * @type {Record<string, string[]>}
 */
const KNOWN_FIELDS = {
  clubs: [
    '_id',
    '__v',
    'name',
    'shortName',
    'guestPassword',
    'AXRId',
    'AXRPassword',
    'uniqueNumberPerClass',
    'msrUsername',
    'msrPassword',
    'msrOrganizationId',
    'dbVersion',
    'cloudKey',
    'lastVersionCheck',
  ],
  users: [
    '_id',
    '__v',
    'firstName',
    'lastName',
    'email',
    'username',
    'epassword',
    'eventId',
    'role',
    'clubs',
  ],
  seasons: [
    '_id',
    '__v',
    'clubId',
    'seasonYear',
    'classPoints',
    'paxPoints',
    'classes',
    'paxClasses',
    'totalEvents',
    'paxMaxEvents',
    'classMaxEvents',
    'conePenalty',
    'eventsToQualify',
    'classPointsCalcMethod',
    'minimumClassParticipationPoints',
    'minimumPaxParticipationPoints',
    'timeCalcMethod',
    'timePaxCalcMethod',
  ],
  members: [
    '_id',
    '__v',
    'club',
    'firstName',
    'lastName',
    'clubMemberId',
    'isMember',
    'msrId',
    'cars',
    'lastAxClass',
    'lastPaxClass',
    'dedicatedNumber',
    'clubRegion',
    'totalEvents',
    'totalRuns',
    'totalDnfs',
    'totalReruns',
    'dateJoined',
    'dateCreated',
    'dateUpdated',
    'mailNewsLetter',
    'emailNewsLetter',
    'addresses',
    'emails',
    'phones',
    'membershipExpiresOnInt',
    'sponsors',
    'dedicatedClass',
    'dedicatedPaxClass',
    'currentEmail',
  ],
  events: [
    '_id',
    '__v',
    'club',
    'name',
    'date',
    'dateInt',
    'season',
    'currentSession',
    'currentRunGroup',
    'eventNumber',
    'actualEventNumber',
    'location',
    'workerRoles',
    'courseMap',
    'runGroups',
    'uploadResults',
    'participantCount',
    'totalRuns',
    'stations',
    'sessions',
    'countForPoints',
    'rmLiveUrl',
    'classRunGroups',
    'leaderBoard',
    'paxLeaderBoard',
    'classLeaderBoard',
    'coneCounterAdvancedMode',
    'conePenalty',
    'numberOfSplits',
    'maxRunsPerDriver',
    'uniqueNumberPerClass',
  ],
  participants: [
    '_id',
    '__v',
    'eventId',
    'club',
    'runGroup',
    'memberId',
    'driver',
    'checkedIn',
    'station',
    'axClass',
    'workerRole',
    'isTechd',
    'paid',
    'finalTime',
    'finalPaxTime',
    'bestTime',
    'bestPaxTime',
    'rankOverall',
    'rankClass',
    'rankPax',
    'diffOverall',
    'diffPax',
    'diffClass',
    'diffPrevOverall',
    'diffPrevPax',
    'diffPrevClass',
    'totalCones',
    'totalDnfs',
    'totalReruns',
    'totalRuns',
    'totalCountedRuns',
    'isImported',
    'paxPoints',
    'classPoints',
    'isRookie',
  ],
  runs: [
    '_id',
    '__v',
    'id',
    'runNumber',
    'driverRunNumber',
    'eventId',
    'club',
    'driver',
    'memberId',
    'participantId',
    'runGroup',
    'session',
    'axClass',
    'isCompleted',
    'status',
    'rawTime',
    'totalTime',
    'paxTime',
    'cones',
    'isDnf',
    'getsRerun',
    'isOff',
    'finishTimestamp',
    'coneHits',
    'splitTimes',
    'timeOffBest',
    'timeOffPax',
    'rankOverallChange',
    'rankClassChange',
    'rankPaxChange',
    'rankOverall',
    'rankClass',
    'rankPax',
  ],
  times: ['_id', '__v', 'eventId', 'start', 'finish', 'time', 'order', 'timestamp', 'runId'],
};

/** Collects warnings, grouped by code so 1,000 orphan times are one line, not 1,000. */
class Warnings {
  constructor() {
    /** @type {Map<string, RmWarning>} */
    this.byCode = new Map();
  }

  /**
   * @param {string} code
   * @param {string} message Same text for every occurrence of the code.
   * @param {string} [example]
   */
  add(code, message, example) {
    let w = this.byCode.get(code);
    if (!w) {
      w = { code, message, count: 0, examples: [] };
      this.byCode.set(code, w);
    }
    w.count += 1;
    if (example !== undefined && w.examples.length < 5 && !w.examples.includes(example)) {
      w.examples.push(example);
    }
  }

  /** @param {string} code */
  count(code) {
    return this.byCode.get(code)?.count ?? 0;
  }

  /** @returns {RmWarning[]} Missing events first: they matter more than everything else. */
  list() {
    const first = (/** @type {RmWarning} */ w) => (w.code === 'missing_events' ? 0 : 1);
    return [...this.byCode.values()].sort((a, b) => first(a) - first(b));
  }
}

// Lenient field readers: a wrong type falls back to the default rather than failing the import,
// because rm's schemas were loose and old documents miss fields that were added later.

/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** @param {unknown} v @param {number} [fallback] @returns {number} */
const num = (v, fallback = 0) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};

/** @param {unknown} v @param {number} [fallback] @returns {number} */
const int = (v, fallback = 0) => Math.trunc(num(v, fallback));

/** @param {unknown} v @param {boolean} [fallback] @returns {boolean} */
const bool = (v, fallback = false) => (typeof v === 'boolean' ? v : fallback);

/** @param {unknown} v @returns {any[]} */
const arr = (v) => (Array.isArray(v) ? v : []);

/** @param {unknown} v @returns {Record<string, any>} */
const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * A Mongo id as rm serialized it: a 24-hex string, or `{ $oid }` from a mongoexport.
 * @param {unknown} v
 * @returns {string | null}
 */
export function mongoId(v) {
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  const o = obj(v);
  if (typeof o.$oid === 'string') return o.$oid;
  return null;
}

/**
 * A timestamp rm serialized from a Date (ISO string, or `{ $date }`), as epoch ms.
 * @param {unknown} v
 * @returns {number | null}
 */
function epochMs(v) {
  const raw = typeof v === 'string' || typeof v === 'number' ? v : obj(v).$date;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const ms = typeof raw === 'number' ? raw : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {number} y @param {number} m @param {number} d
 * @returns {string | null} YYYY-MM-DD, or null when it isn't a real date.
 */
function isoDate(y, m, d) {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * An event date. rm's form stored whatever was typed: `7/11/2015`, `7-11-2015`, `07-11-2015`
 * (month first, US style). Newer copies and the demo data used ISO. `dateInt` (YYYYMMDD) is the
 * fallback, because rm sorted by it and kept it in step with the date.
 * @param {unknown} date
 * @param {unknown} dateInt
 * @returns {string | null}
 */
export function parseRmDate(date, dateInt) {
  const s = str(date);
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) {
    const out = isoDate(Number(m[3]), Number(m[1]), Number(m[2]));
    if (out) return out;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(s);
  if (m) {
    const out = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (out) return out;
  }
  const n = int(dateInt, 0);
  if (n >= 19000101 && n <= 99991231) {
    return isoDate(Math.floor(n / 10000), Math.floor(n / 100) % 100, n % 100);
  }
  return null;
}

/**
 * rm kept membership expiry as an int, YYYYMMDD.
 * @param {unknown} v
 * @returns {string | null}
 */
function expiryDate(v) {
  const n = int(v, 0);
  if (n < 19000101 || n > 99991231) return null;
  return isoDate(Math.floor(n / 10000), Math.floor(n / 100) % 100, n % 100);
}

/**
 * @param {unknown} v
 * @returns {RmCar}
 */
function readCar(v) {
  const c = obj(v);
  const year = int(c.year, 0);
  return {
    year: year > 0 ? year : null,
    make: str(c.make),
    model: str(c.model),
    color: str(c.color),
    description: str(c.description),
  };
}

/**
 * @param {unknown} v
 * @returns {RmClass}
 */
function readClass(v) {
  const c = obj(v);
  return {
    name: str(c.name),
    paxClass: str(c.paxClass),
    index: num(c.index, 1),
    category: str(c.category),
    description: str(c.description),
    isLadies: bool(c.isLadies),
    isStock: bool(c.isStock),
    include: bool(c.include, true),
  };
}

/**
 * @param {unknown} v
 * @returns {{ position: number, points: number }[]}
 */
function readPoints(v) {
  return arr(v)
    .map((p) => ({ position: int(obj(p).position, 0), points: num(obj(p).points, 0) }))
    .filter((p) => p.position > 0);
}

/**
 * rm's 'Run group' object, or null on participants that never had one.
 * @param {unknown} v
 */
const runGroupName = (v) => str(obj(v).name);

/**
 * Splits a file into documents. Arrays are the usual form; one document per line is how rm wrote
 * events and runs. A line that doesn't parse is skipped with a warning rather than failing the
 * whole backup: rm wrote these files in one go, so a bad line means a damaged copy.
 * @param {string} name
 * @param {string} text
 * @param {Warnings} warnings
 * @returns {{ ok: true, docs: Record<string, any>[] } | { ok: false, problem: string }}
 */
export function splitDocuments(name, text, warnings) {
  const body = text.replace(/^﻿/, '').trim();
  if (body === '') return { ok: true, docs: [] };
  if (body.startsWith('[')) {
    try {
      const parsed = JSON.parse(body);
      if (!Array.isArray(parsed)) throw new Error('not an array');
      /** @type {Record<string, any>[]} */
      const docs = [];
      parsed.forEach((d, i) => {
        if (obj(d) === d) docs.push(d);
        else
          warnings.add(
            'bad_line',
            'Records that are not valid JSON objects were skipped.',
            `${name}[${i}]`,
          );
      });
      return { ok: true, docs };
    } catch {
      return { ok: false, problem: `${name} is not valid JSON.` };
    }
  }
  /** @type {Record<string, any>[]} */
  const docs = [];
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '') continue;
    try {
      const doc = JSON.parse(line);
      if (obj(doc) === doc) docs.push(doc);
      else throw new Error('not an object');
    } catch {
      warnings.add(
        'bad_line',
        'Records that are not valid JSON objects were skipped.',
        `${name}:${i + 1}`,
      );
    }
  }
  if (docs.length === 0 && lines.some((l) => l.trim() !== '')) {
    return { ok: false, problem: `${name} is not valid JSON.` };
  }
  return { ok: true, docs };
}

/**
 * Notes fields rm never wrote, once per field per file.
 * @param {string} collection
 * @param {Record<string, any>[]} docs
 * @param {Warnings} warnings
 */
function checkFields(collection, docs, warnings) {
  const known = new Set(KNOWN_FIELDS[collection]);
  /** @type {Set<string>} */
  const seen = new Set();
  for (const d of docs) {
    for (const key of Object.keys(d)) {
      if (!known.has(key) && !seen.has(key)) {
        seen.add(key);
        warnings.add(
          'unknown_field',
          'Fields RM 2.3 never wrote were ignored. The backup may come from a newer or edited copy.',
          `${collection}.${key}`,
        );
      }
    }
  }
}

/**
 * Keeps the first document for each id; drops ones with no id or a repeated id.
 * @param {string} collection
 * @param {Record<string, any>[]} docs
 * @param {Warnings} warnings
 * @returns {{ id: string, doc: Record<string, any> }[]}
 */
function withIds(collection, docs, warnings) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {{ id: string, doc: Record<string, any> }[]} */
  const out = [];
  for (const doc of docs) {
    const id = mongoId(doc._id);
    if (!id) {
      warnings.add('missing_id', 'Records without an id were skipped.', collection);
      continue;
    }
    if (seen.has(id)) {
      warnings.add(
        'duplicate_id',
        'Records that repeat an id were skipped (the first was kept).',
        id,
      );
      continue;
    }
    seen.add(id);
    out.push({ id, doc });
  }
  return out;
}

/**
 * Finds the club a document belongs to. rm stored `{ name, id }`, but documents from before the
 * club id existed have only the name, and a single-club backup needs neither.
 * @param {unknown} ref `club` sub-document, or a bare id.
 * @param {RmClub[]} clubs
 * @returns {string | null}
 */
function resolveClub(ref, clubs) {
  const id = mongoId(ref) ?? mongoId(obj(ref).id);
  if (id && clubs.some((c) => c.id === id)) return id;
  const name = str(obj(ref).name);
  if (name) {
    const byName = clubs.filter((c) => c.name === name);
    if (byName.length === 1) return byName[0].id;
  }
  if (!id && clubs.length === 1) return clubs[0].id;
  return null;
}

/**
 * Reads a whole backup. `files` maps a file name (e.g. 'runs.json') to its text.
 * @param {Record<string, string | undefined>} files
 * @returns {RmReadResult}
 */
export function readRmBackup(files) {
  const missing = REQUIRED.filter((f) => typeof files[f] !== 'string');
  if (missing.length > 0) {
    return {
      ok: false,
      problem: `This is not an RM 2.x backup: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`,
    };
  }
  const warnings = new Warnings();

  let versions;
  try {
    versions = obj(JSON.parse(String(files['versions.json'])));
  } catch {
    return { ok: false, problem: 'versions.json is not valid JSON.' };
  }
  const version = str(versions.version);
  const dbVersion = str(versions.dbVersion);
  if (dbVersion !== SUPPORTED_DB_VERSION) {
    warnings.add(
      'old_db_version',
      `The backup's database version is not ${SUPPORTED_DB_VERSION} (RM 2.3.6 or 2.3.7). It was read anyway; check the results.`,
      dbVersion || '(none)',
    );
  }

  /** @type {Record<string, Record<string, any>[]>} */
  const raw = {};
  let eventsDamaged = false;
  for (const name of Object.keys(KNOWN_FIELDS)) {
    const text = files[`${name}.json`];
    if (typeof text !== 'string') {
      raw[name] = [];
      continue;
    }
    const badLines = warnings.count('bad_line');
    const split = splitDocuments(`${name}.json`, text, warnings);
    if (name === 'events') eventsDamaged = warnings.count('bad_line') > badLines;
    if ('problem' in split) {
      if (!OPTIONAL.includes(`${name}.json`)) return { ok: false, problem: split.problem };
      // A damaged optional file costs only its own records; the event history can still come in.
      warnings.add('damaged_file', 'Files that could not be read were left out.', `${name}.json`);
      raw[name] = [];
      continue;
    }
    checkFields(name, split.docs, warnings);
    raw[name] = split.docs;
  }

  /** @type {RmClub[]} */
  const clubs = withIds('clubs', raw.clubs, warnings).map(({ id, doc }) => ({
    id,
    name: str(doc.name) || str(doc.shortName) || 'Imported club',
    shortName: str(doc.shortName),
    uniqueNumberPerClass: bool(doc.uniqueNumberPerClass),
    // The protocol takes at most 64 characters; a longer one is not a key RM 2.3 made.
    cloudKey: str(doc.cloudKey).length <= 64 ? str(doc.cloudKey) : '',
  }));
  if (clubs.length === 0) return { ok: false, problem: 'The backup has no club in clubs.json.' };

  /** @type {RmSeason[]} */
  const seasons = [];
  for (const { id, doc } of withIds('seasons', raw.seasons, warnings)) {
    const clubId = resolveClub(doc.clubId, clubs);
    const year = int(doc.seasonYear, 0);
    if (!clubId || year < 1900) {
      warnings.add('orphan_season', 'Seasons without a known club or year were skipped.', id);
      continue;
    }
    if (seasons.some((s) => s.clubId === clubId && s.year === year)) {
      warnings.add(
        'duplicate_season',
        'A club had two seasons for the same year; the first was kept.',
        id,
      );
      continue;
    }
    seasons.push({
      id,
      clubId,
      year,
      conePenalty: num(doc.conePenalty, 1),
      totalEvents: int(doc.totalEvents),
      classMaxEvents: int(doc.classMaxEvents),
      paxMaxEvents: int(doc.paxMaxEvents),
      eventsToQualify: int(doc.eventsToQualify),
      classPointsCalcMethod: str(doc.classPointsCalcMethod) || 'default',
      timeCalcMethod: str(doc.timeCalcMethod) || 'default',
      minClassPoints: num(doc.minimumClassParticipationPoints),
      minPaxPoints: num(doc.minimumPaxParticipationPoints),
      classes: arr(doc.classes)
        .map(readClass)
        .filter((c) => c.name !== ''),
      paxClasses: arr(doc.paxClasses)
        .map((x) => {
          // rm 2.1 stored bare names; later versions an object per PAX class.
          const o = typeof x === 'string' ? { name: x } : obj(x);
          return {
            name: str(o.name),
            description: str(o.description),
            category: str(o.category),
            isLadies: bool(o.isLadies),
            isStock: bool(o.isStock),
          };
        })
        .filter((x) => x.name !== ''),
      classPoints: readPoints(doc.classPoints),
      paxPoints: readPoints(doc.paxPoints),
    });
  }

  /** @type {RmUser[]} */
  const users = [];
  for (const { id, doc } of withIds('users', raw.users, warnings)) {
    // rm made a user per event worker role (username '<eventId>||<role>'); PINs replace them.
    if (mongoId(doc.eventId)) {
      warnings.add(
        'event_user',
        'Event worker logins were not imported. Each event gets new PINs.',
        id,
      );
      continue;
    }
    const username = str(doc.username);
    if (username === '') {
      warnings.add('user_no_name', 'Users without a username were skipped.', id);
      continue;
    }
    users.push({
      id,
      // rm 2.x had one club per install, so users carried no club.
      clubId: clubs[0].id,
      username,
      firstName: str(doc.firstName),
      lastName: str(doc.lastName),
      email: str(doc.email),
      role: str(doc.role),
    });
  }

  /** @type {RmMember[]} */
  const members = [];
  for (const { id, doc } of withIds('members', raw.members, warnings)) {
    const clubId = resolveClub(doc.club, clubs);
    if (!clubId) {
      warnings.add('orphan_member', 'Members without a known club were skipped.', id);
      continue;
    }
    const emails = arr(doc.emails)
      .map((e) => str(obj(e).address))
      .filter((e) => e !== '');
    members.push({
      id,
      clubId,
      firstName: str(doc.firstName),
      lastName: str(doc.lastName),
      clubMemberId: str(doc.clubMemberId),
      isMember: bool(doc.isMember),
      membershipExpiresOn: expiryDate(doc.membershipExpiresOnInt),
      msrId: str(doc.msrId),
      dedicatedNumber: str(doc.dedicatedNumber),
      dedicatedClass: str(doc.dedicatedClass),
      lastClass: str(doc.lastAxClass),
      region: str(doc.clubRegion),
      email: str(doc.currentEmail) || emails[0] || '',
      emails,
      phones: arr(doc.phones)
        .map((p) => ({ type: str(obj(p).phoneType), number: str(obj(p).number) }))
        .filter((p) => p.number !== ''),
      addresses: arr(doc.addresses)
        .map((a) => {
          const o = obj(a);
          return {
            type: str(o.addrType),
            street: str(o.street),
            street2: str(o.street2),
            city: str(o.city),
            state: str(o.state),
            zip: str(o.zip),
          };
        })
        .filter((a) => a.street || a.city || a.state || a.zip),
      cars: arr(doc.cars).map(readCar),
      createdAt: epochMs(doc.dateCreated),
      updatedAt: epochMs(doc.dateUpdated),
    });
  }
  const memberIds = new Set(members.map((m) => m.id));
  const memberClubs = new Map(members.map((m) => [m.id, m.clubId]));
  /** @type {Map<string, number>} */
  const sameName = new Map();
  for (const m of members) {
    const key = `${m.clubId}|${m.firstName.toLowerCase()}|${m.lastName.toLowerCase()}`;
    sameName.set(key, (sameName.get(key) ?? 0) + 1);
  }
  for (const [key, n] of sameName) {
    if (n > 1) {
      warnings.add(
        'same_name_members',
        'Some members share a first and last name and may be the same person. After the import, check them with Merge members.',
        key.split('|').slice(1).join(' '),
      );
    }
  }

  /** @type {RmEvent[]} */
  const events = [];
  for (const { id, doc } of withIds('events', raw.events, warnings)) {
    const clubId = resolveClub(doc.club, clubs);
    if (!clubId) {
      warnings.add('orphan_event', 'Events without a known club were skipped.', id);
      continue;
    }
    const date = parseRmDate(doc.date, doc.dateInt);
    if (!date) {
      warnings.add('bad_date', 'Events with a date that could not be read were skipped.', id);
      continue;
    }
    let season = int(doc.season, 0);
    if (season < 1900) {
      season = Number(date.slice(0, 4));
      warnings.add('event_no_season', "Events without a season were put in their date's year.", id);
    }
    events.push({
      id,
      clubId,
      name: str(doc.name) || `Event ${date}`,
      date,
      season,
      eventNumber: int(doc.eventNumber),
      standingsNumber: int(doc.actualEventNumber) || int(doc.eventNumber),
      countForPoints: bool(doc.countForPoints, true),
      location: str(obj(doc.location).name),
      sessions: Math.max(1, int(doc.sessions, 1)),
      currentSession: Math.max(1, int(doc.currentSession, 1)),
      conePenalty: num(doc.conePenalty, 1),
      maxRunsPerDriver: Math.max(0, int(doc.maxRunsPerDriver)),
      numberOfSplits: Math.max(0, int(doc.numberOfSplits)),
      coneCounterAdvancedMode: bool(doc.coneCounterAdvancedMode, true),
      uniqueNumberPerClass: bool(doc.uniqueNumberPerClass),
      courseDesigner: str(obj(doc.courseMap).designer),
      runGroups: arr(doc.runGroups)
        .map((g) => ({
          name: str(obj(g).name),
          color: str(obj(g).color),
          label: str(obj(g).label),
        }))
        .filter((g) => g.name !== ''),
      classRunGroups: arr(doc.classRunGroups)
        .map((c) => ({ runGroup: str(obj(c).runGroup), className: str(obj(c).baseClass) }))
        .filter((c) => c.runGroup !== '' && c.className !== ''),
      storedStandings: { class: arr(doc.classLeaderBoard), pax: arr(doc.paxLeaderBoard) },
    });
  }
  const eventIds = new Set(events.map((e) => e.id));
  // Events skipped above (no club, no date) have their own warning; they are not missing.
  const rawEventIds = new Set(raw.events.map((doc) => mongoId(doc._id)));
  const eventClubs = new Map(events.map((e) => [e.id, e.clubId]));
  for (const e of events) {
    if (!seasons.some((s) => s.clubId === e.clubId && s.year === e.season)) {
      warnings.add(
        'no_season_settings',
        'Some events are in a year with no season settings. The import creates that season with default settings and the classes the drivers ran in.',
        String(e.season),
      );
    }
  }

  // A cut-off events.json (`eventsDamaged`) loses whole events while their entries and runs are still there.
  /** @type {Set<string>} */
  const missingEvents = new Set();

  /** @type {RmParticipant[]} */
  const participants = [];
  for (const { id, doc } of withIds('participants', raw.participants, warnings)) {
    const eventId = mongoId(doc.eventId);
    if (!eventId || !eventIds.has(eventId)) {
      if (eventId && !rawEventIds.has(eventId)) missingEvents.add(eventId);
      warnings.add(
        'orphan_participant',
        'Entries for an event that is not in the backup were skipped.',
        id,
      );
      continue;
    }
    const driver = obj(doc.driver);
    // Before database version 1.0.1 the member id lived only in driver.id (rm lib/dbupgrade.js).
    let memberId = mongoId(doc.memberId) ?? mongoId(driver.id);
    const eventClub = eventClubs.get(eventId);
    if (memberId && memberIds.has(memberId) && memberClubs.get(memberId) !== eventClub) {
      warnings.add(
        'member_other_club',
        "Entries linked to another club's member were kept without a member link.",
        id,
      );
      memberId = null;
    }
    if (memberId && !memberIds.has(memberId)) {
      warnings.add(
        'missing_member',
        'Entries whose member no longer exists were kept without a member link.',
        id,
      );
      memberId = null;
    }
    let firstName = str(driver.firstName);
    let lastName = str(driver.lastName);
    if (!firstName && !lastName) {
      // Early entries kept only the full name.
      const parts = str(driver.name).split(/\s+/).filter(Boolean);
      firstName = parts.slice(0, -1).join(' ') || parts[0] || '';
      lastName = parts.length > 1 ? parts[parts.length - 1] : '';
    }
    const axClass = readClass(doc.axClass);
    if (axClass.name === '') {
      warnings.add('no_class', 'Entries without a class were skipped.', id);
      continue;
    }
    participants.push({
      id,
      eventId,
      memberId,
      firstName,
      lastName,
      carNumber: str(driver.carNumber),
      car: readCar(driver.car),
      axClass,
      runGroup: runGroupName(doc.runGroup),
      checkedIn: bool(doc.checkedIn),
      teched: bool(doc.isTechd),
      paid: bool(doc.paid),
      isRookie: bool(doc.isRookie),
      workerRole: str(doc.workerRole),
      station: str(doc.station),
      externalId: str(driver.externalId),
      stored: {
        bestTime: num(doc.bestTime),
        bestPaxTime: num(doc.bestPaxTime),
        rankOverall: int(doc.rankOverall),
        rankClass: int(doc.rankClass),
        rankPax: int(doc.rankPax),
        classPoints: num(doc.classPoints),
        paxPoints: num(doc.paxPoints),
        totalRuns: int(doc.totalRuns),
        totalCones: int(doc.totalCones),
        totalDnfs: int(doc.totalDnfs),
        totalReruns: int(doc.totalReruns),
      },
    });
  }
  for (const id of missingEvents) {
    warnings.add(
      'missing_events',
      eventsDamaged
        ? 'Events are missing: events.json in this backup is damaged or cut short. Their entries and runs were left out, so their seasons are incomplete. If you have another backup from about the same time, import that one instead.'
        : 'Events are missing: the backup has their entries but not the events themselves (deleted in RM 2, or a damaged copy). Their entries and runs were left out.',
      id,
    );
  }
  /** @type {Map<string, string>} participant id → event id */
  const participantEvent = new Map(participants.map((p) => [p.id, p.eventId]));

  /** @type {RmRun[]} */
  const runs = [];
  /** @type {Set<string>} event id + run number, to catch two runs with one number */
  const runNumbers = new Set();
  for (const { id, doc } of withIds('runs', raw.runs, warnings)) {
    const participantId = mongoId(doc.participantId);
    const eventId = mongoId(doc.eventId);
    const ownEvent = participantId ? participantEvent.get(participantId) : undefined;
    if (!participantId || !ownEvent) {
      warnings.add('orphan_run', 'Runs whose driver is not in the backup were skipped.', id);
      continue;
    }
    if (eventId && eventId !== ownEvent) {
      warnings.add(
        'run_wrong_event',
        "Runs filed under another event than their driver's were skipped.",
        id,
      );
      continue;
    }
    const runNumber = int(doc.runNumber, 0);
    if (runNumber <= 0 || runNumbers.has(`${ownEvent}:${runNumber}`)) {
      warnings.add(
        'bad_run_number',
        'Runs with a missing or repeated run number were skipped.',
        id,
      );
      continue;
    }
    runNumbers.add(`${ownEvent}:${runNumber}`);
    const coneHits = arr(doc.coneHits)
      .map((h) => ({ station: int(obj(h).station, 0), cones: int(obj(h).cones, 0) }))
      .filter((h) => h.cones > 0);
    runs.push({
      id,
      eventId: ownEvent,
      participantId,
      runNumber,
      driverRunNumber: int(doc.driverRunNumber, 0),
      session: Math.max(1, int(doc.session, 1)),
      runGroup: runGroupName(doc.runGroup),
      // rm also had 'R' (running) in its schema; only Q and F were ever saved.
      status: str(doc.status) === 'Q' ? 'Q' : 'F',
      rawTime: Math.max(0, num(doc.rawTime)),
      cones: Math.max(0, int(doc.cones)),
      coneHits,
      isDnf: bool(doc.isDnf),
      isOff: bool(doc.isOff),
      getsRerun: bool(doc.getsRerun),
      splitTimes: arr(doc.splitTimes).map((s) => num(s)),
      finishedAt: epochMs(doc.finishTimestamp),
      stored: { totalTime: num(doc.totalTime), paxTime: num(doc.paxTime) },
    });
  }
  /** @type {Map<string, string>} run id → event id */
  const runEvents = new Map(runs.map((r) => [r.id, r.eventId]));

  /** @type {RmTime[]} */
  const times = [];
  for (const { id, doc } of withIds('times', raw.times, warnings)) {
    const eventId = mongoId(doc.eventId);
    if (!eventId || !eventIds.has(eventId)) {
      warnings.add(
        'orphan_time',
        'Timer times for an event that is not in the backup were skipped.',
        id,
      );
      continue;
    }
    const at = epochMs(doc.timestamp);
    if (at === null) {
      warnings.add('time_no_timestamp', 'Timer times without a timestamp were skipped.', id);
      continue;
    }
    let runId = mongoId(doc.runId);
    if (runId && runEvents.get(runId) !== eventId) {
      if (runEvents.has(runId)) {
        warnings.add(
          'time_other_event',
          "Timer times linked to another event's run were kept without the link.",
          id,
        );
      }
      runId = null;
    }
    times.push({
      id,
      eventId,
      time: Math.max(0, num(doc.time)),
      at,
      runId,
    });
  }

  const model = {
    version,
    dbVersion,
    clubs,
    users,
    seasons,
    members,
    events,
    participants,
    runs,
    times,
  };
  return {
    ok: true,
    model,
    report: {
      version,
      dbVersion,
      counts: {
        clubs: clubs.length,
        users: users.length,
        seasons: seasons.length,
        members: members.length,
        events: events.length,
        participants: participants.length,
        runs: runs.length,
        times: times.length,
      },
      warnings: warnings.list(),
    },
  };
}
