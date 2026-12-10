// SPDX-License-Identifier: AGPL-3.0-only

// Race America RA6X80 scoreboard output (phase 5, P5.6). After each finish from the timer, rm
// wrote the time to the same serial port the timer is on, where an AC4 or a TLink Direct passes
// it to the board (rm `lib/hardwareEvents.js` `sendTimeToDisplay` and
// `convertTimeToHexForRA6880Display`). This file builds the same bytes rm sent. It has not been
// checked on a real board yet (conversion/00-master-plan.md §8).

/** First byte of every message, as in a JaCircuits finish. */
export const START_BYTE = 0x80;
/**
 * The byte rm put in each empty place on the left of a time shorter than 6 digits. It is 30
 * (decimal), not the digit '0' (48): copied as rm sent it, because that is what the boards rm
 * drove received. If a board shows junk on the left of times under 100 s, this is the byte to try
 * as 48 instead.
 */
export const PAD_BYTE = 30;
export const DIGITS = 6;

/**
 * The bytes that show one time on an RA6X80: 0x80, the time's digits in milliseconds from the
 * last digit to the first, PAD_BYTE up to 6 places, then CR LF. 45.123 s → 0x80 "32154" 30 CR LF.
 * Like rm, a time of 1000 s or more sends all 7 digits.
 * @param {number} rawMs
 * @returns {Uint8Array}
 */
export function encodeTime(rawMs) {
  if (!Number.isInteger(rawMs) || rawMs < 0) throw new RangeError(`Not a time in ms: ${rawMs}`);
  // rm formatted seconds with three decimals and dropped the point: 0.5 s → "0500".
  const digits = `${Math.floor(rawMs / 1000)}${String(rawMs % 1000).padStart(3, '0')}`;
  const bytes = [START_BYTE];
  for (const digit of [...digits].reverse()) bytes.push(digit.charCodeAt(0));
  for (let i = digits.length; i < DIGITS; i++) bytes.push(PAD_BYTE);
  bytes.push(13, 10);
  return Uint8Array.from(bytes);
}
