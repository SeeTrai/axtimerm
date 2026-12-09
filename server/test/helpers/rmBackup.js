// SPDX-License-Identifier: AGPL-3.0-only

// Builds synthetic RM 2.x backups for the import tests (phase 9). Documents have the shape rm 2.3.6
// wrote (field names, float seconds, Mongo ids as hex strings), with invented names. Real backups
// hold personal data and never go into this repository.
import { strToU8, zipSync } from 'fflate';

/** @typedef {Record<string, any>} Doc */

/**
 * @typedef {object} RmBackupDocs
 * @property {{ version: string, dbVersion: string }} versions
 * @property {Doc[]} clubs
 * @property {Doc[]} users
 * @property {Doc[]} seasons
 * @property {Doc[]} members
 * @property {Doc[]} events
 * @property {Doc[]} participants
 * @property {Doc[]} runs
 * @property {Doc[]} times
 */

/** A fresh, empty backup with a builder for each kind of document. */
export function rmBackupBuilder() {
  let counter = 0;
  /** A 24-hex id like Mongo's, unique within the backup. */
  const oid = () => `a0b1c2d3${(++counter).toString(16).padStart(16, '0')}`;

  /** @type {RmBackupDocs} */
  const docs = {
    versions: { version: '2.3.6', dbVersion: '1.0.2' },
    clubs: [],
    users: [],
    seasons: [],
    members: [],
    events: [],
    participants: [],
    runs: [],
    times: [],
  };

  const builder = {
    docs,
    oid,
    /** @param {Doc} [o] */
    club(o = {}) {
      const doc = {
        _id: oid(),
        name: 'Sample Valley Autocross',
        shortName: 'SVA',
        guestPassword: 'guest-secret',
        msrUsername: null,
        msrPassword: null,
        uniqueNumberPerClass: false,
        dbVersion: '1.0.2',
        __v: 0,
        ...o,
      };
      docs.clubs.push(doc);
      return doc;
    },
    /** @param {Doc} club @param {Doc} [o] */
    season(club, o = {}) {
      const doc = {
        _id: oid(),
        clubId: club._id,
        seasonYear: 2015,
        conePenalty: 2,
        totalEvents: 10,
        classMaxEvents: 8,
        paxMaxEvents: 8,
        eventsToQualify: 4,
        classPointsCalcMethod: null,
        timeCalcMethod: 'default',
        timePaxCalcMethod: 'default',
        minimumClassParticipationPoints: 0,
        minimumPaxParticipationPoints: 1,
        classes: [
          {
            _id: oid(),
            name: 'SS',
            index: 0.857,
            paxClass: '',
            category: '',
            description: 'Super Street',
            isLadies: false,
            isStock: true,
            include: true,
          },
          {
            _id: oid(),
            name: 'SSL',
            index: 0.857,
            paxClass: '',
            category: '',
            description: '',
            isLadies: true,
            isStock: true,
            include: true,
          },
          {
            _id: oid(),
            name: 'STR',
            index: 0.838,
            paxClass: '',
            category: '',
            description: '',
            isLadies: false,
            isStock: false,
            include: true,
          },
          {
            _id: oid(),
            name: 'FUN',
            index: 1,
            paxClass: '',
            category: '',
            description: '',
            isLadies: false,
            isStock: false,
            include: false,
          },
        ],
        paxClasses: [],
        classPoints: [10, 9, 8, 7, 6].map((points, i) => ({ _id: oid(), position: i + 1, points })),
        paxPoints: [10, 9, 8, 7, 6].map((points, i) => ({ _id: oid(), position: i + 1, points })),
        __v: 0,
        ...o,
      };
      docs.seasons.push(doc);
      return doc;
    },
    /** @param {Doc} club @param {Doc} [o] */
    member(club, o = {}) {
      const n = docs.members.length + 1;
      const doc = {
        _id: oid(),
        club: { name: club.name, id: club._id },
        firstName: 'Driver',
        lastName: `Number${n}`,
        clubMemberId: String(1000 + n),
        isMember: true,
        msrId: '',
        cars: [
          {
            _id: oid(),
            make: 'Mazda',
            model: 'MX-5',
            year: 2006,
            color: 'Red',
            description: '2006 Mazda MX-5',
          },
        ],
        lastAxClass: 'SS',
        lastPaxClass: '',
        dedicatedNumber: String(n),
        clubRegion: '',
        totalEvents: 0,
        totalRuns: 0,
        totalDnfs: 0,
        totalReruns: 0,
        dateCreated: '2014-03-01T12:00:00.000Z',
        dateUpdated: '2015-07-11T12:00:00.000Z',
        mailNewsLetter: false,
        emailNewsLetter: false,
        addresses: [],
        emails: [{ _id: oid(), address: `driver${n}@example.test` }],
        phones: [],
        sponsors: [],
        dedicatedClass: '',
        dedicatedPaxClass: '',
        currentEmail: `driver${n}@example.test`,
        __v: 0,
        ...o,
      };
      docs.members.push(doc);
      return doc;
    },
    /** @param {Doc} club @param {Doc} [o] */
    event(club, o = {}) {
      const n = docs.events.length + 1;
      const doc = {
        _id: oid(),
        club: { name: club.name, id: club._id },
        name: `2015 Points #${n}`,
        date: `7/${n}/2015`,
        dateInt: 20150700 + n,
        season: 2015,
        currentSession: 1,
        currentRunGroup: { name: 'Red', color: 'red', label: '' },
        eventNumber: n,
        actualEventNumber: n,
        location: { name: 'Sample Fairgrounds', coords: '' },
        workerRoles: [{ _id: oid(), role: 'Time Keeper', password: 'pin-secret' }],
        courseMap: { url: '', designer: '', path: '' },
        runGroups: [
          { _id: oid(), name: 'Red', color: 'red' },
          { _id: oid(), name: 'Blue', color: 'blue' },
        ],
        uploadResults: false,
        participantCount: 0,
        totalRuns: 0,
        stations: [],
        sessions: 1,
        countForPoints: true,
        rmLiveUrl: null,
        classRunGroups: [],
        leaderBoard: [],
        paxLeaderBoard: [],
        classLeaderBoard: [],
        coneCounterAdvancedMode: true,
        conePenalty: 2,
        numberOfSplits: 0,
        maxRunsPerDriver: 0,
        uniqueNumberPerClass: false,
        __v: 0,
        ...o,
      };
      docs.events.push(doc);
      return doc;
    },
    /**
     * @param {Doc} event
     * @param {Doc | null} member
     * @param {Doc} [o] `axClass` may be a class name.
     */
    participant(event, member, o = {}) {
      const { axClass = 'SS', ...rest } = o;
      const cls =
        typeof axClass === 'string'
          ? {
              name: axClass,
              index: axClass === 'STR' ? 0.838 : axClass === 'FUN' ? 1 : 0.857,
              paxClass: '',
              isLadies: axClass.endsWith('L'),
              isStock: false,
              include: true,
              category: '',
              description: '',
            }
          : axClass;
      const doc = {
        _id: oid(),
        eventId: event._id,
        club: event.club,
        runGroup: { name: 'Red', color: 'red', label: '' },
        memberId: member?._id ?? null,
        driver: {
          name: member ? `${member.firstName} ${member.lastName}` : 'Guest Driver',
          firstName: member?.firstName ?? 'Guest',
          lastName: member?.lastName ?? 'Driver',
          car: {
            description: '2006 Mazda MX-5',
            make: 'Mazda',
            model: 'MX-5',
            year: 2006,
            color: 'Red',
          },
          carNumber: member?.dedicatedNumber ?? '99',
          id: member?._id ?? null,
          clubMemberId: '',
          currentEmail: '',
        },
        checkedIn: true,
        station: '',
        axClass: cls,
        workerRole: '',
        isTechd: true,
        paid: true,
        finalTime: 0,
        finalPaxTime: 0,
        bestTime: 0,
        bestPaxTime: 0,
        rankOverall: 0,
        rankClass: 0,
        rankPax: 0,
        diffOverall: 0,
        diffPax: 0,
        diffClass: 0,
        diffPrevOverall: 0,
        diffPrevPax: 0,
        diffPrevClass: 0,
        totalCones: 0,
        totalDnfs: 0,
        totalReruns: 0,
        totalRuns: 0,
        totalCountedRuns: 0,
        isImported: false,
        paxPoints: 0,
        classPoints: 0,
        isRookie: false,
        __v: 0,
        ...rest,
      };
      docs.participants.push(doc);
      return doc;
    },
    /** @param {Doc} participant @param {Doc} [o] */
    run(participant, o = {}) {
      const inEvent = docs.runs.filter((r) => r.eventId === participant.eventId);
      const mine = inEvent.filter((r) => r.participantId === participant._id && !r.getsRerun);
      const rawTime = o.rawTime ?? 50.123;
      const cones = o.cones ?? 0;
      const id = oid();
      const doc = {
        _id: id,
        id,
        runNumber: inEvent.length + 1,
        driverRunNumber: mine.length + 1,
        eventId: participant.eventId,
        club: participant.club,
        driver: { ...participant.driver, memberId: participant.memberId },
        memberId: participant.memberId ?? '',
        participantId: participant._id,
        runGroup: participant.runGroup ?? { name: null, color: null, label: '' },
        session: 1,
        axClass: participant.axClass,
        isCompleted: true,
        status: 'F',
        rawTime,
        totalTime: rawTime + cones * 2,
        paxTime: Math.floor((rawTime + cones * 2) * participant.axClass.index * 1000) / 1000,
        cones,
        isDnf: false,
        getsRerun: false,
        isOff: false,
        finishTimestamp: '2015-07-11T16:00:00.000Z',
        coneHits: cones > 0 ? [{ _id: oid(), station: 3, cones }] : [],
        splitTimes: [],
        timeOffBest: 0,
        timeOffPax: 0,
        rankOverallChange: 0,
        rankClassChange: 0,
        rankPaxChange: 0,
        rankOverall: 0,
        rankClass: 0,
        rankPax: 0,
        __v: 0,
        ...o,
      };
      docs.runs.push(doc);
      return doc;
    },
    /** @param {Doc} event @param {Doc} [o] */
    time(event, o = {}) {
      const doc = {
        _id: oid(),
        eventId: event._id,
        start: null,
        finish: null,
        time: 50.123,
        timestamp: Date.UTC(2015, 6, 11, 16),
        runId: '',
        __v: 0,
        ...o,
      };
      docs.times.push(doc);
      return doc;
    },
    /** @param {Doc} [o] */
    user(o = {}) {
      const doc = {
        _id: oid(),
        firstName: 'Admin',
        lastName: 'Person',
        email: 'admin@example.test',
        username: 'admin',
        epassword: 'encrypted-secret',
        role: 'Club Admin',
        __v: 0,
        ...o,
      };
      docs.users.push(doc);
      return doc;
    },
  };
  return builder;
}

