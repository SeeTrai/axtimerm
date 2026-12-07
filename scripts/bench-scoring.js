// SPDX-License-Identifier: GPL-3.0-only

// How long a whole-event rescore takes (phase-04a P4A.5). The timing service rescores the whole
// event on every change, so this must stay well under the 10 ms target on a Raspberry Pi 5 for a
// big event. Run it on the target machine:
//   node scripts/bench-scoring.js [drivers] [runs]
// The event is generated from a fixed seed, so every machine scores the same event.
import { arch, cpus, platform, totalmem } from 'node:os';
import { scoreEvent } from '../server/src/domain/scoring/event.js';

const DRIVERS = Number(process.argv[2] ?? 300);
const RUNS = Number(process.argv[3] ?? 3000);
const REPEATS = 50;
const TARGET_MS = 10;

/** A small seeded generator (mulberry32), so the event is the same everywhere. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = random(2026);
const CLASSES = ['SS', 'AS', 'BS', 'CS', 'DS', 'ES', 'GS', 'STR', 'STU', 'STX', 'CSP', 'FUN'];
const participants = Array.from({ length: DRIVERS }, (_, i) => {
  const className = CLASSES[i % CLASSES.length];
  return {
    id: i + 1,
    carNumber: String(i + 1),
    className,
    // A third of the field in PAX classes, so both class paths are measured.
    paxClass: i % 3 === 0 ? 'Street' : '',
    paxIndexE4: 7800 + Math.floor(rand() * 1700),
    isLadies: i % 7 === 0,
    isFun: className === 'FUN',
  };
});
const PENALTIES = /** @type {const} */ (['', '', '', '', '', '', '', 'dnf', 'off', 'rerun']);
const runs = Array.from({ length: RUNS }, (_, i) => ({
  id: i + 1,
  participantId: (i % DRIVERS) + 1,
  runNumber: i + 1,
  session: 1 + Math.floor((i / RUNS) * 2),
  status: /** @type {'F'} */ ('F'),
  rawMs: 40_000 + Math.floor(rand() * 25_000),
  cones: rand() < 0.2 ? 1 + Math.floor(rand() * 3) : 0,
  penalty: PENALTIES[Math.floor(rand() * PENALTIES.length)],
}));
const input = {
  participants,
  runs,
  eventRules: { conePenaltyMs: 2000, maxRuns: 0 },
  seasonRules: {
    classPoints: [20, 16, 13, 11, 9, 7, 5, 3, 2, 1],
    paxPoints: Array.from({ length: 30 }, (_, i) => 100 - i * 3),
    classMethod: /** @type {'table'} */ ('table'),
    minClassPoints: 1,
    minPaxPoints: 1,
  },
};

for (let i = 0; i < 5; i++) scoreEvent(input); // warm up
const times = [];
for (let i = 0; i < REPEATS; i++) {
  const start = performance.now();
  scoreEvent(input);
  times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
const median = times[Math.floor(REPEATS / 2)];

console.log(
  `node ${process.version} on ${platform()} ${arch()}, ${cpus()[0]?.model ?? '?'}, ${Math.round(totalmem() / 2 ** 30)} GB`,
);
console.log(
  `scoreEvent, ${DRIVERS} drivers and ${RUNS} runs: median ${median.toFixed(2)} ms, ` +
    `fastest ${times[0].toFixed(2)} ms, slowest ${times.at(-1)?.toFixed(2)} ms (${REPEATS} runs)`,
);
console.log(
  median < TARGET_MS ? `under the ${TARGET_MS} ms target` : `OVER the ${TARGET_MS} ms target`,
);
