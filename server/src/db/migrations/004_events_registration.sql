-- SPDX-License-Identifier: AGPL-3.0-only
-- Migration 004: events, registration, event-day workers (Phase 3, chunk P3.1).
-- See conversion/data-model.md.

CREATE TABLE events (
  id                  INTEGER PRIMARY KEY,
  club_id             INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  season_id           INTEGER NOT NULL REFERENCES seasons(id),
  name                TEXT NOT NULL,
  date                TEXT NOT NULL,              -- YYYY-MM-DD
  event_number        INTEGER NOT NULL DEFAULT 0, -- points event number in season (0 = not for points)
  counts_for_points   INTEGER NOT NULL DEFAULT 1,
  location_name       TEXT NOT NULL DEFAULT '',
  sessions            INTEGER NOT NULL DEFAULT 1,
  current_session     INTEGER NOT NULL DEFAULT 1,
  current_run_group_id INTEGER,
  cone_penalty_ms     INTEGER NOT NULL,
  max_runs_per_driver INTEGER NOT NULL DEFAULT 0,  -- 0 = unlimited
  number_of_splits    INTEGER NOT NULL DEFAULT 0,
  cone_counter_mode   TEXT NOT NULL DEFAULT 'advanced',  -- 'basic' | 'advanced'
  unique_number_per_class INTEGER NOT NULL DEFAULT 0,
  is_live             INTEGER NOT NULL DEFAULT 0,  -- at most one live event per install (partial unique index)
  course_map_path     TEXT,
  course_designer     TEXT NOT NULL DEFAULT '',
  settings_json       TEXT NOT NULL DEFAULT '{}',
  legacy_id           TEXT,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
);
CREATE INDEX events_club_date ON events(club_id, date DESC);
CREATE UNIQUE INDEX events_one_live ON events(is_live) WHERE is_live = 1;

CREATE TABLE event_run_groups (
  id         INTEGER PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,     -- 'Red'
  color      TEXT NOT NULL,     -- CSS color
  label      TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE event_class_run_groups (    -- "assign run groups by class"
  event_id      INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  class_name    TEXT NOT NULL,
  run_group_id  INTEGER NOT NULL REFERENCES event_run_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, class_name)
);

CREATE TABLE event_worker_pins (
  id          INTEGER PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,
  pin_hash    TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  UNIQUE (event_id, role)
);

CREATE TABLE participants (
  id             INTEGER PRIMARY KEY,
  event_id       INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id      INTEGER REFERENCES members(id) ON DELETE SET NULL,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  car_number     TEXT NOT NULL,
  car_year       INTEGER,
  car_make       TEXT NOT NULL DEFAULT '',
  car_model      TEXT NOT NULL DEFAULT '',
  car_color      TEXT NOT NULL DEFAULT '',
  class_name     TEXT NOT NULL,          -- snapshot from season_classes at registration
  pax_class      TEXT NOT NULL DEFAULT '',
  pax_index_e4   INTEGER NOT NULL DEFAULT 10000,
  is_ladies      INTEGER NOT NULL DEFAULT 0,
  is_fun         INTEGER NOT NULL DEFAULT 0,
  run_group_id   INTEGER REFERENCES event_run_groups(id) ON DELETE SET NULL,
  checked_in     INTEGER NOT NULL DEFAULT 0,
  teched         INTEGER NOT NULL DEFAULT 0,
  paid           INTEGER NOT NULL DEFAULT 0,
  is_rookie      INTEGER NOT NULL DEFAULT 0,
  is_placeholder INTEGER NOT NULL DEFAULT 0,  -- "UNKNOWN DRIVER" entries
  worker_role    TEXT NOT NULL DEFAULT '',
  external_id    TEXT NOT NULL DEFAULT '',    -- MSR / CSV id
  notes          TEXT NOT NULL DEFAULT '',
  -- cached results (rewritten by the scoring service; never edited by hand)
  best_ms        INTEGER NOT NULL DEFAULT 0,
  best_pax_ms    INTEGER NOT NULL DEFAULT 0,
  total_runs     INTEGER NOT NULL DEFAULT 0,
  counted_runs   INTEGER NOT NULL DEFAULT 0,
  total_cones    INTEGER NOT NULL DEFAULT 0,
  total_dnfs     INTEGER NOT NULL DEFAULT 0,
  total_reruns   INTEGER NOT NULL DEFAULT 0,
  rank_overall   INTEGER NOT NULL DEFAULT 0,
  rank_class     INTEGER NOT NULL DEFAULT 0,
  rank_pax       INTEGER NOT NULL DEFAULT 0,
  diff_overall_ms INTEGER NOT NULL DEFAULT 0,
  diff_prev_overall_ms INTEGER NOT NULL DEFAULT 0,
  diff_class_ms  INTEGER NOT NULL DEFAULT 0,
  diff_prev_class_ms INTEGER NOT NULL DEFAULT 0,
  diff_pax_ms    INTEGER NOT NULL DEFAULT 0,
  diff_prev_pax_ms INTEGER NOT NULL DEFAULT 0,
  class_points_e3 INTEGER NOT NULL DEFAULT 0,  -- points × 1000 (besttimediffpct has 3 decimals)
  pax_points_e3   INTEGER NOT NULL DEFAULT 0,
  legacy_id      TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX participants_event ON participants(event_id);
CREATE INDEX participants_event_number ON participants(event_id, car_number);
CREATE INDEX participants_member ON participants(member_id);

CREATE TABLE worker_checkins (
  id             INTEGER PRIMARY KEY,
  event_id       INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  participant_id INTEGER REFERENCES participants(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  station        TEXT NOT NULL,
  session        INTEGER NOT NULL,
  run_group_id   INTEGER REFERENCES event_run_groups(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL,      -- 'assigned' | 'checked_in'
  at             INTEGER NOT NULL
);
CREATE INDEX worker_checkins_event ON worker_checkins(event_id, session);
