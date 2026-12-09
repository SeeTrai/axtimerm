// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs';

/** The app version, from the root package.json (server and web share one version). */
export const VERSION = /** @type {string} */ (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
);

/**
 * Where this copy was built from: the single executable carries a build-info.json written by
 * scripts/build-sea.js (P8.1); a source checkout has none.
 * @type {{ commit: string, target: string } | null}
 */
export const BUILD = (() => {
  const file = new URL('../../build-info.json', import.meta.url);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
})();
