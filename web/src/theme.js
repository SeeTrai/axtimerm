// SPDX-License-Identifier: AGPL-3.0-only
import { ref } from 'vue';
import { asChoice } from './themes.js';

export { asChoice, THEME_OPTIONS, THEMES } from './themes.js';

// Theme choice, kept on this device only: a phone in the sun and a laptop in the timing trailer
// want different ones. 'system' follows the OS light/dark setting (tokens.css).

export const THEME_KEY = 'axt-theme';

/** @typedef {import('./themes.js').ThemeChoice} ThemeChoice */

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
  // Match the phone's browser bar to the page.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const surface = getComputedStyle(root).getPropertyValue('--color-surface').trim();
    if (surface) meta.setAttribute('content', surface);
  }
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
