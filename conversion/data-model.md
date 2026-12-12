# Data model (SQLite)

The schema is built up one migration per phase, so each phase only adds what it needs. This file is the target picture. The SQL in each phase plan is the source of truth for that migration.

Conventions (see [conventions.md](conventions.md) §3–4): integer ids, integer milliseconds for times, `pax_index_e4` for PAX, epoch-ms `*_at` timestamps, `YYYY-MM-DD` dates, `*_json` for display-only nested data, `legacy_id` for rows imported from rm.

## Entity overview
```
clubs ─┬─< users ──< sessions
       ├─< members ──< member_cars
       ├─< seasons ──< season_classes      (class + PAX table per season)
       │            └─< season_points_table (position → points, class and PAX)
       └─< events ─┬─< event_run_groups
                   ├─< event_worker_pins
                   ├─< participants ──< runs ──< run_cone_hits
                   ├─< worker_checkins
                   ├─< timer_events        (raw hardware/manual time log)
                   └── event_stats         (TTOD etc., cached)
settings (key/value)   audit_log   schema_migrations
```

## Migration 001 — foundations (Phase 0)
`schema_migrations` is created by the migration runner (`server/src/db/migrate.js`) before any migration runs, so `001_foundations.sql` holds only `settings` and `audit_log`.
```sql
CREATE TABLE schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  INTEGER NOT NULL
);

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
```

## Migration 002 — clubs, users, sessions (Phase 1)
*As built (P1.1):* `sessions.id` stores the SHA-256 of the cookie token, never the token itself; a partial unique index `users_owner_username` keeps owner usernames unique (UNIQUE treats NULL `club_id`s as distinct); and `sessions_user` indexes `user_id` for "log out everywhere". Role keys are snake_case (`club_admin`, `time_keeper`, … plus `owner`).
```sql
CREATE TABLE clubs (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  short_name         TEXT NOT NULL UNIQUE,        -- used in URLs, lowercase slug
  unique_number_per_class INTEGER NOT NULL DEFAULT 0,
  default_cone_penalty_ms INTEGER NOT NULL DEFAULT 2000,
  settings_json      TEXT NOT NULL DEFAULT '{}',   -- { workerStations?: string[] } (P3.7)
  legacy_id          TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

CREATE TABLE users (
  id             INTEGER PRIMARY KEY,
  club_id        INTEGER REFERENCES clubs(id) ON DELETE CASCADE,  -- NULL = system admin
  username       TEXT NOT NULL COLLATE NOCASE,
  display_name   TEXT,
  email          TEXT,
  password_hash  TEXT,               -- 'scrypt$N$r$p$salt$hash'; NULL = must set on next login
  role           TEXT NOT NULL,      -- see Phase 1 roles
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled       INTEGER NOT NULL DEFAULT 0,
  legacy_id      TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (club_id, username)
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,      -- 32 random bytes, base64url
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
  worker_pin_id INTEGER,              -- set for event worker sessions (Phase 3)
  club_id      INTEGER,
  event_id     INTEGER,               -- set when the session is scoped to one event
  role         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT
);
CREATE INDEX sessions_expires ON sessions(expires_at);
```

