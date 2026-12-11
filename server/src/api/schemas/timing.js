// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

// Bodies for the timing API (phase-04b P4B.3). Times are whole milliseconds (AGENTS.md §2.3);
// the domain operations check the rules (who is queued, which run is next) and refuse with 409.

/** Ten minutes: nothing on an autocross course takes longer, so a bigger number is a typo. */
const MAX_MS = 10 * 60 * 1000;

const Ms = v.pipe(
  v.number('Enter a time'),
  v.integer('Use whole milliseconds'),
  v.minValue(0, 'A time can’t be negative'),
  v.maxValue(MAX_MS, 'That time is too long'),
);
const Id = v.pipe(v.number('Choose one'), v.integer('Choose one'), v.minValue(1, 'Choose one'));
const Penalty = v.picklist(
  ['', 'dnf', 'off', 'rerun'],
  'Choose no penalty, DNF, off course or rerun',
);
const Cones = v.pipe(
  v.number('Enter the cones'),
  v.integer('Enter whole cones'),
  v.minValue(0, 'Cones can’t be negative'),
  v.maxValue(99, 'That is a lot of cones'),
);
const Stamp = v.optional(v.pipe(v.string(), v.maxLength(20)));

/**
 * Queue a car: by entry, by car number, or as an unknown car. `afterRunId` 0 puts it at the
 * front, an id after that queued car, nothing at the end.
 */
export const QueueAddSchema = v.union(
  [
    v.object({ participantId: Id, afterRunId: v.optional(v.pipe(v.number(), v.integer())) }),
    v.object({
      carNumber: v.pipe(
        v.string('Enter a car number'),
        v.trim(),
        v.minLength(1, 'Enter a car number'),
        v.maxLength(10),
      ),
      afterRunId: v.optional(v.pipe(v.number(), v.integer())),
    }),
    v.object({ unknown: v.literal(true), afterRunId: v.optional(v.pipe(v.number(), v.integer())) }),
  ],
  'Give an entry, a car number or unknown: true',
);

/** The new order, and the order the screen saw (`fromRunIds`), so a stale move is a 409. */
export const QueueOrderSchema = v.object({
  runIds: v.pipe(v.array(Id, 'List the queued runs'), v.maxLength(500)),
  fromRunIds: v.pipe(v.array(Id, 'List the queue as you saw it'), v.maxLength(500)),
});

/** Commands that take no options: anything sent is a mistake. */
export const NoBodySchema = v.strictObject({}, 'This takes no options');

export const FinishSchema = v.object({
  rawMs: v.optional(Ms),
  splits: v.optional(v.pipe(v.array(Ms), v.maxLength(10))),
  stamp: Stamp,
});

export const StartSchema = v.object({ stamp: Stamp });

export const EditRunSchema = v.pipe(
  v.object({ rawMs: v.optional(Ms), cones: v.optional(Cones), penalty: v.optional(Penalty) }),
  v.check(
    (b) => b.rawMs !== undefined || b.cones !== undefined || b.penalty !== undefined,
    'Change the time, cones or penalty',
  ),
);

export const ConesSchema = v.union(
  [
    v.object({
      station: v.pipe(v.number('Choose a station'), v.integer(), v.minValue(0), v.maxValue(99)),
      cones: Cones,
      penalty: v.optional(Penalty),
    }),
    v.object({ delta: v.picklist([1, -1], 'Add or take off one cone') }),
    // Only the penalty (DNF, off course), leaving every station's cones as they are.
    v.strictObject({ penalty: Penalty }),
  ],
  'Give a station and cones, a delta of 1 or -1, or a penalty',
);

export const SwapDriverSchema = v.object({ participantId: Id });

export const MoveUpSchema = v.object({ rawMs: Ms });

export const RunsQuerySchema = v.object({
  status: v.optional(v.picklist(['Q', 'F'])),
  limit: v.optional(
    v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(1000)),
    '200',
  ),
  offset: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(0)), '0'),
});

export const KeepTimesQuerySchema = v.object({ keepTimes: v.optional(v.picklist(['0', '1'])) });
