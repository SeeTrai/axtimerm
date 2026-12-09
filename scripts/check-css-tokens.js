// SPDX-License-Identifier: AGPL-3.0-only

// Keeps the UI consistent: styles take colors, spacing, type sizes, radii and shadows from the
// design tokens in web/src/styles/tokens.css instead of raw values (conventions §7, "UI rules").
// Scans .css files and <style> blocks in .vue files under web/src.
// A line can opt out with a comment that says why: /* tokens-ok: reason */
// Usage: npm run check:tokens
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOKENS_FILE = path.join('styles', 'tokens.css');

/** Properties whose lengths must come from --space-* or --font-size-* tokens. */
const SCALED = /^(margin|padding|gap|row-gap|column-gap|font-size)(-[a-z-]+)?$/;

/** CSS color functions and the named colors people reach for. CSS names are case-insensitive. */
const RAW_COLOR =
  /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver)(?![\w-])/i;
const RAW_COLOR_MESSAGE = 'raw color: use a --color-* token (add one to tokens.css if needed)';

/** Every pixel length in a value, with its size. */
const PIXELS = /(?<![\w.-])[-+]?(\d*\.?\d+)px(?![\w-])/g;
const PIXEL_MESSAGE =
  'pixel size over 4px: use a token (--space-*, --radius-*, --tap-target) or rem';

/** A nonzero length or percentage, signed or not (0, 0px and 0% are fine). */
const NUMBER_LENGTH =
  /(?<![\w.-])[-+]?(?:\d*\.)?\d*[1-9]\d*(?:\.\d+)?(?:px|r?em|ch|ex|vw|vh|vmin|vmax|svh|dvh|lvh|%)(?![\w-])/i;

/**
 * Find token violations in one stylesheet's text. Declarations are read whole, so one-line rules
 * (`.a { color: #fff; }`) and values split over several lines are checked too; a problem is
 * reported at the line where its property starts.
 * @param {string} css
 * @returns {{ line: number, message: string, text: string }[]}
 */
export function findViolations(css) {
  /** @type {{ line: number, message: string, text: string }[]} */
  const problems = [];
  const sourceLines = css.split('\n');
  // Comments become spaces (keeping line breaks), so prose like "4 px steps" doesn't count and
  // positions still map to lines.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const lineAt = (/** @type {number} */ index) => text.slice(0, index).split('\n').length;

  // Declarations sit between `{`, `;` and `}`.
  const chunk = /[^{};]+/g;
  for (let m = chunk.exec(text); m; m = chunk.exec(text)) {
    const decl = /^(\s*)([a-zA-Z-]+)\s*:([\s\S]*)$/.exec(m[0]);
    if (!decl) continue; // a selector or an at-rule prelude
    const [, lead, name, value] = decl;
    const property = name.toLowerCase();
    if (property.startsWith('--')) continue; // custom properties are free
    const first = lineAt(m.index + lead.length);
    const last = lineAt(m.index + m[0].trimEnd().length);
    const lines = sourceLines.slice(first - 1, last);
    if (lines.some((line) => line.includes('tokens-ok:'))) continue;
    const push = (/** @type {string} */ message) =>
      problems.push({ line: first, message, text: lines.map((l) => l.trim()).join(' ') });

    if (RAW_COLOR.test(value)) push(RAW_COLOR_MESSAGE);
    if ([...value.matchAll(PIXELS)].some((px) => Number(px[1]) > 4)) push(PIXEL_MESSAGE);
    if (SCALED.test(property) && NUMBER_LENGTH.test(value)) {
      push(`${property}: use --space-* or --font-size-* tokens instead of a number`);
    }
  }
  return problems;
}

/**
 * The stylesheet text of a file: the whole file for .css, the <style> blocks for .vue.
 * @param {string} file
 * @param {string} content
 * @returns {{ css: string, offset: number }[]} Blocks with the line number they start after.
 */
export function styleBlocks(file, content) {
  if (file.endsWith('.css')) return [{ css: content, offset: 0 }];
  const blocks = [];
  const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    const before = content.slice(0, m.index + m[0].indexOf('>') + 1);
    blocks.push({ css: m[1], offset: before.split('\n').length - 1 });
  }
  return blocks;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(css|vue)$/.test(entry.name) ? [full] : [];
  });
}

if (import.meta.main) {
  const src = fileURLToPath(new URL('../web/src', import.meta.url));
  let count = 0;
  for (const file of walk(src)) {
    const rel = path.relative(src, file);
    if (rel === TOKENS_FILE) continue;
    for (const { css, offset } of styleBlocks(file, readFileSync(file, 'utf8'))) {
      for (const problem of findViolations(css)) {
        count++;
        console.error(
          `web/src/${rel}:${problem.line + offset}  ${problem.message}\n    ${problem.text}`,
        );
      }
    }
  }
  if (count > 0) {
    console.error(`\n${count} style value(s) bypass the design tokens.`);
    process.exit(1);
  }
  console.log('Design token check passed.');
}