/** A backup with one club, a season, three members, one event with runs, a time and two users. */
export function aSmallRmBackup() {
  const b = rmBackupBuilder();
  const club = b.club();
  b.season(club);
  const [m1, m2, m3] = [b.member(club), b.member(club), b.member(club, { firstName: 'Second' })];
  const event = b.event(club);
  const p1 = b.participant(event, m1, { axClass: 'SS' });
  const p2 = b.participant(event, m2, { axClass: 'STR' });
  const p3 = b.participant(event, m3, { axClass: 'SSL' });
  const r1 = b.run(p1, { rawTime: 50.5 });
  b.run(p2, { rawTime: 49.25, cones: 1 });
  b.run(p3, { rawTime: 52.0, isDnf: true });
  b.run(p1, { rawTime: 48.9 });
  b.time(event, { time: 50.5, runId: r1._id });
  b.user();
  b.user({ username: `${event._id}||Time Keeper`, eventId: event._id, role: 'Time Keeper' });
  return b;
}

const NDJSON = new Set(['events', 'runs']);

/**
 * The backup as rm wrote its files: events and runs one document per line, the rest as arrays.
 * @param {RmBackupDocs} docs
 * @returns {Record<string, string>}
 */
export function rmBackupFiles(docs) {
  /** @type {Record<string, string>} */
  const files = { 'versions.json': JSON.stringify(docs.versions) };
  for (const [name, list] of Object.entries(docs)) {
    if (!Array.isArray(list)) continue;
    files[`${name}.json`] = NDJSON.has(name)
      ? list.map((d) => `${JSON.stringify(d)}\n`).join('')
      : JSON.stringify(list);
  }
  return files;
}

