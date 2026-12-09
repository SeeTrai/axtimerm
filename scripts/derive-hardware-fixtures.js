// SPDX-License-Identifier: AGPL-3.0-only

// Writes the derived timer fixtures (phase 5, P5.1): one `.axtcap` byte stream and one
// `.truth.json` per scenario in server/test/fixtures/hardware/scenarios.js. The bytes follow the
// device formats rm 2.3.7 expected (rm-findings.md §4); they are DERIVED, NOT CAPTURED, and every
// file says so. Run it after changing a scenario:
//   node scripts/derive-hardware-fixtures.js
// server/test/scripts/derive-hardware-fixtures.test.js fails if the committed files are stale.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENARIOS } from '../server/test/fixtures/hardware/scenarios.js';

/** @typedef {import('../server/test/fixtures/hardware/scenarios.js').Scenario} Scenario */
/** @typedef {import('../server/test/fixtures/hardware/scenarios.js').Step} Step */

export const FIXTURE_DIR = fileURLToPath(
  new URL('../server/test/fixtures/hardware/', import.meta.url),
);
export const SOURCE =
  'Derived from the device formats in rm 2.3.7 lib/hardwareEvents.js (conversion/rm-findings.md §4). Not captured from a real timer.';

const LF = 10;
const CR = 13;
/** JaCircuits sends this single byte when the timer is disconnected. */
const DISCONNECTED = 248;
/** Flag of a JaCircuits time frame: a finished time, digits reversed (000000 = reset finish). */
const TIME_FLAG = 128;
/** How long after a JaCircuits Chrono finish frame its time frame follows (an assumption). */
const DISPLAY_DELAY_MS = 5;

/** Derived files start with this, so they can't be mistaken for (or overwrite) real captures. */
export const DERIVED_PREFIX = 'derived-';

/** Clock digits per device: JaCircuits counts ms on 6 digits, TLink on 9. */
export const CLOCK_DIGITS = { 'jacircuits-chrono': 6, 'jacircuits-normal': 6, 'tlink-direct': 9 };

/** @param {string} s */
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/**
 * The device clock reading at `t`, zero padded.
 * @param {Scenario} scenario
 * @param {number} t
 */
export function clockStamp(scenario, t) {
  const digits = CLOCK_DIGITS[scenario.device];
  return String((scenario.clockStart + t) % 10 ** digits).padStart(digits, '0');
}

/**
 * A JaCircuits frame: flag byte, six ASCII digits, CR LF (9 bytes).
 * @param {number} flag
 * @param {string} digits
 */
export function jaFrame(flag, digits) {
  if (!/^\d{6}$/.test(digits)) throw new Error(`JaCircuits frames carry 6 digits, got "${digits}"`);
  return [flag, ...ascii(digits), CR, LF];
}

/**
 * A JaCircuits time frame (Normal mode result, Chrono display time): ms on 6 digits, reversed.
 * @param {number} ms
 */
export function jaTimeFrame(ms) {
  if (!Number.isInteger(ms) || ms < 0 || ms > 999999) throw new Error(`time out of range: ${ms}`);
  return jaFrame(TIME_FLAG, [...String(ms).padStart(6, '0')].reverse().join(''));
}

/**
 * A TLink frame: 10 ASCII characters (flag + 9), then CR.
 * @param {string} text
 */
export function tlinkFrame(text) {
  if (text.length !== 10) throw new Error(`TLink frames carry 10 characters, got "${text}"`);
  return [...ascii(text), CR];
}

const JA_CHRONO_FLAGS = { start: 'A', finish: 'B', resetStart: 'S' };
const JA_SPLIT_FLAGS = { 1: 'C', 2: 'D' };

/**
 * The byte chunks one step sends, each with its time.
 * @param {Scenario} scenario
 * @param {Step} step
 * @returns {{ t: number, bytes: number[] }[]}
 */
