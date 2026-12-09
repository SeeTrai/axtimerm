// SPDX-License-Identifier: AGPL-3.0-only

// RA TLink connected directly to its Z receiver: ten ASCII characters and CR (rm-findings §4).
//   A + 9 digits   start         B + 9 digits   finish
//   ZB + 8 digits  battery level per sensor A–G and Z (0–9)
//   ZW + 8 chars   RF integrity (not used)
//   <sensor> E <code> 0000000   error report from a sensor (codes 1–5)

/** @typedef {import('./messages.js').DeviceMessage} DeviceMessage */

export const BATTERY_SENSORS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Z'];

/**
 * @param {number[]} bytes one frame, CR included
 * @returns {DeviceMessage}
 */
export function parseTlink(bytes) {
  if (bytes.length !== 11 || bytes[10] !== 13) return { kind: 'malformed', bytes };
  const text = String.fromCharCode(...bytes.slice(0, 10));
  const flag = text[0];
  const rest = text.slice(1);

  // Any sensor can report an error. rm only checked starts, so an error from the finish sensor
  // became a finish with a nonsense time (rm-findings §2).
  const error = /^([A-GZ])E(\d)\d{7}$/.exec(text);
  if (error) return { kind: 'error', sensor: error[1], code: Number(error[2]) };

  if (flag === 'A' || flag === 'B') {
    if (!/^\d{9}$/.test(rest)) return { kind: 'malformed', bytes };
    // An all-zero start is what rm saw after the timer was power cycled.
    if (flag === 'A' && Number(rest) === 0) return { kind: 'invalidStart', stamp: rest };
    return { kind: flag === 'A' ? 'start' : 'finish', stamp: rest };
  }
  if (flag === 'Z' && rest[0] === 'B') {
    if (!/^\d{8}$/.test(rest.slice(1))) return { kind: 'malformed', bytes };
    /** @type {Record<string, number>} */
    const levels = {};
    BATTERY_SENSORS.forEach((sensor, i) => {
      levels[sensor] = Number(rest[i + 1]);
    });
    return { kind: 'battery', levels };
  }
  if (flag === 'Z' && rest[0] === 'W') return { kind: 'integrity' };
  return { kind: 'unknown', bytes };
}
