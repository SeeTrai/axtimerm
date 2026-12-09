// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { ROLES } from '../../auth/permissions.js';
import { PasswordSchema, UsernameSchema } from './auth.js';

/** Roles a club user can have. `owner` is only created by the setup wizard. */
export const CLUB_ROLES = /** @type {[string, ...string[]]} */ (
  Object.keys(ROLES).filter((role) => role !== 'owner')
);

const RoleSchema = v.picklist(CLUB_ROLES, 'Choose a role');

const DisplayNameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.maxLength(100, 'Use at most 100 characters'),
);

const EmailSchema = v.union(
  [v.literal(''), v.pipe(v.string(), v.trim(), v.email('Enter a valid email'))],
  'Enter a valid email',
);

export const CreateUserSchema = v.object({
  username: UsernameSchema,
  role: RoleSchema,
  displayName: v.optional(DisplayNameSchema, ''),
  email: v.optional(EmailSchema, ''),
  // Leave out to get a generated temporary password back.
  password: v.optional(PasswordSchema),
  // Only used with a password chosen by the admin; generated passwords must always be changed.
  mustChangePassword: v.optional(v.boolean('Must be true or false'), true),
});

export const UpdateUserSchema = v.pipe(
  v.object({
    role: v.optional(RoleSchema),
    displayName: v.optional(DisplayNameSchema),
    email: v.optional(EmailSchema),
    disabled: v.optional(v.boolean('Must be true or false')),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);

/** Routes that take no fields (reset password, delete): no body, or an empty JSON object. */
export const EmptyBodySchema = v.custom(
  (input) =>
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    Object.keys(input).length === 0,
  'Send an empty JSON object or no body',
);
