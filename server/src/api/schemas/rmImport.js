// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** Applying an RM 2 import after its preview (P9.4). */
export const ApplyRmImportSchema = v.strictObject({
  token: v.pipe(v.string('Upload the backup again'), v.uuid('Upload the backup again')),
  clubs: v.pipe(
    v.array(
      v.strictObject({
        rmId: v.pipe(v.string(), v.regex(/^[0-9a-f]{1,64}$/i, 'Not a club in this backup')),
        target: v.union(
          [v.literal('new'), v.pipe(v.number(), v.integer(), v.minValue(1))],
          'Choose a new club or one of yours',
        ),
      }),
    ),
    v.minLength(1, 'Choose at least one club to import'),
  ),
  conePenalty: v.picklist(['scored', 'setting'], 'Choose which cone penalty to use'),
});
