// SPDX-License-Identifier: GPL-3.0-only

// Every socket.io event name, in one place. The web app imports this file too, so the server and
// the browser can't drift apart (conventions §6). Sockets only push from server to clients; state
// changes go through the HTTP API (AGENTS.md §2.7).

export const EVENTS = Object.freeze({
  /** Server → client on connect: `{ version, serverTime }`. */
  SYSTEM_HELLO: 'system:hello',
  /** Client → server with an ack callback; the ack gets `{ serverTime }`. Used to check latency. */
  SYSTEM_PING: 'system:ping',
});
