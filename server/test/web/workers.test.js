// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pinLoginUrl,
  readPinHash,
  removeWorker,
  removeWorkersOf,
  signInWarning,
  signInWarnMs,
  stationBoard,
  upsertWorker,
} from '../../../web/src/workers.js';

/** @param {Partial<import('../../../web/src/api/workers.js').WorkerCheckin>} fields */
const worker = (fields) =>
  /** @type {import('../../../web/src/api/workers.js').WorkerCheckin} */ ({
    id: 1,
    eventId: 1,
    participantId: 1,
    name: 'Ada Tester',
    station: 'Starter',
    session: 1,
    runGroupId: null,
    checkedIn: true,
    at: 0,
    ...fields,
  });

test('upsertWorker, removeWorker and removeWorkersOf keep a new list in order', () => {
  const list = [worker({ id: 2 }), worker({ id: 5, participantId: 7 })];
  const added = upsertWorker(list, worker({ id: 3 }));
  assert.deepEqual(
    added.map((w) => w.id),
    [2, 3, 5],
  );
  assert.equal(list.length, 2, 'the old list is unchanged');
  const changed = upsertWorker(added, worker({ id: 3, checkedIn: false }));
  assert.equal(changed.find((w) => w.id === 3)?.checkedIn, false);
  assert.deepEqual(
    removeWorker(changed, 3).map((w) => w.id),
    [2, 5],
  );
  assert.deepEqual(
    removeWorkersOf(changed, 7).map((w) => w.id),
    [2, 3],
  );
});

test('stationBoard lists every station with its workers in one session', () => {
  const list = [
    worker({ id: 1, name: 'Zed Last', station: 'Starter' }),
    worker({ id: 2, name: 'Amy First', station: 'Starter' }),
    worker({ id: 3, name: 'Bo Other', station: 'Starter', session: 2 }),
    worker({ id: 4, name: 'Cy Gone', station: 'Old station' }),
  ];
  const board = stationBoard(['Gate Keeper', 'Starter'], list, 1);
  assert.deepEqual(
    board.map((row) => [row.station, row.workers.map((w) => w.name)]),
    [
      ['Gate Keeper', []],
      ['Starter', ['Amy First', 'Zed Last']],
      ['Old station', ['Cy Gone']],
    ],
  );
});

test('PIN card links keep the PIN after #, and use a network address instead of localhost', () => {
  const card = { clubShort: 'home', eventId: 4, role: 'time_keeper', pin: '012345' };
  assert.equal(
    pinLoginUrl({ ...card, origin: 'http://192.168.1.9:5181', lanUrls: ['http://10.0.0.2:5181'] }),
    'http://192.168.1.9:5181/c/home/events/4/login#role=time_keeper&pin=012345',
  );
  assert.equal(
    pinLoginUrl({ ...card, origin: 'http://localhost:5181', lanUrls: ['http://10.0.0.2:5181'] }),
    'http://10.0.0.2:5181/c/home/events/4/login#role=time_keeper&pin=012345',
  );
  assert.equal(
    pinLoginUrl({ ...card, origin: 'http://127.0.0.1:5181', lanUrls: [] }),
    'http://127.0.0.1:5181/c/home/events/4/login#role=time_keeper&pin=012345',
  );
  assert.deepEqual(readPinHash('#role=time_keeper&pin=012345'), {
    role: 'time_keeper',
    pin: '012345',
  });
  assert.deepEqual(readPinHash(''), { role: '', pin: '' });
});

const MIN = 60 * 1000;

test('role sign-ins warn 30 minutes ahead, the Time Keeper 60', () => {
  assert.equal(signInWarnMs('cone_counter'), 30 * MIN);
  assert.equal(signInWarnMs('time_keeper'), 60 * MIN);
  const end = 1_000_000_000;
  for (const [role, left, want] of /** @type {const} */ ([
    ['cone_counter', 31 * MIN, null],
    ['cone_counter', 30 * MIN, 30],
    ['cone_counter', 29 * MIN + 1, 30],
    ['cone_counter', 10_000, 1],
    ['cone_counter', 0, 1],
    ['time_keeper', 61 * MIN, null],
    ['time_keeper', 45 * MIN, 45],
  ])) {
    const got = signInWarning(end, role, end - left);
    assert.deepEqual(got, want === null ? null : { minutesLeft: want }, `${role} ${left}`);
  }
  assert.equal(signInWarning(null, 'time_keeper', end), null, 'user logins never warn');
});
