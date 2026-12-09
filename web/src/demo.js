// SPDX-License-Identifier: AGPL-3.0-only

/** Speeds the demo timer offers (the server's DEMO_TIMER_SPEEDS). */
export const DEMO_SPEEDS = Object.freeze([1, 2, 5]);

/**
 * Today on this device as YYYY-MM-DD, so the demo's "today" is the person's today.
 * @param {Date} [now]
 */
export function deviceToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * The demo timer's state in words.
 * @param {{ running: boolean, speed: number, note: string }} timer
 */
export function timerText(timer) {
  if (timer.running) {
    return timer.speed === 1
      ? 'Running: a car starts every 12 seconds.'
      : `Running at ${timer.speed}× speed.`;
  }
  return timer.note || 'Stopped.';
}
