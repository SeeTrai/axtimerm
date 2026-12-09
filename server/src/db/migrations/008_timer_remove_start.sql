-- SPDX-License-Identifier: AGPL-3.0-only
-- "Left course" (phase 5, Time Keeper): a car that drives off without finishing is taken off the
-- on-course list by a `remove_start` timer event. It names the start it removes by that start's
-- timer event id, so the on-course list rebuilt after a restart drops the same car.
ALTER TABLE timer_events ADD COLUMN start_id INTEGER REFERENCES timer_events(id) ON DELETE SET NULL;
