// SPDX-License-Identifier: AGPL-3.0-only

// Where AXti.me RM is published, in one place: the About page's source link, the update check
// (releases), the release archives' START-HERE.txt and the offline check's allowlist all read it.
// Change it here when the repository moves.

/** The GitHub repository, as `owner/name`. */
export const GITHUB_REPO = 'AXtime/axtime-rm';

/** The repository's web page. A link only: the app never fetches it. */
export const SOURCE_URL = `https://github.com/${GITHUB_REPO}`;

/** The Releases page, for people to read; the update check asks GitHub's API instead. */
export const RELEASES_URL = `${SOURCE_URL}/releases`;
