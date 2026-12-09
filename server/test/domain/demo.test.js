// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  DEMO_EVENT_SPACING_DAYS,
  demoEvents,
  demoMembers,
  demoNextInLine,
  demoRun,
  seededRandom,
} from '../../src/domain/demo.js';

const paxIndexOf = () => 8200;

test('seededRandom repeats for a seed and stays in [0, 1)', () => {
  const a = seededRandom(7);
  const b = seededRandom(7);
  const xs = Array.from({ length: 100 }, () => a());
  assert.deepEqual(
    xs,
    Array.from({ length: 100 }, () => b()),
  );
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.notDeepEqual(xs.slice(0, 5), Array.from({ length: 5 }, seededRandom(8)));
});

test('demoMembers: unique cars, names and member numbers, made-up emails, the same for a seed', () => {
  const members = demoMembers(seededRandom(1), 150, paxIndexOf);
  assert.equal(members.length, 150);
  assert.equal(new Set(members.map((m) => m.carNumber)).size, 150);
  assert.equal(new Set(members.map((m) => `${m.firstName} ${m.lastName}`)).size, 150);
  assert.equal(new Set(members.map((m) => m.clubMemberNo)).size, 150);
  assert.ok(members.every((m) => m.email.endsWith('@example.com')));
  assert.ok(members.some((m) => m.isLadies) && members.some((m) => m.isRookie));
  assert.ok(members.some((m) => m.className === 'FUN'));
  // Rookies may join during the season; everyone else can come from the first event.
  assert.ok(members.every((m) => m.firstEvent === 0 || m.isRookie));
  assert.ok(members.every((m) => Number.isInteger(m.paceMs) && m.paceMs > 50_000));
  assert.deepEqual(members, demoMembers(seededRandom(1), 150, paxIndexOf));
});

test('demoMembers: a faster class (lower index) has quicker raw times', () => {
  const members = demoMembers(seededRandom(2), 300, (name) => (name === 'CS' ? 8000 : 8600));
  const avg = (/** @type {number[]} */ xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const cs = avg(members.filter((m) => m.className === 'CS').map((m) => m.paceMs));
  const other = avg(
    members.filter((m) => !['CS', 'FUN'].includes(m.className)).map((m) => m.paceMs),
  );
  assert.ok(cs > other, `CS ${cs} vs others ${other}`);
});

test('demoEvents: every two weeks up to today, entries by turnout, heats by class', () => {
  const rng = seededRandom(3);
  const members = demoMembers(rng, 150, paxIndexOf);
  const events = demoEvents(rng, members, { today: '2026-03-04', count: 8 });
  assert.deepEqual(
    events.map((e) => e.eventNumber),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.equal(events[7].date, '2026-03-04');
  assert.equal(events[0].date, addDays('2026-03-04', -7 * DEMO_EVENT_SPACING_DAYS));
  for (const event of events) {
    assert.ok(event.entries.length > 60 && event.entries.length < 140, `${event.entries.length}`);
    const heats = new Map();
    for (const { member, runGroup } of event.entries) {
      assert.ok(runGroup === 0 || runGroup === 1);
      const cls = members[member].className;
      assert.equal(heats.get(cls) ?? runGroup, runGroup, `${cls} runs in one heat`);
      heats.set(cls, runGroup);
    }
  }
  // Rookies only come once they have joined.
  events.forEach((event, i) => {
    assert.ok(event.entries.every(({ member }) => members[member].firstEvent <= i));
  });
});

test('addDays works across months, years and leap days', () => {
  for (const [date, days, want] of /** @type {const} */ ([
    ['2026-03-04', -14, '2026-02-18'],
    ['2026-01-05', -14, '2025-12-22'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-12-31', 1, '2027-01-01'],
  ])) {
    assert.equal(addDays(date, days), want, `${date} ${days}`);
  }
});

test('demoRun gives whole-millisecond times, a few cones and the odd DNF or off course', () => {
  const rng = seededRandom(3);
  const runs = Array.from({ length: 1000 }, (_, i) => demoRun(rng, { paceMs: 55_000 }, i % 4));
  assert.ok(runs.every((r) => Number.isInteger(r.rawMs) && r.rawMs >= 30_000));
  const dnfs = runs.filter((r) => r.penalty === 'dnf').length;
  assert.ok(dnfs > 10 && dnfs < 80, `DNFs: ${dnfs}`);
  assert.ok(runs.some((r) => r.penalty === 'off'));
  assert.ok(runs.some((r) => r.cones > 0));
  assert.ok(runs.every((r) => r.cones <= 3 && (r.penalty === '' || r.cones === 0)));
});

test('demoNextInLine picks ready drivers of the heat with runs left, fewest runs first', () => {
  /** @param {number} id @param {object} [o] */
  const p = (id, o = {}) => ({
    id,
    runGroupId: 1,
    checkedIn: true,
    teched: true,
    isPlaceholder: false,
    ...o,
  });
  /** @param {number} participantId @param {number} runNumber @param {object} [o] */
  const r = (participantId, runNumber, o = {}) => ({
    participantId,
    runNumber,
    session: 1,
    status: 'F',
    penalty: '',
    ...o,
  });
  const participants = [
    p(1),
    p(2),
    p(3),
    p(4, { runGroupId: 2 }), // other heat
    p(5, { teched: false }), // not teched
    p(6, { checkedIn: false }), // not here yet
    p(7, { isPlaceholder: true }),
    p(8),
    p(9),
  ];
  const runs = [
    r(1, 1),
    r(2, 2),
    r(1, 3),
    r(3, 4, { status: 'Q' }), // queued now
    r(8, 5, { penalty: 'rerun' }), // a rerun doesn't use up a run
    r(9, 6),
    r(9, 7),
    r(4, 8),
    r(2, 1, { session: 2 }), // another session's run doesn't count here
  ];
  const state = { participants, runs, session: 1, runGroupId: 1, maxRuns: 2 };
  // 8 has no runs yet and 2 has one; 1 and 9 have used both (1 ran longer ago than 9).
  assert.deepEqual(demoNextInLine(state, 10), [8, 2]);
  assert.deepEqual(demoNextInLine(state, 1), [8]);
  assert.deepEqual(demoNextInLine(state, 0), []);
  assert.deepEqual(demoNextInLine({ ...state, maxRuns: 3 }, 10), [8, 2, 1, 9]);
});
