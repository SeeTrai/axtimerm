// SPDX-License-Identifier: AGPL-3.0-only

// Fails if a source file lacks the SPDX header near the top (AGENTS.md §8).
// Usage: npm run check:spdx
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADER = 'SPDX-License-Identifier: AGPL-3.0-only';
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.vue', '.css', '.sql', '.html']);

/**
 * Source files (tracked or new, not ignored) that are missing the header in their first lines.
 * @param {string} root
 * @returns {string[]}
 */
export function filesMissingHeader(root) {
  // -z: without it git quotes and escapes non-ASCII names, which would hide them from the check.
  const files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => file && EXTENSIONS.has(path.extname(file)));
  return files.filter((file) => {
    let head;
    try {
      head = readFileSync(path.join(root, file), 'utf8').split('\n', 3).join('\n');
    } catch {
      return false; // deleted in the working tree
    }
    return !head.includes(HEADER);
  });
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const missing = filesMissingHeader(root);
  if (missing.length > 0) {
    console.error(`These files need "${HEADER}" in their first lines:`);
    for (const file of missing) console.error(`  ${file}`);
    process.exit(1);
  }
  console.log('SPDX header check passed.');
}
