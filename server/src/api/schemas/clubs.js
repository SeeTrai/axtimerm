// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { MAX_STATIONS } from '../../domain/workers/stations.js';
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

// Worker stations (phase-03 P3.7). Tidied by normalizeStations after parsing; an empty list means
// "use the standard list".
const StationsSchema = v.pipe(
  v.array(
    v.pipe(v.string('Must be text'), v.maxLength(40, 'Use at most 40 characters per station')),
    'Must be a list of stations',
  ),
  v.maxLength(MAX_STATIONS, `Use at most ${MAX_STATIONS} stations`),
);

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
    workerStations: v.optional(StationsSchema),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);
