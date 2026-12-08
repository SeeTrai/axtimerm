// SPDX-License-Identifier: GPL-3.0-only

// Demo data (phase 6, P6.8): a made-up event for screenshots, training and trying the app,
// shaped like rm's dummydata.json (members with cars, a few classes, runs with cones and the odd
// DNF). Every name is invented from the lists below. Pure: the caller passes a seeded random
// number generator, so the same seed gives the same event.

const FIRST = [
  'Alex',
  'Avery',
  'Bailey',
  'Blake',
  'Cameron',
  'Casey',
  'Charlie',
  'Dakota',
  'Drew',
  'Emerson',
  'Finley',
  'Frankie',
  'Harper',
  'Hayden',
  'Jamie',
  'Jordan',
  'Kai',
  'Kendall',
  'Logan',
  'Morgan',
  'Parker',
  'Peyton',
  'Quinn',
  'Reese',
  'Riley',
  'Rowan',
  'Sage',
  'Skyler',
  'Taylor',
  'Teagan',
];
const LAST = [
  'Abbott',
  'Barlow',
  'Castillo',
  'Delgado',
  'Ellison',
  'Fairbanks',
  'Garland',
  'Hollis',
  'Iverson',
  'Jessup',
  'Kimball',
  'Lockhart',
  'Mercer',
  'Norwood',
  'Ortega',
  'Prescott',
  'Quill',
  'Radford',
  'Sutter',
  'Thorne',
  'Underhill',
  'Vance',
  'Whitlock',
  'Yardley',
  'Zeller',
];
const CARS = [
  ['Mazda', 'MX-5'],
  ['Honda', 'Civic Si'],
  ['Subaru', 'BRZ'],
  ['Toyota', 'GR86'],
  ['Ford', 'Mustang GT'],
  ['Chevrolet', 'Corvette'],
  ['BMW', 'M2'],
  ['Porsche', 'Cayman'],
  ['Volkswagen', 'Golf R'],
  ['Mini', 'Cooper S'],
  ['Nissan', 'Z'],
  ['Hyundai', 'Elantra N'],
];
const COLORS = ['Red', 'Blue', 'White', 'Black', 'Silver', 'Yellow', 'Green', 'Orange'];

/** The classes the demo uses: a few street classes and FUN, with their PAX indexes. */
export const DEMO_CLASSES = Object.freeze([
  { name: 'SS', paxIndexE4: 8400 },
  { name: 'AS', paxIndexE4: 8300 },
  { name: 'BS', paxIndexE4: 8230 },
  { name: 'CS', paxIndexE4: 8140 },
  { name: 'STR', paxIndexE4: 8300 },
  { name: 'STS', paxIndexE4: 8110 },
  { name: 'FUN', paxIndexE4: 10000, isFun: true },
]);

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
 * @typedef {{
 *   firstName: string, lastName: string, carNumber: string, className: string,
 *   carYear: number, carMake: string, carModel: string, carColor: string,
 *   isLadies: boolean, isRookie: boolean, runGroup: number, paceMs: number,
 * }} DemoDriver
 * `paceMs` is the driver's typical raw time; `runGroup` is 0 or 1 (first or second heat).
 */

/**
 * Made-up drivers with unique car numbers and name pairs.
 * @param {() => number} rng
 * @param {number} count At most 600.
 * @returns {DemoDriver[]}
 */
export function demoDrivers(rng, count) {
  /** @type {DemoDriver[]} */
  const drivers = [];
  const names = new Set();
  const numbers = new Set();
  while (drivers.length < count) {
    const firstName = pick(rng, FIRST);
    const lastName = pick(rng, LAST);
    if (names.has(`${firstName} ${lastName}`)) continue;
    let number = 1 + Math.floor(rng() * 999);
    while (numbers.has(number)) number = (number % 999) + 1;
    names.add(`${firstName} ${lastName}`);
    numbers.add(number);
    const cls = pick(rng, DEMO_CLASSES);
    const [carMake, carModel] = pick(rng, CARS);
    // About the same PAX time for everyone, so a faster class (higher index) has quicker raw
    // times: 55 s for an index of 0.84, plus up to 6 s for skill. FUN's 1.000 isn't a real
    // index, so FUN cars pace like a slow street class.
    const index = cls.isFun ? 8000 : cls.paxIndexE4;
    const base = Math.round((46_000 * 10_000) / index);
    drivers.push({
      firstName,
      lastName,
      carNumber: String(number),
      className: cls.name,
      carYear: 2005 + Math.floor(rng() * 21),
      carMake,
      carModel,
      carColor: pick(rng, COLORS),
      isLadies: rng() < 0.2,
      isRookie: rng() < 0.15,
      runGroup: drivers.length % 2,
      paceMs: base + Math.floor(rng() * 6_000),
    });
  }
  return drivers;
}

/**
 * One run for a driver: their pace, a little quicker each run, with noise; cones now and then,
 * and a DNF about one run in twenty.
 * @param {() => number} rng
 * @param {DemoDriver} driver
 * @param {number} runIndex 0 for the first run.
 * @returns {{ rawMs: number, cones: number, penalty: '' | 'dnf' }}
 */
export function demoRun(rng, driver, runIndex) {
  const rawMs = Math.max(
    30_000,
    driver.paceMs - runIndex * 400 + Math.floor((rng() - 0.5) * 2_500),
  );
  const roll = rng();
  if (roll < 0.05) return { rawMs, cones: 0, penalty: 'dnf' };
  const cones = roll < 0.25 ? 1 : roll < 0.3 ? 2 : 0;
  return { rawMs, cones, penalty: '' };
}
