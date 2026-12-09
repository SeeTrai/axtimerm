// SPDX-License-Identifier: AGPL-3.0-only

// The theme list, kept free of browser APIs so tests can import it.

/** @typedef {'system' | 'light' | 'dark' | 'sun' | 'contrast'} ThemeChoice */

/** Every theme, in menu order, with what the menu shows. */
export const THEME_OPTIONS = Object.freeze(
  /** @type {const} */ ([
    { id: 'system', label: 'Match device', hint: 'Light or dark, like this device' },
    { id: 'light', label: 'Light', hint: '' },
    { id: 'dark', label: 'Dark', hint: '' },
    { id: 'sun', label: 'Sunlight', hint: 'High contrast for screens outdoors' },
    { id: 'contrast', label: 'High contrast dark', hint: 'White on black' },
  ]),
);

/** @type {readonly ThemeChoice[]} */
export const THEMES = Object.freeze(THEME_OPTIONS.map((t) => t.id));

/** @param {unknown} value @returns {ThemeChoice} */
export function asChoice(value) {
  return THEMES.includes(/** @type {ThemeChoice} */ (value))
    ? /** @type {ThemeChoice} */ (value)
    : 'system';
}
