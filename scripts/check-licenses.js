// SPDX-License-Identifier: AGPL-3.0-only

// Fails if any production dependency (server or bundled into the web app) has a license that
// isn't compatible with AGPL-3.0-only (AGENTS.md §2.9). Dev-only tools are not distributed and
// are not checked. Usage: npm run check:licenses
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// SPDX ids known to be compatible with AGPL-3.0 (GPL-3.0 code may be combined with it, by
// section 13 of both). Add to this list only after checking the license.
const ALLOWED = new Set([
  '0BSD',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'ISC',
  'LGPL-2.1-or-later',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'Unlicense',
  'Zlib',
]);

/**
 * Whether an SPDX expression is acceptable: `A OR B` needs one allowed side, `A AND B` needs both.
 * Parentheses are handled for the simple nesting found in npm packages.
 * @param {string} expression
 * @returns {boolean}
 */
export function isAllowedLicense(expression) {
  const expr = expression.trim();
  if (expr.startsWith('(') && expr.endsWith(')') && balanced(expr.slice(1, -1))) {
    return isAllowedLicense(expr.slice(1, -1));
  }
  const or = splitTopLevel(expr, 'OR');
  if (or.length > 1) return or.some(isAllowedLicense);
  const and = splitTopLevel(expr, 'AND');
  if (and.length > 1) return and.every(isAllowedLicense);
  return ALLOWED.has(expr.replace(/\+$/, '-or-later'));
}

/** @param {string} s */
function balanced(s) {
  let depth = 0;
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * @param {string} expr
 * @param {'OR'|'AND'} op
 */
function splitTopLevel(expr, op) {
  const parts = [];
  let depth = 0;
  let start = 0;
  const tokens = expr.split(/(\s+|\(|\))/);
  let pos = 0;
  for (const token of tokens) {
    if (token === '(') depth++;
    else if (token === ')') depth--;
    else if (depth === 0 && token === op) {
      parts.push(expr.slice(start, pos).trim());
      start = pos + token.length;
    }
    pos += token.length;
  }
  parts.push(expr.slice(start).trim());
  return parts.filter(Boolean);
}

/**
 * The license as an SPDX expression, including the old `license: { type }` and
 * `licenses: [{ type }]` package.json forms.
 * @param {{ license?: unknown, licenses?: unknown }} pkg
 * @returns {string}
 */
export function licenseText(pkg) {
  /** @param {unknown} value */
  const one = (value) => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && 'type' in value) return String(value.type);
    return '';
  };
  if (pkg.license) return one(pkg.license);
  // The legacy array lists alternatives the user may choose between, so it reads as OR.
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses.map((l) => `(${one(l)})`).join(' OR ');
  }
  return '';
}

/**
 * Every package reachable through `dependencies`, required `peerDependencies` (npm installs
 * them) and installed optional dependencies or peers from the workspace packages, resolved the
 * way Node does (nearest node_modules first).
 * @param {string} root Repository root.
 * @param {string[]} workspaces Workspace folders, relative to root.
 * @returns {{ name: string, version: string, license?: unknown, licenses?: unknown }[]}
 */
export function productionPackages(root, workspaces) {
  /** @type {Map<string, any>} */
  const seen = new Map();
  /** @type {string[]} */
  const queue = workspaces.map((ws) => path.join(root, ws));
  while (queue.length > 0) {
    const dir = /** @type {string} */ (queue.shift());
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const peers = Object.keys(pkg.peerDependencies ?? {});
    const optionalPeers = new Set(
      peers.filter((name) => pkg.peerDependenciesMeta?.[name]?.optional === true),
    );
    const names = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
      ...peers,
    ]);
    for (const name of names) {
      const found = findPackageDir(dir, name, root);
      if (!found) {
        // Optional dependencies may not be installed on this platform; optional peers only
        // when something else asks for them.
        if (pkg.optionalDependencies?.[name] || optionalPeers.has(name)) continue;
        throw new Error(`Cannot find ${name}, needed by ${pkg.name}. Run npm ci first.`);
      }
      if (seen.has(found)) continue;
      seen.set(found, JSON.parse(readFileSync(path.join(found, 'package.json'), 'utf8')));
      queue.push(found);
    }
  }
  return [...seen.values()];
}

/**
 * @param {string} fromDir
 * @param {string} name
 * @param {string} root Stop looking above this folder.
 */
function findPackageDir(fromDir, name, root) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (path.resolve(dir) === path.resolve(root)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const rootPkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const packages = productionPackages(root, rootPkg.workspaces ?? []);
  const bad = packages.filter((pkg) => !isAllowedLicense(licenseText(pkg)));
  if (bad.length > 0) {
    console.error('Production dependencies without an AGPL-3.0-compatible license:');
    for (const pkg of bad) {
      console.error(`  ${pkg.name}@${pkg.version}: ${licenseText(pkg) || '(none)'}`);
    }
    console.error('Replace the dependency, or add the license to ALLOWED after checking it.');
    process.exit(1);
  }
  console.log(`License check passed: ${packages.length} production packages.`);
}
