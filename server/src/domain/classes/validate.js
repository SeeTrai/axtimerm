// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A class in a season's class list (camelCase form of `season_classes`).
 * @typedef {object} ClassDef
 * @property {string} name Short code shown everywhere, for example 'SS' or 'CST'.
 * @property {string} paxClass Grouping class name; '' means the class competes on raw time.
 * @property {number} paxIndexE4 PAX index in ten-thousandths (0.857 → 8570).
 * @property {string} category
 * @property {string} description
 * @property {boolean} isLadies
 * @property {boolean} isStock
 * @property {boolean} isFun Excluded from PAX rankings and points.
 * @property {boolean} includeInPoints
 */

/** @typedef {{ index: number, field: keyof ClassDef, message: string }} ClassProblem */

export const MIN_PAX_INDEX_E4 = 5000;
export const MAX_PAX_INDEX_E4 = 15000;
export const MAX_CLASS_NAME_LENGTH = 20;

/**
 * Fill in defaults and trim text, so stored classes always have every field. Returns a new object.
 * @param {Partial<ClassDef> & { name: string }} input
 * @returns {ClassDef}
 */
export function normalizeClass(input) {
  return {
    name: input.name.trim(),
    paxClass: (input.paxClass ?? '').trim(),
    paxIndexE4: input.paxIndexE4 ?? 10000,
    category: (input.category ?? '').trim(),
    description: (input.description ?? '').trim(),
    isLadies: input.isLadies ?? false,
    isStock: input.isStock ?? false,
    isFun: input.isFun ?? false,
    includeInPoints: input.includeInPoints ?? true,
  };
}

/**
 * Normalize a whole list: each class as `normalizeClass` does, and every PAX class reference
 * spelled exactly like the class it names ('str' → 'STR'). Classes share a PAX group by an exact
 * key, so a differently cased reference would otherwise split the group. A reference to no class
 * is left as written for `validateClasses` to report. Returns new objects.
 * @param {readonly (Partial<ClassDef> & { name: string })[]} inputs
 * @returns {ClassDef[]}
 */
export function normalizeClassList(inputs) {
  const classes = inputs.map(normalizeClass);
  /** @type {Map<string, string>} */
  const nameByKey = new Map();
  for (const cls of classes) {
    if (!nameByKey.has(cls.name.toUpperCase())) nameByKey.set(cls.name.toUpperCase(), cls.name);
  }
  return classes.map((cls) =>
    cls.paxClass === ''
      ? cls
      : { ...cls, paxClass: nameByKey.get(cls.paxClass.toUpperCase()) ?? cls.paxClass },
  );
}

/**
 * Check a whole class list. Names must be unique within the season (ignoring case, so 'ss' and
 * 'SS' can't both exist), the PAX index must be a sane whole number of ten-thousandths, and a PAX
 * class must name a class in the same list.
 * @param {readonly ClassDef[]} classes
 * @returns {ClassProblem[]} Empty when the list is valid.
 */
export function validateClasses(classes) {
  /** @type {ClassProblem[]} */
  const problems = [];
  /** @type {Map<string, number>} */
  const firstByName = new Map();
  classes.forEach((cls, index) => {
    const key = cls.name.toUpperCase();
    if (cls.name === '') {
      problems.push({ index, field: 'name', message: 'is required' });
    } else if (cls.name.length > MAX_CLASS_NAME_LENGTH) {
      problems.push({
        index,
        field: 'name',
        message: `must be at most ${MAX_CLASS_NAME_LENGTH} characters`,
      });
    } else if (firstByName.has(key)) {
      problems.push({
        index,
        field: 'name',
        message: `duplicates row ${/** @type {number} */ (firstByName.get(key)) + 1}`,
      });
    } else {
      firstByName.set(key, index);
    }
    if (
      !Number.isInteger(cls.paxIndexE4) ||
      cls.paxIndexE4 < MIN_PAX_INDEX_E4 ||
      cls.paxIndexE4 > MAX_PAX_INDEX_E4
    ) {
      problems.push({ index, field: 'paxIndexE4', message: 'must be between 0.5000 and 1.5000' });
    }
  });
  classes.forEach((cls, index) => {
    if (cls.paxClass !== '' && !firstByName.has(cls.paxClass.toUpperCase())) {
      problems.push({
        index,
        field: 'paxClass',
        message: `must be the name of a class in this list (no class "${cls.paxClass}")`,
      });
    }
  });
  return problems;
}
