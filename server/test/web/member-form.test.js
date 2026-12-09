// SPDX-License-Identifier: AGPL-3.0-only
// The member screens' conversions (web/src/memberForm.js) are plain functions, tested with Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addressText,
  blankAddress,
  blankCar,
  blankPhone,
  carText,
  fromMemberForm,
  localDate,
  membershipText,
  toMemberForm,
} from '../../../web/src/memberForm.js';

/** @type {import('../../../web/src/api/members.js').Member} */
const MEMBER = {
  id: 5,
  clubId: 1,
  firstName: 'Avery',
  lastName: 'Sample',
  clubMemberNo: 'M1',
  isMember: true,
  membershipExpiresOn: '2027-03-31',
  dedicatedNumber: '42',
  dedicatedClass: 'SS',
  lastClass: '',
  email: 'avery@example.test',
  region: '',
  msrId: '',
  contact: {
    addresses: [{ ...blankAddress(), street: '1 Test Lane', city: 'Exampleville' }],
    phones: [{ label: 'Mobile', number: '555-0100' }],
    notes: 'Note',
  },
  cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red', description: '' }],
  totalEvents: 0,
  totalRuns: 0,
  createdAt: 0,
  updatedAt: 0,
};

test('a member round-trips through the form', () => {
  const form = toMemberForm(MEMBER);
  assert.equal(form.cars[0].year, '2019');
  assert.equal(form.membershipExpiresOn, '2027-03-31');
  form.contact.phones[0].number = '555-0101';
  assert.equal(MEMBER.contact.phones[0].number, '555-0100', 'the form is a copy');
  const { body, errors } = fromMemberForm(form);
  assert.deepEqual(errors, {});
  assert.deepEqual(/** @type {any} */ (body).cars, [{ ...MEMBER.cars[0] }]);
  assert.equal(/** @type {any} */ (body).contact.phones[0].number, '555-0101');
});

test('a new member form is empty, and empty rows are dropped', () => {
  const form = toMemberForm();
  assert.equal(form.firstName, '');
  assert.equal(form.isMember, false);
  form.cars.push(blankCar(), { ...blankCar(), model: 'Coupe' });
  form.contact.phones.push(blankPhone());
  form.contact.addresses.push(blankAddress());
  form.dedicatedClass = ' str ';
  const { body } = /** @type {{ body: any }} */ (fromMemberForm(form));
  assert.deepEqual(body.cars, [{ ...blankCar(), model: 'Coupe', year: null }]);
  assert.deepEqual(body.contact.phones, []);
  assert.deepEqual(body.contact.addresses, []);
  assert.equal(body.membershipExpiresOn, null);
  assert.equal(body.dedicatedClass, 'STR');
});

test('car years are checked, with errors on the row the person sees', () => {
  const form = toMemberForm();
  form.cars.push(blankCar(), { ...blankCar(), year: '19' }, { ...blankCar(), year: '1850' });
  form.cars.push({ ...blankCar(), year: ' 2021 ' });
  const { body, errors } = /** @type {{ body: any, errors: Record<string, string> }} */ (
    fromMemberForm(form)
  );
  assert.deepEqual(Object.keys(errors), ['cars.1.year', 'cars.2.year']);
  assert.equal(body.cars.at(-1).year, 2021);
});

test('display helpers', () => {
  assert.equal(membershipText({ isMember: false, membershipExpiresOn: null }, '2026-12-06'), 'No');
  assert.equal(membershipText({ isMember: true, membershipExpiresOn: null }, '2026-12-06'), 'Yes');
  assert.equal(
    membershipText({ isMember: true, membershipExpiresOn: '2027-01-01' }, '2026-12-06'),
    'Yes, until 2027-01-01',
  );
  assert.equal(
    membershipText({ isMember: true, membershipExpiresOn: '2026-01-01' }, '2026-12-06'),
    'Expired 2026-01-01',
  );
  assert.equal(carText(MEMBER.cars[0]), '2019 Testmake Roadster (Red)');
  assert.equal(carText({ ...blankCar(), year: null, model: 'Kart' }), 'Kart');
  assert.equal(
    addressText({
      ...blankAddress(),
      street: '1 Test Lane',
      city: 'X',
      region: 'EX',
      postalCode: '00000',
    }),
    '1 Test Lane, X, EX 00000',
  );
  assert.equal(localDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('fromMemberForm maps API errors for kept rows back to the rows on screen', () => {
  const form = toMemberForm();
  form.contact.phones.push(blankPhone(), { label: 'Cell', number: '' });
  form.contact.addresses.push(blankAddress(), blankAddress(), { ...blankAddress(), city: 'X' });
  form.cars.push(blankCar(), { ...blankCar(), make: 'Testmake', year: 'soon' });
  const { body, errors, formFields } = fromMemberForm(form);
  assert.equal(/** @type {any} */ (body).contact.phones.length, 1);
  // Local checks already use the form's own row numbers.
  assert.deepEqual(errors, { 'cars.1.year': 'Enter a year from 1900 to 2100' });
  assert.deepEqual(
    formFields({
      'contact.phones.0.number': 'Enter the number',
      'contact.addresses.0.city': 'Too long',
      'cars.0.make': 'Too long',
      'cars.5.make': 'Unknown row',
      email: 'Enter a valid email address',
    }),
    {
      'contact.phones.1.number': 'Enter the number',
      'contact.addresses.2.city': 'Too long',
      'cars.1.make': 'Too long',
      'cars.5.make': 'Unknown row',
      email: 'Enter a valid email address',
    },
  );
});
