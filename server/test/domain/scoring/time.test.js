// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatTime, parseTime, paxTime, scoreRun } from '../../../src/domain/scoring/time.js';

test('scoreRun adds cone penalties and truncates PAX to the millisecond', () => {
  const cases = [
    {
      name: 'clean run',
      run: { rawMs: 45123, cones: 0 },
      cone: 2000,
      pax: 8570,
      total: 45123,
      paxMs: 38670,
    },
    {
      name: 'two cones at 2 s',
      run: { rawMs: 45123, cones: 2 },
      cone: 2000,
      pax: 8570,
      total: 49123,
      paxMs: 42098,
    },
    {
      name: 'cones at rm’s old 1 s',
      run: { rawMs: 45123, cones: 3 },
      cone: 1000,
      pax: 10000,
      total: 48123,
      paxMs: 48123,
    },
    // 45999 × 0.835 = 38409.165, truncated (never rounded up).
    {
      name: 'PAX boundary truncates',
      run: { rawMs: 45999, cones: 0 },
      cone: 2000,
      pax: 8350,
      total: 45999,
      paxMs: 38409,
    },
    // 46001 × 0.835 = 38410.835: rounding would give 38411.
    {
      name: 'PAX .835 truncates',
      run: { rawMs: 46001, cones: 0 },
      cone: 2000,
      pax: 8350,
      total: 46001,
      paxMs: 38410,
    },
    // 40000 × 0.8125 = 32500 exactly: no float drift below the whole number.
    {
      name: 'exact PAX product',
      run: { rawMs: 40000, cones: 0 },
      cone: 2000,
      pax: 8125,
      total: 40000,
      paxMs: 32500,
    },
    {
      name: 'index above 1',
      run: { rawMs: 50000, cones: 0 },
      cone: 2000,
      pax: 10250,
      total: 50000,
      paxMs: 51250,
    },
    {
      name: 'no time, cones ignored',
      run: { rawMs: 0, cones: 2 },
      cone: 2000,
      pax: 8570,
      total: 0,
      paxMs: 0,
    },
    {
      name: 'negative time',
      run: { rawMs: -5, cones: 0 },
      cone: 2000,
      pax: 8570,
      total: 0,
      paxMs: 0,
    },
  ];
  for (const { name, run, cone, pax, total, paxMs } of cases) {
    assert.deepEqual(
      scoreRun(run, { conePenaltyMs: cone, paxIndexE4: pax }),
      { totalMs: total, paxMs },
      name,
    );
  }
});

test('scoreRun gives the same times whatever the penalty and leaves the run alone', () => {
  const rules = { conePenaltyMs: 2000, paxIndexE4: 8570 };
  const base = scoreRun({ rawMs: 45123, cones: 1 }, rules);
  for (const penalty of ['dnf', 'off', 'rerun']) {
    const run = Object.freeze({ rawMs: 45123, cones: 1, penalty });
    assert.deepEqual(scoreRun(run, rules), base, penalty);
  }
});

test('paxTime matches exact integer arithmetic over a sweep of times and indexes', () => {
  for (const paxIndexE4 of [7800, 8125, 8350, 8400, 8570, 9999, 10000]) {
    for (let totalMs = 30000; totalMs < 130000; totalMs += 997) {
      const exact = (BigInt(totalMs) * BigInt(paxIndexE4)) / 10000n;
      assert.equal(paxTime(totalMs, paxIndexE4), Number(exact), `${totalMs} × ${paxIndexE4}`);
    }
  }
  assert.equal(paxTime(0, 8570), 0);
});

test('formatTime shows seconds with three decimals, or the penalty', () => {
  const cases = [
    { ms: 45123, penalty: '', text: '45.123' },
    { ms: 45100, penalty: '', text: '45.100' },
    { ms: 45001, penalty: '', text: '45.001' },
    { ms: 75010, penalty: '', text: '75.010' },
    { ms: 999, penalty: '', text: '0.999' },
    { ms: 0, penalty: '', text: '' },
    { ms: -1, penalty: '', text: '' },
    { ms: Number.NaN, penalty: '', text: '' },
    { ms: 45123, penalty: 'dnf', text: 'DNF' },
    { ms: 45123, penalty: 'off', text: 'OFF' },
    { ms: 0, penalty: 'rerun', text: 'RRN' },
  ];
  for (const { ms, penalty, text } of cases) {
    assert.equal(formatTime(ms, /** @type {any} */ (penalty)), text, `${ms} ${penalty}`);
  }
  assert.equal(formatTime(45123), '45.123');
});

test('parseTime reads hand-typed times and refuses anything else', () => {
  const cases = [
    { text: '45.123', ms: 45123 },
    { text: '45.1', ms: 45100 },
    { text: '45.12', ms: 45120 },
    { text: '45', ms: 45000 },
    { text: ' 45.123 ', ms: 45123 },
    { text: '45.', ms: null },
    { text: '1:05.123', ms: 65123 },
    { text: '1:05', ms: 65000 },
    { text: '2:00.5', ms: 120500 },
    { text: '0', ms: 0 },
    { text: '45.1234', ms: null },
    { text: '1:5', ms: null },
    { text: '1:65', ms: null },
    { text: '.5', ms: null },
    { text: '-45.1', ms: null },
    { text: '45,123', ms: null },
    { text: 'abc', ms: null },
    { text: '', ms: null },
  ];
  for (const { text, ms } of cases) {
    assert.equal(parseTime(text), ms, JSON.stringify(text));
  }
});

test('formatTime and parseTime round-trip', () => {
  for (const ms of [1, 999, 45123, 59999, 60000, 75010, 123456]) {
    assert.equal(parseTime(formatTime(ms)), ms);
  }
});
