// SPDX-License-Identifier: AGPL-3.0-only

// Fails if the built web app mentions any outside http(s) URL that isn't on the allowlist below
// (offline rule, AGENTS.md §2.2). Usage: node scripts/check-offline.js [distDir]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_URL } from '../server/src/project.js';

// Each entry is a URL prefix that appears in the bundle as plain text and is never fetched.
const ALLOWED_PREFIXES = [
  'http://www.w3.org/', // XML namespaces (SVG, MathML, XLink) used by Vue and icons
  'https://vuejs.org/error-reference/', // text in Vue's production error messages
  'https://socket.io/docs/', // text in a socket.io-client error message
  SOURCE_URL, // the source link on the About page (AGPL) and the Releases link, never fetched
];

const TEXT_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.webmanifest',
  '.txt',
]);
const URL_PATTERN = /https?:\/\/[^\s"'`()<>\\]+/g;

// Protocol-relative URLs (`//host/x`) also load from outside. They are only looked for where a
// browser would fetch them, since `//` on its own is far too common in JS (comments, regexes).
const MARKUP_EXTENSIONS = new Set(['.html', '.svg']);
const STYLE_EXTENSIONS = new Set(['.html', '.svg', '.css']);
const ATTRIBUTE_PATTERN =
  /\b(?:src|href|srcset|action|formaction|poster|data|xlink:href)\s*=\s*["']?\s*(\/\/[^\s"'<>]+)/gi;
const CSS_URL_PATTERN = /url\(\s*["']?(\/\/[^\s"'()]+)/gi;
const CSS_IMPORT_PATTERN = /@import\s+["'](\/\/[^\s"']+)/gi;

/**
 * @param {string} text
 * @param {string} extension
 * @returns {string[]}
 */
function protocolRelativeUrls(text, extension) {
  /** @type {RegExp[]} */
  const patterns = [];
  if (MARKUP_EXTENSIONS.has(extension)) patterns.push(ATTRIBUTE_PATTERN);
  if (STYLE_EXTENSIONS.has(extension)) patterns.push(CSS_URL_PATTERN, CSS_IMPORT_PATTERN);
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]));
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listFiles(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? listFiles(full) : [full];
    });
}

/**
 * Find outside URLs in a folder.
 * @param {string} dir
 * @returns {{ file: string, url: string }[]}
 */
export function findExternalUrls(dir) {
  /** @type {{ file: string, url: string }[]} */
  const found = [];
  for (const file of listFiles(dir)) {
    if (!TEXT_EXTENSIONS.has(path.extname(file))) continue;
    const text = readFileSync(file, 'utf8');
    const urls = [
      ...[...text.matchAll(URL_PATTERN)].map((match) => match[0]),
      ...protocolRelativeUrls(text, path.extname(file)),
    ];
    for (const url of urls) {
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) continue;
      if (ALLOWED_PREFIXES.some((prefix) => url.startsWith(prefix))) continue;
      found.push({ file: path.relative(dir, file), url });
    }
  }
  return found;
}

if (import.meta.main) {
  const dist = path.resolve(
    process.argv[2] ?? fileURLToPath(new URL('../web/dist', import.meta.url)),
  );
  let found;
  try {
    found = findExternalUrls(dist);
  } catch (err) {
    console.error(
      `Cannot read ${dist}. Run "npm run build" first.`,
      err instanceof Error ? err.message : err,
    );
    process.exit(2);
  }
  if (found.length > 0) {
    console.error('The built web app refers to outside URLs (offline rule):');
    for (const { file, url } of found) console.error(`  ${file}: ${url}`);
    console.error(
      'Bundle the resource locally, or add a prefix to ALLOWED_PREFIXES if it is never fetched.',
    );
    process.exit(1);
  }
  console.log(`Offline check passed: no outside URLs in ${dist}`);
}
