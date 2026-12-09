// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mapClass,
  mapMember,
  mapRun,
  mapRunGroups,
  mapSeason,
  mapUser,
  penaltyOf,
  slugOf,
  toIndexE4,
  toMs,
} from '../../../../src/domain/importers/rm/map.js';

const PALETTE = [
  { name: 'Red', color: '#d32f2f', label: '1' },
  { name: 'Blue', color: '#1976d2', label: '2' },
];

/** @param {Partial<import('../../../../src/domain/importers/rm/read.js').RmRun>} o */
const rmRun = (o) => ({
  id: 'r1',
  eventId: 'e1',
  participantId: 'p1',
  runNumber: 1,
  driverRunNumber: 1,
  session: 1,
  runGroup: 'Red',
  status: /** @type {'F'} */ ('F'),
  rawTime: 50,
  cones: 0,
  coneHits: [],
  isDnf: false,
  isOff: false,
  getsRerun: false,
  splitTimes: [],
  finishedAt: 1,
  stored: { totalTime: 50, paxTime: 42.85 },
  ...o,
});

test('seconds and PAX indexes become integers, rounded', () => {
  const cases = [
    [49.364, 49364],
    [54.8689999, 54869],
    [0.0005, 1],
    [61.2345, 61235],
  ];
  for (const [s, ms] of cases) assert.equal(toMs(s), ms, String(s));
  assert.equal(toIndexE4(0.857), 8570);
  assert.equal(toIndexE4(0.8139999), 8140);
  assert.equal(toIndexE4(1), 10000);
});

test('one penalty from three flags: rerun, then DNF, then off course', () => {
  assert.equal(penaltyOf(rmRun({ getsRerun: true, isDnf: true, isOff: true })), 'rerun');
  assert.equal(penaltyOf(rmRun({ isDnf: true, isOff: true })), 'dnf');
  assert.equal(penaltyOf(rmRun({ isOff: true })), 'off');
  assert.equal(penaltyOf(rmRun({})), '');
});

test('cones come from the station hits, or the count when they disagree', () => {
  const links = { participantId: 7, runGroupId: 3 };
  const hits = [
    { station: 2, cones: 1 },
    { station: 2, cones: 1 },
    { station: 5, cones: 1 },
  ];
  const ok = mapRun(rmRun({ cones: 3, coneHits: hits, splitTimes: [12.3456] }), links);
  assert.deepEqual(
    [ok.cones, ok.coneHits, ok.splits],
    [
      3,
      [
        { station: 2, cones: 2 },
        { station: 5, cones: 1 },
      ],
      [12346],
    ],
  );
  const typed = mapRun(rmRun({ cones: 2, coneHits: [] }), links);
  assert.deepEqual([typed.cones, typed.coneHits], [2, [{ station: 0, cones: 2 }]]);
  const queued = mapRun(rmRun({ status: 'Q', rawTime: 0 }), links);
  assert.deepEqual([queued.status, queued.rawMs, queued.finishedAt], ['Q', 0, null]);
});

test('classes: FUN by name is out of PAX and points; include false keeps it out of points', () => {
  const base = {
    paxClass: '',
    index: 0.857,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    include: true,
  };
  assert.deepEqual(mapClass({ ...base, name: 'Fun' }), {
    name: 'Fun',
    paxClass: '',
    paxIndexE4: 8570,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    isFun: true,
    includeInPoints: false,
  });
  assert.equal(mapClass({ ...base, name: 'XP', include: false }).includeInPoints, false);
});

test('season: points by position, rm methods mapped, duplicate classes dropped', () => {
  const cls = {
    paxClass: '',
    index: 1,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    include: true,
  };
  const plan = mapSeason({
    id: 's',
    clubId: 'c',
    year: 2014,
    conePenalty: 1,
    totalEvents: 20,
    classMaxEvents: 15,
    paxMaxEvents: 15,
    eventsToQualify: 5,
    classPointsCalcMethod: 'besttimediffpct',
    timeCalcMethod: 'sumallruns',
    minClassPoints: 0,
    minPaxPoints: 1,
    classes: [
      { ...cls, name: 'SS' },
      { ...cls, name: 'ss' },
    ],
    paxClasses: [],
    classPoints: [
      { position: 2, points: 9 },
      { position: 1, points: 10 },
      { position: 4, points: 7 },
    ],
    paxPoints: [],
  });
  assert.equal(plan.settings.conePenaltyMs, 1000);
  assert.equal(plan.settings.classPointsMethod, 'besttimediffpct');
  assert.equal(plan.settings.timeCalcMethod, 'best');
  assert.equal(plan.unsupportedTimeCalc, 'sumallruns');
  assert.deepEqual(plan.points, { class: [10, 9, 0, 7], pax: [] });
  assert.deepEqual(
    plan.classes.map((c) => c.name),
    ['SS'],
  );
});

