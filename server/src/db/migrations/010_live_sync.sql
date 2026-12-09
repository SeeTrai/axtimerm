-- SPDX-License-Identifier: AGPL-3.0-only
-- Live results sync outbox (phase-10 P10.1). See conversion/sync-protocol.md.
--
-- An event is synced once someone publishes it to the live server: it then has a sync_state row
-- with its liveId (a UUID made once, kept through restores) and the club it belongs to. From then
-- on the triggers below note every change the results sheet shows in sync_outbox, in the same
-- transaction as the change: a rollback leaves nothing behind, and every writer (timing,
-- registration, points, imports, foreign key cascades) is caught without each one having to
-- remember. Events that are not published fire no outbox writes at all (the WHEN clauses), so
-- the app works the same with sync off.
--
-- One outbox row per (event, kind, row): a newer change to the same row replaces the older one
-- with a new, higher id (AUTOINCREMENT never hands an id out twice). The sender reads the row's
-- current data when it sends, so twenty changes to one run go out once, as they are now. A
-- sent row is deleted by its id, so a change that came in while the batch was on its way stays.

-- Install-wide: the club key per club (a secret: never returned by a public route).
CREATE TABLE sync_clubs (
  club_id     INTEGER PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  club_key    TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE sync_state (
  event_id      INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  club_id       INTEGER NOT NULL,
  live_id       TEXT NOT NULL UNIQUE,
  enabled       INTEGER NOT NULL DEFAULT 1,
  needs_full    INTEGER NOT NULL DEFAULT 1,  -- send the whole event next (first publish, restore, server asked)
  full_gen      INTEGER NOT NULL DEFAULT 1,  -- raised with each new ask for a whole send, so the
                                             -- answer to an older one can't clear a newer ask
  live_url      TEXT,                        -- the event's public page, as the live server last said
  last_sent_at  INTEGER,                     -- last time the server took changes for this event
  last_error    TEXT,
  last_error_offline INTEGER NOT NULL DEFAULT 0,  -- 1: the server could not be reached at all
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sync_outbox (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,   -- the change id the live server sees
  club_id   INTEGER NOT NULL,                    -- no foreign keys: an event's removal must outlive it
  event_id  INTEGER NOT NULL,
  live_id   TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('event', 'participant', 'run', 'stats')),
  row_id    INTEGER NOT NULL,                    -- 0 for 'event' and 'stats'
  deleted   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (live_id, kind, row_id)
);
CREATE INDEX sync_outbox_event ON sync_outbox(event_id, id);

-- The event's own details, as the results sheet heads them. Not data_rev or is_live, which
-- change all day.
CREATE TRIGGER sync_events_update AFTER UPDATE OF name, date, event_number, location_name, sessions, current_session,
  cone_penalty_ms, max_runs_per_driver, season_id ON events
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.id) AND kind = 'event' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'event', 0, 0 FROM sync_state WHERE event_id = NEW.id;
END;

-- A published event that is deleted is taken off the live server too. This runs before the
-- delete, while sync_state is still there; dropping sync_state first means the cascades that
-- follow (entries, runs) add nothing more.
CREATE TRIGGER sync_events_delete BEFORE DELETE ON events
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.id)
BEGIN
  DELETE FROM sync_outbox WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.id);
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'event', 0, 1 FROM sync_state WHERE event_id = OLD.id;
  DELETE FROM sync_state WHERE event_id = OLD.id;
END;

-- Run groups are part of the event details.
CREATE TRIGGER sync_run_groups_insert AFTER INSERT ON event_run_groups
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'event' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'event', 0, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_run_groups_update AFTER UPDATE ON event_run_groups
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'event' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'event', 0, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_run_groups_delete AFTER DELETE ON event_run_groups
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.event_id) AND kind = 'event' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'event', 0, 0 FROM sync_state WHERE event_id = OLD.event_id;
END;

