-- SPDX-License-Identifier: AGPL-3.0-only
-- Runs and timing (phase-04b P4B.2, data-model.md "Migration 005", renumbered: 005 is tech_note).

CREATE TABLE runs (
  id                  INTEGER PRIMARY KEY,
  event_id            INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  participant_id      INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  run_number          INTEGER NOT NULL,            -- order within the event
  driver_run_number   INTEGER NOT NULL DEFAULT 0,  -- derived: 1..n for this driver, skipping reruns
  session             INTEGER NOT NULL,
  run_group_id        INTEGER REFERENCES event_run_groups(id) ON DELETE SET NULL,
  status              TEXT NOT NULL CHECK (status IN ('Q', 'F')),
  raw_ms              INTEGER NOT NULL DEFAULT 0,
  cones               INTEGER NOT NULL DEFAULT 0,  -- sum of run_cone_hits
  penalty             TEXT NOT NULL DEFAULT '' CHECK (penalty IN ('', 'dnf', 'off', 'rerun')),
  total_ms            INTEGER NOT NULL DEFAULT 0,  -- derived
  pax_ms              INTEGER NOT NULL DEFAULT 0,  -- derived
  splits_json         TEXT NOT NULL DEFAULT '[]',  -- split times in ms
  finished_at         INTEGER,
  -- snapshot after this run (for the announcer)
  rank_overall        INTEGER NOT NULL DEFAULT 0,
  rank_class          INTEGER NOT NULL DEFAULT 0,
  rank_pax            INTEGER NOT NULL DEFAULT 0,
  rank_overall_change INTEGER NOT NULL DEFAULT 0,
  rank_class_change   INTEGER NOT NULL DEFAULT 0,
  rank_pax_change     INTEGER NOT NULL DEFAULT 0,
  time_off_best_ms    INTEGER NOT NULL DEFAULT 0,
  time_off_pax_ms     INTEGER NOT NULL DEFAULT 0,
  legacy_id           TEXT,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
);
CREATE UNIQUE INDEX runs_event_number ON runs(event_id, run_number);
CREATE INDEX runs_event_status ON runs(event_id, status, run_number);
CREATE INDEX runs_participant ON runs(participant_id, run_number);

CREATE TABLE run_cone_hits (
  run_id   INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  station  INTEGER NOT NULL,   -- 0 = not given (basic mode, or a total typed by the Time Keeper)
  cones    INTEGER NOT NULL CHECK (cones > 0),
  PRIMARY KEY (run_id, station)
);

CREATE TABLE timer_events (           -- every time received, matched or not (rm: 'times')
  id          INTEGER PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,          -- 'hardware' | 'manual' | 'replay' | 'keeper'
  kind        TEXT NOT NULL,          -- 'start' | 'finish' | 'split' | 'reset_start' | 'reset_finish' | 'clear'
  raw_ms      INTEGER,
  stamp       TEXT,                   -- device clock stamp
  run_id      INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  at          INTEGER NOT NULL
);
CREATE INDEX timer_events_event ON timer_events(event_id, at);

CREATE TABLE event_stats (            -- TTOD and fun stats, rewritten with the rankings
  event_id    INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  stats_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
