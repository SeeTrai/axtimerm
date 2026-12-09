// SPDX-License-Identifier: AGPL-3.0-only

/**
 * What a client does with a message's `seq` (conventions §6): apply it when it is the next one,
 * ignore it when it is old (a snapshot already covered it), and resync when one was missed.
 * @param {number | null} last The last seq applied, or null before the snapshot.
 * @param {number} incoming
 * @returns {'apply' | 'ignore' | 'resync'}
 */
export function seqAction(last, incoming) {
  if (last === null) return 'ignore';
  if (incoming === last + 1) return 'apply';
  return incoming <= last ? 'ignore' : 'resync';
}
