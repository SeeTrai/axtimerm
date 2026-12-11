// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { BOARDS, COMBINED_BOARDS, PENALTY_COLUMNS } from '../../domain/exports/results.js';

// Query strings of the results exports (phase 6, P6.6).

export const ResultsCsvQuerySchema = v.object({
  board: v.optional(
    v.picklist([...BOARDS, ...COMBINED_BOARDS], 'Choose overall, pax, class or a combined board'),
    'overall',
  ),
  penaltyColumn: v.optional(v.picklist(PENALTY_COLUMNS, 'Choose combined or separate'), 'combined'),
});

/** Exports that take no options. */
export const NoQuerySchema = v.strictObject({}, 'This export takes no options');
