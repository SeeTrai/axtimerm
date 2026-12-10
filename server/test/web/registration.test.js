// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seqAction } from '../../../web/src/realtime/seq.js';
import {
  byCarNumber,
  entryCarText,
  filterEntries,
  fromCheckinForm,
  fromEntryForm,
  removeEntry,
  searchEntries,
  sortEntries,
  toEntryForm,
  upsertEntry,
} from '../../../web/src/registration.js';

/** @param {Partial<import('../../../web/src/api/participants.js').Participant>} fields */
const entry = (fields) =>
  /** @type {import('../../../web/src/api/participants.js').Participant} */ ({
    id: 1,
    firstName: 'Ada',
    lastName: 'Tester',
    carNumber: '1',
    className: 'SS',
    runGroupId: null,
    paid: false,
    checkedIn: false,
    carYear: null,
    carMake: '',
    carModel: '',
    carColor: '',
    isRookie: false,
    workerRole: '',
    notes: '',
    ...fields,
  });

test('seqAction applies the next message, ignores old ones and resyncs on a gap', () => {
  for (const [last, incoming, expected] of /** @type {const} */ ([
    [null, 5, 'ignore'],
    [4, 5, 'apply'],
    [5, 5, 'ignore'],
    [5, 3, 'ignore'],
    [5, 7, 'resync'],
  ])) {
    assert.equal(seqAction(last, incoming), expected, `${last} → ${incoming}`);
  }
});

test('entries sort like the server: number, then text, then name', () => {
  const list = ['100', '9', '23A', '23', 'X'].map((carNumber, i) => entry({ id: i, carNumber }));
  assert.deepEqual(
    [...list].sort(byCarNumber).map((p) => p.carNumber),
    ['X', '9', '23', '23A', '100'],
  );
});

test('upsertEntry and removeEntry return new sorted lists', () => {
  const items = [entry({ id: 1, carNumber: '5' })];
  const added = upsertEntry(items, entry({ id: 2, carNumber: '3' }));
  assert.deepEqual(
    added.map((p) => p.id),
    [2, 1],
  );
  assert.equal(items.length, 1, 'input unchanged');
  const changed = upsertEntry(added, entry({ id: 2, carNumber: '9' }));
  assert.deepEqual(
    changed.map((p) => p.id),
    [1, 2],
  );
  assert.deepEqual(
    removeEntry(changed, 1).map((p) => p.id),
    [2],
  );
});

test('filterEntries by text, paid, checked in, teched and run group', () => {
  const items = [
    entry({ id: 1, firstName: 'Ada', carNumber: '12', paid: true, runGroupId: 7 }),
    entry({
      id: 2,
      firstName: 'Bo',
      carNumber: '3',
      className: 'STR',
      checkedIn: true,
      teched: true,
    }),
  ];
  /** @type {import('../../../web/src/registration.js').RegFilter} */
  const none = { text: '', show: 'all', runGroupId: '' };
  const ids = (/** @type {Partial<typeof none>} */ f) =>
    filterEntries(items, { ...none, ...f }).map((p) => p.id);
  assert.deepEqual(ids({}), [1, 2]);
  assert.deepEqual(ids({ text: 'ada 12' }), [1]);
  assert.deepEqual(ids({ text: 'str' }), [2]);
  assert.deepEqual(ids({ show: 'unpaid' }), [2]);
  assert.deepEqual(ids({ show: 'paid' }), [1]);
  assert.deepEqual(ids({ show: 'todo' }), [1]);
  assert.deepEqual(ids({ show: 'checkedIn' }), [2]);
  assert.deepEqual(ids({ show: 'notTeched' }), [1]);
  assert.deepEqual(ids({ show: 'teched' }), [2]);
  assert.deepEqual(ids({ runGroupId: '7' }), [1]);
  assert.deepEqual(ids({ runGroupId: 'none' }), [2]);
  assert.deepEqual(ids({ show: 'paid', runGroupId: 'none' }), []);
});

