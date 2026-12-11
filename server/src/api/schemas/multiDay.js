// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

const NameSchema = v.pipe(
  v.string('Enter a name'),
  v.trim(),
  v.minLength(1, 'Enter a name'),
  v.maxLength(100, 'Use at most 100 characters'),
);
const DateSchema = v.pipe(v.string('Enter a date'), v.isoDate('Use the format YYYY-MM-DD'));
const PointsFromSchema = v.picklist(
  ['combined', 'each_day'],
  'Choose the combined result or each day',
);
const MissingDaySchema = v.picklist(['unranked', 'after'], 'Choose unranked or placed after');

/** Add next day: a copy of this day's setup, as the next day. */
export const NextDaySchema = v.object({
  name: v.optional(NameSchema),
  date: v.optional(DateSchema),
  /** The multi-day event's name, when this makes a new one (defaults to this event's name). */
  multiDayName: v.optional(NameSchema),
  /** Copy this day's entries into the new day, linked (P14.2); paid and tech carry with them. */
  carryEntries: v.optional(v.boolean('Must be true or false'), false),
  keepPaid: v.optional(v.boolean('Must be true or false'), true),
  keepTech: v.optional(v.boolean('Must be true or false'), true),
});

/** Link this event as the next day after an earlier event. */
export const LinkDaySchema = v.object({
  previousEventId: v.pipe(v.number('Choose an event'), v.integer('Choose an event')),
  multiDayName: v.optional(NameSchema),
});

export const UpdateMultiDaySchema = v.pipe(
  v.object({
    name: v.optional(NameSchema),
    pointsFrom: v.optional(PointsFromSchema),
    missingDay: v.optional(MissingDaySchema),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);
