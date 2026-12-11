// SPDX-License-Identifier: AGPL-3.0-only

// Multi-day events (phase-14, P14.1): a record that links events as days of one competition, in
// order, and the links between one driver's entries on consecutive days.

/** @typedef {'combined' | 'each_day'} PointsFrom */
/** @typedef {'unranked' | 'after'} MissingDayRule */

/**
 * @typedef {object} MultiDayDay
 * @property {number} eventId
 * @property {number} dayNumber 1, 2, …
 * @property {string} date YYYY-MM-DD
 * @property {string} name
 */

/**
 * @typedef {object} MultiDay
 * @property {number} id
 * @property {number} clubId
 * @property {number} seasonId
 * @property {string} name
 * @property {PointsFrom} pointsFrom
 * @property {MissingDayRule} missingDay
 * @property {MultiDayDay[]} days In day order.
 */

/** @param {import('../sqlite.js').Db} db */
export function multiDayRepo(db) {
  /** @param {number} id @returns {MultiDayDay[]} */
  const daysOf = (id) =>
    db
      .prepare(
        `SELECT id, day_number, date, name FROM events WHERE multi_day_id = ?
         ORDER BY day_number`,
      )
      .all(id)
      .map((row) => ({
        eventId: Number(row.id),
        dayNumber: Number(row.day_number),
        date: String(row.date),
        name: String(row.name),
      }));

  return {
    /** @param {number} id @returns {MultiDay | null} */
    getById(id) {
      const row = db
        .prepare(
          `SELECT id, club_id, season_id, name, points_from, missing_day FROM multi_day_events
           WHERE id = ?`,
        )
        .get(id);
      if (!row) return null;
      return {
        id: Number(row.id),
        clubId: Number(row.club_id),
        seasonId: Number(row.season_id),
        name: String(row.name),
        pointsFrom: /** @type {PointsFrom} */ (row.points_from),
        missingDay: /** @type {MissingDayRule} */ (row.missing_day),
        days: daysOf(id),
      };
    },

    /**
     * The multi-day event an event is a day of.
     * @param {number} eventId
     * @returns {MultiDay | null}
     */
    getForEvent(eventId) {
      const row = db.prepare('SELECT multi_day_id FROM events WHERE id = ?').get(eventId);
      return row?.multi_day_id == null ? null : this.getById(Number(row.multi_day_id));
    },

    /**
     * Start a multi-day event with this event as day 1.
     * @param {{ eventId: number, clubId: number, seasonId: number, name: string }} input
     * @returns {MultiDay}
     */
    create({ eventId, clubId, seasonId, name }) {
      return db.transaction(() => {
        const now = db.clock();
        const { lastInsertRowid } = db
          .prepare(
            `INSERT INTO multi_day_events (club_id, season_id, name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(clubId, seasonId, name, now, now);
        const id = Number(lastInsertRowid);
        db.prepare('UPDATE events SET multi_day_id = ?, day_number = 1 WHERE id = ?').run(
          id,
          eventId,
        );
        return /** @type {MultiDay} */ (this.getById(id));
      });
    },

    /**
     * Add an event as the next day.
     * @param {number} id
     * @param {number} eventId
     * @returns {MultiDay}
     */
    appendDay(id, eventId) {
      return db.transaction(() => {
        const next = daysOf(id).length + 1;
        db.prepare('UPDATE events SET multi_day_id = ?, day_number = ? WHERE id = ?').run(
          id,
          next,
          eventId,
        );
        db.prepare('UPDATE multi_day_events SET updated_at = ? WHERE id = ?').run(db.clock(), id);
        return /** @type {MultiDay} */ (this.getById(id));
      });
    },

    /**
     * @param {number} id
     * @param {{ name?: string, pointsFrom?: PointsFrom, missingDay?: MissingDayRule }} changes
     * @returns {MultiDay | null}
     */
    update(id, { name, pointsFrom, missingDay }) {
      /** @type {[string, string][]} */
      const pairs = [];
      if (name !== undefined) pairs.push(['name', name]);
      if (pointsFrom !== undefined) pairs.push(['points_from', pointsFrom]);
      if (missingDay !== undefined) pairs.push(['missing_day', missingDay]);
      db.prepare(
        `UPDATE multi_day_events SET ${[...pairs.map(([col]) => `${col} = ?`), 'updated_at = ?'].join(', ')}
         WHERE id = ?`,
      ).run(...pairs.map(([, value]) => value), db.clock(), id);
      return this.getById(id);
    },

    /**
     * Take an event out of its multi-day event. The entry chain is bridged first: an entry on the
     * next day that pointed at one of this day's entries now points at that entry's own previous
     * day entry, or at nothing. The days after it move up one, and a multi-day event left with
     * one day ends.
     * @param {number} eventId
     * @returns {{ multiDayId: number | null, linksChanged: number }}
     */
    leave(eventId) {
      return db.transaction(() => {
        const row = db.prepare('SELECT multi_day_id FROM events WHERE id = ?').get(eventId);
        if (row?.multi_day_id == null) return { multiDayId: null, linksChanged: 0 };
        const id = Number(row.multi_day_id);

        const bridges = db
          .prepare(
            `SELECT n.id AS id, p.previous_day_participant_id AS prev
             FROM participants n JOIN participants p ON p.id = n.previous_day_participant_id
             WHERE p.event_id = ?`,
          )
          .all(eventId);
        // Clear this day's own links first: the bridged entries take them over, and each entry
        // may be the previous day entry of only one other.
        const cleared = Number(
          db
            .prepare(
              `UPDATE participants SET previous_day_participant_id = NULL
               WHERE event_id = ? AND previous_day_participant_id IS NOT NULL`,
            )
            .run(eventId).changes,
        );
        const relink = db.prepare(
          'UPDATE participants SET previous_day_participant_id = ? WHERE id = ?',
        );
        for (const b of bridges) {
          relink.run(b.prev == null ? null : Number(b.prev), Number(b.id));
        }

        db.prepare('UPDATE events SET multi_day_id = NULL, day_number = 0 WHERE id = ?').run(
          eventId,
        );
        const rest = daysOf(id);
        if (rest.length < 2) {
          // One day is not a multi-day event. Its entries have no previous day left.
          for (const day of rest) {
            db.prepare(
              'UPDATE participants SET previous_day_participant_id = NULL WHERE event_id = ?',
            ).run(day.eventId);
            db.prepare('UPDATE events SET multi_day_id = NULL, day_number = 0 WHERE id = ?').run(
              day.eventId,
            );
          }
          db.prepare('DELETE FROM multi_day_events WHERE id = ?').run(id);
          return { multiDayId: null, linksChanged: cleared + bridges.length };
        }
        // Number the days again, 1..n, by way of negative numbers so the unique index never
        // sees two days with one number.
        const setNumber = db.prepare('UPDATE events SET day_number = ? WHERE id = ?');
        for (const [i, day] of rest.entries()) setNumber.run(-(i + 1), day.eventId);
        for (const [i, day] of rest.entries()) setNumber.run(i + 1, day.eventId);
        db.prepare('UPDATE multi_day_events SET updated_at = ? WHERE id = ?').run(db.clock(), id);
        return { multiDayId: id, linksChanged: cleared + bridges.length };
      });
    },

    /** Every multi-day event's id. @returns {number[]} */
    allIds() {
      return db
        .prepare('SELECT id FROM multi_day_events ORDER BY id')
        .all()
        .map((row) => Number(row.id));
    },

    /** Multi-day events of a club. @param {number} clubId @returns {MultiDay[]} */
    listByClub(clubId) {
      return db
        .prepare('SELECT id FROM multi_day_events WHERE club_id = ? ORDER BY id')
        .all(clubId)
        .map((row) => /** @type {MultiDay} */ (this.getById(Number(row.id))));
    },
  };
}
