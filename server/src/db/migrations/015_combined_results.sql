-- SPDX-License-Identifier: AGPL-3.0-only
-- Combined results of a multi-day event (phase-14 P14.4), cached on each entry of day 2 and
-- later like the day's own results: the timing service rewrites them, nobody edits them. 0 on
-- day 1 and on events that aren't days. combined_days counts the days with a time;
-- combined_flags is a bit set (1 changed class, 2 missing a day).
-- The data counter (migration 007) and the live sync trigger (migration 010) leave these out:
-- P14.7 adds them to sync.
ALTER TABLE participants ADD COLUMN combined_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN combined_pax_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN combined_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN rank_combined_overall INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_combined_overall_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_prev_combined_overall_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN rank_combined_pax INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_combined_pax_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_prev_combined_pax_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN rank_combined_class INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_combined_class_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN diff_prev_combined_class_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN combined_flags INTEGER NOT NULL DEFAULT 0;
