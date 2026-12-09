// SPDX-License-Identifier: AGPL-3.0-only

// Maps what the RM 2.x reader produced (read.js, rm units and names) to RM 3 rows (conversion/
// phase-09-rm-import.md, P9.2, mapping table). Pure: each function takes one rm record and returns
// the fields the repos take, in integer ms and ten-thousandths. Cached results are not mapped;
// the import rescores every event instead.

/** @typedef {import('./read.js').RmClass} RmClass */

/**
 * rm role names → RM 3 role keys (server/src/auth/permissions.js ROLES). rm's "Admin" was the
 * club admin of a one-club install.
 * @type {Record<string, string>}
 */
export const ROLE_MAP = Object.freeze({
  admin: 'club_admin',
  'club admin': 'club_admin',
  'event admin': 'event_admin',
  'time keeper': 'time_keeper',
  'cone counter': 'cone_counter',
  'car queuer': 'car_queuer',
  'tech inspector': 'tech_inspector',
  registrar: 'registrar',
  'worker checkin': 'worker_checkin',
  'worker check-in': 'worker_checkin',
});

/** Seconds (float, as rm stored them) → integer ms, rounded to the nearest ms (AGENTS.md §2.3). */
export const toMs = (/** @type {number} */ seconds) => Math.round(seconds * 1000);

/** rm's float PAX index → ten-thousandths, rounded to 4 decimals (0.857 → 8570). */
export const toIndexE4 = (/** @type {number} */ index) => Math.round(index * 10000);

/**
 * A FUN class is non-competitive (no PAX ranking, no points). rm had no flag for it; clubs named
 * the class FUN, as the golden fixtures assume (scripts/rm-golden-fixtures.js).
 * @param {string} className
 */
export const isFunClass = (className) => /fun/i.test(className);

/**
 * A club short name usable in URLs: lowercase letters, digits and dashes, 2 to 20 long.
 * @param {string} shortName rm's shortName (free text)
 * @param {string} name
 */
export function slugOf(shortName, name) {
  const slug = (/** @type {string} */ text) =>
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20)
      .replace(/-+$/, '');
  const out = slug(shortName) || slug(name);
  return out.length >= 2 ? out : 'club';
}

/**
 * @param {import('./read.js').RmClub} club
 */
export function mapClub(club) {
  return {
    name: club.name,
    shortName: slugOf(club.shortName, club.name),
    uniqueNumberPerClass: club.uniqueNumberPerClass,
  };
}

/**
 * @param {import('./read.js').RmUser} user
 * @returns {{ username: string, displayName: string | null, email: string | null, role: string } | null}
 *   null when rm's role has no RM 3 equivalent.
 */
export function mapUser(user) {
  // rm treated a user without a role as a club admin when logging in (rm server.js).
  const role = ROLE_MAP[user.role.toLowerCase() || 'club admin'];
  if (!role) return null;
  const displayName = `${user.firstName} ${user.lastName}`.trim();
  return {
    username: user.username,
    displayName: displayName || null,
    email: user.email || null,
    role,
  };
}

/**
 * rm's class (from a season, or a driver's copy) → RM 3 class definition.
 * @param {RmClass} cls
 * @returns {import('../../classes/validate.js').ClassDef}
 */
export function mapClass(cls) {
  return {
    name: cls.name,
    paxClass: cls.paxClass,
    paxIndexE4: toIndexE4(cls.index),
    category: cls.category,
    description: cls.description,
    isLadies: cls.isLadies,
    isStock: cls.isStock,
    isFun: isFunClass(cls.name),
    includeInPoints: cls.include && !isFunClass(cls.name),
  };
}

/**
 * Settings of a season. rm's time calculation methods other than 'default' (sum of the best run
 * per heat, sum of all runs) have no RM 3 equivalent yet; such a season is scored on best time
 * and the import says so.
 * @param {import('./read.js').RmSeason} season
 */
export function mapSeason(season) {
  return {
    year: season.year,
    settings: {
      conePenaltyMs: toMs(season.conePenalty),
      totalEvents: season.totalEvents,
      classMaxEvents: season.classMaxEvents,
      paxMaxEvents: season.paxMaxEvents,
      eventsToQualify: season.eventsToQualify,
      classPointsMethod: /** @type {'table' | 'besttimediffpct'} */ (
        season.classPointsCalcMethod === 'besttimediffpct' ? 'besttimediffpct' : 'table'
      ),
      timeCalcMethod: /** @type {'best'} */ ('best'),
      minClassPoints: Math.round(season.minClassPoints),
      minPaxPoints: Math.round(season.minPaxPoints),
      // rm's tie rule (phase 7, migration 009) keeps the standings clubs already published.
      standingsTieRule: /** @type {'rm'} */ ('rm'),
    },
    classes: withGroupClasses(uniqueClasses(season.classes.map(mapClass)), season.paxClasses),
    points: {
      class: pointsList(season.classPoints),
      pax: pointsList(season.paxPoints),
    },
    unsupportedTimeCalc: season.timeCalcMethod !== 'default' ? season.timeCalcMethod : null,
  };
}

