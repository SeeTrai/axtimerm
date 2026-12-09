// SPDX-License-Identifier: AGPL-3.0-only
import { participantsRepo } from '../db/repos/participants.js';
import { workerCheckinsRepo } from '../db/repos/workerCheckins.js';

/**
 * The `reg` stream's snapshot: the entries and the worker station check-ins. Used when a client
 * joins and when a bulk change (import, run groups by class) resends everything.
 * @param {import('../db/sqlite.js').Db} db
 * @returns {(eventId: number) => { items: import('../db/repos/participants.js').Participant[], workers: import('../db/repos/workerCheckins.js').WorkerCheckin[] }}
 */
export function regSnapshotOf(db) {
  const participants = participantsRepo(db);
  const workers = workerCheckinsRepo(db);
  return (eventId) => ({
    items: participants.listByEvent(eventId),
    workers: workers.listByEvent(eventId),
  });
}
