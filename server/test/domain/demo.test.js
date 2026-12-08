// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_CLASSES, demoDrivers, demoRun, seededRandom } from '../../src/domain/demo.js';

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

test('demoDrivers: unique cars and names, known classes, two heats, the same for a seed', () => {
  const drivers = demoDrivers(seededRandom(1), 60);
  assert.equal(drivers.length, 60);
  assert.equal(new Set(drivers.map((d) => d.carNumber)).size, 60);
  assert.equal(new Set(drivers.map((d) => `${d.firstName} ${d.lastName}`)).size, 60);
  const classes = new Set(DEMO_CLASSES.map((c) => c.name));
  assert.ok(drivers.every((d) => classes.has(d.className)));
  assert.deepEqual([...new Set(drivers.map((d) => d.runGroup))].sort(), [0, 1]);
  assert.deepEqual(drivers, demoDrivers(seededRandom(1), 60));
});

test('demoRun gives whole-millisecond times, a few cones and the odd DNF', () => {
  const rng = seededRandom(3);
  const [driver] = demoDrivers(rng, 1);
  const runs = Array.from({ length: 400 }, (_, i) => demoRun(rng, driver, i % 4));
  assert.ok(runs.every((r) => Number.isInteger(r.rawMs) && r.rawMs >= 30_000));
  const dnfs = runs.filter((r) => r.penalty === 'dnf').length;
  assert.ok(dnfs > 0 && dnfs < 60, `DNFs: ${dnfs}`);
  assert.ok(runs.some((r) => r.cones > 0));
  assert.ok(runs.every((r) => r.cones <= 2));
});
