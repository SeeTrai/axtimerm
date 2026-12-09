// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCapture } from '../../src/hardware/capture.js';
import { DEVICES, emptyFramer } from '../../src/hardware/framing.js';
import { decodeChunk } from '../../src/hardware/parsers/index.js';
import { applyMessage, createTimer, elapsedMs, RESET_DEPTH } from '../../src/hardware/timer.js';

const DIR = fileURLToPath(new URL('../fixtures/hardware/', import.meta.url));

/** Run messages through a fresh timer and collect the events. */
function run(options, messages) {
  let state = createTimer(options);
  const events = [];
  for (const message of messages) {
    const result = applyMessage(state, message);
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

/** Keep only the fields a truth file states, so extras like stamps and messages don't count. */
function project(event, truth) {
  if (event.type !== truth?.type) return event;
  return Object.fromEntries(Object.keys(truth).map((key) => [key, event[key]]));
}

for (const device of DEVICES) {
  for (const name of readdirSync(path.join(DIR, device)).filter((n) => n.endsWith('.axtcap'))) {
    test(`${device}/${name} gives the timing events in its truth file`, () => {
      const capture = parseCapture(readFileSync(path.join(DIR, device, name), 'utf8'));
      const truth = JSON.parse(
        readFileSync(path.join(DIR, device, name.replace(/\.axtcap$/, '.truth.json')), 'utf8'),
      );
      let framer = emptyFramer();
      const messages = [];
      for (const chunk of capture.chunks) {
        const result = decodeChunk(device, framer, chunk.bytes);
        framer = result.state;
        messages.push(...result.messages);
      }
      const { events } = run({ device, splitCount: capture.header.splits }, messages);
      assert.deepEqual(
        events.map((event, i) => project(event, truth.events[i])),
        truth.events,
      );
    });
  }
}

test('elapsed time wraps at the clock width', () => {
  assert.equal(elapsedMs('100000', '145123'), 45123);
  assert.equal(elapsedMs('980000', '025678'), 45678);
  assert.equal(elapsedMs('999990000', '000035000'), 45000);
  // A start stamp with leading zeros still wraps at 10^9 (rm used 10^6 here).
  assert.equal(elapsedMs('000990000', '000000500'), 1e9 - 990000 + 500);
});

test('reset finish puts the newest finished car back at the front, with its splits', () => {
  const chrono = { device: 'jacircuits-chrono', splitCount: 1 };
  const { state, events } = run(chrono, [
    { kind: 'start', stamp: '000000' },
    { kind: 'split', index: 1, stamp: '020000' },
    { kind: 'start', stamp: '030000' },
    { kind: 'finish', stamp: '045000' },
    { kind: 'resetFinish' },
  ]);
  assert.deepEqual(state.starts, ['000000', '030000']);
  assert.deepEqual(state.splits, [[20000]]);
  assert.deepEqual(events.at(-1), { type: 'resetFinish' });
  // Car 2's split pairs with car 2 even though car 1 came back.
  const after = applyMessage(state, { kind: 'split', index: 1, stamp: '055000' });
  assert.deepEqual(after.events, [{ type: 'split', index: 1, ms: 25000 }]);
});

test('a false finish undone before the split leaves the split to come for that car', () => {
  const { state, events } = run({ device: 'jacircuits-chrono', splitCount: 1 }, [
    { kind: 'start', stamp: '000000' },
    { kind: 'finish', stamp: '005000' },
    { kind: 'resetFinish' },
    { kind: 'split', index: 1, stamp: '020000' },
    { kind: 'finish', stamp: '045000' },
  ]);
  assert.deepEqual(state.splits, [[]]);
  assert.deepEqual(events.slice(-2), [
    { type: 'split', index: 1, ms: 20000 },
    { type: 'finish', rawMs: 45000, splits: [20000], start: '000000', stamp: '045000' },
  ]);
});

test('a split missed while a car behind already passed it comes back as a placeholder', () => {
  const messages = [
    { kind: 'start', stamp: '000000' },
    { kind: 'start', stamp: '010000' },
    { kind: 'finish', stamp: '015000' },
    // Car 2 is now first on course, so this split is car 2's.
    { kind: 'split', index: 1, stamp: '030000' },
    { kind: 'resetFinish' },
  ];
  const { state } = run({ device: 'jacircuits-chrono', splitCount: 1 }, messages);
  assert.deepEqual(state.splits, [[null, 20000]]);
  const { events } = run({ device: 'jacircuits-chrono', splitCount: 1 }, [
    ...messages,
    { kind: 'finish', stamp: '045000' },
    { kind: 'finish', stamp: '055000' },
  ]);
  assert.deepEqual(
    events.filter((e) => e.type === 'finish').map((e) => e.type === 'finish' && e.splits),
    [[null], [null], [20000]],
  );
});

test('reset start takes the splits of the cancelled car with it', () => {
  const { state, events } = run({ device: 'jacircuits-chrono', splitCount: 1 }, [
    { kind: 'start', stamp: '000000' },
    { kind: 'split', index: 1, stamp: '020000' },
    { kind: 'resetStart' },
    { kind: 'start', stamp: '030000' },
    { kind: 'split', index: 1, stamp: '050000' },
    { kind: 'finish', stamp: '075000' },
  ]);
  assert.deepEqual(state.splits, [[]]);
  assert.deepEqual(events.slice(-2), [
    { type: 'split', index: 1, ms: 20000 },
    { type: 'finish', rawMs: 45000, splits: [20000], start: '030000', stamp: '075000' },
  ]);
});

test('reset finish with nothing finished, and reset start with nobody on course, still report', () => {
  const { state, events } = run({ device: 'jacircuits-chrono' }, [
    { kind: 'resetFinish' },
    { kind: 'resetStart' },
  ]);
  assert.deepEqual(events, [{ type: 'resetFinish' }, { type: 'resetStart' }]);
  assert.deepEqual(state.starts, []);
});

test(`reset finish reaches back ${RESET_DEPTH} cars at most`, () => {
  const messages = [];
  for (let i = 0; i < RESET_DEPTH + 2; i++) {
    messages.push({ kind: 'start', stamp: String(i * 1000).padStart(6, '0') });
    messages.push({ kind: 'finish', stamp: String(i * 1000 + 500).padStart(6, '0') });
  }
  for (let i = 0; i < RESET_DEPTH + 2; i++) messages.push({ kind: 'resetFinish' });
  const { state } = run({ device: 'jacircuits-chrono' }, messages);
  assert.equal(state.starts.length, RESET_DEPTH);
});

test('clear forgets the cars on course but keeps battery levels', () => {
  const levels = { A: 9, B: 9, C: 9, D: 9, E: 0, F: 0, G: 0, Z: 9 };
  const { state, events } = run({ device: 'tlink-direct' }, [
    { kind: 'battery', levels },
    { kind: 'start', stamp: '000001000' },
    { kind: 'clear' },
    { kind: 'start', stamp: '000001000' },
  ]);
  assert.deepEqual(state.starts, []);
  assert.deepEqual(state.battery, levels);
  assert.deepEqual(
    events.map((e) => (e.type === 'warning' ? e.code : e.type)),
    ['battery', 'start', 'cleared', 'duplicate_start'],
  );
});

test('JaCircuits does not drop repeated start stamps (only TLink resends starts)', () => {
  const { events } = run({ device: 'jacircuits-chrono' }, [
    { kind: 'start', stamp: '000001' },
    { kind: 'start', stamp: '000001' },
  ]);
  assert.deepEqual(
    events.map((e) => e.type),
    ['start', 'start'],
  );
});

test('warnings carry a message for the Hardware page, errors name the sensor and code', () => {
  const { events } = run({ device: 'tlink-direct' }, [{ kind: 'error', sensor: 'A', code: 4 }]);
  assert.equal(events[0].type, 'warning');
  assert.match(events[0].message, /Sensor A error E4: More than 10 s/);
  const split = run({ device: 'jacircuits-chrono' }, [
    { kind: 'split', index: 1, stamp: '000001' },
  ]);
  assert.match(split.events[0].message, /Number of Splits/);
});

test('applyMessage does not change the state it is given', () => {
  let state = createTimer({ device: 'jacircuits-chrono', splitCount: 1 });
  /** @type {any[]} */
  const messages = [
    { kind: 'start', stamp: '000000' },
    { kind: 'split', index: 1, stamp: '000100' },
    { kind: 'finish', stamp: '000200' },
    { kind: 'resetFinish' },
    { kind: 'resetStart' },
    { kind: 'disconnected' },
  ];
  for (const message of messages) {
    const before = structuredClone(state);
    const next = applyMessage(state, message).state;
    assert.deepEqual(state, before, message.kind);
    state = next;
  }
});

test('remove start drops one car on course and the splits it reached; later finishes pair right', () => {
  const { state } = run({ device: 'jacircuits-chrono', splitCount: 1 }, [
    { kind: 'start', stamp: '000000' },
    { kind: 'start', stamp: '010000' },
    { kind: 'split', index: 1, stamp: '015000' }, // car 1
    { kind: 'start', stamp: '020000' },
    { kind: 'split', index: 1, stamp: '022000' }, // car 2, which then drives off
  ]);
  const removed = applyMessage(state, { kind: 'removeStart', index: 1 });
  assert.deepEqual(removed.events, []);
  assert.deepEqual(removed.state.starts, ['000000', '020000']);
  assert.deepEqual(removed.state.splits, [[15000]]);
  let s = removed.state;
  const events = [];
  for (const message of /** @type {const} */ ([
    { kind: 'split', index: 1, stamp: '029000' }, // car 3
    { kind: 'finish', stamp: '040000' },
    { kind: 'finish', stamp: '050000' },
  ])) {
    const result = applyMessage(s, message);
    s = result.state;
    events.push(...result.events);
  }
  assert.deepEqual(
    events.filter((e) => e.type === 'finish').map((e) => [e.rawMs, e.splits]),
    [
      [40000, [15000]],
      [30000, [9000]],
    ],
  );
  assert.equal(applyMessage(s, { kind: 'removeStart', index: 0 }).state, s, 'nobody left');
});

test('elapsed time at the wrap: exactly at the limit, one below and one above (P5.8)', () => {
  for (const digits of [6, 9]) {
    const cycle = 10 ** digits;
    const pad = (/** @type {number} */ n) => String(n).padStart(digits, '0');
    // The start one ms before the wrap; the finish at the wrap (00…0), one before and one after.
    const start = pad(cycle - 1);
    assert.equal(elapsedMs(start, pad(0)), 1);
    assert.equal(elapsedMs(start, pad(1)), 2);
    assert.equal(elapsedMs(pad(cycle - 2), start), 1);
    // A finish whose stamp equals the start's is one whole clock cycle later (1,000 s for
    // JaCircuits, 11.6 days for TLink), never a zero or negative time. A run longer than a
    // cycle can't be told apart from a short one by the stamps alone; at 1,000 s no autocross
    // run gets near it.
    assert.equal(elapsedMs(pad(123), pad(123)), cycle);
  }
});

test('TLink: a new start with the same stamp as the last start is taken as a resend (P5.8)', () => {
  // rm's rule: the TLink clock would have to come round to the same ms (11.6 days on 9 digits),
  // so on an event day the same stamp is always the device sending its last start again.
  const { events } = run({ device: 'tlink-direct' }, [
    { kind: 'start', stamp: '000001000' },
    { kind: 'finish', stamp: '000046000' },
    { kind: 'start', stamp: '000001000' },
  ]);
  assert.deepEqual(
    events.map((e) => (e.type === 'warning' ? e.code : e.type)),
    ['start', 'finish', 'duplicate_start'],
  );
});
