// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findViolations, styleBlocks } from '../../../scripts/check-css-tokens.js';

const lines = (/** @type {string} */ css) => findViolations(css).map((p) => p.line);

test('raw colors, big pixel sizes and numeric spacing are reported', () => {
  const css = [
    '.a {',
    '  color: #c2410c;',
    '  background: rgb(0 0 0 / 0.5);',
    '  width: 120px;',
    '  margin-top: 0.3em;',
    '  font-size: 14px;',
    '  border-color: white;',
    '}',
  ].join('\n');
  assert.deepEqual(lines(css), [2, 3, 4, 5, 6, 6, 7]);
});

test('tokens, small borders, layout widths and opt-outs pass', () => {
  const css = [
    '#main .b {',
    '  color: var(--color-text);',
    '  border: 1px solid var(--color-border);',
    '  border-left: 4px solid var(--color-ok);',
    '  max-width: 36rem;',
    '  padding: 0 var(--space-2);',
    '  margin: 0;',
    '  --local-size: 20px;',
    '  outline: 3px solid red; /* tokens-ok: debug only */',
    '  /* 4 px steps and #fff in a comment */',
    '  letter-spacing: 0.05em;',
    '  background: var(--run-group-red);',
    '  color: currentColor;',
    '}',
  ].join('\n');
  assert.deepEqual(lines(css), []);
});

test('case, fractions, signs, percentages and layout do not slip past', () => {
  const css = [
    '.a { color: #fff; }', // 1: one-line rule
    '.b {',
    '  background:', // 3: value on the next line
    '    rgb(0 0 0);',
    '  color: RED;', // 5
    '  border-color: RGB(255 0 0);', // 6
    '  width: 4.5px;', // 7
    '  padding: 5%;', // 8
    '  font-size: 5vw;', // 9
    '  margin-top: -2rem;', // 10
    '  margin-left: -1px; /* tokens-ok: optical alignment */',
    '  border: 0.5px solid var(--color-border);',
    '}',
  ].join('\n');
  assert.deepEqual(lines(css), [1, 3, 5, 6, 7, 8, 9, 10]);
});

test('styleBlocks finds every <style> block in a .vue file with its line offset', () => {
  const vue =
    '<template>\n  <a href="#abc" />\n</template>\n\n<style scoped>\n.x { color: red; }\n</style>\n';
  const blocks = styleBlocks('X.vue', vue);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].offset, 4);
  assert.match(blocks[0].css, /\.x/);
  assert.deepEqual(styleBlocks('a.css', 'b {}'), [{ css: 'b {}', offset: 0 }]);
});
