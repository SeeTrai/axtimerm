// SPDX-License-Identifier: AGPL-3.0-only

// Carry the day before's entries into a later day of a multi-day event (phase-14, P14.2), and link
// a newly registered entry to the same driver's entry on the day before.

import { multiDayRepo } from '../db/repos/multiDay.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { matchPreviousDay, planCarryOver } from '../domain/multiDay/entries.js';

/**
 * @typedef {object} CarryOverResult
 * @property {number} created New entries copied from the day before.
 * @property {number} linked Entries of this day linked to theirs on the day before.
 * @property {{ name: string, carNumber: string, reason: string }[]} skipped
 */

/** @param {import('../db/sqlite.js').Db} db */
export function carryOverService(db) {
  const participants = participantsRepo(db);
  const multiDay = multiDayRepo(db);
  const runGroups = runGroupsRepo(db);

  /**
   * The event before this one in its multi-day event, or null on day 1 and outside one.
   * @param {{ id: number, multiDayId: number | null, dayNumber: number }} event
   * @returns {number | null}
   */
  function previousEventId(event) {
    if (event.multiDayId === null || event.dayNumber < 2) return null;
    const group = multiDay.getById(event.multiDayId);
    return group?.days.find((d) => d.dayNumber === event.dayNumber - 1)?.eventId ?? null;
  }

  return {
    previousEventId,

    /**
     * Copy every entry of the day before that has no entry here yet, and link the ones that do.
     * Check-in starts again every day; paid and tech carry unless switched off. Call it inside a
     * transaction.
     * @param {{ id: number, multiDayId: number | null, dayNumber: number, uniqueNumberPerClass: boolean }} event
     * @param {{ keepPaid?: boolean, keepTech?: boolean }} [options]
     * @returns {CarryOverResult}
     */
    carryOver(event, { keepPaid = true, keepTech = true } = {}) {
      const fromId = previousEventId(event);
      /** @type {CarryOverResult} */
      const result = { created: 0, linked: 0, skipped: [] };
      if (fromId === null) return result;
      const previous = participants.listByEvent(fromId);
      const plan = planCarryOver(previous, participants.listByEvent(event.id));
      for (const { id, previousId } of plan.link) {
        participants.setPreviousDay(id, previousId);
        result.linked += 1;
      }
      // Run groups are matched by name: the next day was copied from this one.
      const groupName = new Map(runGroups.list(fromId).map((g) => [g.id, g.name]));
      const groupHere = new Map(runGroups.list(event.id).map((g) => [g.name, g.id]));
      for (const p of plan.create) {
        const [taken] = participants.withNumber(event.id, p.carNumber, {
          className: p.className,
          uniquePerClass: event.uniqueNumberPerClass,
        });
        if (taken) {
          result.skipped.push({
            name: `${p.firstName} ${p.lastName}`,
            carNumber: p.carNumber,
            reason: `Car ${p.carNumber} is already ${taken.firstName} ${taken.lastName}’s here`,
          });
          continue;
        }
        const id = participants.create({
          eventId: event.id,
          memberId: p.memberId,
          firstName: p.firstName,
          lastName: p.lastName,
          carNumber: p.carNumber,
          carYear: p.carYear,
          carMake: p.carMake,
          carModel: p.carModel,
          carColor: p.carColor,
          className: p.className,
          paxClass: p.paxClass,
          paxIndexE4: p.paxIndexE4,
          isLadies: p.isLadies,
          isFun: p.isFun,
          runGroupId:
            p.runGroupId === null
              ? null
              : (groupHere.get(groupName.get(p.runGroupId) ?? '') ?? null),
          paid: keepPaid && p.paid,
          teched: keepTech && p.teched,
          techNote: keepTech ? p.techNote : '',
          isRookie: p.isRookie,
          workerRole: p.workerRole,
          externalId: p.externalId,
          notes: p.notes,
        });
        participants.setPreviousDay(id, p.id);
        result.created += 1;
      }
      return result;
    },

    /**
     * Link a new entry to its entry on the day before when exactly one fits (same member, else
     * same name and car number). Call it inside a transaction.
     * @param {{ id: number, multiDayId: number | null, dayNumber: number }} event
     * @param {number} participantId
     * @returns {number | null} The linked entry, or null.
     */
    autoLink(event, participantId) {
      const fromId = previousEventId(event);
      if (fromId === null) return null;
      const entry = participants.getById(participantId);
      if (!entry || entry.previousDayParticipantId !== null) return null;
      const taken = new Set(
        participants
          .listByEvent(event.id)
          .flatMap((p) =>
            p.previousDayParticipantId === null ? [] : [p.previousDayParticipantId],
          ),
      );
      const previousId = matchPreviousDay(entry, participants.listByEvent(fromId), taken);
      if (previousId !== null) participants.setPreviousDay(participantId, previousId);
      return previousId;
    },
  };
}
