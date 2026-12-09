// SPDX-License-Identifier: AGPL-3.0-only

// Where this program's source code is published. AXti.me RM is AGPL-3.0: everyone who uses it,
// over the network too, is offered its source (license section 13), so the About page links
// here. A link only: the app never fetches it (offline rule). Change it when the repository
// moves, and in scripts/check-offline.js's allowlist with it.
export const SOURCE_URL = 'https://github.com/SeeTrai/axtimerm';

/** The source of one version: a released version has its tag, a development build the main branch. */
export function sourceUrlFor(/** @type {string | null | undefined} */ version) {
  return version && /^\d+\.\d+\.\d+$/.test(version) ? `${SOURCE_URL}/tree/v${version}` : SOURCE_URL;
}
