// SPDX-License-Identifier: AGPL-3.0-only
import { seqAction } from './seq.js';
import { EVENTS, socket } from './socket.js';

/** How long a join refused by the server's rate limit waits before it is tried again. */
const RETRY_AFTER_LIMIT_MS = 15_000;

/**
 * @typedef {object} StreamHandlers
 * @property {(snapshot: any) => void} onInit
 * @property {(name: string, message: any) => void} onMessage An incremental message, in order.
 * @property {(error: string) => void} [onError] The server refused the join, or later closed the
 *   stream (session expired or revoked).
 */

/**
 * Join one of an event's streams and keep it in sync across reconnects.
 * @param {number} eventId
 * @param {string} stream
 * @param {string} initEvent For example `EVENTS.REG_INIT`.
 * @param {string[]} messageEvents
 * @param {StreamHandlers} handlers
 * @returns {() => void} Leave the stream.
 */
export function joinStream(eventId, stream, initEvent, messageEvents, handlers) {
  /** @type {number | null} */
  let seq = null;
  let stopped = false;

  function join() {
    socket.emit(EVENTS.STREAM_JOIN, { eventId, stream, seq }, (/** @type {any} */ reply) => {
      if (stopped) return;
      // Too many joins this minute from this tab (server realtime/limits.js): try again shortly
      // instead of showing an error; the limit is far above what a person flicking screens sends.
      if (reply?.error === 'rate_limited') {
        setTimeout(() => {
          if (!stopped && socket.connected) join();
        }, RETRY_AFTER_LIMIT_MS);
        return;
      }
      if (!reply?.ok) handlers.onError?.(reply?.error ?? 'error');
      // When up to date nothing follows; otherwise `initEvent` brings the snapshot.
    });
  }

  /** @param {any} snapshot */
  function onInit(snapshot) {
    if (snapshot?.eventId !== eventId) return;
    seq = snapshot.seq;
    handlers.onInit(snapshot);
  }

  const listeners = messageEvents.map((name) => {
    /** @param {any} message */
    const listener = (message) => {
      if (message?.eventId !== eventId) return;
      const action = seqAction(seq, message.seq);
      if (action === 'apply') {
        seq = message.seq;
        handlers.onMessage(name, message);
      } else if (action === 'resync') {
        seq = null;
        join();
      }
    };
    socket.on(name, listener);
    return /** @type {const} */ ([name, listener]);
  });
  /** @param {any} closed */
  function onClosed(closed) {
    if (closed?.eventId !== eventId || closed?.stream !== stream) return;
    seq = null;
    handlers.onError?.(closed.error ?? 'error');
  }

  socket.on(initEvent, onInit);
  socket.on(EVENTS.STREAM_CLOSED, onClosed);
  socket.on('connect', join);
  if (socket.connected) join();

  return () => {
    stopped = true;
    socket.off('connect', join);
    socket.off(initEvent, onInit);
    socket.off(EVENTS.STREAM_CLOSED, onClosed);
    for (const [name, listener] of listeners) socket.off(name, listener);
    if (socket.connected) socket.emit(EVENTS.STREAM_LEAVE, { eventId, stream });
  };
}
