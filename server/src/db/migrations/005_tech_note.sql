-- SPDX-License-Identifier: AGPL-3.0-only
-- Tech inspection note (phase-03 P3.6): what the inspector saw, for example "loose battery".
ALTER TABLE participants ADD COLUMN tech_note TEXT NOT NULL DEFAULT '';
