// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clashingKeys,
  defaultShortcuts,
  keyLabel,
  parseShortcuts,
  SHORTCUT_ACTIONS,
  SHORTCUT_PRESETS,
  shortcutAction,
  shortcutKey,
  withKey,
} from '../../../web/src/shortcuts.js';

test('each preset gives every action its own key, all on one side of the keyboard', () => {
  const left = new Set('qwertasdfgzxcvb');
  const right = new Set('yuiophjklnm');
  for (const [name, side] of /** @type {const} */ ([
    ['left', left],
    ['right', right],
  ])) {
    const keys = SHORTCUT_PRESETS[name];
    assert.deepEqual(Object.keys(keys).sort(), SHORTCUT_ACTIONS.map((a) => a.id).sort(), name);
    assert.deepEqual(clashingKeys(keys), [], name);
    for (const key of Object.values(keys)) assert.ok(side.has(key), `${name}: ${key}`);
  }
});

test('a key press maps to its action; modifiers and other keys are left alone', () => {
  const { keys } = defaultShortcuts();
  assert.equal(shortcutAction({ key: 'f' }, keys), 'finish');
  assert.equal(shortcutAction({ key: 'C' }, keys), 'coneUp');
  assert.equal(shortcutAction({ key: 'x' }, keys), 'coneDown');
  assert.equal(shortcutAction({ key: 'c', ctrlKey: true }, keys), null);
  assert.equal(shortcutAction({ key: 'c', metaKey: true }, keys), null);
  assert.equal(shortcutAction({ key: 'c', altKey: true }, keys), null);
  assert.equal(shortcutAction({ key: 'q' }, keys), null);
  assert.equal(shortcutAction({ key: 'Enter' }, keys), null);
  assert.equal(shortcutAction({ key: 'j' }, SHORTCUT_PRESETS.right), 'finish');
});

test('only one printable character can be a shortcut', () => {
  assert.equal(shortcutKey('F'), 'f');
  assert.equal(shortcutKey('7'), '7');
  assert.equal(shortcutKey(';'), ';');
  assert.equal(shortcutKey(' '), null);
  assert.equal(shortcutKey('Shift'), null);
  assert.equal(shortcutKey('F1'), null);
  assert.equal(keyLabel('f'), 'F');
});

test('changing a key makes a custom set, and clashes are reported', () => {
  const custom = withKey(defaultShortcuts(), 'finish', 'G');
  assert.ok(custom);
  assert.equal(custom.preset, 'custom');
  assert.equal(custom.keys.finish, 'g');
  assert.equal(withKey(defaultShortcuts(), 'finish', 'Escape'), null);
  const clash = withKey(defaultShortcuts(), 'finish', 'c');
  assert.deepEqual(clash && clashingKeys(clash.keys), ['c']);
});

test('stored settings read back, and anything broken falls back to the left-hand preset', () => {
  assert.deepEqual(parseShortcuts(JSON.stringify({ preset: 'right' })), {
    enabled: true,
    preset: 'right',
    keys: { ...SHORTCUT_PRESETS.right },
  });
  const custom = withKey(defaultShortcuts(), 'add', '/');
  assert.deepEqual(parseShortcuts(JSON.stringify(custom)), custom);
  const off = { ...custom, enabled: false };
  assert.deepEqual(parseShortcuts(JSON.stringify(off)), off);
  assert.equal(parseShortcuts(JSON.stringify({ enabled: false, preset: 'left' })).enabled, false);
  for (const bad of [
    null,
    '',
    '{',
    '"left"',
    JSON.stringify({ preset: 'custom', keys: { finish: 'f' } }),
  ]) {
    assert.deepEqual(parseShortcuts(bad), defaultShortcuts(), String(bad));
  }
});