## Migration 003 — members, seasons, classes (Phase 2)
```sql
CREATE TABLE members (
  id               INTEGER PRIMARY KEY,
  club_id          INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  first_name       TEXT NOT NULL,
  last_name        TEXT NOT NULL,
  club_member_no   TEXT NOT NULL DEFAULT '',
  is_member        INTEGER NOT NULL DEFAULT 0,
  membership_expires_on TEXT,                   -- YYYY-MM-DD
  dedicated_number TEXT NOT NULL DEFAULT '',
  dedicated_class  TEXT NOT NULL DEFAULT '',
  last_class       TEXT NOT NULL DEFAULT '',
  email            TEXT NOT NULL DEFAULT '',
  region           TEXT NOT NULL DEFAULT '',
  msr_id           TEXT NOT NULL DEFAULT '',
  contact_json     TEXT NOT NULL DEFAULT '{}',  -- addresses, phones, extra emails, sponsors
  total_events     INTEGER NOT NULL DEFAULT 0,  -- cached
  total_runs       INTEGER NOT NULL DEFAULT 0,  -- cached
  legacy_id        TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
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

CREATE TABLE seasons (
  id                    INTEGER PRIMARY KEY,
  club_id               INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  year                  INTEGER NOT NULL,
  cone_penalty_ms       INTEGER NOT NULL DEFAULT 2000,
  total_events          INTEGER NOT NULL DEFAULT 0,  -- planned events in the season
  class_max_events      INTEGER NOT NULL DEFAULT 0,  -- best N events count (0 = all)
  pax_max_events        INTEGER NOT NULL DEFAULT 0,
  events_to_qualify     INTEGER NOT NULL DEFAULT 0,
  class_points_method   TEXT NOT NULL DEFAULT 'table',   -- 'table' | 'besttimediffpct'
  time_calc_method      TEXT NOT NULL DEFAULT 'best',    -- 'best' | 'sum_best_per_session' | 'sum_all'
  min_class_points      INTEGER NOT NULL DEFAULT 0,
  min_pax_points        INTEGER NOT NULL DEFAULT 0,
  standings_tie_rule    TEXT NOT NULL DEFAULT 'rm',    -- 'rm' | 'finishes' (009): how tied season totals rank
  legacy_id             TEXT,
  UNIQUE (club_id, year)
);

CREATE TABLE season_classes (
  id            INTEGER PRIMARY KEY,
  season_id     INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,          -- e.g. 'SS', 'STR', 'L-STR', 'FUN'
  pax_class     TEXT NOT NULL DEFAULT '',  -- grouping class; '' = compete on raw time within own class
  pax_index_e4  INTEGER NOT NULL DEFAULT 10000,
  category      TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  is_ladies     INTEGER NOT NULL DEFAULT 0,
  is_stock      INTEGER NOT NULL DEFAULT 0,
  is_fun        INTEGER NOT NULL DEFAULT 0,  -- excluded from PAX (rm: name contains 'fun')
  include_in_points INTEGER NOT NULL DEFAULT 1,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (season_id, name)
);

CREATE TABLE season_points_table (
  season_id  INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  board      TEXT NOT NULL,            -- 'class' | 'pax'
  position   INTEGER NOT NULL,
  points     INTEGER NOT NULL,
  PRIMARY KEY (season_id, board, position)
);
```

## Migration 004 — events, registration, workers (Phase 3)
```sql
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
  results_settled     INTEGER NOT NULL DEFAULT 0,  -- keep the results as published: never rescored (017)
  data_rev            INTEGER NOT NULL DEFAULT 0,  -- set by triggers from the install-wide data_rev_seq whenever the event's drivers or runs change (007), so values never repeat; the timing service's in-memory copy checks it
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
  tech_note      TEXT NOT NULL DEFAULT '',   -- added in 005 (P3.6)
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
  kind           TEXT NOT NULL,      -- 'assigned' (from driver check-in) | 'checked_in' (reported)
  at             INTEGER NOT NULL
);
CREATE INDEX worker_checkins_event ON worker_checkins(event_id, session);
```

