-- SPDX-License-Identifier: AGPL-3.0-only
-- Migration 002: clubs, users, sessions (Phase 1, chunk P1.1). See conversion/data-model.md.

CREATE TABLE clubs (
  id                      INTEGER PRIMARY KEY,
  name                    TEXT NOT NULL,
  short_name              TEXT NOT NULL UNIQUE,   -- used in URLs, lowercase slug
  unique_number_per_class INTEGER NOT NULL DEFAULT 0,
  default_cone_penalty_ms INTEGER NOT NULL DEFAULT 2000,
  settings_json           TEXT NOT NULL DEFAULT '{}',
  legacy_id               TEXT,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL
);

CREATE TABLE users (
  id                   INTEGER PRIMARY KEY,
  club_id              INTEGER REFERENCES clubs(id) ON DELETE CASCADE,  -- NULL = system owner
  username             TEXT NOT NULL COLLATE NOCASE,
  display_name         TEXT,
  email                TEXT,
  password_hash        TEXT,          -- 'scrypt$N$r$p$salt$hash'; NULL = must set on next login
  role                 TEXT NOT NULL, -- server/src/auth/permissions.js ROLES
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled             INTEGER NOT NULL DEFAULT 0,
  legacy_id            TEXT,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL,
  UNIQUE (club_id, username)
);
-- UNIQUE treats NULLs as distinct, so owners (club_id NULL) need their own index.
CREATE UNIQUE INDEX users_owner_username ON users(username) WHERE club_id IS NULL;

CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,  -- SHA-256 of the cookie token (base64url); the token itself is never stored
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  worker_pin_id INTEGER,           -- set for event worker sessions (Phase 3)
  club_id       INTEGER,
  event_id      INTEGER,           -- set when the session is scoped to one event
  role          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  user_agent    TEXT
);
CREATE INDEX sessions_expires ON sessions(expires_at);
CREATE INDEX sessions_user ON sessions(user_id);
