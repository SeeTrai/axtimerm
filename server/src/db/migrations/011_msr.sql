-- SPDX-License-Identifier: AGPL-3.0-only
-- MotorsportReg integration (phase-11 P11.1). A club that turns it on has one row here: the MSR
-- admin login and organization it imports from. The password is sealed with the data folder's
-- secret.key (server/src/integrations/secretBox.js), since RM has to send it on to MSR; the key
-- is not in the database or in backups. No row means the integration is off for that club, and
-- nothing about MSR shows in its screens.

CREATE TABLE msr_clubs (
  club_id          INTEGER PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  username         TEXT NOT NULL,
  password_sealed  TEXT NOT NULL,
  organization_id  TEXT NOT NULL,
  updated_at       INTEGER NOT NULL
);
