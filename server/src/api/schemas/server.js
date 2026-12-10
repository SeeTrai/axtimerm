// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

// Bodies for the Server settings API (update check).

export const UpdateCheckSchema = v.strictObject({
  includePrereleases: v.optional(v.boolean('Choose yes or no'), false),
});

export const UpdateDownloadSchema = v.strictObject({
  version: v.pipe(
    v.string('Choose a version'),
    v.regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Choose a version that the check found'),
    v.maxLength(60),
  ),
});
