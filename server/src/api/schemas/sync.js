// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';

/** What a person can do with an event's live sync (phase-10 P10.3). */
export const SyncActionSchema = v.strictObject({
  action: v.picklist(['publish', 'pause', 'resync'], 'Choose publish, pause or resync'),
});

/**
 * A club key as the live server hands it out: a long secret with no spaces. Null removes it.
 * Its exact form is the live server's business, so only the length and characters are checked.
 */
export const ClubKeySchema = v.strictObject({
  key: v.nullable(
    v.pipe(
      v.string('Paste the club key'),
      v.trim(),
      v.minLength(16, 'The club key is longer than that'),
      v.maxLength(200, 'The club key is shorter than that'),
      v.regex(/^[\x21-\x7e]+$/, 'The club key has no spaces or special characters'),
    ),
  ),
});

/**
 * A connect code made on live.axti.me (8 letters and digits, shown as `XXXX-XXXX`). Live forgives
 * case, spaces, dashes and look-alike letters, so RM only checks it looks like one.
 */
export const ConnectCodeSchema = v.strictObject({
  code: v.pipe(
    v.string('Type the connect code'),
    v.trim(),
    v.regex(
      /^[A-Za-z0-9][A-Za-z0-9 -]{6,18}[A-Za-z0-9]$/,
      'A connect code is 8 letters and digits',
    ),
  ),
});

/** "Don't ask again" for the club home's live banner. */
export const PromptSchema = v.strictObject({
  hidden: v.boolean('Say whether to hide the prompt'),
});
