// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/**
 * A club's MotorsportReg login (phase-11 P11.1). A null password keeps the one already saved.
 * MSR's organization ids look like `1AB0E497-C85F-333A-B2FF4F91B6919399`; only the characters
 * and length are checked, so a change on MSR's side doesn't lock clubs out.
 */
export const MsrLoginSchema = v.strictObject({
  username: v.pipe(
    v.string('Enter the MotorsportReg username'),
    v.trim(),
    v.minLength(1, 'Enter the MotorsportReg username'),
    v.maxLength(200, 'That username is too long'),
  ),
  password: v.nullable(
    v.pipe(
      v.string('Enter the MotorsportReg password'),
      v.minLength(1, 'Enter the MotorsportReg password'),
      v.maxLength(200, 'That password is too long'),
    ),
  ),
  organizationId: v.pipe(
    v.string('Enter the organization id'),
    v.trim(),
    v.regex(
      /^[A-Za-z0-9-]{8,64}$/,
      'The organization id is letters, digits and dashes, like 1AB0E497-C85F-333A-B2FF4F91B6919399',
    ),
  ),
});

/** Which MotorsportReg event to bring entries in from (P11.2). */
export const MsrEntriesSchema = v.strictObject({
  msrEventId: v.pipe(
    v.string('Choose a MotorsportReg event'),
    v.trim(),
    v.regex(/^[A-Za-z0-9-]{1,64}$/, 'Choose a MotorsportReg event'),
  ),
});
