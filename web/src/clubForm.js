// SPDX-License-Identifier: AGPL-3.0-only

// Converting between the club form (seconds as typed text) and the API (integer ms).

/**
 * @typedef {{ name: string, shortName: string, conePenaltySeconds: string, uniqueNumberPerClass: boolean }} ClubFormModel
 */

/** @param {Partial<import('./api/clubs.js').Club>} [club] @returns {ClubFormModel} */
export function toClubForm(club = {}) {
  return {
    name: club.name ?? '',
    shortName: club.shortName ?? '',
    conePenaltySeconds: String((club.defaultConePenaltyMs ?? 2000) / 1000),
    uniqueNumberPerClass: club.uniqueNumberPerClass ?? false,
  };
}

/**
 * @param {ClubFormModel} form
 * @returns {{ body: import('./api/clubs.js').ClubChanges, fields: Record<string, string> }}
 */
export function fromClubForm(form) {
  /** @type {Record<string, string>} */
  const fields = {};
  const seconds = Number(form.conePenaltySeconds.trim().replace(',', '.'));
  if (form.conePenaltySeconds.trim() === '' || !Number.isFinite(seconds)) {
    fields.defaultConePenaltyMs = 'Enter a number of seconds, for example 2';
  }
  return {
    body: {
      name: form.name,
      shortName: form.shortName,
      defaultConePenaltyMs: Math.round(seconds * 1000),
      uniqueNumberPerClass: form.uniqueNumberPerClass,
    },
    fields,
  };
}
