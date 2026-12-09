// SPDX-License-Identifier: AGPL-3.0-only

// Demo data (phase 6, P6.8, grown into a whole demo club): a made-up club with members, a season
// of events and today's event, for trying the app, training volunteers and screenshots. Every
// name is invented from the lists below and every email is at example.com. Pure: the caller
// passes a seeded random number generator and today's date, so the same seed and date give the
// same club.

const FIRST = [
  'Alex',
  'Avery',
  'Bailey',
  'Blake',
  'Brooke',
  'Cameron',
  'Carmen',
  'Casey',
  'Charlie',
  'Dakota',
  'Dana',
  'Devon',
  'Drew',
  'Elliot',
  'Emerson',
  'Finley',
  'Frankie',
  'Gale',
  'Harper',
  'Hayden',
  'Indigo',
  'Jamie',
  'Jesse',
  'Jordan',
  'Jules',
  'Kai',
  'Kendall',
  'Kerry',
  'Lane',
  'Lee',
  'Logan',
  'Marley',
  'Micah',
  'Morgan',
  'Noel',
  'Oakley',
  'Parker',
  'Pat',
  'Peyton',
  'Quinn',
  'Reese',
  'Remy',
  'Riley',
  'Robin',
  'Rowan',
  'Sage',
  'Sam',
  'Shawn',
  'Skyler',
  'Spencer',
  'Sydney',
  'Tatum',
  'Taylor',
  'Teagan',
  'Terry',
  'Toby',
  'Val',
  'Winter',
];
const LAST = [
  'Abbott',
  'Ashby',
  'Barlow',
  'Brightwater',
  'Castillo',
  'Corwin',
  'Delgado',
  'Dunmore',
  'Ellison',
  'Everly',
  'Fairbanks',
  'Fenwick',
  'Garland',
  'Greaves',
  'Hollis',
  'Hartwell',
  'Iverson',
  'Ingram',
  'Jessup',
  'Kimball',
  'Kingsley',
  'Lockhart',
  'Larkin',
  'Mercer',
  'Marlowe',
  'Norwood',
  'Nash',
  'Ortega',
  'Oakes',
  'Prescott',
  'Pembrook',
  'Quill',
  'Radford',
  'Rowntree',
  'Sutter',
  'Sterling',
  'Thorne',
  'Tolliver',
  'Underhill',
  'Vance',
  'Varga',
  'Whitlock',
  'Winslow',
  'Yardley',
  'Zeller',
];
const COLORS = ['Red', 'Blue', 'White', 'Black', 'Silver', 'Gray', 'Yellow', 'Green', 'Orange'];

/**
 * The classes the demo drivers enter, how common each is (`weight`) and cars that fit it. The
 * season has the whole SCCA preset; these are the ones a typical club actually fills.
 * @type {readonly { name: string, weight: number, cars: readonly (readonly [string, string])[] }[]}
 */
const POPULAR = Object.freeze([
  {
    name: 'SS',
    weight: 4,
    cars: [
      ['Chevrolet', 'Corvette'],
      ['Porsche', '911 Carrera S'],
    ],
  },
  {
    name: 'AS',
    weight: 4,
    cars: [
      ['Porsche', 'Cayman'],
      ['BMW', 'M2'],
    ],
  },
  {
    name: 'BS',
    weight: 5,
    cars: [
      ['Ford', 'Mustang GT'],
      ['Nissan', 'Z'],
    ],
  },
  {
    name: 'CS',
    weight: 10,
    cars: [
      ['Mazda', 'MX-5'],
      ['Toyota', 'GR86'],
      ['Subaru', 'BRZ'],
    ],
  },
  {
    name: 'DS',
    weight: 6,
    cars: [
      ['Honda', 'Civic Si'],
      ['Volkswagen', 'GTI'],
    ],
  },
  {
    name: 'GS',
    weight: 5,
    cars: [
      ['Hyundai', 'Elantra N'],
      ['Mini', 'Cooper S'],
    ],
  },
  {
    name: 'HS',
    weight: 4,
    cars: [
      ['Honda', 'Fit'],
      ['Toyota', 'Yaris'],
    ],
  },
  {
    name: 'CST',
    weight: 6,
    cars: [
      ['Mazda', 'MX-5'],
      ['Toyota', 'GR86'],
    ],
  },
  {
    name: 'DST',
    weight: 4,
    cars: [
      ['Honda', 'S2000'],
      ['Subaru', 'WRX'],
    ],
  },
  {
    name: 'GST',
    weight: 3,
    cars: [
      ['Ford', 'Focus ST'],
      ['Volkswagen', 'Golf R'],
    ],
  },
  {
    name: 'CSP',
    weight: 4,
    cars: [
      ['Mazda', 'Miata'],
      ['Honda', 'CRX'],
    ],
  },
  { name: 'SSP', weight: 2, cars: [['Chevrolet', 'Camaro SS']] },
  {
    name: 'SM',
    weight: 3,
    cars: [
      ['BMW', 'M3'],
      ['Subaru', 'STI'],
    ],
  },
  {
    name: 'XA',
    weight: 2,
    cars: [
      ['Mazda', 'MX-5 Turbo'],
      ['Honda', 'Civic Type R'],
    ],
  },
  {
    name: 'EVX',
    weight: 2,
    cars: [
      ['Tesla', 'Model 3 Performance'],
      ['Hyundai', 'Ioniq 5 N'],
    ],
  },
  {
    name: 'CAMC',
    weight: 2,
    cars: [
      ['Chevrolet', 'Camaro'],
      ['Ford', 'Mustang'],
    ],
  },
  {
    name: 'FUN',
    weight: 3,
    cars: [
      ['Toyota', 'Camry'],
      ['Ford', 'F-150'],
      ['Honda', 'Odyssey'],
    ],
  },
]);

