// SPDX-License-Identifier: AGPL-3.0-only
// The event screens' conversions (web/src/eventForm.js) are plain functions, tested with Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blankRunGroup,
  changedFields,
  formatEventDate,
  fromEventForm,
  RUN_GROUP_COLORS,
  splitByDate,
  toEventForm,
} from '../../../web/src/eventForm.js';

test('a new event form starts from the defaults', () => {
  const form = toEventForm(null, {
    seasonId: 3,
    conePenaltyMs: 1500,
    uniqueNumberPerClass: true,
    date: '2026-05-03',
  });
  assert.equal(form.seasonId, '3');
  assert.equal(form.conePenaltySeconds, '1.5');
  assert.equal(form.uniqueNumberPerClass, true);
  assert.equal(form.sessions, '1');
  assert.equal(form.coneCounterMode, 'advanced');
});

test('fromEventForm converts and checks the numbers', () => {
  const form = toEventForm(null, { seasonId: 3, date: '2026-05-03' });
  form.name = ' Round 1 ';
  form.conePenaltySeconds = '2,5';
  form.sessions = '3';
  const { body, errors } = fromEventForm(form);
  assert.deepEqual(errors, {});
  assert.equal(body.name, 'Round 1');
  assert.equal(body.conePenaltyMs, 2500);
  assert.equal(body.sessions, 3);
  assert.equal(body.seasonId, 3);

  Object.assign(form, {
    name: '',
    date: '',
    seasonId: '',
    sessions: '0',
    conePenaltySeconds: 'two',
    maxRunsPerDriver: '1.5',
    numberOfSplits: '9',
    eventNumber: '',
  });
  assert.deepEqual(Object.keys(fromEventForm(form).errors).sort(), [
    'conePenaltyMs',
    'date',
    'eventNumber',
    'maxRunsPerDriver',
    'name',
    'numberOfSplits',
    'seasonId',
    'sessions',
  ]);
});

test('changedFields keeps only what differs', () => {
  const event = /** @type {any} */ ({ name: 'A', sessions: 1, locationName: '' });
  assert.deepEqual(changedFields(event, { name: 'A', sessions: 2, locationName: '' }), {
    sessions: 2,
  });
});

test('new run groups take the next unused color', () => {
  const rows = [{ name: 'Red', color: RUN_GROUP_COLORS[0], label: '1' }];
  assert.deepEqual(blankRunGroup(rows), {
    name: 'Group 2',
    color: RUN_GROUP_COLORS[1],
    label: '2',
  });
  const full = RUN_GROUP_COLORS.map((color) => ({ name: 'x', color, label: '' }));
  assert.equal(blankRunGroup(full).color, RUN_GROUP_COLORS[0]);
});

test('club home lists upcoming events soonest first, then past ones latest first', () => {
  const events = [
    { name: 'Past 1', date: '2026-04-01' },
    { name: 'Today', date: '2026-06-01' },
    { name: 'Later', date: '2026-08-01' },
    { name: 'Past 2', date: '2026-05-01' },
  ];
  const { upcoming, past } = splitByDate(events, '2026-06-01');
  assert.deepEqual(
    upcoming.map((e) => e.name),
    ['Today', 'Later'],
  );
  assert.deepEqual(
    past.map((e) => e.name),
    ['Past 2', 'Past 1'],
  );
  assert.match(formatEventDate('2026-05-03', 'en-US'), /May 3, 2026/);
});
