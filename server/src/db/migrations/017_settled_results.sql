-- SPDX-License-Identifier: AGPL-3.0-only
-- Results that are kept as they were published (phase-09; Chris, 2026-12-12): events of past
-- seasons imported from RM 2 hold the times, places and points RM 2 stored, and nothing scores
-- them again until someone reopens them in Event setup.
ALTER TABLE events ADD COLUMN results_settled INTEGER NOT NULL DEFAULT 0;