/** FUN: the club's own non-competitive class, added to the SCCA preset. */
export const DEMO_FUN_CLASS = Object.freeze({
  name: 'FUN',
  paxClass: '',
  paxIndexE4: 10000,
  category: 'Fun',
  description: 'Fun run (not scored for points)',
  isLadies: false,
  isStock: false,
  isFun: true,
  includeInPoints: false,
});

/** The club's season: eight events, the best six count, four to qualify. */
export const DEMO_SEASON = Object.freeze({
  totalEvents: 8,
  classMaxEvents: 6,
  paxMaxEvents: 6,
  eventsToQualify: 4,
});

/** SCCA-style points tables (position 1 first). */
export const DEMO_POINTS_TABLES = Object.freeze({
  class: Object.freeze([20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]),
  pax: Object.freeze([
    100, 97, 94, 91, 88, 85, 82, 79, 76, 73, 70, 67, 64, 61, 58, 55, 52, 49, 46, 43, 40, 37, 34, 31,
    28, 25, 22, 19, 16, 13, 10,
  ]),
});

const LOCATIONS = ['County Fairgrounds', 'Airport Lot B', 'Stadium Lot', 'Speedway Infield'];

/** Days between the season's events. */
export const DEMO_EVENT_SPACING_DAYS = 14;

/**
 * A small seeded generator (mulberry32): the same seed gives the same numbers in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @template T
 * @param {() => number} rng
 * @param {readonly T[]} list
 * @returns {T}
 */
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/**
 * @param {() => number} rng
 * @returns {(typeof POPULAR)[number]}
 */
function pickClass(rng) {
  const total = POPULAR.reduce((sum, c) => sum + c.weight, 0);
  let roll = rng() * total;
  for (const cls of POPULAR) {
    roll -= cls.weight;
    if (roll < 0) return cls;
  }
  return POPULAR[POPULAR.length - 1];
}

/**
 * @typedef {{
 *   firstName: string, lastName: string, clubMemberNo: string, isMember: boolean,
 *   email: string, carNumber: string, className: string,
 *   carYear: number, carMake: string, carModel: string, carColor: string,
 *   isLadies: boolean, isRookie: boolean, paceMs: number, turnout: number, firstEvent: number,
 * }} DemoMember
 * `paceMs` is the member's typical raw time; `turnout` the chance they come to an event;
 * `firstEvent` the index of the first event they may come to (rookies join during the season).
 */

/**
 * Made-up members with unique car numbers and name pairs.
 * @param {() => number} rng
 * @param {number} count At most 999.
 * @param {(className: string) => number} paxIndexOf The class's PAX index (ten-thousandths).
 * @returns {DemoMember[]}
 */
export function demoMembers(rng, count, paxIndexOf) {
  /** @type {DemoMember[]} */
  const members = [];
  const names = new Set();
  const numbers = new Set();
  while (members.length < count) {
    const firstName = pick(rng, FIRST);
    const lastName = pick(rng, LAST);
    if (names.has(`${firstName} ${lastName}`)) continue;
    let number = 1 + Math.floor(rng() * 999);
    while (numbers.has(number)) number = (number % 999) + 1;
    names.add(`${firstName} ${lastName}`);
    numbers.add(number);
    const cls = pickClass(rng);
    const [carMake, carModel] = pick(rng, cls.cars);
    const isRookie = rng() < 0.12;
    // About the same PAX time for everyone, so a faster class (lower index) has quicker raw
    // times: 46 s of PAX time, plus skill. Most drivers are close and a few are well off the
    // pace; rookies are slower. FUN's 1.000 isn't a real index, so FUN cars pace like a slow
    // street class.
    const index = cls.name === 'FUN' ? 8000 : paxIndexOf(cls.name);
    const skillMs = Math.floor(rng() ** 1.6 * 7_000) + (isRookie ? 2_500 : 0);
    const turnoutRoll = rng();
    members.push({
      firstName,
      lastName,
      clubMemberNo: `D${String(members.length + 1).padStart(4, '0')}`,
      isMember: rng() < 0.85,
      email: `${firstName}.${lastName}@example.com`.toLowerCase(),
      carNumber: String(number),
      className: cls.name,
      carYear: 1995 + Math.floor(rng() * 31),
      carMake,
      carModel,
      carColor: pick(rng, COLORS),
      isLadies: rng() < 0.18,
      isRookie,
      paceMs: Math.round((46_000 * 10_000) / index) + skillMs,
      turnout: turnoutRoll < 0.4 ? 0.92 : turnoutRoll < 0.8 ? 0.6 : 0.25,
      firstEvent: isRookie ? Math.floor(rng() * 4) : 0,
    });
  }
  return members;
}