-- Entries: only the columns a results sheet shows (never notes, paid, tech or the member link).
CREATE TRIGGER sync_participants_insert AFTER INSERT ON participants
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'participant' AND row_id = NEW.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'participant', NEW.id, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_participants_update AFTER UPDATE OF event_id, first_name, last_name, car_number, car_year, car_make, car_model,
  car_color, class_name, pax_class, pax_index_e4, is_ladies, is_fun, is_rookie, run_group_id,
  is_placeholder, best_ms, best_pax_ms, total_runs, counted_runs, total_cones, total_dnfs,
  total_reruns, rank_overall, rank_class, rank_pax, diff_overall_ms, diff_prev_overall_ms,
  diff_class_ms, diff_prev_class_ms, diff_pax_ms, diff_prev_pax_ms, class_points_e3, pax_points_e3 ON participants
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'participant' AND row_id = NEW.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'participant', NEW.id, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_participants_move AFTER UPDATE OF event_id ON participants
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.event_id AND enabled = 1) AND OLD.event_id <> NEW.event_id
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.event_id) AND kind = 'participant' AND row_id = OLD.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'participant', OLD.id, 1 FROM sync_state WHERE event_id = OLD.event_id;
END;

CREATE TRIGGER sync_participants_delete AFTER DELETE ON participants
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.event_id) AND kind = 'participant' AND row_id = OLD.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'participant', OLD.id, 1 FROM sync_state WHERE event_id = OLD.event_id;
END;

-- Runs, queued and finished. Cone hits by station change the run row too (its cone total).
CREATE TRIGGER sync_runs_insert AFTER INSERT ON runs
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'run' AND row_id = NEW.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'run', NEW.id, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_runs_update AFTER UPDATE ON runs
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'run' AND row_id = NEW.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'run', NEW.id, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_runs_delete AFTER DELETE ON runs
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.event_id) AND kind = 'run' AND row_id = OLD.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'run', OLD.id, 1 FROM sync_state WHERE event_id = OLD.event_id;
END;

-- Cone hits by station, for a station change that keeps the same total.
CREATE TRIGGER sync_cone_hits_insert AFTER INSERT ON run_cone_hits
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = NEW.run_id) AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = NEW.run_id)) AND kind = 'run' AND row_id = NEW.run_id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'run', NEW.run_id, 0 FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = NEW.run_id);
END;

CREATE TRIGGER sync_cone_hits_delete AFTER DELETE ON run_cone_hits
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = OLD.run_id) AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = OLD.run_id)) AND kind = 'run' AND row_id = OLD.run_id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'run', OLD.run_id, 0 FROM sync_state WHERE event_id = (SELECT event_id FROM runs WHERE id = OLD.run_id);
END;

-- TTOD and the other stat cards.
CREATE TRIGGER sync_stats_insert AFTER INSERT ON event_stats
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'stats' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'stats', 0, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_stats_update AFTER UPDATE ON event_stats
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'stats' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'stats', 0, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER sync_stats_delete AFTER DELETE ON event_stats
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = OLD.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = OLD.event_id) AND kind = 'stats' AND row_id = 0;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'stats', 0, 1 FROM sync_state WHERE event_id = OLD.event_id;
END;

-- The season's year is the event's season heading. A changed year notes the event of every
-- published event in that season.
CREATE TRIGGER sync_seasons_year AFTER UPDATE OF year ON seasons
WHEN NEW.year IS NOT OLD.year
BEGIN
  DELETE FROM sync_outbox
  WHERE kind = 'event' AND row_id = 0 AND live_id IN (
    SELECT s.live_id FROM sync_state s JOIN events e ON e.id = s.event_id
    WHERE e.season_id = NEW.id AND s.enabled = 1);
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT s.club_id, s.event_id, s.live_id, 'event', 0, 0
  FROM sync_state s JOIN events e ON e.id = s.event_id
  WHERE e.season_id = NEW.id AND s.enabled = 1;
END;