test('sortEntries by car number, name, run group and class', () => {
  const items = [
    entry({
      id: 1,
      firstName: 'Ada',
      lastName: 'Zane',
      carNumber: '102',
      className: 'SS',
      runGroupId: 9,
    }),
    entry({
      id: 2,
      firstName: 'Bo',
      lastName: 'adams',
      carNumber: '12',
      className: 'STR',
      runGroupId: null,
    }),
    entry({
      id: 3,
      firstName: 'Al',
      lastName: 'Adams',
      carNumber: '7',
      className: 'AS',
      runGroupId: 8,
    }),
    entry({
      id: 4,
      firstName: 'Cy',
      lastName: 'Moe',
      carNumber: '9',
      className: 'SS',
      runGroupId: 8,
    }),
  ];
  const groups = [{ id: 9 }, { id: 8 }];
  const ids = (/** @type {import('../../../web/src/registration.js').RegSort} */ by) =>
    sortEntries(items, by, groups).map((p) => p.id);
  assert.deepEqual(ids('car'), [3, 4, 2, 1], '7, 9, 12, 102: numbers, not text');
  assert.deepEqual(ids('name'), [3, 2, 4, 1], 'last then first name, case ignored');
  assert.deepEqual(ids('runGroup'), [1, 3, 4, 2], "the event's group order, no group last");
  assert.deepEqual(ids('class'), [3, 4, 1, 2], 'ties by car number');
  assert.deepEqual(
    items.map((p) => p.id),
    [1, 2, 3, 4],
    'the list given is left alone',
  );
});

test('entryCarText', () => {
  assert.equal(
    entryCarText(entry({ carYear: 2019, carMake: 'Mazda', carModel: 'MX-5', carColor: 'Red' })),
    '2019 Mazda MX-5 (Red)',
  );
  assert.equal(entryCarText(entry({})), '');
});

test('the entry form fills in from a member and checks its fields', () => {
  const member = /** @type {any} */ ({
    firstName: 'Cy',
    lastName: 'Tester',
    dedicatedNumber: '77',
    dedicatedClass: '',
    lastClass: 'STR',
    cars: [{ year: 2019, make: 'Mazda', model: 'MX-5', color: '' }],
  });
  const form = toEntryForm({ member });
  assert.equal(form.carNumber, '77');
  assert.equal(form.className, 'STR');
  assert.equal(form.carYear, '2019');
  assert.equal(form.createMember, false);
  const { body, errors } = fromEntryForm(form, { isNew: true, memberId: 4 });
  assert.deepEqual(errors, {});
  assert.equal(body.memberId, 4);
  assert.equal(body.carYear, 2019);
  assert.equal('runGroupId' in body, false, 'new entries get the class’s run group');

  const blank = toEntryForm();
  assert.equal(blank.createMember, true);
  const bad = fromEntryForm({ ...blank, carYear: '19' }, { isNew: true });
  assert.deepEqual(Object.keys(bad.errors).sort(), [
    'carNumber',
    'carYear',
    'className',
    'firstName',
    'lastName',
  ]);
  assert.equal(bad.body.createMember, true);

  const edit = fromEntryForm(toEntryForm({ entry: entry({ runGroupId: null }) }), {
    isNew: false,
  });
  assert.equal(edit.body.runGroupId, null);
  assert.equal('memberId' in edit.body, false);
});

test('searchEntries puts an exact car number first, then numbers that start with it, then names', () => {
  const items = [
    entry({ id: 1, carNumber: '12', firstName: 'Ada', lastName: 'Lovelace' }),
    entry({ id: 2, carNumber: '1', firstName: 'Bo', lastName: 'Smith' }),
    entry({ id: 3, carNumber: '7', firstName: 'Cy', lastName: 'One1' }),
    entry({ id: 4, carNumber: '30', firstName: 'Di', lastName: 'Jones' }),
  ];
  assert.deepEqual(
    searchEntries(items, ' 1 ').map((p) => p.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    searchEntries(items, 'JON').map((p) => p.id),
    [4],
  );
  assert.deepEqual(
    searchEntries(items, '').map((p) => p.carNumber),
    ['1', '7', '12', '30'],
  );
});

test('fromCheckinForm sends only what the check-in desk may change', () => {
  const form = toEntryForm({
    entry: entry({ carNumber: '5', className: 'SS', notes: 'x', paid: true, firstName: '' }),
  });
  form.carNumber = '55';
  form.carMake = 'Mazda';
  const { body, errors } = fromCheckinForm(form);
  assert.deepEqual(errors, {});
  assert.equal(body.carNumber, '55');
  assert.equal(body.carMake, 'Mazda');
  for (const key of ['firstName', 'lastName', 'notes', 'paid', 'isRookie', 'memberId']) {
    assert.ok(!(key in body), `${key} not sent`);
  }
  form.carNumber = '';
  assert.ok(fromCheckinForm(form).errors.carNumber);
});
