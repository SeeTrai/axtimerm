// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs';

/** The app version, from the root package.json (server and web share one version). */
export const VERSION = /** @type {string} */ (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
);
