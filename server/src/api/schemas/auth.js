// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

// Shared with the web app later, so the browser can show the same messages before sending.

export const PASSWORD_MIN_LENGTH = 10;

export const PasswordSchema = v.pipe(
  v.string('Enter a password'),
  v.minLength(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`),
  v.maxLength(200, 'Use at most 200 characters'),
);

export const UsernameSchema = v.pipe(
  v.string('Enter a username'),
  v.trim(),
  v.minLength(2, 'Use at least 2 characters'),
  v.maxLength(40, 'Use at most 40 characters'),
  v.regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, dots, dashes or underscores'),
);

export const ClubShortNameSchema = v.pipe(
  v.string('Enter a short name'),
  v.trim(),
  v.toLowerCase(),
  v.minLength(2, 'Use at least 2 characters'),
  v.maxLength(20, 'Use at most 20 characters'),
  v.regex(/^[a-z0-9-]+$/, 'Use lowercase letters, numbers and dashes'),
);

const OptionalText = (/** @type {number} */ max) =>
  v.optional(v.pipe(v.string(), v.trim(), v.maxLength(max, `Use at most ${max} characters`)), '');

export const SetupSchema = v.object({
  club: v.object({
    name: v.pipe(
      v.string('Enter the club name'),
      v.trim(),
      v.minLength(2, 'Enter the club name'),
      v.maxLength(100, 'Use at most 100 characters'),
    ),
    shortName: ClubShortNameSchema,
  }),
  admin: v.object({
    username: UsernameSchema,
    password: PasswordSchema,
    displayName: OptionalText(100),
    email: v.optional(
      v.union([v.literal(''), v.pipe(v.string(), v.trim(), v.email('Enter a valid email'))]),
      '',
    ),
  }),
});

export const LoginSchema = v.object({
  username: v.pipe(
    v.string('Enter your username'),
    v.trim(),
    v.minLength(1, 'Enter your username'),
  ),
  password: v.pipe(v.string('Enter your password'), v.minLength(1, 'Enter your password')),
  clubShort: v.optional(v.pipe(v.string(), v.trim(), v.toLowerCase())),
});

export const ChangePasswordSchema = v.object({
  currentPassword: v.pipe(
    v.string('Enter your current password'),
    v.minLength(1, 'Enter your current password'),
  ),
  newPassword: PasswordSchema,
});
