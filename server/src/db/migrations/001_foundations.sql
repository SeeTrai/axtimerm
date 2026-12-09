-- SPDX-License-Identifier: AGPL-3.0-only
-- Migration 001: foundations (Phase 0, chunk P0.3). See conversion/data-model.md.
-- schema_migrations is created by the migration runner itself (server/src/db/migrate.js).

CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  actor       TEXT,                 -- username, 'worker:<role>', or 'system'
  club_id     INTEGER,
  event_id    INTEGER,
  action      TEXT NOT NULL,        -- e.g. 'run.time.change'
  detail_json TEXT
);
CREATE INDEX audit_log_event ON audit_log(event_id, at);
