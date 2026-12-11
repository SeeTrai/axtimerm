// SPDX-License-Identifier: AGPL-3.0-only

// Combined results stored and kept up to date by the timing service (phase-14 P14.4).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { multiDayRepo } from '../../src/db/repos/multiDay.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import { createHub } from '../../src/realtime/hub.js';
import { createCombiner } from '../../src/services/combined.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const scope = { clubId: club.id, seasonId: season.id };
  const sat = anEvent(db, scope, { date: '2026-05-02' });
  const sun = anEvent(db, scope, { date: '2026-05-03' });
  const days = multiDayRepo(db);
  const group = days.create({ eventId: sat.id, ...scope, name: 'Doubleheader' });
  days.appendDay(group.id, sun.id);
  const repo = participantsRepo(db);
  const entry = (/** @type {number} */ eventId, /** @type {string} */ car) =>
    aParticipant(db, eventId, { carNumber: car, paxIndexE4: 8000 });
  const ada1 = entry(sat.id, '1');
  const bea1 = entry(sat.id, '2');
  const ada2 = entry(sun.id, '1');
  const bea2 = entry(sun.id, '2');
  repo.setPreviousDay(ada2, ada1);
  repo.setPreviousDay(bea2, bea1);

  const inner = createHub({ clock: () => 0 });
  /** @type {{ eventId: number, stream: string, name: string, payload: any }[]} */
  const sent = [];
  const hub = {
    ...inner,
    /** @type {typeof inner.publish} */
    publish(eventId, stream, name, payload) {
      sent.push({ eventId, stream, name, payload });
      return inner.publish(eventId, stream, name, payload);
    },
  };
  const timing = createTimingService({ db, hub });
  const who = { actor: 'keeper' };
  /** @param {number} eventId @param {string} car @param {number} rawMs */
  const run = (eventId, car, rawMs) => {
    assert.equal(timing.apply(eventId, 'queueAdd', { carNumber: car, session: 1 }, who).ok, true);
    assert.equal(timing.apply(eventId, 'finishNext', { rawMs }, who).ok, true);
  };
  const combined = (/** @type {number} */ eventId) =>
    Object.fromEntries(
      [...repo.combinedByEvent(eventId)].map(([id, c]) => [
        id,
        [c.combinedMs, c.rankCombinedOverall, c.combinedDays, c.combinedFlags],
      ]),
    );
  return { db, sat, sun, group, ids: { ada1, bea1, ada2, bea2 }, timing, sent, run, combined };
}

test('a finish on day 2 stores the combined results on day 2 and moves the places', (t) => {
  const { sat, sun, ids, run, combined } = setup(t);
  run(sat.id, '1', 50_000);
  run(sat.id, '2', 49_000);
  // Day 1's times reach day 2 at once; with no day-2 time yet nobody has a place.
  assert.deepEqual(combined(sun.id), {
    [ids.ada2]: [50_000, 0, 1, 2],
    [ids.bea2]: [49_000, 0, 1, 2],
  });
  run(sun.id, '1', 45_000);
  assert.deepEqual(
    combined(sun.id)[ids.ada2],
    [95_000, 1, 2, 0],
    'ada has both days; bea has no day-2 time yet',
  );
  run(sun.id, '2', 47_000);
  assert.deepEqual(combined(sun.id), {
    [ids.ada2]: [95_000, 1, 2, 0],
    [ids.bea2]: [96_000, 2, 2, 0],
  });
  assert.deepEqual(combined(sat.id), {
    [ids.ada1]: [0, 0, 0, 0],
    [ids.bea1]: [0, 0, 0, 0],
  });
});

