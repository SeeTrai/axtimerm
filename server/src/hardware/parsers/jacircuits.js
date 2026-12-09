// SPDX-License-Identifier: AGPL-3.0-only

// Shared by both JaCircuits interfaces: a frame is a flag byte, six ASCII digits, CR, LF.

/** @typedef {import('./messages.js').DeviceMessage} DeviceMessage */

export const TIME_FLAG = 128;

/**
 * The flag and the six digits of a well-formed frame, or a `malformed` message.
 * @param {number[]} bytes the frame, LF included
 * @returns {{ flag: number, digits: string } | DeviceMessage}
 */
export function readJaFrame(bytes) {
  if (bytes.length !== 9 || bytes[7] !== 13) return { kind: 'malformed', bytes };
  const digits = String.fromCharCode(...bytes.slice(1, 7));
  // rm parsed whatever arrived; a stamp with other characters gave nonsense times (rm-findings §2).
  if (!/^\d{6}$/.test(digits)) return { kind: 'malformed', bytes };
  return { flag: bytes[0], digits };
}

/**
 * A time frame (flag 128): the ms come with their digits reversed; all zeros is the timer's
 * reset finish button.
 * @param {string} digits
 * @returns {DeviceMessage}
 */
export function timeMessage(digits) {
  const ms = Number([...digits].reverse().join(''));
  return ms === 0 ? { kind: 'resetFinish' } : { kind: 'time', ms };
}
