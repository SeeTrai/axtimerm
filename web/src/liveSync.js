// SPDX-License-Identifier: AGPL-3.0-only

// Words for the live sync status on the event home page (phase-10 P10.3).

/** @param {number} n @param {string} one @param {string} many */
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * The status line: what is happening and, where it helps, what to do.
 * @param {import('./api/sync.js').EventSync} sync
 * @param {number} now Epoch ms.
 */
export function syncStatusText(sync, now) {
  switch (sync.status) {
    case 'off':
      return 'Not on live.axti.me. Publish it so people away from the event can follow the results.';
    case 'paused':
      return 'Paused: changes are not being sent.';
    case 'no_key':
      return 'Waiting for the club key: a club admin enters it in the club settings.';
    case 'up_to_date':
      return sync.lastSentAt === null
        ? 'Up to date.'
        : `Up to date, last sent ${agoText(now - sync.lastSentAt)}.`;
    case 'waiting':
      return sync.needsFull && sync.pending === 0
        ? 'Sending the whole event…'
        : `${count(sync.pending, 'change', 'changes')} waiting to send…`;
    case 'offline':
      return `Offline: ${count(sync.pending, 'change', 'changes')} waiting. They go out by themselves when the internet is back.`;
    default:
      return sync.error ?? 'The live server refused the changes.';
  }
}

/** @param {number} ms */
export function agoText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}
