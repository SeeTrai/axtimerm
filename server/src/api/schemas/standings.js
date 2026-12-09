// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { STANDINGS_BOARDS } from '../../domain/exports/standings.js';

// Query strings of the season standings reads (phase-07 P7.3).

const Id = (/** @type {string} */ message) =>
  v.pipe(v.string(message), v.regex(/^\d{1,9}$/, message), v.toNumber());

export const StandingsQuerySchema = v.strictObject(
  {
    board: v.optional(v.picklist(STANDINGS_BOARDS, 'Choose class, pax, ladies or rookie'), 'class'),
    asOf: v.optional(Id('Choose one of the season’s events')),
  },
  'Use board and asOf only',
);

export const SeasonSummaryQuerySchema = v.strictObject(
  { seasonId: Id('Choose a season') },
  'Use seasonId only',
);
