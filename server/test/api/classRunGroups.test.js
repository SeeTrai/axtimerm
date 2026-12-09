// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { hashPassword } from '../../src/auth/password.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import {
  aClub,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  someClasses,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  someClasses(db, season.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const groups = runGroupsRepo(db).list(event.id);
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['reg', 'registrar', club.id],
    ['queuer', 'car_queuer', club.id],
    ['away', 'club_admin', other.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, event, groups, loginAs };
}

test('class run groups: permissions, validation, save and counts', async (t) => {
  const { url, db, event, groups, loginAs } = await setup(t);
  aParticipant(db, event.id, { className: 'SS' });
  aParticipant(db, event.id, { className: 'STR', runGroupId: groups[1].id });
  const path = `/events/${event.id}/class-run-groups`;
  const body = { items: [{ className: 'ss', runGroupId: groups[0].id }] };

  assert.equal((await apiClient(url).get(path)).status, 401);
  assert.equal((await apiClient(url).put(path, body)).status, 401);
  const queuer = await loginAs('queuer');
  assert.equal((await queuer.get(path)).status, 403);
  assert.equal((await queuer.put(path, body)).status, 403);
  assert.equal((await queuer.post(`${path}/apply`, body)).status, 403);
  assert.equal((await (await loginAs('away')).put(path, body)).status, 403);

  const reg = await loginAs('reg');
  const empty = await reg.get(path);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.items, []);
  assert.deepEqual(
    empty.body.classes.map((/** @type {{ name: string }} */ c) => c.name),
    ['SS', 'STR', 'SSL', 'FUN'],
  );
  assert.deepEqual(empty.body.counts.byClass, { SS: 1, STR: 1 });
  assert.deepEqual(empty.body.counts.byGroup, { none: 1, [groups[1].id]: 1 });

  assert.equal((await reg.put(path, { items: 'no' })).status, 400);
  const unknown = await reg.put(path, { items: [{ className: 'ZZ', runGroupId: groups[0].id }] });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error.fields['items.0.className'], /not in this season/);
  const otherEvent = anEvent(db, { clubId: event.clubId, seasonId: event.seasonId });
  const foreign = runGroupsRepo(db).list(otherEvent.id)[0].id;
  assert.equal(
    (await reg.put(path, { items: [{ className: 'SS', runGroupId: foreign }] })).status,
    400,
  );
  const twice = await reg.put(path, {
    items: [
      { className: 'SS', runGroupId: groups[0].id },
      { className: 'ss', runGroupId: groups[1].id },
    ],
  });
  assert.equal(twice.status, 400);

  const saved = await reg.put(path, body);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.items, [{ className: 'SS', runGroupId: groups[0].id }]);
  // New registrations pick the class's group up (P3.3).
  const created = await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Ada',
    lastName: 'Tester',
    carNumber: '77',
    className: 'SS',
  });
  assert.equal(created.body.participant.runGroupId, groups[0].id);
  // Clearing the list is allowed.
  assert.deepEqual((await reg.put(path, { items: [] })).body.items, []);
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'event.class_run_groups.replace'",
      )
      .get()?.n,
    2,
  );
});

test('applying moves drivers of assigned classes and refreshes registration screens', async (t) => {
  const { url, db, event, groups, loginAs } = await setup(t);
  const ss = aParticipant(db, event.id, { className: 'SS' });
  const fun = aParticipant(db, event.id, { className: 'FUN', runGroupId: groups[2].id });
  const reg = await loginAs('reg');
  const path = `/events/${event.id}/class-run-groups`;
  // Saved by someone else first: apply uses the list it is sent, not what is stored.
  await reg.put(path, { items: [{ className: 'SS', runGroupId: groups[3].id }] });
  const items = [{ className: 'SS', runGroupId: groups[1].id }];

  const tablet = connect(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { cookie: /** @type {string} */ (reg.cookie) },
  });
  t.after(() => tablet.close());
  await new Promise((resolve) => tablet.once('connect', () => resolve(undefined)));
  const first = new Promise((resolve) => tablet.once(EVENTS.REG_INIT, resolve));
  await tablet
    .timeout(2000)
    .emitWithAck(EVENTS.STREAM_JOIN, { eventId: event.id, stream: STREAMS.REG });
  await first;
  const snapshot = new Promise((resolve) => tablet.once(EVENTS.REG_INIT, resolve));

  // The body is validated like a save.
  assert.equal((await reg.post(`${path}/apply`, [])).status, 400);
  assert.equal((await reg.post(`${path}/apply`, {})).status, 400);
  assert.equal(
    (await reg.post(`${path}/apply`, { items: [{ className: 'ZZ', runGroupId: groups[1].id }] }))
      .status,
    400,
  );
  const applied = await reg.post(`${path}/apply`, { items });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body.items, items, 'saved and applied together');
  assert.equal(applied.body.changed, 1);
  assert.deepEqual(applied.body.counts.byGroup, { [groups[1].id]: 1, [groups[2].id]: 1 });
  const message = /** @type {any} */ (await snapshot);
  const byId = new Map(message.items.map((/** @type {any} */ p) => [p.id, p.runGroupId]));
  assert.equal(byId.get(ss), groups[1].id);
  assert.equal(byId.get(fun), groups[2].id, 'unassigned class keeps its group');

  // Nothing left to move: no change and no broadcast needed.
  assert.equal((await reg.post(`${path}/apply`, { items })).body.changed, 0);
  assert.equal((await reg.post('/events/99999/class-run-groups/apply', { items })).status, 404);
});

test('assignments for classes removed or renamed in the season are left out', async (t) => {
  const { db, event, groups, loginAs } = await setup(t);
  const reg = await loginAs('reg');
  const path = `/events/${event.id}/class-run-groups`;
  await reg.put(path, {
    items: [
      { className: 'SS', runGroupId: groups[0].id },
      { className: 'STR', runGroupId: groups[1].id },
    ],
  });
  // The season drops STR and spells SS differently.
  someClasses(db, event.seasonId, [['ss', 8570]]);
  const state = await reg.get(path);
  assert.deepEqual(state.body.items, [{ className: 'ss', runGroupId: groups[0].id }]);
  // Saving what the page shows works.
  assert.equal((await reg.put(path, { items: state.body.items })).status, 200);
});
