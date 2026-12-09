// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { PIN_ROLES } from '../../domain/workers/stations.js';

const RoleSchema = v.picklist(PIN_ROLES, 'Choose a role');

/** Make (or remake) PINs for some roles. `expiresAt` defaults to the end of the event's day. */
export const CreatePinsSchema = v.object({
  roles: v.pipe(
    v.array(RoleSchema, 'Choose at least one role'),
    v.minLength(1, 'Choose at least one role'),
    v.maxLength(PIN_ROLES.length, 'Too many roles'),
  ),
  expiresAt: v.optional(v.pipe(v.number('Choose when the PINs stop working'), v.integer())),
});

export const WorkerLoginSchema = v.object({
  role: RoleSchema,
  pin: v.pipe(v.string('Enter the PIN'), v.trim(), v.regex(/^\d{6}$/, 'Enter the 6-digit PIN')),
});

export const CreateWorkerCheckinSchema = v.object({
  participantId: v.pipe(v.number('Choose a driver'), v.integer('Choose a driver')),
  station: v.pipe(v.string('Choose a station'), v.trim(), v.minLength(1, 'Choose a station')),
  session: v.pipe(v.number('Choose a session'), v.integer('Choose a session'), v.minValue(1)),
  runGroupId: v.optional(v.nullable(v.pipe(v.number(), v.integer('Choose a run group'))), null),
  checkedIn: v.optional(v.boolean('Must be true or false'), true),
});

export const UpdateWorkerCheckinSchema = v.object({
  checkedIn: v.boolean('Must be true or false'),
});