export function stepChunks(scenario, step) {
  const { device } = scenario;
  const stamp = step.stamp ?? clockStamp(scenario, step.t);
  /** @type {{ t: number, bytes: number[] }[]} */
  const out = [];
  const send = (/** @type {number[]} */ bytes, t = step.t) => out.push({ t, bytes });

  if (step.bytes) send(step.bytes);
  else if (step.send === 'disconnect' && device !== 'tlink-direct') send([DISCONNECTED]);
  else if (step.send === 'resetFinish' && device !== 'tlink-direct') send(jaTimeFrame(0));
  else if (device === 'jacircuits-chrono') {
    if (step.send === 'split') {
      send(jaFrame(JA_SPLIT_FLAGS[step.index].charCodeAt(0), stamp));
    } else if (step.send in JA_CHRONO_FLAGS) {
      send(jaFrame(JA_CHRONO_FLAGS[step.send].charCodeAt(0), stamp));
      if (step.send === 'finish' && step.displayMs !== undefined) {
        send(jaTimeFrame(step.displayMs), step.t + DISPLAY_DELAY_MS);
      }
    } else throw new Error(`${scenario.name}: Chrono can't send ${step.send}`);
  } else if (device === 'jacircuits-normal') {
    if (step.send !== 'time') throw new Error(`${scenario.name}: Normal can't send ${step.send}`);
    send(jaTimeFrame(step.ms));
  } else if (step.send === 'start' || step.send === 'finish') {
    send(tlinkFrame(`${step.send === 'start' ? 'A' : 'B'}${stamp}`));
  } else if (step.send === 'error') {
    send(tlinkFrame(`${step.sensor}E${step.code}0000000`));
  } else if (step.send === 'battery' || step.send === 'integrity') {
    send(tlinkFrame(`Z${step.send === 'battery' ? 'B' : 'W'}${step.levels}`));
  } else throw new Error(`${scenario.name}: TLink can't send ${step.send}`);

  if (!step.cut) return out;
  // A serial read can end anywhere: split the step's first chunk at the given offsets.
  const [first, ...rest] = out;
  const edges = [0, ...step.cut, first.bytes.length];
  const pieces = edges
    .slice(1)
    .map((end, i) => ({ t: first.t, bytes: first.bytes.slice(edges[i], end) }));
  return [...pieces, ...rest];
}

/**
 * The `.axtcap` text for a scenario: a header line, then one line per chunk.
 * @param {Scenario} scenario
 */
export function captureText(scenario) {
  const header = {
    device: scenario.device,
    baud: 9600,
    splits: scenario.splits,
    capturedAt: null,
    derived: true,
    source: SOURCE,
    scenario: scenario.name,
    notes: scenario.notes,
  };
  const chunks = scenario.steps
    .flatMap((step) => stepChunks(scenario, step))
    .sort((a, b) => a.t - b.t);
  const lines = chunks.map(({ t, bytes }) =>
    JSON.stringify({ t, b: Buffer.from(bytes).toString('base64') }),
  );
  return `${[JSON.stringify(header), ...lines].join('\n')}\n`;
}

/**
 * The `.truth.json` text for a scenario, one event per line.
 * @param {Scenario} scenario
 */
export function truthText(scenario) {
  const events = scenario.truth.map((event) => `    ${JSON.stringify(event)}`).join(',\n');
  return [
    '{',
    `  "device": ${JSON.stringify(scenario.device)},`,
    `  "splits": ${scenario.splits},`,
    '  "derived": true,',
    `  "source": ${JSON.stringify(SOURCE)},`,
    `  "notes": ${JSON.stringify(scenario.notes)},`,
    '  "events": [',
    events,
    '  ]',
    '}',
    '',
  ].join('\n');
}

/**
 * Every file to write, keyed by its path under the fixture folder.
 * @param {Scenario[]} [scenarios]
 * @returns {Map<string, string>}
 */
export function renderAll(scenarios = SCENARIOS) {
  const files = new Map();
  for (const scenario of scenarios) {
    const base = `${scenario.device}/${DERIVED_PREFIX}${scenario.name}`;
    if (files.has(`${base}.axtcap`)) throw new Error(`duplicate scenario ${base}`);
    files.set(`${base}.axtcap`, captureText(scenario));
    files.set(`${base}.truth.json`, truthText(scenario));
  }
  return files;
}

/** Derived files already in the fixture folder. Real captures (no prefix) are left alone. */
export function derivedFilesOnDisk(dir = FIXTURE_DIR) {
  return Object.keys(CLOCK_DIGITS).flatMap((device) => {
    try {
      return readdirSync(path.join(dir, device))
        .filter((name) => name.startsWith(DERIVED_PREFIX))
        .map((name) => `${device}/${name}`);
    } catch {
      return [];
    }
  });
}

/** Rewrites the derived fixtures, removing stale ones. */
export function main(dir = FIXTURE_DIR) {
  const files = renderAll();
  for (const old of derivedFilesOnDisk(dir)) {
    if (!files.has(old)) rmSync(path.join(dir, old));
  }
  for (const [name, text] of files) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  if (import.meta.main) console.log(`wrote ${files.size} files to ${dir}`);
}

if (import.meta.main) main();
