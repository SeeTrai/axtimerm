-- SPDX-License-Identifier: AGPL-3.0-only
-- Multi-day events (phase 14, P14.1; conversion/phase-14-multi-day-events.md). Each day stays a
-- normal event; a multi-day record links the days in order, and each entry on a later day can
-- point at the same driver's entry on the day before, so the combined result (each driver's best
-- per day added up) knows who is who.

CREATE TABLE multi_day_events (
  id           INTEGER PRIMARY KEY,
  club_id      INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  season_id    INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  -- 'combined': the days are one points event, scored from the combined result (on the last day).
  -- 'each_day': every day is its own points event; the combined board scores nothing.
  points_from  TEXT NOT NULL DEFAULT 'combined' CHECK (points_from IN ('combined', 'each_day')),
  -- 'unranked': a driver without a time on every day is listed but not placed.
  -- 'after': placed after everyone with every day, by days with a time, then by their sum.
  missing_day  TEXT NOT NULL DEFAULT 'unranked' CHECK (missing_day IN ('unranked', 'after')),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX multi_day_events_club ON multi_day_events(club_id);

ALTER TABLE events ADD COLUMN multi_day_id INTEGER REFERENCES multi_day_events(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN day_number INTEGER NOT NULL DEFAULT 0;  -- 1, 2, … within multi_day_id; 0 when not a day
CREATE UNIQUE INDEX events_multi_day_day ON events(multi_day_id, day_number) WHERE multi_day_id IS NOT NULL;

-- The same driver's entry on the day before. A day-1 entry is the previous entry of at most one
-- entry on the next day.
ALTER TABLE participants ADD COLUMN previous_day_participant_id INTEGER REFERENCES participants(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX participants_previous_day ON participants(previous_day_participant_id)
  WHERE previous_day_participant_id IS NOT NULL;
