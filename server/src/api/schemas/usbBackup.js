// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

// Bodies for the USB live backup API (phase 12, P12.3).

export const ChooseDriveSchema = v.strictObject({
  drive: v.pipe(v.string('Choose a drive'), v.minLength(1, 'Choose a drive'), v.maxLength(400)),
  replace: v.optional(v.boolean('Choose yes or no'), false),
});

export const RestoreDriveSchema = v.strictObject({
  drive: v.pipe(v.string('Choose a drive'), v.minLength(1, 'Choose a drive'), v.maxLength(400)),
});
