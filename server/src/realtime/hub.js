// SPDX-License-Identifier: GPL-3.0-only

// The link between the HTTP API and socket.io. The app is built before the socket server exists
// (boot order: app → http → realtime), so routes get this hub and publish through it; until
// socket.io is attached, publishing only advances `seq`.

import { EVENTS } from './events.js';

/** @param {number} eventId @param {string} stream */
export const roomFor = (eventId, stream) => `event:${eventId}:${stream}`;

/**
 * Decides, at send time, whether each socket in a stream's room may still receive it. Called once
 * per publish with the event and stream; the returned check runs per socket and gives null when
 * allowed or an error code (`unauthorized`, `forbidden`) when not.
 * @typedef {(eventId: number, stream: string) => (socket: import('socket.io').Socket) => string | null} StreamGuard
 */

/**
 * @typedef {object} Hub
 * @property {(io: import('socket.io').Server, guard?: StreamGuard) => void} attach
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
  /** @type {StreamGuard | null} */
  let guard = null;
  // `seq` starts at the boot time, so it keeps growing across restarts and a client holding a
  // number from before a restart never looks up to date by accident.
  const start = clock();
  /** @type {Map<number, number>} */
  const seqs = new Map();

  return {
    attach(server, streamGuard) {
      io = server;
      guard = streamGuard ?? null;
    },
    currentSeq(eventId) {
      return seqs.get(eventId) ?? start;
    },
    publish(eventId, stream, name, payload) {
      const seq = this.currentSeq(eventId) + 1;
      seqs.set(eventId, seq);
      if (!io) return seq;
      const room = roomFor(eventId, stream);
      const message = { eventId, seq, ...payload };
      if (!guard) {
        io.to(room).emit(name, message);
        return seq;
      }
      // Permission was checked on join, but a session can expire or be revoked (logout
      // elsewhere, user disabled, role changed) while the socket stays open, so check again
      // before each private message and drop sockets that no longer qualify.
      const check = guard(eventId, stream);
      const members = io.sockets.adapter.rooms.get(room);
      for (const id of members ? [...members] : []) {
        const socket = io.sockets.sockets.get(id);
        if (!socket) continue;
        const error = check(socket);
        if (error) {
          socket.leave(room);
          socket.emit(EVENTS.STREAM_CLOSED, { eventId, stream, error });
        } else {
          socket.emit(name, message);
        }
      }
      return seq;
    },
  };
}
