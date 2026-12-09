// SPDX-License-Identifier: AGPL-3.0-only

// Text for the Backups page (phase-08 P8.5).

/** What people see for each kind of backup. */
export const KIND_LABELS = Object.freeze({
  manual: 'Made by hand',
  daily: 'Daily',
  'before-upgrade': 'Before an upgrade',
  'before-restore': 'Before a restore',
  'before-import': 'Before an RM 2 import',
});

/** The word to type before a restore replaces everything. */
export const CONFIRM_WORD = 'RESTORE';

/**
 * @param {number} bytes
 * @returns {string}
 */
export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * @param {string} typed
 * @returns {boolean}
 */
export function confirmed(typed) {
  return typed.trim().toUpperCase() === CONFIRM_WORD;
}