test('cones added on day 1 move day 2’s combined board and are sent to day 2’s stream', (t) => {
  const { db, sat, sun, ids, timing, sent, run, combined } = setup(t);
  run(sat.id, '1', 50_000);
  run(sat.id, '2', 49_000);
  run(sun.id, '1', 45_000);
  run(sun.id, '2', 47_000);
  sent.length = 0;
  const adaRun = runsRepo(db)
    .listByEvent(sat.id)
    .find((r) => r.participantId === ids.ada1);
  assert.ok(adaRun);
  const done = timing.apply(
    sat.id,
    'setCones',
    { runId: adaRun.id, station: 1, cones: 2 },
    { actor: 'cones' },
  );
  assert.equal(done.ok, true);
  assert.deepEqual(combined(sun.id), {
    [ids.ada2]: [99_000, 2, 2, 0],
    [ids.bea2]: [96_000, 1, 2, 0],
  });
  const toSunday = sent.filter(
    (m) => m.eventId === sun.id && m.stream === STREAMS.RESULTS && m.name === EVENTS.RESULTS_UPDATE,
  );
  assert.equal(toSunday.length, 1);
  const line = toSunday[0].payload.items.find((/** @type {any} */ i) => i.id === ids.ada2);
  assert.equal(line.rankCombinedOverall, 2);
  assert.deepEqual(line.dayBestsMs, [54_000, 45_000]);
});

test('a new time for a driver who raced only day 1 still tells day 2’s boards to look again', (t) => {
  const { db, sat, sun, sent, run, combined } = setup(t);
  aParticipant(db, sat.id, { carNumber: '3', paxIndexE4: 8000 });
  run(sat.id, '1', 50_000);
  run(sun.id, '1', 45_000);
  const before = combined(sun.id);
  sent.length = 0;
  // Unranked under the default rule: cy's time moves no stored line on day 2.
  run(sat.id, '3', 40_000);
  assert.deepEqual(combined(sun.id), before);
  const toSunday = sent.filter(
    (m) => m.eventId === sun.id && m.stream === STREAMS.RESULTS && m.name === EVENTS.RESULTS_UPDATE,
  );
  assert.equal(toSunday.length, 1);
  assert.deepEqual(toSunday[0].payload.items, []);
});

test('a new day best reaches day 2’s viewers even when no stored combined value moves', (t) => {
  const { db, sat, sun, ids, timing, sent, run } = setup(t);
  run(sat.id, '1', 50_000);
  run(sun.id, '1', 45_000);
  const paxOf = () => participantsRepo(db).combinedByEvent(sun.id).get(ids.ada2)?.combinedPaxMs;
  // Both days' index moves to 0.9 behind timing's back. Recalculating day 1 gives the same index
  // on both days, so the combined PAX is 95,000 × 0.9 = 85,500 at once, while day 2's own PAX
  // best (36,000) is only corrected by recalculating day 2, which moves no stored total.
  db.prepare('UPDATE participants SET pax_index_e4 = 9000 WHERE id IN (?, ?)').run(
    ids.ada1,
    ids.ada2,
  );
  assert.equal(timing.apply(sat.id, 'recalc', {}, { actor: 'x' }).ok, true);
  assert.equal(paxOf(), 85_500);
  sent.length = 0;
  assert.equal(timing.apply(sun.id, 'recalc', {}, { actor: 'x' }).ok, true);
  assert.equal(paxOf(), 85_500);
  const line = sent
    .filter((m) => m.eventId === sun.id && m.name === EVENTS.RESULTS_UPDATE)
    .flatMap((m) => m.payload.items)
    .findLast((/** @type {any} */ i) => i.id === ids.ada2 && i.dayBestsPaxMs);
  assert.deepEqual(line?.dayBestsPaxMs, [45_000, 40_500]);
});

test('recalculate on day 1 or day 2 gives the same combined results', (t) => {
  const { db, sat, sun, timing, run, combined } = setup(t);
  run(sat.id, '1', 50_000);
  run(sat.id, '2', 49_000);
  run(sun.id, '1', 45_000);
  run(sun.id, '2', 47_000);
  const before = combined(sun.id);
  // Wipe the stored lines, then rebuild them from either day.
  participantsRepo(db).clearCombined(sun.id);
  assert.equal(timing.apply(sat.id, 'recalc', {}, { actor: 'admin' }).ok, true);
  const fromDay1 = combined(sun.id);
  participantsRepo(db).clearCombined(sun.id);
  assert.equal(timing.apply(sun.id, 'recalc', {}, { actor: 'admin' }).ok, true);
  assert.deepEqual(fromDay1, before);
  assert.deepEqual(combined(sun.id), before);
});

