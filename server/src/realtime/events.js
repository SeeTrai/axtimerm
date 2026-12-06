// SPDX-License-Identifier: GPL-3.0-only

// Every socket.io event name, in one place. The web app imports this file too, so the server and
// the browser can't drift apart (conventions §6). Sockets only push from server to clients; state
// changes go through the HTTP API (AGENTS.md §2.7).

export const EVENTS = Object.freeze({
  /** Server → client on connect: `{ version, serverTime }`. */
  SYSTEM_HELLO: 'system:hello',
  /** Client → server with an ack callback; the ack gets `{ serverTime }`. Used to check latency. */
  SYSTEM_PING: 'system:ping',

  /**
   * Client → server with an ack: `{ eventId, stream, seq? }`. Joining is a subscription, not a
   * state change. The ack gets `{ ok: true, seq, upToDate }` or `{ ok: false, error }`. When the
   * client's `seq` is the server's current one it is up to date; otherwise `<stream>:init`
   * follows with a fresh snapshot.
   */
  STREAM_JOIN: 'stream:join',
  /** Client → server: `{ eventId, stream }`. */
  STREAM_LEAVE: 'stream:leave',
  /**
   * Server → client: `{ eventId, stream, error }`. The server took the client out of a stream
   * because its session expired, was revoked, or lost the permission.
   */
  STREAM_CLOSED: 'stream:closed',

  /** Registration stream (`reg`): `{ eventId, seq, items: Participant[] }`. */
  REG_INIT: 'reg:init',
  /** `{ eventId, seq, participant }`: an entry was added or changed. */
  REG_UPSERT: 'reg:upsert',
  /** `{ eventId, seq, id }`: an entry was deleted. */
  REG_REMOVE: 'reg:remove',
});

/** Stream names clients can join (conventions §6). More arrive with their phases. */
export const STREAMS = Object.freeze({ REG: 'reg' });