/**
 * The backup as a zip, optionally with the files inside a folder.
 * @param {RmBackupDocs} docs
 * @param {{ folder?: string }} [options]
 */
export function rmBackupZip(docs, { folder = '' } = {}) {
  /** @type {Record<string, Uint8Array>} */
  const entries = {};
  for (const [name, text] of Object.entries(rmBackupFiles(docs))) {
    entries[folder ? `${folder}/${name}` : name] = strToU8(text);
  }
  return zipSync(entries);
}

/**
 * A backup holding the anonymized golden events (server/test/fixtures/golden/rm-real-*.json),
 * with the results rm stored for them, so the import's rescore and diff report can be checked
 * against real rm output. Each fixture is its own season (2011, 2012, …) so its points table
 * applies; each driver is a member of their own.
 * @param {readonly any[]} fixtures Parsed fixture files.
 */
export function goldenRmBackup(fixtures) {
  const b = rmBackupBuilder();
  const club = b.club();
  fixtures.forEach((fx, i) => {
    const year = 2011 + i;
    const table = (/** @type {number[]} */ list) =>
      list.map((points, n) => ({ position: n + 1, points }));
    /** @type {Map<string, any>} */
    const classes = new Map();
    for (const p of fx.participants) {
      if (!classes.has(p.className)) {
        classes.set(p.className, {
          name: p.className,
          index: p.paxIndexE4 / 10000,
          paxClass: p.paxClass,
          isLadies: p.isLadies,
          isStock: false,
          include: !p.isFun,
          category: '',
          description: '',
        });
      }
    }
    b.season(club, {
      seasonYear: year,
      conePenalty: fx.eventRules.conePenaltyMs / 1000,
      classes: [...classes.values()],
      classPoints: table(fx.seasonRules.classPoints),
      paxPoints: table(fx.seasonRules.paxPoints),
      classPointsCalcMethod:
        fx.seasonRules.classMethod === 'table' ? 'default' : fx.seasonRules.classMethod,
      minimumClassParticipationPoints: fx.seasonRules.minClassPoints,
      minimumPaxParticipationPoints: fx.seasonRules.minPaxPoints,
    });
    const event = b.event(club, {
      name: fx.fixture,
      season: year,
      date: `6/${i + 1}/${year}`,
      dateInt: year * 10000 + 600 + i + 1,
      conePenalty: fx.eventRules.conePenaltyMs / 1000,
      maxRunsPerDriver: fx.eventRules.maxRuns,
      sessions: Math.max(1, fx.eventRules.sessions),
      runGroups: [],
    });
    const expected = new Map(fx.expected.participants.map((/** @type {any} */ e) => [e.id, e]));
    /** @type {Map<string, any>} */
    const parts = new Map();
    for (const p of fx.participants) {
      const member = b.member(club, {
        firstName: p.firstName,
        lastName: `${p.lastName}-${fx.fixture}`,
        dedicatedNumber: p.carNumber,
      });
      const e = /** @type {any} */ (expected.get(p.id));
      const doc = b.participant(event, member, {
        axClass: classes.get(p.className),
        runGroup: null,
        bestTime: e.bestMs / 1000,
        bestPaxTime: e.bestPaxMs / 1000,
        rankOverall: e.rankOverall,
        rankClass: e.rankClass,
        rankPax: e.rankPax,
        classPoints: e.classPoints,
        paxPoints: e.paxPoints,
        totalRuns: e.totalRuns,
        totalCones: e.totalCones,
        totalDnfs: e.totalDnfs,
        totalReruns: e.totalReruns,
      });
      doc.driver.carNumber = p.carNumber;
      parts.set(p.id, doc);
    }
    const storedRuns = new Map(fx.expected.runs.map((/** @type {any} */ r) => [r.id, r]));
    for (const r of fx.runs) {
      const s = /** @type {any} */ (storedRuns.get(r.id));
      b.run(parts.get(r.participantId), {
        runNumber: r.runNumber,
        driverRunNumber: s?.driverRunNumber ?? 0,
        session: Math.max(1, r.session),
        status: r.status,
        rawTime: r.rawMs / 1000,
        cones: r.cones,
        coneHits: r.cones > 0 ? [{ _id: b.oid(), station: 0, cones: r.cones }] : [],
        isDnf: r.penalty === 'dnf',
        isOff: r.penalty === 'off',
        getsRerun: r.penalty === 'rerun',
        totalTime: (s?.totalMs ?? 0) / 1000,
        paxTime: (s?.paxMs ?? 0) / 1000,
        runGroup: { name: null, color: null, label: '' },
      });
    }
  });
  return b;
}
