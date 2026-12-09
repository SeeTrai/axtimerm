// SPDX-License-Identifier: AGPL-3.0-only

// The lockfile for the single executable's staged app (phase-08 P8.1): the server's production
// dependencies cut out of the repository's package-lock.json, so `npm ci` installs exactly the
// tree CI tested and license-checked, and the same commit always builds the same files.

/**
 * @typedef {object} LockEntry
 * @property {string} [name]
 * @property {string} [version]
 * @property {string} [license]
 * @property {boolean} [dev]
 * @property {boolean} [devOptional]
 * @property {boolean} [peer]
 * @property {boolean} [link]
 * @property {Record<string, string>} [dependencies]
 * @property {Record<string, string>} [optionalDependencies]
 * @property {Record<string, string>} [peerDependencies]
 * @property {Record<string, { optional?: boolean }>} [peerDependenciesMeta]
 */

/**
 * Where a package's own node_modules lookups go next: `node_modules/a/node_modules/b` → `node_modules/a`.
 * @param {string} location
 */
function parentOf(location) {
  const at = location.lastIndexOf('/node_modules/');
  return at === -1 ? '' : location.slice(0, at);
}

/**
 * The lock entry `name` resolves to when required from `from`, as Node would find it.
 * @param {Record<string, LockEntry>} packages
 * @param {string} name
 * @param {string} from Lock key of the requiring package ('' for the root).
 * @returns {string | null}
 */
function resolve(packages, name, from) {
  let base = from;
  for (;;) {
    const key = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (packages[key]) return key;
    if (base === '') return null;
    base = parentOf(base);
  }
}

/**
 * A lockfile for a package whose dependencies are `dependencies`, taken from the workspace
 * lockfile `lock`, where those dependencies belong to the workspace at `workspace` (`server`).
 * @param {{ lockfileVersion: number, packages: Record<string, LockEntry> }} lock
 * @param {{ name: string, version: string, license?: string, dependencies: Record<string, string>, workspace: string }} root
 */
export function stageLock(lock, { name, version, license, dependencies, workspace }) {
  if (lock.lockfileVersion !== 3) throw new Error('Expected a lockfileVersion 3 package-lock.json');
  const { packages } = lock;
  /** @type {Record<string, LockEntry>} */
  const out = { '': { name, version, ...(license ? { license } : {}), dependencies } };
  /** @type {Map<string, string>} key in `out` → key in `lock` */
  const taken = new Map();

  /** @param {string} dep @param {string} from @param {boolean} optional */
  function add(dep, from, optional) {
    const found = resolve(packages, dep, from);
    if (!found) {
      if (optional) return;
      throw new Error(`${dep} (needed by ${from || workspace}) is not in package-lock.json`);
    }
    // The workspace's own nested copies become the staged root's.
    const key = found.startsWith(`${workspace}/`) ? found.slice(workspace.length + 1) : found;
    const already = taken.get(key);
    if (already === found) return;
    if (already) throw new Error(`${key} is needed in two versions (${already}, ${found})`);
    const entry = packages[found];
    if (entry.link) throw new Error(`${found} is a workspace link, not a package`);
    taken.set(key, found);
    const { dev, devOptional, peer, ...kept } = entry;
    out[key] = kept;
    for (const d of Object.keys(entry.dependencies ?? {})) add(d, found, false);
    for (const d of Object.keys(entry.optionalDependencies ?? {})) add(d, found, true);
    for (const d of Object.keys(entry.peerDependencies ?? {})) {
      add(d, found, entry.peerDependenciesMeta?.[d]?.optional === true);
    }
  }

  for (const dep of Object.keys(dependencies)) add(dep, workspace, false);
  return { name, version, lockfileVersion: 3, requires: true, packages: out };
}
