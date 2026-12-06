// SPDX-License-Identifier: GPL-3.0-only
import { ref } from 'vue';

// Light/dark choice, kept on this device only. 'system' follows the OS setting (tokens.css).

/** @typedef {'system' | 'light' | 'dark'} ThemeChoice */

export const THEME_KEY = 'axt-theme';
/** @type {readonly ThemeChoice[]} */
export const THEMES = Object.freeze(['system', 'light', 'dark']);

/** @param {unknown} value @returns {ThemeChoice} */
function asChoice(value) {
  return THEMES.includes(/** @type {ThemeChoice} */ (value))
    ? /** @type {ThemeChoice} */ (value)
    : 'system';
}

function readStored() {
  try {
    return asChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return 'system'; // storage can be blocked (private mode, kiosk browsers)
  }
}

/** The current choice, shared by every component that shows it. */
export const theme = ref(readStored());

/** @param {ThemeChoice} choice */
function apply(choice) {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = choice;
}

/** Apply the stored choice; call once before mounting so the page doesn't flash. */
export function initTheme() {
  apply(theme.value);
}

/** @param {ThemeChoice} choice */
export function setTheme(choice) {
  theme.value = asChoice(choice);
  apply(theme.value);
  try {
    if (theme.value === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme.value);
  } catch {
    // Not saved, but still applied for this visit.
  }
}

/** Move to the next choice: system → light → dark → system. */
export function cycleTheme() {
  setTheme(THEMES[(THEMES.indexOf(theme.value) + 1) % THEMES.length]);
}
