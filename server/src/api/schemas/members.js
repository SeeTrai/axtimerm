// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { MEMBER_LIMITS } from '../../domain/members/merge.js';

/** @param {number} max */
const text = (max) =>
  v.pipe(v.string('Must be text'), v.trim(), v.maxLength(max, `Use at most ${max} characters`));
const optionalText = (/** @type {number} */ max) => v.optional(text(max), '');

const NameSchema = v.pipe(
  v.string('Enter a name'),
  v.trim(),
  v.minLength(1, 'Enter a name'),
  v.maxLength(60, 'Use at most 60 characters'),
);

const EmailSchema = v.union(
  [
    v.literal(''),
    v.pipe(v.string(), v.trim(), v.email('Enter a valid email address'), v.maxLength(200)),
  ],
  'Enter a valid email address',
);

const DateSchema = v.nullable(
  v.pipe(v.string('Enter a date'), v.isoDate('Use the format YYYY-MM-DD')),
);

const AddressSchema = v.object({
  label: optionalText(30),
  street: optionalText(200),
  city: optionalText(100),
  region: optionalText(60),
  postalCode: optionalText(20),
  country: optionalText(60),
});

const PhoneSchema = v.object({
  label: optionalText(30),
  number: v.pipe(text(30), v.minLength(1, 'Enter the number')),
});

const ContactSchema = v.object({
  addresses: v.optional(
    v.pipe(
      v.array(AddressSchema),
      v.maxLength(MEMBER_LIMITS.addresses, `Use at most ${MEMBER_LIMITS.addresses} addresses`),
    ),
    [],
  ),
  phones: v.optional(
    v.pipe(
      v.array(PhoneSchema),
      v.maxLength(MEMBER_LIMITS.phones, `Use at most ${MEMBER_LIMITS.phones} phone numbers`),
    ),
    [],
  ),
  notes: optionalText(MEMBER_LIMITS.notesLength),
});

const CarSchema = v.object({
  year: v.optional(
    v.nullable(
      v.pipe(
        v.number('Enter the year'),
        v.integer('Enter the year'),
        v.minValue(1900, 'Enter a year from 1900 on'),
        v.maxValue(2100, 'Enter a year up to 2100'),
      ),
    ),
    null,
  ),
  make: optionalText(60),
  model: optionalText(60),
  color: optionalText(40),
  description: optionalText(200),
});

const Fields = {
  clubMemberNo: text(30),
  isMember: v.boolean('Must be true or false'),
  membershipExpiresOn: DateSchema,
  dedicatedNumber: text(10),
  dedicatedClass: text(20),
  lastClass: text(20),
  email: EmailSchema,
  region: text(60),
  msrId: text(60),
  contact: ContactSchema,
  cars: v.pipe(
    v.array(CarSchema),
    v.maxLength(MEMBER_LIMITS.cars, `Use at most ${MEMBER_LIMITS.cars} cars`),
  ),
};

export const CreateMemberSchema = v.object({
  firstName: NameSchema,
  lastName: NameSchema,
  ...Object.fromEntries(Object.entries(Fields).map(([key, schema]) => [key, v.optional(schema)])),
});

export const UpdateMemberSchema = v.pipe(
  v.object({
    firstName: v.optional(NameSchema),
    lastName: v.optional(NameSchema),
    ...Object.fromEntries(Object.entries(Fields).map(([key, schema]) => [key, v.optional(schema)])),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);

export const MergeMembersSchema = v.object({
  keepId: v.pipe(v.number('Choose the member to keep'), v.integer()),
  mergeIds: v.pipe(
    v.array(v.pipe(v.number(), v.integer()), 'Choose the members to merge'),
    v.minLength(1, 'Choose at least one member to merge'),
    v.maxLength(20, 'Merge at most 20 members at once'),
  ),
});

/** A whole file is sent as text; JSON bodies are capped at 1 MB, which is thousands of members. */
export const ImportMembersSchema = v.object({
  csv: v.pipe(
    v.string('Choose a file'),
    v.minLength(1, 'The file is empty'),
    v.maxLength(1_000_000, 'The file is too large'),
  ),
  mapping: v.optional(
    v.pipe(
      v.array(v.nullable(v.pipe(v.string(), v.maxLength(40)))),
      v.maxLength(200, 'The file has too many columns'),
    ),
  ),
});

export const ImportModeSchema = v.object({
  mode: v.optional(v.picklist(['preview', 'apply'], 'Mode must be preview or apply'), 'preview'),
});

/** `?q=&limit=` for the registration desk's member search (event-scoped, P3.7). */
export const MemberSearchQuerySchema = v.object({
  q: v.optional(v.pipe(v.string(), v.maxLength(100, 'Use at most 100 characters')), ''),
  limit: v.optional(
    v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(1), v.maxValue(50)),
    '8',
  ),
});
