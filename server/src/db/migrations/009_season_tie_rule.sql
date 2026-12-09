-- SPDX-License-Identifier: AGPL-3.0-only
-- How season standings break tied totals (phase 7, P7.1; Chris, 2026-12-07):
-- 'rm'       = rm's rule: tied drivers share the place, fewer events listed first in class.
-- 'finishes' = countback: most event wins, then most 2nd places, and so on.
ALTER TABLE seasons ADD COLUMN standings_tie_rule TEXT NOT NULL DEFAULT 'rm';
