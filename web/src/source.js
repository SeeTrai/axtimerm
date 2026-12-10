// SPDX-License-Identifier: AGPL-3.0-only

import { SOURCE_URL } from '../../server/src/project.js';

// Where this program's source code is published. AXti.me RM is AGPL-3.0: everyone who uses it,
// over the network too, is offered its source (license section 13), so the About page links
// here. A link only: the app never fetches it (offline rule). The repository is named once, in
// server/src/project.js.
export { SOURCE_URL };

/**
 * The source of this exact copy: a built executable (release, prerelease or not) knows the commit
 * it was built from; a copy run from a checkout links to the repository.
 * @param {{ commit?: string } | null | undefined} build The health report's `build`.
 */
export function sourceUrlFor(build) {
  const commit = build?.commit;
  return commit && /^[0-9a-f]{7,40}$/.test(commit) ? `${SOURCE_URL}/tree/${commit}` : SOURCE_URL;
}