/**
 * rm stored `[{ position, points }]`; RM 3 takes the points in position order.
 * @param {{ position: number, points: number }[]} list
 * @returns {number[]}
 */
function pointsList(list) {
  const byPosition = new Map(list.map((p) => [p.position, Math.round(p.points)]));
  const last = Math.max(0, ...byPosition.keys());
  return Array.from({ length: last }, (_, i) => byPosition.get(i + 1) ?? 0);
}

/**
 * One class per name (case-insensitive, first wins), as `season_classes` requires.
 * @param {import('../../classes/validate.js').ClassDef[]} classes
 */
export function uniqueClasses(classes) {
  /** @type {Set<string>} */
  const seen = new Set();
  return classes.filter((c) => {
    const key = c.name.toUpperCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * RM 3 needs a class's PAX class to be a class in the same list (domain/classes/validate.js);
 * rm let it name an entry of `season.paxClasses` instead. Each such group becomes a class of its
 * own, described by rm's definition when there is one, with index 1.000 (nobody drives in it;
 * it only names the group).
 * @param {import('../../classes/validate.js').ClassDef[]} classes
 * @param {import('./read.js').RmSeason['paxClasses']} groups
 */
export function withGroupClasses(classes, groups) {
  const names = new Set(classes.map((c) => c.name.toUpperCase()));
  /** @type {import('../../classes/validate.js').ClassDef[]} */
  const added = [];
  for (const c of classes) {
    const key = c.paxClass.toUpperCase();
    if (c.paxClass === '' || names.has(key)) continue;
    names.add(key);
    const def = groups.find((g) => g.name.toUpperCase() === key);
    added.push({
      name: c.paxClass,
      paxClass: '',
      paxIndexE4: 10000,
      category: def?.category ?? '',
      description: def?.description ?? '',
      isLadies: def?.isLadies ?? false,
      isStock: def?.isStock ?? false,
      isFun: false,
      includeInPoints: true,
    });
  }
  return [...classes, ...added];
}

/**
 * The classes a season with no settings in the backup gets: the ones its drivers ran in, as each
 * driver's copy of the class described them.
 * @param {number} year
 * @param {RmClass[]} driverClasses
 * @param {number} conePenalty Seconds, from the season's first event.
 */
export function seasonFromEvents(year, driverClasses, conePenalty) {
  return {
    year,
    settings: {
      conePenaltyMs: toMs(conePenalty),
      timeCalcMethod: /** @type {'best'} */ ('best'),
      standingsTieRule: /** @type {'rm'} */ ('rm'),
    },
    classes: withGroupClasses(
      uniqueClasses(driverClasses.map(mapClass)).sort((a, b) => (a.name < b.name ? -1 : 1)),
      [],
    ),
    points: { class: [], pax: [] },
    unsupportedTimeCalc: null,
  };
}

/**
 * Member fields and contact details. Extra email addresses go into the notes, since RM 3 keeps
 * one email per member.
 * @param {import('./read.js').RmMember} m
 */
export function mapMember(m) {
  const otherEmails = m.emails.filter((e) => e.toLowerCase() !== m.email.toLowerCase());
  return {
    firstName: m.firstName,
    lastName: m.lastName,
    clubMemberNo: m.clubMemberId,
    isMember: m.isMember,
    membershipExpiresOn: m.membershipExpiresOn,
    dedicatedNumber: m.dedicatedNumber,
    dedicatedClass: m.dedicatedClass,
    lastClass: m.lastClass,
    email: m.email,
    region: m.region,
    msrId: m.msrId,
    contact: {
      addresses: m.addresses.map((a) => ({
        label: a.type,
        street: [a.street, a.street2].filter(Boolean).join(', '),
        city: a.city,
        region: a.state,
        postalCode: a.zip,
        country: '',
      })),
      phones: m.phones.map((p) => ({ label: p.type, number: p.number })),
      notes: otherEmails.length > 0 ? `Other emails: ${[...new Set(otherEmails)].join(', ')}` : '',
    },
    cars: m.cars.map((c) => ({ ...c })),
  };
}

/**
 * An event's run groups: rm's list, plus any group a driver or run names that the list lacks
 * (rm let the list be edited after drivers were assigned).
 * @param {import('./read.js').RmRunGroup[]} listed
 * @param {string[]} used Group names drivers and runs carry.
 * @param {readonly { name: string, color: string, label: string }[]} palette RM 3's default
 *   groups (db/repos/runGroups.js): rm named colours ('red'), RM 3 stores hex.
 * @returns {{ name: string, color: string, label: string }[]}
 */
export function mapRunGroups(listed, used, palette) {
  const byName = new Map(palette.map((g) => [g.name.toLowerCase(), g]));
  /** @type {Map<string, { name: string, color: string, label: string }>} */
  const groups = new Map();
  for (const g of [...listed, ...used.map((name) => ({ name, color: '', label: '' }))]) {
    const key = g.name.toLowerCase();
    if (key === '' || groups.has(key)) continue;
    const known = byName.get(key) ?? byName.get(g.color.toLowerCase());
    groups.set(key, {
      name: g.name,
      color: known?.color ?? (/^#[0-9a-f]{6}$/i.test(g.color) ? g.color : '#757575'),
      label: g.label || known?.label || '',
    });
  }
  return [...groups.values()];
}

/**
 * @param {import('./read.js').RmEvent} e
 */
export function mapEvent(e) {
  return {
    name: e.name,
    date: e.date,
    eventNumber: e.eventNumber,
    countsForPoints: e.countForPoints,
    locationName: e.location,
    sessions: e.sessions,
    conePenaltyMs: toMs(e.conePenalty),
    maxRunsPerDriver: e.maxRunsPerDriver,
    numberOfSplits: e.numberOfSplits,
    coneCounterMode: /** @type {'advanced' | 'basic'} */ (
      e.coneCounterAdvancedMode ? 'advanced' : 'basic'
    ),
    uniqueNumberPerClass: e.uniqueNumberPerClass,
    courseDesigner: e.courseDesigner,
  };
}

/**
 * A driver's entry. Name, car and class are the copies rm kept on the entry, which is what the
 * results showed.
 * @param {import('./read.js').RmParticipant} p
 * @param {{ memberId: number | null, runGroupId: number | null }} links
 */
export function mapParticipant(p, { memberId, runGroupId }) {
  const cls = mapClass(p.axClass);
  return {
    memberId,
    firstName: p.firstName,
    lastName: p.lastName,
    carNumber: p.carNumber,
    carYear: p.car.year,
    carMake: p.car.make,
    carModel: p.car.model,
    carColor: p.car.color,
    className: cls.name,
    paxClass: cls.paxClass,
    paxIndexE4: cls.paxIndexE4,
    isLadies: cls.isLadies,
    isFun: cls.isFun,
    runGroupId,
    checkedIn: p.checkedIn,
    teched: p.teched,
    paid: p.paid,
    isRookie: p.isRookie,
    workerRole: p.workerRole,
    externalId: p.externalId,
  };
}

/**
 * rm kept three flags; RM 3 has one penalty. Rerun wins (the run doesn't count and isn't used up),
 * then DNF, then off course, as scripts/rm-golden-fixtures.js decided for the golden fixtures.
 * @param {import('./read.js').RmRun} run
 * @returns {'' | 'dnf' | 'off' | 'rerun'}
 */
export function penaltyOf(run) {
  if (run.getsRerun) return 'rerun';
  if (run.isDnf) return 'dnf';
  if (run.isOff) return 'off';
  return '';
}

/**
 * A run with what scoring needs; derived fields (driver run number, totals, ranks) start at 0 and
 * are filled in when the event is rescored. Cones come from the station hits when rm kept them;
 * a count typed without stations becomes one hit at station 0.
 * @param {import('./read.js').RmRun} r
 * @param {{ participantId: number, runGroupId: number | null }} links
 */
export function mapRun(r, { participantId, runGroupId }) {
  /** @type {Map<number, number>} */
  const hits = new Map();
  for (const h of r.coneHits) hits.set(h.station, (hits.get(h.station) ?? 0) + h.cones);
  let coneHits = [...hits].map(([station, cones]) => ({ station, cones }));
  let cones = coneHits.reduce((sum, h) => sum + h.cones, 0);
  if (cones !== r.cones) {
    // rm's count and its hits disagree on a few hand-edited runs; the count is what it scored.
    coneHits = r.cones > 0 ? [{ station: 0, cones: r.cones }] : [];
    cones = r.cones;
  }
  return {
    id: 0,
    participantId,
    runNumber: r.runNumber,
    driverRunNumber: 0,
    session: r.session,
    runGroupId,
    status: r.status,
    rawMs: r.status === 'F' ? toMs(r.rawTime) : 0,
    cones,
    coneHits,
    penalty: penaltyOf(r),
    totalMs: 0,
    paxMs: 0,
    splits: r.splitTimes.map(toMs),
    finishedAt: r.status === 'F' ? r.finishedAt : null,
    rankOverall: 0,
    rankClass: 0,
    rankPax: 0,
    rankOverallChange: 0,
    rankClassChange: 0,
    rankPaxChange: 0,
    timeOffBestMs: 0,
    timeOffPaxMs: 0,
  };
}
