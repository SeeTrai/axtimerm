// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { membersRepo } from '../../../src/db/repos/members.js';
import { aClub, aMember } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

test('create and update keep cars, contact details and flags', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const members = membersRepo(db);
  const created = members.create({
    clubId: club.id,
    firstName: 'Avery',
    lastName: 'Sample',
    isMember: true,
    membershipExpiresOn: '2027-03-31',
    contact: {
      addresses: [
        {
          label: 'Home',
          street: '1 Test Lane',
          city: 'Exampleville',
          region: 'EX',
          postalCode: '00000',
          country: '',
        },
      ],
      phones: [{ label: 'Mobile', number: '555-0100' }],
      notes: '',
    },
    cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red', description: '' }],
  });
  assert.equal(created.isMember, true);
  assert.equal(created.contact.phones[0].number, '555-0100');
  assert.equal(created.cars.length, 1);
  assert.equal(created.email, '');

  const updated = members.update(created.id, { dedicatedNumber: '42', cars: [] });
  assert.equal(updated?.dedicatedNumber, '42');
  assert.equal(updated?.cars.length, 0);
  assert.equal(updated?.contact.addresses[0].city, 'Exampleville', 'contact left alone');
  assert.equal(members.update(9999, { region: 'x' }), null);
  assert.equal(members.remove(created.id), true);
  assert.equal(members.getById(created.id), null);
});

test('search matches every word against names, numbers and member numbers', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const other = aClub(db);
  aMember(db, club.id, { firstName: 'Jo', lastName: 'Smith', dedicatedNumber: '7' });
  aMember(db, club.id, { firstName: 'Joan', lastName: 'Baker', clubMemberNo: 'M100' });
  aMember(db, club.id, { firstName: 'Sam', lastName: 'Jones' });
  aMember(db, club.id, { firstName: 'Pat', lastName: '50%Off' });
  aMember(db, other.id, { firstName: 'Jo', lastName: 'Smith' });
  const members = membersRepo(db);
  const names = (/** @type {string} */ q, options = {}) =>
    members.search(club.id, { q, ...options }).items.map((m) => `${m.firstName} ${m.lastName}`);

  assert.deepEqual(names('jo'), ['Joan Baker', 'Sam Jones', 'Jo Smith']);
  assert.deepEqual(names('jo smi'), ['Jo Smith']);
  assert.deepEqual(names('7'), ['Jo Smith']);
  assert.deepEqual(names('m100'), [], 'member numbers match exactly, case included');
  assert.deepEqual(names('M100'), ['Joan Baker']);
  assert.deepEqual(names('50%'), ['Pat 50%Off']);
  assert.deepEqual(names('5_'), [], 'LIKE wildcards are plain text');
  assert.deepEqual(names('jo smi jo smi jo nonexistent'), [], 'every word counts, even past five');
  assert.deepEqual(names('jo smi jo smi jo smi'), ['Jo Smith']);
  assert.equal(members.search(club.id).total, 4);
  const page = members.search(club.id, { limit: 2, offset: 2 });
  assert.equal(page.total, 4);
  assert.equal(page.items.length, 2);
});

test('numberInUse honours unique-per-class and skips the member being edited', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const members = membersRepo(db);
  const a = aMember(db, club.id, { dedicatedNumber: '42', dedicatedClass: 'SS' });
  aMember(db, club.id, { dedicatedNumber: '7', dedicatedClass: 'STR' });

  assert.equal(members.numberInUse(club.id, '42').length, 1);
  assert.equal(members.numberInUse(club.id, ' 42 ', { className: 'STR' }).length, 1);
  assert.equal(
    members.numberInUse(club.id, '42', { className: 'STR', uniquePerClass: true }).length,
    0,
  );
  assert.equal(
    members.numberInUse(club.id, '42', { className: 'ss', uniquePerClass: true }).length,
    1,
  );
  assert.equal(members.numberInUse(club.id, '42', { exceptId: a.id }).length, 0);
  assert.equal(members.numberInUse(club.id, '99').length, 0);
});