## Migration 005 — runs and timing (Phase 4B)
As built this is `006_runs_timing.sql` (005 became the P3.6 tech note). `timer_events.source` also allows `keeper`, and `kind` also `clear` (P4B.2). Migration `008_timer_remove_start.sql` adds `timer_events.start_id` and the kind `remove_start` (the Time Keeper's **Left course**, which takes the start with that timer event id off course).

```sql
CREATE TABLE runs (
  id                 INTEGER PRIMARY KEY,
  event_id           INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  participant_id     INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  run_number         INTEGER NOT NULL,            -- order within the event
  driver_run_number  INTEGER NOT NULL,            -- 1..n for this driver, skipping reruns
  session            INTEGER NOT NULL,
  run_group_id       INTEGER REFERENCES event_run_groups(id) ON DELETE SET NULL,
  status             TEXT NOT NULL CHECK (status IN ('Q','F')),
  raw_ms             INTEGER NOT NULL DEFAULT 0,
  cones              INTEGER NOT NULL DEFAULT 0,
  penalty            TEXT NOT NULL DEFAULT '' CHECK (penalty IN ('','dnf','off','rerun')),
  total_ms           INTEGER NOT NULL DEFAULT 0,  -- derived
  pax_ms             INTEGER NOT NULL DEFAULT 0,  -- derived
  splits_json        TEXT NOT NULL DEFAULT '[]',  -- split times in ms
  finished_at        INTEGER,
  -- snapshot after this run (for announcer)
  rank_overall       INTEGER NOT NULL DEFAULT 0,
  rank_class         INTEGER NOT NULL DEFAULT 0,
  rank_pax           INTEGER NOT NULL DEFAULT 0,
  rank_overall_change INTEGER NOT NULL DEFAULT 0,
  rank_class_change  INTEGER NOT NULL DEFAULT 0,
  rank_pax_change    INTEGER NOT NULL DEFAULT 0,
  time_off_best_ms   INTEGER NOT NULL DEFAULT 0,
  time_off_pax_ms    INTEGER NOT NULL DEFAULT 0,
  legacy_id          TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE UNIQUE INDEX runs_event_number ON runs(event_id, run_number);
CREATE INDEX runs_event_status ON runs(event_id, status, run_number);
CREATE INDEX runs_participant ON runs(participant_id, run_number);

CREATE TABLE run_cone_hits (
  run_id   INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  station  INTEGER NOT NULL,   -- 0 = unspecified
  cones    INTEGER NOT NULL CHECK (cones > 0),
  PRIMARY KEY (run_id, station)
);

CREATE TABLE timer_events (           -- every time received, matched or not (rm: 'times')
  id          INTEGER PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,          -- 'hardware' | 'manual' | 'replay' (also 'keeper', and 'import' for times from an RM 2.x backup, P9.2)
  kind        TEXT NOT NULL,          -- 'start' | 'finish' | 'split' | 'time' | 'reset_start' | 'reset_finish'
  raw_ms      INTEGER,
  stamp       TEXT,                   -- device clock stamp
  run_id      INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  at          INTEGER NOT NULL
);
CREATE INDEX timer_events_event ON timer_events(event_id, at);

CREATE TABLE event_stats (            -- TTOD and fun stats, recomputed with rankings
  event_id    INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  stats_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
```

## Season standings (Phase 7): no table
Planned as a `season_points` table (one row per season, board, class, member and event). As built in P7.2 there is no such table: each participant row already holds its event's `class_points_e3`, `pax_points_e3`, `rank_class` and `rank_pax`, kept current by the timing service, so standings (totals, drops, rank, prior rank) are computed on request from the season's counting events. This replaces rm's 40 hard-coded `eventN` fields and its stored boards, which went stale after corrections.

## Migration 010 — live sync (Phase 10, P10.1)
`sync_clubs` (one club key per club), `sync_state` (one row per event published to the live server: its `live_id` UUID, on or paused, `needs_full`, public URL, last send and error) and `sync_outbox` (one row per waiting change, `UNIQUE (live_id, kind, row_id)`, id `AUTOINCREMENT` so a change id is never handed out twice). Triggers on `events`, `event_run_groups`, `participants` (results-sheet columns only), `runs`, `run_cone_hits` and `event_stats` fill the outbox for published events only. A published event that is deleted leaves one `event` removal row behind (the outbox has no foreign keys for that reason). Details and the wire format in [sync-protocol.md](sync-protocol.md).

## Migration 011 — MotorsportReg (Phase 11, P11.1)
`sync_links` (P10.7a, migration 012): at most one link under way per club, a `pairing` (the pairing code, its poll secret, which never leaves RM's server, live's approval URL) or a `code` (a connect code typed in from live), with its status (`waiting`, `review`, `expired`, `cancelled`, `refused`), the last message, when to ask live next and when it expires. The row goes when the key arrives or someone cancels. `sync_clubs` gains `live_name` and `live_url`, the club on live a key belongs to. `sync_rm2_keys`: a club's RM 2.3 cloud key from an RM 2.3 import (P10.7c), sent with a pairing as `rm2CloudKey` so approving it claims the club's old cloud backups; kept in the database like the club key (so a spare computer restored from a backup has it too). This computer's install id is not in the database: it is `install.id` in the data folder (`server/src/install.js`), so a restored backup doesn't pose as the first computer.

`msr_clubs`: one row per club that turned the MotorsportReg integration on (MSR admin username, `password_sealed`, `organization_id`). The password is sealed with AES-256-GCM using `secret.key` in the data folder (`server/src/integrations/secretBox.js`), which is neither in the database nor in backups, so a database restored on another computer can't open it and the club enters the password again. No row means the integration is off for that club.

## Migration 013 — change log (Phase 12, P12.1)
`replica_log`: one row per write transaction, `seq` (the change number), `term` (0 until standby takeovers, P12.8), `at`, `changeset` (an SQLite session changeset of every row the transaction changed, rows changed by triggers and cascades included), `counters` (the `sqlite_sequence` rows as JSON, which sessions don't record) and `hash` (SHA-256 of the previous entry's hash, the changeset and the counters). Written by `db/changeLog.js` in the same transaction as the change; kept a day, at most a week and 256 MB. A full demo season (150 members, 8 events, 2,888 runs) made 6,689 entries, 13.8 MB. `data_rev_seq` is rebuilt with a primary key (`id = 1`), since sessions skip tables without one; a test keeps every table keyed. The timer settings (`settings` key `hardware`) are stored per computer from now on, as `hardware@<install id>`, read from the shared key until a computer saves its own.

## Migration 014 — multi-day events (Phase 14, P14.1)
`multi_day_events` (club, season, `name`, `points_from` `'combined'`|`'each_day'`, `missing_day` `'unranked'`|`'after'`) links events as days of one competition. `events.multi_day_id` and `events.day_number` (1, 2, … within it, unique; 0 when not a day). `participants.previous_day_participant_id`: the same driver's entry on the day before (unique where set, so an entry is the previous day of at most one other). Unlinking or deleting a day bridges the chain: next-day entries that pointed at it point at its entries' previous day entries, or at nothing. See [phase-14-multi-day-events.md](phase-14-multi-day-events.md).

## Migration 015 — combined results (Phase 14, P14.4)
Cached combined results on `participants`, filled on day 2 and later of a multi-day event, 0 elsewhere: `combined_ms`, `combined_pax_ms`, `combined_days` (days with a time), `rank_combined_overall|pax|class` and their `diff_combined_*_ms` / `diff_prev_combined_*_ms` gaps, and `combined_flags` (1 changed class, 2 missing a day). The timing service writes them (`services/combined.js`); like the day's own cached results they don't raise the data counter. Live sync picks them up in P14.7.

## Migration 016 — multi-day live sync (Phase 14, P14.7)
Recreates `sync_participants_update` with the combined columns of migration 015, and adds triggers that queue a published day's `event` row when its multi-day link or day number changes, when the multi-day name or rules change, and when another day of it is published or paused (the row names every day's live id).

## Sizing
A busy club season is about 15 events × 150 drivers × 8 runs, which is 18,000 runs a year. Ten years is under 200,000 rows in `runs`, a database of tens of MB. SQLite handles this trivially, and re-ranking one event (≤ 300 participants, ≤ 3,000 runs) takes single-digit milliseconds.
