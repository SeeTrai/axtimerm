// SPDX-License-Identifier: AGPL-3.0-only
// Time Keeper keyboard shortcuts (UI redesign, step 2). Chris (2026-12-08): the keys sit on one
// side of the keyboard, so the hand that isn't on the mouse does all of it, and every key can be
// changed. The choice is kept on this computer, like the theme: it belongs to whoever sits at
// the timing laptop, not to a login.

/** @typedef {'finish' | 'coneUp' | 'coneDown' | 'dnf' | 'rerun' | 'edit' | 'add'} ShortcutAction */
/** @typedef {Record<ShortcutAction, string>} ShortcutKeys */
/** @typedef {'left' | 'right' | 'custom'} ShortcutPreset */
/**
 * `enabled: false` turns every key off, for anyone who presses keys by accident or uses speech
 * input (WCAG 2.1.4).
 * @typedef {{ enabled: boolean, preset: ShortcutPreset, keys: ShortcutKeys }} ShortcutSettings
 */

export const SHORTCUTS_STORAGE_KEY = 'axtime.timeKeeper.shortcuts';

/** @type {readonly { id: ShortcutAction, label: string, short: string }[]} */
export const SHORTCUT_ACTIONS = Object.freeze([
  { id: 'finish', label: 'Finish the next car (type its time)', short: 'Finish next' },
  { id: 'coneUp', label: 'One cone more on the last run', short: 'Cone +1' },
  { id: 'coneDown', label: 'One cone less on the last run', short: 'Cone −1' },
  { id: 'dnf', label: 'DNF on the last run (again to undo)', short: 'DNF' },
  { id: 'rerun', label: 'Rerun on the last run (again to undo)', short: 'Rerun' },
  { id: 'edit', label: 'Edit the last run', short: 'Edit last run' },
  { id: 'add', label: 'Find a car to add to the queue', short: 'Add car' },
]);

/**
 * Left hand: for a mouse in the right hand. Right hand mirrors it for a mouse in the left hand.
 * @type {Readonly<Record<'left' | 'right', Readonly<ShortcutKeys>>>}
 */
export const SHORTCUT_PRESETS = Object.freeze({
  left: Object.freeze({
    finish: 'f',
    coneUp: 'c',
    coneDown: 'x',
    dnf: 'd',
    rerun: 'r',
    edit: 'e',
    add: 'a',
  }),
  right: Object.freeze({
    finish: 'j',
    coneUp: 'm',
    coneDown: 'n',
    dnf: 'k',
    rerun: 'u',
    edit: 'i',
    add: 'l',
  }),
});

/** @returns {ShortcutSettings} */
export const defaultShortcuts = () => ({
  enabled: true,
  preset: /** @type {ShortcutPreset} */ ('left'),
  keys: { ...SHORTCUT_PRESETS.left },
});

/**
 * A key that can be a shortcut: one printable character, not a space. Letters count without case,
 * so Shift and Caps Lock don't matter.
 * @param {string} key `KeyboardEvent.key`
 * @returns {string | null} The key as stored, or `null` if it can't be a shortcut.
 */
export function shortcutKey(key) {
  if (typeof key !== 'string' || [...key].length !== 1 || key.trim() === '') return null;
  return key.toLowerCase();
}

/**
 * Settings read back from storage. Anything unreadable or incomplete falls back to the left-hand
 * preset, so a broken value never leaves the Time Keeper without keys.
 * @param {string | null | undefined} text
 * @returns {ShortcutSettings}
 */
export function parseShortcuts(text) {
  if (!text) return defaultShortcuts();
  try {
    const value = JSON.parse(text);
    const enabled = value?.enabled !== false;
    if (value?.preset === 'left' || value?.preset === 'right') {
      return {
        enabled,
        preset: value.preset,
        keys: { ...SHORTCUT_PRESETS[/** @type {'left' | 'right'} */ (value.preset)] },
      };
    }
    if (value?.preset !== 'custom' || typeof value.keys !== 'object' || value.keys === null) {
      return { ...defaultShortcuts(), enabled };
    }
    /** @type {Partial<ShortcutKeys>} */
    const keys = {};
    for (const { id } of SHORTCUT_ACTIONS) {
      const key = shortcutKey(value.keys[id]);
      if (!key) return { ...defaultShortcuts(), enabled };
      keys[id] = key;
    }
    return { enabled, preset: 'custom', keys: /** @type {ShortcutKeys} */ (keys) };
  } catch {
    return defaultShortcuts();
  }
}

/**
 * The settings after changing one action's key: a custom set from then on.
 * @param {ShortcutSettings} settings
 * @param {ShortcutAction} action
 * @param {string} key `KeyboardEvent.key`
 * @returns {ShortcutSettings | null} `null` if the key can't be a shortcut.
 */
export function withKey(settings, action, key) {
  const k = shortcutKey(key);
  if (!k) return null;
  return { ...settings, preset: 'custom', keys: { ...settings.keys, [action]: k } };
}

/**
 * Keys used by more than one action, so the settings can warn before they are saved.
 * @param {ShortcutKeys} keys
 * @returns {string[]}
 */
export function clashingKeys(keys) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const key of Object.values(keys)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].filter(([, n]) => n > 1).map(([key]) => key);
}

/**
 * The action for a key press, or `null`. Presses with Ctrl, Alt or Meta stay with the browser
 * (copy, reload, …). The caller skips presses while a text box or a dialog has the focus.
 * @param {{ key: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} event
 * @param {ShortcutKeys} keys
 * @returns {ShortcutAction | null}
 */
export function shortcutAction(event, keys) {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = shortcutKey(event.key);
  if (!key) return null;
  for (const { id } of SHORTCUT_ACTIONS) if (keys[id] === key) return id;
  return null;
}

/** How a key is shown on screen: letters in capitals. @param {string} key */
export const keyLabel = (key) => key.toUpperCase();
