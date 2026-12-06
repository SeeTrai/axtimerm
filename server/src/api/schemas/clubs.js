// SPDX-License-Identifier: GPL-3.0-only
import * as v from 'valibot';
import { ClubShortNameSchema } from './auth.js';

const ClubNameSchema = v.pipe(
  v.string('Enter the club name'),
  v.trim(),
  v.minLength(2, 'Enter the club name'),
  v.maxLength(100, 'Use at most 100 characters'),
);

// Integer milliseconds (AGENTS.md rule 3). Up to 10 s covers every penalty clubs use.
const ConePenaltySchema = v.pipe(
  v.number('Enter the penalty in milliseconds'),
  v.integer('Use whole milliseconds'),
  v.minValue(0, 'Can’t be negative'),
  v.maxValue(10_000, 'Use at most 10 seconds'),
);

const Flag = v.boolean('Must be true or false');

export const CreateClubSchema = v.object({
  name: ClubNameSchema,
  shortName: ClubShortNameSchema,
  defaultConePenaltyMs: v.optional(ConePenaltySchema, 2000),
  uniqueNumberPerClass: v.optional(Flag, false),
});

export const UpdateClubSchema = v.pipe(
  v.object({
    name: v.optional(ClubNameSchema),
    shortName: v.optional(ClubShortNameSchema),
    defaultConePenaltyMs: v.optional(ConePenaltySchema),
    uniqueNumberPerClass: v.optional(Flag),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);
