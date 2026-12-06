// SPDX-License-Identifier: GPL-3.0-only

// The link between the HTTP API and socket.io. The app is built before the socket server exists
// (boot order: app → http → realtime), so routes get this hub and publish through it; until
// socket.io is attached, publishing only advances `seq`.

/** @param {number} eventId @param {string} stream */
export const roomFor = (eventId, stream) => `event:${eventId}:${stream}`;

/**
 * @typedef {object} Hub
 * @property {(io: import('socket.io').Server) => void} attach
 * @property {(eventId: number) => number} currentSeq
 * @property {(eventId: number, stream: string, name: string, payload: object) => number} publish
 *   Send `{ eventId, seq, ...payload }` to the stream's room; returns the new seq.
 */

/**
 * @param {{ clock?: () => number }} [options]
 * @returns {Hub}
 */
export function createHub({ clock = Date.now } = {}) {
  /** @type {import('socket.io').Server | null} */
  let io = null;
  // `seq` starts at the boot time, so it keeps growing across restarts and a client holding a
  // number from before a restart never looks up to date by accident.
  const start = clock();
  /** @type {Map<number, number>} */
  const seqs = new Map();

  return {
    attach(server) {
      io = server;
    },
    currentSeq(eventId) {
      return seqs.get(eventId) ?? start;
    },
    publish(eventId, stream, name, payload) {
      const seq = this.currentSeq(eventId) + 1;
      seqs.set(eventId, seq);
      io?.to(roomFor(eventId, stream)).emit(name, { eventId, seq, ...payload });
      return seq;
    },
  };
}
