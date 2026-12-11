// SPDX-License-Identifier: AGPL-3.0-only

// Starred classes on the leaderboards' class views: anyone (no login) can star their classes so
// they come first, in the class pills and in the cards. The stars stay on this device only, per
// club, and both the event points and the season standings read the same list. Pure functions;
// the storage is passed in.

/**
 * Where this device keeps a club's starred classes.
 * @param {string} clubShort
 */
export const starredClassesKey = (clubShort) => `axtime.classes.starred.${clubShort}`;

/**
 * The class keys starred on this device for a club, in the order they were starred.
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @param {string} clubShort
 * @returns {string[]}
 */
export function loadStarredClasses(storage, clubShort) {
  try {
    const parsed = JSON.parse(storage?.getItem(starredClassesKey(clubShort)) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((k) => typeof k === 'string' && k !== ''))];
  } catch {
    return [];
  }
}

/**
 * Stars or unstars a class and keeps the choice on this device. A new star goes last, so the
 * classes keep the order they were starred in.
 * @param {readonly string[]} starred
 * @param {string} key
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {string} clubShort
 * @returns {string[]}
 */
export function toggleStarredClass(starred, key, storage, clubShort) {
  const next = starred.includes(key) ? starred.filter((k) => k !== key) : [...starred, key];
  try {
    storage?.setItem(starredClassesKey(clubShort), JSON.stringify(next));
  } catch {
    // Private browsing or a full disk: the star still works until the page closes.
  }
  return next;
}

/**
 * Starred classes first, in the order they were starred, then the rest as they came. Doesn't
 * change the list it's given.
 * @template {{ key: string }} T
 * @param {readonly T[]} groups
 * @param {readonly string[]} starred
 * @returns {T[]}
 */
export function pinStarred(groups, starred) {
  const rank = (/** @type {string} */ key) => {
    const i = starred.indexOf(key);
    return i === -1 ? starred.length : i;
  };
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => rank(a.g.key) - rank(b.g.key) || a.i - b.i)
    .map(({ g }) => g);
}

/**
 * The class named in the address (`?class=SS`) when the board has it, else '' (all classes). A
 * TV can be pointed at one class this way.
 * @param {unknown} value
 * @param {readonly string[]} keys
 */
export const pickedClassOf = (value, keys) =>
  typeof value === 'string' && keys.includes(value) ? value : '';
