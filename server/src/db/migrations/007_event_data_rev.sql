-- SPDX-License-Identifier: AGPL-3.0-only
-- A counter per event that changes whenever its drivers or runs change (phase-04b, speed work).
-- The timing service keeps the live event in memory and compares this counter at the start of
-- each operation, so a registration edit (new driver, class change, deleted driver, deleted run
-- group) makes it read the event again. Triggers catch every writer, including foreign key
-- cascades, without each API route having to remember to tell the timing service.
-- The values come from one install-wide sequence, so they never repeat: an event that replaces a
-- deleted one (SQLite can hand out the same id again) never shows a value the service has seen.
ALTER TABLE events ADD COLUMN data_rev INTEGER NOT NULL DEFAULT 0;

CREATE TABLE data_rev_seq (n INTEGER NOT NULL);
INSERT INTO data_rev_seq (n) VALUES (0);

CREATE TRIGGER events_rev_insert AFTER INSERT ON events
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = NEW.id;
END;

CREATE TRIGGER participants_rev_insert AFTER INSERT ON participants
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = NEW.event_id;
END;

CREATE TRIGGER participants_rev_delete AFTER DELETE ON participants
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = OLD.event_id;
END;

-- Only the columns timing and results use: the cached results the timing service writes are left
-- out, so a rescore that moves 300 places doesn't raise the counter 300 times. A deleted run group
-- clears run_group_id, which fires this too.
CREATE TRIGGER participants_rev_update
AFTER UPDATE OF event_id, first_name, last_name, car_number, class_name, pax_class, pax_index_e4,
  is_ladies, is_fun, run_group_id, is_placeholder ON participants
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = NEW.event_id;
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = OLD.event_id AND OLD.event_id <> NEW.event_id;
END;

CREATE TRIGGER runs_rev_insert AFTER INSERT ON runs
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = NEW.event_id;
END;

CREATE TRIGGER runs_rev_delete AFTER DELETE ON runs
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = OLD.event_id;
END;

-- Every run update, so a second timing service on the same file (tests, a future tool) is seen too.
CREATE TRIGGER runs_rev_update AFTER UPDATE ON runs
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = NEW.event_id;
END;

CREATE TRIGGER run_groups_rev_delete AFTER DELETE ON event_run_groups
BEGIN
  UPDATE data_rev_seq SET n = n + 1;
  UPDATE events SET data_rev = (SELECT n FROM data_rev_seq) WHERE id = OLD.event_id;
END;
