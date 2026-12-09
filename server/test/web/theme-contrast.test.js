// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { asChoice, THEMES } from '../../../web/src/themes.js';

// Every theme's colors must be readable: WCAG AA (4.5:1) for text in Light and Dark, AAA (7:1)
// in the high-contrast themes, which are for screens in direct sun.

const css = readFileSync(new URL('../../../web/src/styles/tokens.css', import.meta.url), 'utf8');

/** The custom properties set in the block that starts with `selector {`. @param {string} selector */
function block(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} is in tokens.css`);
  const body = css.slice(start, css.indexOf('}', start));
  /** @type {Record<string, string>} */
  const vars = {};
  for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[name] = value.trim();
  return vars;
}

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** @param {string} a @param {string} b */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = block(':root');
const THEME_COLORS = {
  light,
  dark: { ...light, ...block(':root[data-theme="dark"]') },
  sun: { ...light, ...block(':root[data-theme="sun"]') },
  contrast: { ...light, ...block(':root[data-theme="contrast"]') },
};

for (const [name, colors] of Object.entries(THEME_COLORS)) {
  const text = name === 'sun' || name === 'contrast' ? 7 : 4.5;
  test(`${name} theme colors are readable`, () => {
    for (const [fg, bg, min] of /** @type {const} */ ([
      ['--color-text', '--color-bg', text],
      ['--color-text', '--color-surface', text],
      ['--color-text-muted', '--color-surface', text],
      ['--color-accent', '--color-surface', text],
      ['--color-accent-text', '--color-accent', text],
      ['--color-danger', '--color-surface', text],
      ['--color-ok', '--color-surface', text],
      ['--color-warn', '--color-surface', text === 7 ? 7 : 3],
      ['--color-focus', '--color-bg', 3],
      ['--color-border', '--color-surface', text === 7 ? 3 : 1.2],
      ['--color-text', '--color-surface-2', text],
      ['--color-text-muted', '--color-surface-2', text],
      ['--color-text', '--color-accent-soft', text],
      ['--color-text-muted', '--color-accent-soft', text],
      ['--color-danger', '--color-danger-soft', text],
      ['--color-warn', '--color-warn-soft', text === 7 ? 7 : 4.5],
    ])) {
      const ratio = contrast(colors[fg], colors[bg]);
      assert.ok(ratio >= min, `${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`);
    }
  });
}

test('the dark block for the OS setting matches the manual dark theme', () => {
  const start = css.indexOf('@media (prefers-color-scheme: dark)');
  const media = css.slice(start, css.indexOf('}', css.indexOf('{', start) + 1) + 1);
  const dark = block(':root[data-theme="dark"]');
  for (const [, prop, value] of media.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    assert.equal(value.trim(), dark[prop], prop);
  }
});

test('unknown stored themes fall back to matching the device', () => {
  assert.deepEqual(THEMES, ['system', 'light', 'dark', 'sun', 'contrast']);
  assert.equal(asChoice('sun'), 'sun');
  assert.equal(asChoice('neon'), 'system');
  assert.equal(asChoice(null), 'system');
});