/**
 * @typedef {{
 *   eventNumber: number, name: string, date: string, locationName: string,
 *   entries: { member: number, runGroup: number }[],
 * }} DemoEvent
 * `entries` name members by their index; `runGroup` is 0 (first heat) or 1 (second heat).
 */

/**
 * The season's events, oldest first: `count` events every two weeks, the last one on `today`.
 * Each member comes with their own turnout; heats split by class, so a class runs together.
 * @param {() => number} rng
 * @param {readonly DemoMember[]} members
 * @param {{ today: string, count: number }} options `today` is YYYY-MM-DD.
 * @returns {DemoEvent[]}
 */
export function demoEvents(rng, members, { today, count }) {
  // Heats by class: the popular classes alternate, so both heats are about the same size.
  const heatOf = new Map(POPULAR.map((cls, i) => [cls.name, i % 2]));
  return Array.from({ length: count }, (_, i) => ({
    eventNumber: i + 1,
    name: `Points Event #${i + 1}`,
    date: addDays(today, -(count - 1 - i) * DEMO_EVENT_SPACING_DAYS),
    locationName: LOCATIONS[i % LOCATIONS.length],
    entries: members.flatMap((m, member) =>
      i >= m.firstEvent && rng() < m.turnout
        ? [{ member, runGroup: heatOf.get(m.className) ?? 0 }]
        : [],
    ),
  }));
}

/**
 * One run for a driver: their pace, a little quicker each run, with noise; cones now and then,
 * a DNF about one run in twenty-five and the odd off course.
 * @param {() => number} rng
 * @param {{ paceMs: number }} driver
 * @param {number} runIndex 0 for the first run.
 * @returns {{ rawMs: number, cones: number, penalty: '' | 'dnf' | 'off' }}
 */
export function demoRun(rng, driver, runIndex) {
  const rawMs = Math.max(
    30_000,
    driver.paceMs - runIndex * 400 + Math.floor((rng() - 0.5) * 2_500),
  );
  const roll = rng();
  if (roll < 0.04) return { rawMs, cones: 0, penalty: 'dnf' };
  if (roll < 0.05) return { rawMs, cones: 0, penalty: 'off' };
  const cones = roll < 0.25 ? 1 : roll < 0.3 ? 2 : roll < 0.31 ? 3 : 0;
  return { rawMs, cones, penalty: '' };
}

/**
 * A YYYY-MM-DD date moved by whole days (calendar arithmetic in UTC, so no daylight saving).
 * @param {string} date
 * @param {number} days
 * @returns {string}
 */
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Who the demo timer queues next in the heat that is running: drivers of the run group who are
 * checked in and teched, not queued now and with runs left, fewest runs first, then whoever ran
 * longest ago. Reruns don't count as a run (they don't use one up).
 * @param {object} state
 * @param {readonly { id: number, runGroupId: number | null, checkedIn: boolean, teched: boolean, isPlaceholder: boolean }[]} state.participants
 * @param {readonly { participantId: number, session: number, status: string, penalty: string, runNumber: number }[]} state.runs
 * @param {number} state.session
 * @param {number | null} state.runGroupId
 * @param {number} state.maxRuns Runs each driver gets in the heat.
 * @param {number} count How many to pick at most.
 * @returns {number[]} Participant ids, in the order to queue them.
 */
export function demoNextInLine({ participants, runs, session, runGroupId, maxRuns }, count) {
  /** @type {Map<number, number>} */
  const used = new Map();
  /** @type {Map<number, number>} */
  const lastRun = new Map();
  const queued = new Set();
  for (const r of runs) {
    if (r.status === 'Q') queued.add(r.participantId);
    if (r.session !== session) continue;
    if (r.penalty !== 'rerun') used.set(r.participantId, (used.get(r.participantId) ?? 0) + 1);
    lastRun.set(r.participantId, Math.max(lastRun.get(r.participantId) ?? 0, r.runNumber));
  }
  return participants
    .filter(
      (p) =>
        p.runGroupId === runGroupId &&
        p.checkedIn &&
        p.teched &&
        !p.isPlaceholder &&
        !queued.has(p.id) &&
        (used.get(p.id) ?? 0) < maxRuns,
    )
    .map((p) => ({ id: p.id, used: used.get(p.id) ?? 0, last: lastRun.get(p.id) ?? 0 }))
    .sort((a, b) => a.used - b.used || a.last - b.last || a.id - b.id)
    .slice(0, Math.max(0, count))
    .map((p) => p.id);
}
