// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** @param {string} label @param {number} max */
const count = (label, max) =>
  v.pipe(
    v.number(`Enter ${label}`),
    v.integer('Use a whole number'),
    v.minValue(0, 'Can’t be negative'),
    v.maxValue(max, `Use at most ${max}`),
  );

const YearSchema = v.pipe(
  v.number('Enter the year'),
  v.integer('Enter the year'),
  v.minValue(1990, 'Enter a year from 1990 on'),
  v.maxValue(2100, 'Enter a year up to 2100'),
);

const SettingsEntries = {
  // Integer milliseconds (AGENTS.md rule 3), up to 10 s like the club default.
  conePenaltyMs: v.optional(count('the penalty in milliseconds', 10_000)),
  totalEvents: v.optional(count('the number of events', 100)),
  classMaxEvents: v.optional(count('the number of events', 100)),
  paxMaxEvents: v.optional(count('the number of events', 100)),
  eventsToQualify: v.optional(count('the number of events', 100)),
  classPointsMethod: v.optional(
    v.picklist(['table', 'besttimediffpct'], 'Choose how class points are given'),
  ),
  timeCalcMethod: v.optional(
    v.picklist(['best', 'sum_best_per_session', 'sum_all'], 'Choose how times are combined'),
  ),
  minClassPoints: v.optional(count('the points', 10_000)),
  minPaxPoints: v.optional(count('the points', 10_000)),
  standingsTieRule: v.optional(
    v.picklist(['rm', 'finishes'], 'Choose how tied season totals are ranked'),
  ),
};

export const CreateSeasonSchema = v.pipe(
  v.object({
    year: YearSchema,
    copyFromSeasonId: v.optional(v.pipe(v.number(), v.integer())),
    preset: v.optional(v.pipe(v.string(), v.maxLength(50))),
  }),
  v.forward(
    v.check(
      (body) => body.copyFromSeasonId === undefined || body.preset === undefined,
      'Start from a preset or copy a season, not both',
    ),
    ['preset'],
  ),
);

export const UpdateSeasonSchema = v.pipe(
  v.object({ year: v.optional(YearSchema), ...SettingsEntries }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);

const text = (/** @type {number} */ max) =>
  v.optional(
    v.pipe(v.string('Must be text'), v.trim(), v.maxLength(max, `Use at most ${max} characters`)),
    '',
  );
const flag = (/** @type {boolean} */ fallback) =>
  v.optional(v.boolean('Must be true or false'), fallback);

export const ClassSchema = v.object({
  name: v.pipe(v.string('Enter the class name'), v.trim(), v.minLength(1, 'Enter the class name')),
  paxClass: text(20),
  paxIndexE4: v.pipe(
    v.number('Enter the PAX index'),
    v.integer('Use ten-thousandths (0.857 → 8570)'),
  ),
  category: text(50),
  description: text(200),
  isLadies: flag(false),
  isStock: flag(false),
  isFun: flag(false),
  includeInPoints: flag(true),
});

export const ReplaceClassesSchema = v.object({
  classes: v.pipe(
    v.array(ClassSchema, 'Send a list of classes'),
    v.maxLength(500, 'Use at most 500 classes'),
  ),
});

const PointsList = v.pipe(
  v.array(count('the points', 100_000), 'Send a list of points'),
  v.maxLength(200, 'Use at most 200 positions'),
);

export const PointsTablesSchema = v.object({ class: PointsList, pax: PointsList });
