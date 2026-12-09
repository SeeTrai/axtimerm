// SPDX-License-Identifier: AGPL-3.0-only

// Built-in class lists that a new season can start from. Each preset is a JSON file next to this
// one, so updating PAX values for a new year is a data change, not a code change. To add a year,
// copy the newest file, update it from the published SCCA index and add it to PRESETS below.
import scca2026 from './presets/scca-2026.json' with { type: 'json' };
import { normalizeClass } from './validate.js';

/**
 * @typedef {object} ClassPreset
 * @property {string} id
 * @property {string} name
 * @property {string} source Where the values came from.
 * @property {import('./validate.js').ClassDef[]} classes
 */

/** @type {readonly ClassPreset[]} Newest first. */
const PRESETS = Object.freeze(
  [scca2026].map((preset) =>
    Object.freeze({
      id: preset.id,
      name: preset.name,
      source: preset.source,
      classes: preset.classes.map((cls) => Object.freeze(normalizeClass(cls))),
    }),
  ),
);

/**
 * The presets without their classes, for a picker.
 * @returns {{ id: string, name: string, source: string, classCount: number }[]}
 */
export function listClassPresets() {
  return PRESETS.map(({ id, name, source, classes }) => ({
    id,
    name,
    source,
    classCount: classes.length,
  }));
}

/**
 * One preset's classes, as fresh copies the caller may change.
 * @param {string} id
 * @returns {import('./validate.js').ClassDef[] | null}
 */
export function classPreset(id) {
  const preset = PRESETS.find((p) => p.id === id);
  return preset ? preset.classes.map((cls) => ({ ...cls })) : null;
}
