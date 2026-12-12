// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** @param {number} min @param {number} max @param {string} message */
const int = (min, max, message) =>
  v.pipe(v.number(message), v.integer(message), v.minValue(min, message), v.maxValue(max, message));

/** @param {number} max */
const text = (max) =>
  v.pipe(v.string('Must be text'), v.trim(), v.maxLength(max, `Use at most ${max} characters`));

const NameSchema = v.pipe(
  v.string('Enter a name'),
  v.trim(),
  v.minLength(1, 'Enter a name'),
  v.maxLength(100, 'Use at most 100 characters'),
);

export const RunGroupSchema = v.object({
  id: v.optional(v.pipe(v.number(), v.integer())),
  name: v.pipe(
    v.string('Enter a name'),
    v.trim(),
    v.minLength(1, 'Enter a name'),
    v.maxLength(30, 'Use at most 30 characters'),
  ),
  color: v.pipe(v.string('Choose a color'), v.regex(/^#[0-9a-fA-F]{6}$/, 'Choose a color')),
  label: v.optional(text(10), ''),
});

export const RunGroupsSchema = v.pipe(
  v.array(RunGroupSchema, 'List the run groups'),
  v.minLength(1, 'Keep at least one run group'),
  v.maxLength(20, 'Use at most 20 run groups'),
  v.check(
    (groups) => new Set(groups.map((g) => g.name.toLowerCase())).size === groups.length,
    'Each run group needs its own name',
  ),
  // Two entries with one id would update the same row twice and lose one of them.
  v.check((groups) => {
    const ids = groups.map((g) => g.id).filter((id) => id !== undefined);
    return new Set(ids).size === ids.length;
  }, 'Each run group can appear only once'),
);

const Settings = {
  name: NameSchema,
  date: v.pipe(v.string('Enter a date'), v.isoDate('Use the format YYYY-MM-DD')),
  eventNumber: int(0, 99, 'Enter a number from 0 to 99'),
  countsForPoints: v.boolean('Must be true or false'),
  locationName: text(100),
  sessions: int(1, 10, 'Enter 1 to 10 sessions'),
  // Integer milliseconds (AGENTS.md rule 3), up to 10 s like the club and season.
  conePenaltyMs: int(0, 10_000, 'Enter a penalty from 0 to 10 seconds'),
  maxRunsPerDriver: int(0, 99, 'Enter 0 (no limit) to 99'),
  numberOfSplits: int(0, 5, 'Enter 0 to 5 splits'),
  coneCounterMode: v.picklist(['basic', 'advanced'], 'Choose basic or advanced'),
  uniqueNumberPerClass: v.boolean('Must be true or false'),
  courseDesigner: text(100),
};

export const CreateEventSchema = v.object({
  seasonId: v.pipe(v.number('Choose a season'), v.integer('Choose a season')),
  name: Settings.name,
  date: Settings.date,
  eventNumber: v.optional(Settings.eventNumber),
  countsForPoints: v.optional(Settings.countsForPoints),
  locationName: v.optional(Settings.locationName),
  sessions: v.optional(Settings.sessions),
  conePenaltyMs: v.optional(Settings.conePenaltyMs),
  maxRunsPerDriver: v.optional(Settings.maxRunsPerDriver),
  numberOfSplits: v.optional(Settings.numberOfSplits),
  coneCounterMode: v.optional(Settings.coneCounterMode),
  uniqueNumberPerClass: v.optional(Settings.uniqueNumberPerClass),
  courseDesigner: v.optional(Settings.courseDesigner),
  runGroups: v.optional(RunGroupsSchema),
});

export const UpdateEventSchema = v.pipe(
  v.object({
    seasonId: v.optional(v.pipe(v.number('Choose a season'), v.integer('Choose a season'))),
    name: v.optional(Settings.name),
    date: v.optional(Settings.date),
    eventNumber: v.optional(Settings.eventNumber),
    countsForPoints: v.optional(Settings.countsForPoints),
    locationName: v.optional(Settings.locationName),
    sessions: v.optional(Settings.sessions),
    conePenaltyMs: v.optional(Settings.conePenaltyMs),
    maxRunsPerDriver: v.optional(Settings.maxRunsPerDriver),
    numberOfSplits: v.optional(Settings.numberOfSplits),
    coneCounterMode: v.optional(Settings.coneCounterMode),
    uniqueNumberPerClass: v.optional(Settings.uniqueNumberPerClass),
    courseDesigner: v.optional(Settings.courseDesigner),
    resultsSettled: v.optional(v.boolean('Must be true or false')),
  }),
  v.check((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change'),
);

export const ReplaceRunGroupsSchema = v.object({ runGroups: RunGroupsSchema });

export const GoLiveSchema = v.object({
  replace: v.optional(v.boolean('Must be true or false'), false),
});

export const SessionSchema = v.object({
  session: int(1, 10, 'Choose a session'),
  runGroupId: v.optional(v.nullable(v.pipe(v.number(), v.integer())), null),
});

export const ListEventsQuerySchema = v.object({
  seasonId: v.optional(v.pipe(v.string(), v.toNumber('Choose a season'), v.integer())),
});

export const ClassRunGroupsSchema = v.object({
  items: v.pipe(
    v.array(
      v.object({
        className: v.pipe(
          v.string('Choose a class'),
          v.trim(),
          v.minLength(1, 'Choose a class'),
          v.maxLength(20, 'Use at most 20 characters'),
        ),
        runGroupId: v.pipe(v.number('Choose a run group'), v.integer('Choose a run group')),
      }),
      'List the classes',
    ),
    v.maxLength(300, 'Use at most 300 classes'),
    v.check(
      (items) => new Set(items.map((i) => i.className.toLowerCase())).size === items.length,
      'Each class can only have one run group',
    ),
  ),
});
