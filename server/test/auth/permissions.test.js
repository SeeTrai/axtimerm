// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { can, isRole, PERMISSIONS, permissionsForRole, ROLES } from '../../src/auth/permissions.js';

// The table from conversion/phase-01-auth-clubs.md, written out independently of PERMISSIONS so a
// typo in either shows up here. Columns: CA EA TK REG CQ CC TI WC.
const MATRIX = {
  'club.manage': '1 0 0 0 0 0 0 0',
  'members.manage': '1 1 0 1 0 0 0 0',
  'events.manage': '1 1 0 0 0 0 0 0',
  'registration.manage': '1 1 1 1 0 0 0 0',
  'checkin.drivers': '1 1 1 1 0 0 0 1',
  'checkin.workers': '1 1 1 1 0 0 0 1',
  'tech.inspect': '1 1 1 0 0 0 1 0',
  'queue.manage': '1 1 1 0 1 0 0 0',
  'timing.manage': '1 1 1 0 0 0 0 0',
  'cones.enter': '1 1 1 0 0 1 0 0',
  'results.publish': '1 1 1 0 0 0 0 0',
  'audit.view': '1 1 0 0 0 0 0 0',
  'clubs.create': '0 0 0 0 0 0 0 0',
  'backups.manage': '0 0 0 0 0 0 0 0',
  'server.manage': '1 0 0 0 0 0 0 0',
};
const COLUMNS = [
  'club_admin',
  'event_admin',
  'time_keeper',
  'registrar',
  'car_queuer',
  'cone_counter',
  'tech_inspector',
  'worker_checkin',
];

test('every role × permission matches the phase-01 table', () => {
  assert.deepEqual(Object.keys(MATRIX).sort(), Object.keys(PERMISSIONS).sort());
  for (const [permission, row] of Object.entries(MATRIX)) {
    const cells = row.split(' ');
    COLUMNS.forEach((role, i) => {
      const expected = cells[i] === '1';
      const principal = { role, clubId: 1, eventId: null };
      assert.equal(
        can(principal, /** @type {any} */ (permission), { clubId: 1 }),
        expected,
        `${role} ${permission}`,
      );
    });
  }
});

test('the owner has every permission in every club', () => {
  const owner = { role: 'owner', clubId: null };
  for (const permission of Object.keys(PERMISSIONS)) {
    assert.equal(can(owner, /** @type {any} */ (permission), { clubId: 99, eventId: 5 }), true);
  }
});

test('permissions only apply in the user’s own club', () => {
  const admin = { role: 'club_admin', clubId: 1 };
  assert.equal(can(admin, 'club.manage', { clubId: 1 }), true);
  assert.equal(can(admin, 'club.manage', { clubId: 2 }), false);
  assert.equal(can(admin, 'club.manage'), true, 'no club in scope: role check only');
});

test('event-scoped sessions only work for their event', () => {
  const worker = { role: 'cone_counter', clubId: 1, eventId: 10 };
  assert.equal(can(worker, 'cones.enter', { clubId: 1, eventId: 10 }), true);
  assert.equal(can(worker, 'cones.enter', { clubId: 1, eventId: 11 }), false);
  assert.equal(can(worker, 'cones.enter', { clubId: 1 }), false);
});

test('no principal or an unknown role has no permissions', () => {
  assert.equal(can(null, 'timing.manage'), false);
  assert.equal(can({ role: 'announcer', clubId: 1 }, 'timing.manage', { clubId: 1 }), false);
});

test('permissionsForRole and isRole', () => {
  assert.deepEqual(permissionsForRole('cone_counter'), ['cones.enter']);
  assert.equal(permissionsForRole('owner').length, Object.keys(PERMISSIONS).length);
  assert.equal(isRole('time_keeper'), true);
  assert.equal(isRole('Time Keeper'), false);
  assert.equal(ROLES.worker_checkin, 'Worker Check-in');
});

test('an explicit null club is the owner’s own resource', () => {
  const admin = { role: 'club_admin', clubId: 1 };
  assert.equal(can(admin, 'club.manage', { clubId: null }), false);
  assert.equal(can({ role: 'owner', clubId: null }, 'club.manage', { clubId: null }), true);
  assert.equal(can(admin, 'club.manage', {}), true, 'omitted club: role check only');
});
