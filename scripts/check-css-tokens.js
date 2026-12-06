// SPDX-License-Identifier: GPL-3.0-only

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

const RULES = [
  {
    // Checked against declaration values only, so selectors like #main never match.
    // Named colors too, except inside token names like var(--run-group-red).
    test: /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver)(?![\w-])/,
    message: 'raw color: use a --color-* token (add one to tokens.css if needed)',
  },
  {
    test: /(?<![\w.-])(?:[5-9]|\d{2,})(?:\.\d+)?px\b/,
    message: 'pixel size over 4px: use a token (--space-*, --radius-*, --tap-target) or rem',
  },
];

/**
 * Find token violations in one stylesheet's text.
 * @param {string} css
 * @returns {{ line: number, message: string, text: string }[]}
 */
export function findViolations(css) {
  /** @type {{ line: number, message: string, text: string }[]} */
  const problems = [];
  const lines = css.split('\n');
  let inComment = false;
  lines.forEach((raw, index) => {
    if (raw.includes('tokens-ok:')) return;
    // Drop comments so prose like "4 px steps" doesn't count.
    let text = raw;
    if (inComment) {
      const end = text.indexOf('*/');
      if (end === -1) return;
      text = text.slice(end + 2);
      inComment = false;
    }
    text = text.replace(/\/\*.*?\*\//g, '');
    const start = text.indexOf('/*');
    if (start !== -1) {
      text = text.slice(0, start);
      inComment = true;
    }
    const decl = /^\s*([a-z-]+)\s*:\s*(.+?);?\s*$/.exec(text);
    if (!decl || decl[1].startsWith('--')) return; // only declarations; custom properties are free
    const [, property, value] = decl;
    const push = (/** @type {string} */ message) =>
      problems.push({ line: index + 1, message, text: raw.trim() });
    for (const rule of RULES) if (rule.test.test(value)) push(rule.message);
    if (
      SCALED.test(property) &&
      /(?<![\w.-])(?:\d*\.)?\d*[1-9]\d*(?:\.\d+)?(px|r?em)\b/.test(value)
    ) {
      push(`${property}: use --space-* or --font-size-* tokens instead of a number`);
    }
  });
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
