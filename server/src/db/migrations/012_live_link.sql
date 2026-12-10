-- SPDX-License-Identifier: AGPL-3.0-only
-- Linking an install to a club on live.axti.me (phase-10 P10.7a; conversion/sync-protocol.md
-- "Linking an install"). A club has at most one link under way: a pairing RM started (it polls
-- for the key with the poll secret, which never leaves RM's server) or a connect code someone
-- typed in (redeemed once live can be reached). The row goes away when the key arrives, or
-- when someone cancels; an expired or refused one stays so the page can say what happened.

CREATE TABLE sync_links (
  club_id      INTEGER PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('pairing', 'code')),
  code         TEXT NOT NULL,
  poll_secret  TEXT,
  url          TEXT,
  -- The computer that started a pairing: live ties a pairing to the install id sent with it, so
  -- a database restored onto another computer must not go on polling it there.
  install_id   TEXT,
  status       TEXT NOT NULL CHECK (status IN ('waiting', 'review', 'expired', 'cancelled', 'refused')),
  message      TEXT,
  offline      INTEGER NOT NULL DEFAULT 0 CHECK (offline IN (0, 1)),
  interval_ms  INTEGER NOT NULL,
  next_at      INTEGER NOT NULL,
  expires_at   INTEGER,
  started_at   INTEGER NOT NULL
);

-- The club on live that a key belongs to, as live named it when the key came (or the key was
-- tested), for the club settings card.
ALTER TABLE sync_clubs ADD COLUMN live_name TEXT;
ALTER TABLE sync_clubs ADD COLUMN live_url TEXT;

-- A club's RM 2.3 cloud key, kept from an RM 2.3 import (P10.7c). It goes with a pairing
-- (`rm2CloudKey`), so approving it on live also claims the club's old cloud backups. Stored like
-- the club key in sync_clubs, and for the same reason: a backup restored on the club's spare
-- computer brings it along.
CREATE TABLE sync_rm2_keys (
  club_id     INTEGER PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  cloud_key   TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
