-- SPDX-License-Identifier: AGPL-3.0-only
-- Migration 003: members, seasons, classes, points tables (Phase 2, chunk P2.1).
-- See conversion/data-model.md.

CREATE TABLE members (
  id                    INTEGER PRIMARY KEY,
  club_id               INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  first_name            TEXT NOT NULL,
  last_name             TEXT NOT NULL,
  club_member_no        TEXT NOT NULL DEFAULT '',
  is_member             INTEGER NOT NULL DEFAULT 0,
  membership_expires_on TEXT,                    -- YYYY-MM-DD
  dedicated_number      TEXT NOT NULL DEFAULT '',
  dedicated_class       TEXT NOT NULL DEFAULT '',
  last_class            TEXT NOT NULL DEFAULT '',
  email                 TEXT NOT NULL DEFAULT '',
  region                TEXT NOT NULL DEFAULT '',
  msr_id                TEXT NOT NULL DEFAULT '',
  contact_json          TEXT NOT NULL DEFAULT '{}', -- addresses, phones, notes
  total_events          INTEGER NOT NULL DEFAULT 0, -- cached
  total_runs            INTEGER NOT NULL DEFAULT 0, -- cached
  legacy_id             TEXT,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE INDEX members_club_name ON members(club_id, last_name, first_name);
CREATE INDEX members_club_number ON members(club_id, dedicated_number);

CREATE TABLE member_cars (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  year        INTEGER,
  make        TEXT NOT NULL DEFAULT '',
  model       TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX member_cars_member ON member_cars(member_id);

CREATE TABLE seasons (
  id                  INTEGER PRIMARY KEY,
  club_id             INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  year                INTEGER NOT NULL,
  cone_penalty_ms     INTEGER NOT NULL DEFAULT 2000,
  total_events        INTEGER NOT NULL DEFAULT 0,  -- planned events in the season
  class_max_events    INTEGER NOT NULL DEFAULT 0,  -- best N events count (0 = all)
  pax_max_events      INTEGER NOT NULL DEFAULT 0,
  events_to_qualify   INTEGER NOT NULL DEFAULT 0,
  class_points_method TEXT NOT NULL DEFAULT 'table',  -- 'table' | 'besttimediffpct'
  time_calc_method    TEXT NOT NULL DEFAULT 'best',   -- 'best' | 'sum_best_per_session' | 'sum_all'
  min_class_points    INTEGER NOT NULL DEFAULT 0,
  min_pax_points      INTEGER NOT NULL DEFAULT 0,
  legacy_id           TEXT,
  UNIQUE (club_id, year)
);

CREATE TABLE season_classes (
  id                INTEGER PRIMARY KEY,
  season_id         INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,             -- e.g. 'SS', 'CST', 'FUN'
  pax_class         TEXT NOT NULL DEFAULT '',  -- grouping class; '' = raw time within own class
  pax_index_e4      INTEGER NOT NULL DEFAULT 10000,
  category          TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  is_ladies         INTEGER NOT NULL DEFAULT 0,
  is_stock          INTEGER NOT NULL DEFAULT 0,
  is_fun            INTEGER NOT NULL DEFAULT 0,  -- excluded from PAX and points
  include_in_points INTEGER NOT NULL DEFAULT 1,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (season_id, name)
);

CREATE TABLE season_points_table (
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  board     TEXT NOT NULL,  -- 'class' | 'pax'
  position  INTEGER NOT NULL,
  points    INTEGER NOT NULL,
  PRIMARY KEY (season_id, board, position)
);
