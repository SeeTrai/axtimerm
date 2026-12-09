// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** Sending a cloud backup (phase-10 P10.6): an optional label to know it by. */
export const CloudBackupSchema = v.strictObject({
  label: v.optional(
    v.pipe(v.string('Must be text'), v.trim(), v.maxLength(60, 'Use at most 60 characters')),
    '',
  ),
});
