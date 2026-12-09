// SPDX-License-Identifier: AGPL-3.0-only

// The link between the HTTP API and socket.io. The app is built before the socket server exists
// (boot order: app → http → realtime), so routes get this hub and publish through it; until
// socket.io is attached, publishing only advances `seq`.

import { EVENTS } from './events.js';

/** @param {number} eventId @param {string} stream */
export const roomFor = (eventId, stream) => `event:${eventId}:${stream}`;

/**
 * Decides, at send time, whether each socket in a stream's room may still receive it. Called once
 * per publish with the event and stream; the returned check runs per socket and gives null when
 * allowed or an error code (`unauthorized`, `forbidden`) when not. A guard that returns null
 * instead of a check means everyone may have the stream: the message is broadcast once.
 * @typedef {(eventId: number, stream: string) => ((socket: import('socket.io').Socket) => string | null) | null} StreamGuard
 */

/**
 * @typedef {object} Hub
 * @property {(io: import('socket.io').Server, guard?: StreamGuard) => void} attach
 * @property {() => void} invalidate Makes every client that joins again get a fresh snapshot.
 * @property {(eventId: number, stream: string) => number} currentSeq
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
  // number from before a restart never looks up to date by accident. It counts per event and
  // stream: a client joins one stream and must see every number in it, so one timing change that
  // updates the queue, runs and results streams mustn't look like a gap to a queue-only page.
  let start = clock();
  /** @type {Map<string, number>} */
  const seqs = new Map();

  return {
    attach(server, streamGuard) {
      io = server;
      guard = streamGuard ?? null;
    },
    invalidate() {
      // Moving every number on means no client's last seq matches any more, so each one that
      // joins again gets a fresh snapshot (after a restore replaced the data under them).
      start += 1;
      for (const [room, seq] of seqs) seqs.set(room, seq + 1);
    },
    currentSeq(eventId, stream) {
      return seqs.get(roomFor(eventId, stream)) ?? start;
    },
    publish(eventId, stream, name, payload) {
      const seq = this.currentSeq(eventId, stream) + 1;
      seqs.set(roomFor(eventId, stream), seq);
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
      if (!check) {
        io.to(room).emit(name, message);
        return seq;
      }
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
