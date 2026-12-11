// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** @param {number} max */
const text = (max) =>
  v.pipe(v.string('Must be text'), v.trim(), v.maxLength(max, `Use at most ${max} characters`));

/** @param {string} message */
const required = (message) => v.pipe(v.string(message), v.trim(), v.minLength(1, message));

const NameSchema = v.pipe(required('Enter a name'), v.maxLength(60, 'Use at most 60 characters'));

// Car numbers are text: clubs use numbers like "007" and "12A".
const CarNumberSchema = v.pipe(
  required('Enter a car number'),
  v.maxLength(10, 'Use at most 10 characters'),
);

const ClassNameSchema = v.pipe(
  required('Choose a class'),
  v.maxLength(20, 'Use at most 20 characters'),
);

const CarYearSchema = v.nullable(
  v.pipe(
    v.number('Enter the year'),
    v.integer('Enter the year'),
    v.minValue(1900, 'Enter a year from 1900 on'),
    v.maxValue(2100, 'Enter a year before 2100'),
  ),
);

const RunGroupIdSchema = v.nullable(v.pipe(v.number(), v.integer('Choose a run group')));

/**
 * Register a driver: an existing member (`memberId`; anything else given overrides what the
 * member record says) or a new driver (names, number and class required). `createMember` also
 * adds a new driver to the club's members.
 */
export const CreateParticipantSchema = v.object({
  memberId: v.optional(v.pipe(v.number(), v.integer())),
  createMember: v.optional(v.boolean(), false),
  firstName: v.optional(NameSchema),
  lastName: v.optional(NameSchema),
  carNumber: v.optional(CarNumberSchema),
  className: v.optional(ClassNameSchema),
  carYear: v.optional(CarYearSchema),
  carMake: v.optional(text(40)),
  carModel: v.optional(text(40)),
  carColor: v.optional(text(30)),
  runGroupId: v.optional(RunGroupIdSchema),
  paid: v.optional(v.boolean(), false),
  isRookie: v.optional(v.boolean(), false),
  workerRole: v.optional(text(60), ''),
  notes: v.optional(text(500), ''),
});

/** Change an entry. Check-in and tech have their own routes (P3.6). */
export const UpdateParticipantSchema = v.object({
  firstName: v.optional(NameSchema),
  lastName: v.optional(NameSchema),
  carNumber: v.optional(CarNumberSchema),
  className: v.optional(ClassNameSchema),
  carYear: v.optional(CarYearSchema),
  carMake: v.optional(text(40)),
  carModel: v.optional(text(40)),
  carColor: v.optional(text(30)),
  runGroupId: v.optional(RunGroupIdSchema),
  paid: v.optional(v.boolean()),
  isRookie: v.optional(v.boolean()),
  workerRole: v.optional(text(60)),
  notes: v.optional(text(500)),
  /** The same driver's entry on the day before, on a later day of a multi-day event (phase-14). */
  previousDayParticipantId: v.optional(v.nullable(v.pipe(v.number(), v.integer()))),
});

/** Carry the day before's entries into this day (phase-14, P14.2). */
export const CarryOverSchema = v.object({
  keepPaid: v.optional(v.boolean('Must be true or false'), true),
  keepTech: v.optional(v.boolean('Must be true or false'), true),
});

export const CarNumberCheckQuerySchema = v.object({
  number: CarNumberSchema,
  className: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(20)), ''),
  excludeId: v.optional(v.pipe(v.string(), v.toNumber(), v.integer())),
  memberId: v.optional(v.pipe(v.string(), v.toNumber(), v.integer())),
});

/** Look up an entry by the code on its label (issue #157). Read by `parseEntryCode`. */
export const EntryCodeQuerySchema = v.object({
  code: v.pipe(
    v.string('Send the scanned code'),
    v.trim(),
    v.minLength(1, 'Send the scanned code'),
    v.maxLength(100),
  ),
});

/** Import entries from a registration export (P3.4). The file is sent as text in JSON. */
export const ImportParticipantsSchema = v.object({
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
  createMembers: v.optional(v.boolean(), true),
  updateMemberCars: v.optional(v.boolean(), true),
});

/** One-tap toggles from check-in and tech (P3.6). */
export const ToggleSchema = v.object({ value: v.boolean('Send true or false') });

/** Tech inspection: passed or not, with an optional note. */
export const TechSchema = v.object({
  value: v.boolean('Send true or false'),
  note: v.optional(text(200)),
});

/**
 * Fields the check-in desk may change (Chris, 2026-12-06: parity DC-03, DC-04). Names, paid,
 * notes and the rookie flag stay with registration.
 */
export const CHECKIN_FIELDS = /** @type {const} */ ([
  'carNumber',
  'className',
  'carYear',
  'carMake',
  'carModel',
  'carColor',
  'runGroupId',
  'workerRole',
]);
