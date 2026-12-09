// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHub } from '../../src/realtime/hub.js';

test('invalidate moves every seq on, published or not, so rejoining clients get a snapshot', () => {
  const hub = createHub({ clock: () => 1000 });
  hub.publish(1, 'queue', 'queue:changed', {});
  const queue = hub.currentSeq(1, 'queue');
  const quiet = hub.currentSeq(2, 'runs');
  hub.invalidate();
  assert.notEqual(hub.currentSeq(1, 'queue'), queue);
  assert.notEqual(hub.currentSeq(2, 'runs'), quiet);
  // Numbers keep growing.
  assert.ok(hub.currentSeq(1, 'queue') > queue);
  assert.equal(hub.publish(1, 'queue', 'queue:changed', {}), hub.currentSeq(1, 'queue'));
});

/** A stand-in for socket.io that records what was sent, and how. */
function fakeIo(/** @type {string[]} */ socketIds, /** @type {string} */ room) {
  /** @type {{ to: string | null, socket: string | null, name: string }[]} */
  const sent = [];
  const sockets = new Map(
    socketIds.map((id) => [
      id,
      {
        id,
        emit: (/** @type {string} */ name) => sent.push({ to: null, socket: id, name }),
        leave: () => {},
      },
    ]),
  );
  const io = {
    to: (/** @type {string} */ to) => ({
      emit: (/** @type {string} */ name) => sent.push({ to, socket: null, name }),
    }),
    sockets: { sockets, adapter: { rooms: new Map([[room, new Set(socketIds)]]) } },
  };
  return { io: /** @type {any} */ (io), sent };
}

test('a public stream is broadcast once; a private one is checked socket by socket', () => {
  const hub = createHub({ clock: () => 1000 });
  const { io, sent } = fakeIo(['a', 'b'], 'event:1:results');
  hub.attach(io, (_eventId, stream) =>
    stream === 'results' ? null : (socket) => (socket.id === 'b' ? 'forbidden' : null),
  );

  hub.publish(1, 'results', 'results:update', {});
  assert.deepEqual(sent, [{ to: 'event:1:results', socket: null, name: 'results:update' }]);

  sent.length = 0;
  io.sockets.adapter.rooms.set('event:1:reg', new Set(['a', 'b']));
  hub.publish(1, 'reg', 'reg:upsert', {});
  assert.deepEqual(sent, [
    { to: null, socket: 'a', name: 'reg:upsert' },
    { to: null, socket: 'b', name: 'stream:closed' },
  ]);
});