test('day 2’s results snapshot carries combined lines and day bests; other events don’t', (t) => {
  const { db, sat, sun, ids, timing, run } = setup(t);
  run(sat.id, '1', 50_000);
  run(sun.id, '1', 45_000);
  const day2 = timing.snapshots
    .results(sun.id)
    .items.find((/** @type {any} */ i) => i.id === ids.ada2);
  assert.deepEqual(day2.dayBestsMs, [50_000, 45_000]);
  assert.deepEqual(day2.dayBestsPaxMs, [40_000, 36_000]);
  assert.equal(day2.combinedPaxMs, 76_000);
  const day1 = timing.snapshots.results(sat.id).items[0];
  assert.equal('combinedMs' in day1, false);
  assert.equal('dayBestsMs' in day1, false);
  const lone = anEvent(db, { clubId: sat.clubId, seasonId: sat.seasonId });
  aParticipant(db, lone.id, { carNumber: '7' });
  assert.equal('combinedMs' in timing.snapshots.results(lone.id).items[0], false);
});

test('a day that leaves the multi-day event has its combined results cleared', (t) => {
  const { db, sat, sun, group, run, combined } = setup(t);
  run(sat.id, '1', 50_000);
  run(sun.id, '1', 45_000);
  assert.ok(Object.values(combined(sun.id)).some(([ms]) => ms > 0));
  multiDayRepo(db).leave(sun.id);
  assert.deepEqual(createCombiner({ db }).clearNonDays([sat.id, sun.id]), [sun.id]);
  assert.ok(Object.values(combined(sun.id)).every(([ms]) => ms === 0));
  assert.equal(multiDayRepo(db).getById(group.id), null, 'one day left: no multi-day event');
});

test('a driver who didn’t come back is ranked with the rest: placed under “after”', (t) => {
  const { db, sat, sun, group, ids, timing, run, combined } = setup(t);
  const cy1 = aParticipant(db, sat.id, { carNumber: '3', paxIndexE4: 8000 });
  run(sat.id, '1', 50_000);
  run(sat.id, '2', 49_000);
  run(sat.id, '3', 30_000);
  run(sun.id, '1', 45_000);
  run(sun.id, '2', 47_000);
  multiDayRepo(db).update(group.id, { missingDay: 'after' });
  timing.recombine(group.id);
  assert.deepEqual(combined(sun.id), {
    [ids.ada2]: [95_000, 1, 2, 0],
    [ids.bea2]: [96_000, 2, 2, 0],
  });
  assert.equal(participantsRepo(db).combinedByEvent(sat.id).get(cy1)?.combinedMs, 0);
});

test('recombineAll fills in combined results stored before (an upgrade or a restore)', (t) => {
  const { db, sat, sun, timing, run, combined, ids } = setup(t);
  run(sat.id, '1', 50_000);
  run(sun.id, '1', 45_000);
  const before = combined(sun.id);
  participantsRepo(db).clearCombined(sun.id);
  assert.equal(combined(sun.id)[ids.ada2][0], 0);
  assert.equal(timing.recombineAll(), 2);
  assert.deepEqual(combined(sun.id), before);
  assert.equal(timing.recombineAll(), 0, 'nothing left to change');
});

test('recombine sends every later day a fresh snapshot, even when no total moved', (t) => {
  const { sun, group, timing, sent } = setup(t);
  sent.length = 0;
  assert.deepEqual(timing.recombine(group.id), [sun.id]);
  assert.equal(
    sent.filter((m) => m.eventId === sun.id && m.name === EVENTS.RESULTS_INIT).length,
    1,
  );
});
