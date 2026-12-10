-- SPDX-License-Identifier: AGPL-3.0-only
-- The change log (phase 12, P12.1; conversion/phase-12-standby-usb-backup.md "One change log").
-- Every write transaction records what it changed, as an SQLite session changeset, in this table
-- in the same transaction, so a copy of the database (a USB stick, a standby computer) can be
-- brought up to date with "every change after #N". `seq` is the change number. `hash` chains each
-- entry to the one before it (SHA-256 of the previous hash, the changeset and the counters), so a
-- copy can tell "behind" from "went a different way". `counters` holds the sqlite_sequence rows
-- (AUTOINCREMENT counters) as JSON: sessions don't record that table, and live sync's change ids
-- come from it (syncRepo.nextChangeId). `term` goes up at each standby takeover (P12.8).
CREATE TABLE replica_log (
  seq        INTEGER PRIMARY KEY,
  term       INTEGER NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL,
  hash       BLOB NOT NULL,
  changeset  BLOB NOT NULL,
  counters   TEXT NOT NULL
);
CREATE INDEX replica_log_at ON replica_log(at);

-- Sessions skip tables without a primary key, so migration 007's counter would never reach a
-- copy. Rebuilt with one, keeping its value. Not with ALTER TABLE ... RENAME: SQLite checks the
-- triggers that use the table while renaming and refuses, so it is dropped and created again
-- under the same name (the triggers find it by name when they next run).
CREATE TEMP TABLE data_rev_seq_keep AS SELECT n FROM data_rev_seq;
DROP TABLE data_rev_seq;
CREATE TABLE data_rev_seq (
  id  INTEGER PRIMARY KEY CHECK (id = 1),
  n   INTEGER NOT NULL
);
INSERT INTO data_rev_seq (id, n) SELECT 1, COALESCE(MAX(n), 0) FROM data_rev_seq_keep;
DROP TABLE data_rev_seq_keep;
