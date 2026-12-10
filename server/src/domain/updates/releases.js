// SPDX-License-Identifier: AGPL-3.0-only

// Releases for "Check for updates" (Server settings): which published release is newer than the
// running one, which of its files fits this computer, and the checksum list's entries. Pure: the
// service (services/updates.js) asks GitHub and passes the answer in.

/**
 * @typedef {object} Version
 * @property {number} major
 * @property {number} minor
 * @property {number} patch
 * @property {(string | number)[]} pre Pre-release parts (`alpha.2` → ['alpha', 2]); empty for a release.
 */

/**
 * @typedef {object} ReleaseAsset
 * @property {string} name
 * @property {number} size Bytes.
 * @property {string} url Where to download it.
 */

/**
 * @typedef {object} Release
 * @property {string} version Without the tag's `v`.
 * @property {string} name The release's title.
 * @property {string} notes The release notes (Markdown, shown as text).
 * @property {boolean} prerelease
 * @property {string | null} publishedAt ISO date and time.
 * @property {string} url The release's web page.
 * @property {ReleaseAsset[]} assets
 */

/** The targets that releases are built for (scripts/build-sea.js, release.yml). */
export const RELEASE_TARGETS = /** @type {const} */ ([
  'linux-x64',
  'linux-arm64',
  'darwin-arm64',
  'darwin-x64',
  'win-x64',
]);

/** Longest release notes kept per release; GitHub allows 125,000 characters. */
const MAX_NOTES = 20_000;

const VERSION =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Reads a semantic version (`3.0.0`, `v3.1.0-alpha.2`), or null.
 * @param {string} text
 * @returns {Version | null}
 */
export function parseVersion(text) {
  const m = VERSION.exec(text.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [],
  };
}

/**
 * Semantic version order: negative when a is older than b, 0 when equal, positive when newer.
 * A pre-release comes before its release (3.0.0-alpha.2 < 3.0.0).
 * @param {Version} a
 * @param {Version} b
 * @returns {number}
 */
export function compareVersions(a, b) {
  for (const key of /** @type {const} */ (['major', 'minor', 'patch'])) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    // Numbers sort before words; words sort as text.
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

/**
 * The release target for this computer (`linux-arm64`, `win-x64`, …), or null when no release
 * is built for it.
 * @param {string} platform `process.platform`
 * @param {string} arch `process.arch`
 * @returns {(typeof RELEASE_TARGETS)[number] | null}
 */
export function releaseTarget(platform, arch) {
  const os = platform === 'win32' ? 'win' : platform;
  const target = `${os}-${arch}`;
  return /** @type {readonly string[]} */ (RELEASE_TARGETS).includes(target)
    ? /** @type {(typeof RELEASE_TARGETS)[number]} */ (target)
    : null;
}

/**
 * The archive a release holds for a target (scripts/package-release.js makes it): a .tar.gz for
 * Linux, a .zip for Windows and macOS.
 * @param {string} version
 * @param {string} target
 */
export function releaseArchiveName(version, target) {
  return `axtime-${version}-${target}${target.startsWith('linux') ? '.tar.gz' : '.zip'}`;
}

/** The folder inside that archive. @param {string} version @param {string} target */
export function releaseFolderName(version, target) {
  return `axtime-${version}-${target}`;
}

/** @param {unknown} value */
const text = (value) => (typeof value === 'string' ? value : '');

/**
 * Turns GitHub's list of releases into ours, leaving out drafts and anything that isn't a
 * version tag. GitHub's answer comes from outside, so every field is checked.
 * @param {unknown} list The JSON from `GET /repos/{owner}/{repo}/releases`.
 * @returns {Release[]}
 */
export function releasesFromGitHub(list) {
  if (!Array.isArray(list)) return [];
  /** @type {Release[]} */
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = /** @type {Record<string, unknown>} */ (item);
    if (r.draft === true) continue;
    const tag = text(r.tag_name);
    if (!parseVersion(tag)) continue;
    /** @type {ReleaseAsset[]} */
    const assets = [];
    for (const a of Array.isArray(r.assets) ? r.assets : []) {
      if (!a || typeof a !== 'object') continue;
      const asset = /** @type {Record<string, unknown>} */ (a);
      const url = text(asset.browser_download_url);
      const size = asset.size;
      if (!/^https?:\/\//i.test(url) || typeof size !== 'number' || !Number.isInteger(size)) {
        continue;
      }
      assets.push({ name: text(asset.name), size, url });
    }
    out.push({
      version: tag.replace(/^v/, ''),
      name: text(r.name) || tag,
      notes: text(r.body).slice(0, MAX_NOTES),
      prerelease: r.prerelease === true,
      publishedAt: text(r.published_at) || null,
      url: text(r.html_url),
      assets,
    });
  }
  return out;
}

/**
 * What a check finds: the newest release (pre-releases only when asked for), and every release
 * newer than the running one, newest first, so their notes can all be read before upgrading.
 * @param {Release[]} releases
 * @param {string} current The running version.
 * @param {{ includePrereleases: boolean }} options
 * @returns {{ latest: Release | null, newer: Release[] }}
 */
export function newerReleases(releases, current, { includePrereleases }) {
  const running = parseVersion(current);
  const wanted = releases
    .filter((r) => includePrereleases || !r.prerelease)
    .map((r) => ({ r, v: /** @type {Version} */ (parseVersion(r.version)) }))
    .sort((a, b) => compareVersions(b.v, a.v));
  const newer = running ? wanted.filter(({ v }) => compareVersions(v, running) > 0) : [];
  return { latest: wanted[0]?.r ?? null, newer: newer.map(({ r }) => r) };
}

/**
 * Reads a `SHA256SUMS` file (`<hex>  <name>` per line, as `sha256sum` writes it).
 * @param {string} body
 * @returns {Map<string, string>} File name → lower-case hex digest.
 */
export function parseChecksums(body) {
  /** @type {Map<string, string>} */
  const sums = new Map();
  for (const line of body.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *]?(.+)$/.exec(line.trim());
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}
