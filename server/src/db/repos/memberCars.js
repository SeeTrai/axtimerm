// SPDX-License-Identifier: AGPL-3.0-only

/** @typedef {import('../../domain/members/merge.js').MemberCar} MemberCar */

/** @param {import('../sqlite.js').Db} db */
export function memberCarsRepo(db) {
  return {
    /** @param {number} memberId @returns {MemberCar[]} */
    list(memberId) {
      return db
        .prepare(
          `SELECT year, make, model, color, description FROM member_cars
           WHERE member_id = ? ORDER BY sort_order, id`,
        )
        .all(memberId)
        .map((row) => ({
          year: row.year === null ? null : Number(row.year),
          make: String(row.make),
          model: String(row.model),
          color: String(row.color),
          description: String(row.description),
        }));
    },

    /**
     * Replace a member's cars; list order is kept.
     * @param {number} memberId
     * @param {readonly MemberCar[]} cars
     */
    replaceAll(memberId, cars) {
      db.transaction(() => {
        db.prepare('DELETE FROM member_cars WHERE member_id = ?').run(memberId);
        const insert = db.prepare(
          `INSERT INTO member_cars (member_id, year, make, model, color, description, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        cars.forEach((car, i) => {
          insert.run(memberId, car.year, car.make, car.model, car.color, car.description, i);
        });
      });
    },
  };
}
