-- SPDX-License-Identifier: AGPL-3.0-only
-- Live sync of multi-day events (phase-14 P14.7, conversion/sync-protocol.md "Multi-day events").
-- An entry's combined results (migration 015) go to the live server like its own results (and
-- again when its link to the day before changes, which moves its day bests), and a
-- day's event row (which carries the multi-day name, rules and every day's live id) is sent again
-- whenever any of that changes.

DROP TRIGGER sync_participants_update;
CREATE TRIGGER sync_participants_update AFTER UPDATE OF event_id, first_name, last_name, car_number, car_year, car_make, car_model,
  car_color, class_name, pax_class, pax_index_e4, is_ladies, is_fun, is_rookie, run_group_id,
  is_placeholder, best_ms, best_pax_ms, total_runs, counted_runs, total_cones, total_dnfs,
  total_reruns, rank_overall, rank_class, rank_pax, diff_overall_ms, diff_prev_overall_ms,
  diff_class_ms, diff_prev_class_ms, diff_pax_ms, diff_prev_pax_ms, class_points_e3, pax_points_e3,
  combined_ms, combined_pax_ms, combined_days, rank_combined_overall, diff_combined_overall_ms,
  diff_prev_combined_overall_ms, rank_combined_pax, diff_combined_pax_ms, diff_prev_combined_pax_ms,
  rank_combined_class, diff_combined_class_ms, diff_prev_combined_class_ms, combined_flags,
  previous_day_participant_id ON participants
WHEN EXISTS (SELECT 1 FROM sync_state WHERE event_id = NEW.event_id AND enabled = 1)
BEGIN
  DELETE FROM sync_outbox
  WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = NEW.event_id) AND kind = 'participant' AND row_id = NEW.id;
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT club_id, event_id, live_id, 'participant', NEW.id, 0 FROM sync_state WHERE event_id = NEW.event_id;
END;

-- A day joins, leaves or moves, or a day's name or date changes (each day's event row lists
-- every day's name and date): every published day of the old and the new multi-day event (and
-- this event) sends its event row again.
CREATE TRIGGER sync_events_multi_day AFTER UPDATE OF multi_day_id, day_number, name, date ON events
WHEN OLD.multi_day_id IS NOT NULL OR NEW.multi_day_id IS NOT NULL
BEGIN
  DELETE FROM sync_outbox
  WHERE kind = 'event' AND row_id = 0 AND live_id IN (
    SELECT s.live_id FROM sync_state s JOIN events e ON e.id = s.event_id
    WHERE s.enabled = 1 AND (e.id = NEW.id OR e.multi_day_id IN (OLD.multi_day_id, NEW.multi_day_id)));
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT s.club_id, s.event_id, s.live_id, 'event', 0, 0 FROM sync_state s JOIN events e ON e.id = s.event_id
  WHERE s.enabled = 1 AND (e.id = NEW.id OR e.multi_day_id IN (OLD.multi_day_id, NEW.multi_day_id));
END;

-- The multi-day name or rules change: every published day sends its event row again.
CREATE TRIGGER sync_multi_day_update AFTER UPDATE OF name, points_from, missing_day ON multi_day_events
BEGIN
  DELETE FROM sync_outbox
  WHERE kind = 'event' AND row_id = 0 AND live_id IN (
    SELECT s.live_id FROM sync_state s JOIN events e ON e.id = s.event_id
    WHERE s.enabled = 1 AND e.multi_day_id = NEW.id);
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT s.club_id, s.event_id, s.live_id, 'event', 0, 0 FROM sync_state s JOIN events e ON e.id = s.event_id
  WHERE s.enabled = 1 AND e.multi_day_id = NEW.id;
END;

-- A day is published or paused: the other published days send their event row again, since it
-- names each day's live id (null for a day not published).
CREATE TRIGGER sync_state_multi_day_insert AFTER INSERT ON sync_state
WHEN (SELECT multi_day_id FROM events WHERE id = NEW.event_id) IS NOT NULL
BEGIN
  DELETE FROM sync_outbox
  WHERE kind = 'event' AND row_id = 0 AND live_id IN (
    SELECT s.live_id FROM sync_state s JOIN events e ON e.id = s.event_id
    WHERE s.enabled = 1 AND s.event_id <> NEW.event_id
      AND e.multi_day_id = (SELECT multi_day_id FROM events WHERE id = NEW.event_id));
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT s.club_id, s.event_id, s.live_id, 'event', 0, 0 FROM sync_state s JOIN events e ON e.id = s.event_id
  WHERE s.enabled = 1 AND s.event_id <> NEW.event_id
    AND e.multi_day_id = (SELECT multi_day_id FROM events WHERE id = NEW.event_id);
END;

CREATE TRIGGER sync_state_multi_day_update AFTER UPDATE OF enabled ON sync_state
WHEN OLD.enabled <> NEW.enabled AND (SELECT multi_day_id FROM events WHERE id = NEW.event_id) IS NOT NULL
BEGIN
  DELETE FROM sync_outbox
  WHERE kind = 'event' AND row_id = 0 AND live_id IN (
    SELECT s.live_id FROM sync_state s JOIN events e ON e.id = s.event_id
    WHERE s.enabled = 1 AND s.event_id <> NEW.event_id
      AND e.multi_day_id = (SELECT multi_day_id FROM events WHERE id = NEW.event_id));
  INSERT INTO sync_outbox (club_id, event_id, live_id, kind, row_id, deleted)
  SELECT s.club_id, s.event_id, s.live_id, 'event', 0, 0 FROM sync_state s JOIN events e ON e.id = s.event_id
  WHERE s.enabled = 1 AND s.event_id <> NEW.event_id
    AND e.multi_day_id = (SELECT multi_day_id FROM events WHERE id = NEW.event_id);
END;

-- Days already published before this upgrade send their whole event next, so the live server gets
-- the multi-day fields at once.
UPDATE sync_state SET needs_full = 1, full_gen = full_gen + 1
WHERE event_id IN (SELECT id FROM events WHERE multi_day_id IS NOT NULL);
