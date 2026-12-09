// SPDX-License-Identifier: AGPL-3.0-only

// Device messages: what one frame means, before the timer (P5.3) pairs starts with finishes.
// Stamps stay strings of digits, because the clock width decides where elapsed time wraps.

/**
 * @typedef {{ kind: 'start', stamp: string }
 *   | { kind: 'finish', stamp: string }
 *   | { kind: 'split', index: 1 | 2, stamp: string }
 *   | { kind: 'time', ms: number }
 *   | { kind: 'resetStart' }
 *   | { kind: 'resetFinish' }
 *   | { kind: 'disconnected' }
 *   | { kind: 'error', sensor: string, code: number }
 *   | { kind: 'invalidStart', stamp: string }
 *   | { kind: 'battery', levels: Record<string, number> }
 *   | { kind: 'integrity' }
 *   | { kind: 'malformed', bytes: number[] }
 *   | { kind: 'unknown', bytes: number[] }} DeviceMessage
 * `time`: a finished time the device worked out itself (JaCircuits Normal's result; Chrono's
 * display time, which the timer ignores). `invalidStart`: a TLink start that is all zeros, which
 * rm took as a power cycle. `malformed`: wrong length or characters. `unknown`: a well-formed
 * frame with a flag no device format lists.
 */

export {};