test('users: rm role names map to RM 3 roles; unknown roles are left out', () => {
  const u = {
    id: 'u',
    clubId: 'c',
    username: 'kim',
    firstName: 'Kim',
    lastName: 'Sample',
    email: '',
    role: 'Time Keeper',
  };
  assert.deepEqual(mapUser(u), {
    username: 'kim',
    displayName: 'Kim Sample',
    email: null,
    role: 'time_keeper',
  });
  assert.equal(mapUser({ ...u, role: 'Admin' })?.role, 'club_admin');
  assert.equal(mapUser({ ...u, role: '' })?.role, 'club_admin'); // rm's login default
  assert.equal(mapUser({ ...u, role: 'Worker Checkin' })?.role, 'worker_checkin');
  assert.equal(mapUser({ ...u, role: 'Janitor' }), null);
});

test('members: extra emails go to the notes, addresses to the contact card', () => {
  const m = mapMember({
    id: 'm',
    clubId: 'c',
    firstName: 'Avery',
    lastName: 'Sample',
    clubMemberId: '12',
    isMember: true,
    membershipExpiresOn: '2015-12-31',
    msrId: '',
    dedicatedNumber: '7',
    dedicatedClass: '',
    lastClass: 'SS',
    region: '',
    email: 'a@example.test',
    emails: ['a@example.test', 'old@example.test'],
    phones: [{ type: 'mobile', number: '555-0100' }],
    addresses: [
      {
        type: 'Mailing',
        street: '1 Main St',
        street2: 'Apt 2',
        city: 'Town',
        state: 'CA',
        zip: '90000',
      },
    ],
    cars: [],
    createdAt: null,
    updatedAt: null,
  });
  assert.equal(m.contact.notes, 'Other emails: old@example.test');
  assert.deepEqual(m.contact.addresses[0], {
    label: 'Mailing',
    street: '1 Main St, Apt 2',
    city: 'Town',
    region: 'CA',
    postalCode: '90000',
    country: '',
  });
  assert.deepEqual(m.contact.phones, [{ label: 'mobile', number: '555-0100' }]);
});

test('run groups: rm colour names get the palette; groups only drivers name are added', () => {
  assert.deepEqual(
    mapRunGroups(
      [
        { name: 'Red', color: 'red', label: '' },
        { name: 'Novice', color: '#00ff00', label: 'N' },
      ],
      ['red', 'Blue', '', 'Mystery'],
      PALETTE,
    ),
    [
      { name: 'Red', color: '#d32f2f', label: '1' },
      { name: 'Novice', color: '#00ff00', label: 'N' },
      { name: 'Blue', color: '#1976d2', label: '2' },
      { name: 'Mystery', color: '#757575', label: '' },
    ],
  );
});

test('club short names become URL slugs', () => {
  assert.equal(slugOf('SVA', 'x'), 'sva');
  assert.equal(slugOf('', 'Sample Valley Autocross Club of the West'), 'sample-valley-autocr');
  assert.equal(slugOf('Café Racers!', ''), 'cafe-racers');
  assert.equal(slugOf('?', '!'), 'club');
});

test("a PAX class that names rm's group, not a class, becomes a class of its own", () => {
  const cls = {
    index: 0.85,
    category: '',
    description: '',
    isLadies: false,
    isStock: false,
    include: true,
  };
  const plan = mapSeason({
    id: 's',
    clubId: 'c',
    year: 2015,
    conePenalty: 1,
    totalEvents: 0,
    classMaxEvents: 0,
    paxMaxEvents: 0,
    eventsToQualify: 0,
    classPointsCalcMethod: 'default',
    timeCalcMethod: 'default',
    minClassPoints: 0,
    minPaxPoints: 0,
    classes: [
      { ...cls, name: 'STR', paxClass: 'Street' },
      { ...cls, name: 'STU', paxClass: 'street' },
      { ...cls, name: 'SS', paxClass: '' },
    ],
    paxClasses: [
      {
        name: 'Street',
        description: 'Street tires',
        category: 'S',
        isLadies: false,
        isStock: true,
      },
    ],
    classPoints: [],
    paxPoints: [],
  });
  assert.deepEqual(
    plan.classes.map((c) => [c.name, c.paxClass, c.paxIndexE4, c.description]),
    [
      ['STR', 'Street', 8500, ''],
      ['STU', 'street', 8500, ''],
      ['SS', '', 8500, ''],
      ['Street', '', 10000, 'Street tires'],
    ],
  );
});
