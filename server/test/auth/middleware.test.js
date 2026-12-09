// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { HttpError } from '../../src/api/errors.js';
import { toErrorResponse } from '../../src/app.js';
import {
  authOf,
  loadSession,
  readCookie,
  requireAuth,
  requirePermission,
} from '../../src/auth/middleware.js';
import { SESSION_COOKIE, sessionStore } from '../../src/auth/sessions.js';
import { usersRepo } from '../../src/db/repos/users.js';
import { workerPinsRepo } from '../../src/db/repos/workerPins.js';
import { aClub, anEvent, aSeason, aUser } from '../builders.js';
import { testDb } from '../helpers/db.js';
import { listen } from '../helpers/http.js';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const db = testDb(t);
  const clubA = aClub(db);
  const clubB = aClub(db);
  const app = express();
  app.use(loadSession(db));
  app.get('/whoami', (req, res) => {
    const auth = authOf(req);
    res.json(auth && { role: auth.role, clubId: auth.clubId, userId: auth.user?.id ?? null });
  });
  app.get('/private', requireAuth, (_req, res) => res.json({ ok: true }));
  app.get('/clubs/:clubId/settings', requirePermission('club.manage'), (_req, res) =>
    res.json({ ok: true }),
  );
  // Stand-in events: 7 and 8 belong to club A, 9 to club B.
  app.get(
    '/events/:eventId/cones',
    requirePermission('cones.enter', {
      resolve: (req) => {
        const eventId = Number(req.params.eventId);
        return { clubId: eventId === 9 ? clubB.id : clubA.id, eventId };
      },
    }),
    (_req, res) => res.json({ ok: true }),
  );
  // An event route that forgot to resolve the club.
  app.get('/events/:eventId/unscoped', requirePermission('cones.enter'), (_req, res) =>
    res.json({ ok: true }),
  );
  app.get(
    '/users/:id',
    requirePermission('club.manage', {
      resolve: (req) => {
        const user = usersRepo(db).getById(Number(req.params.id));
        if (!user) throw new HttpError('not_found', 'No such user');
        return { clubId: user.clubId };
      },
    }),
    (_req, res) => res.json({ ok: true }),
  );
  app.use(
    /** @type {any} */ (
      (
        /** @type {unknown} */ err,
        /** @type {any} */ _req,
        /** @type {import('express').Response} */ res,
        /** @type {any} */ _next,
      ) => {
        const { status, body } = toErrorResponse(err);
        res.status(status).json(body);
      }
    ),
  );
  const base = await listen(t, app);
  const store = sessionStore(db);
  /** @param {Parameters<typeof store.create>[0]} s */
  const cookieFor = (s) => `${SESSION_COOKIE}=${store.create(s).token}`;
  /** @param {string} path @param {string} [cookie] */
  const get = (path, cookie) => fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
  return { db, clubA, clubB, cookieFor, get, store };
}

test('readCookie finds one cookie among several', () => {
  assert.equal(readCookie('a=1; axt_sid=tok%2Ben; b=2', 'axt_sid'), 'tok+en');
  assert.equal(readCookie('a=1', 'axt_sid'), null);
  assert.equal(readCookie(undefined, 'axt_sid'), null);
  assert.equal(readCookie('axt_sid=%E0%A4%A', 'axt_sid'), null);
});

test('loadSession sets req.auth from the cookie, or null', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const user = aUser(db, { clubId: clubA.id, role: 'registrar' });
  assert.equal(await (await get('/whoami')).json(), null);
  assert.equal(await (await get('/whoami', `${SESSION_COOKIE}=bogus`)).json(), null);
  const cookie = cookieFor({ userId: user.id, role: 'registrar', clubId: clubA.id });
  assert.deepEqual(await (await get('/whoami', cookie)).json(), {
    role: 'registrar',
    clubId: clubA.id,
    userId: user.id,
  });
});

test('a disabled user’s session stops working and is removed', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const user = aUser(db, { clubId: clubA.id, role: 'registrar' });
  const cookie = cookieFor({ userId: user.id, role: 'registrar', clubId: clubA.id });
  db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(user.id);
  assert.equal(await (await get('/whoami', cookie)).json(), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0);
});

test('requireAuth returns 401 without a session', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const res = await get('/private');
  assert.equal(res.status, 401);
  assert.equal(/** @type {any} */ (await res.json()).error.code, 'unauthorized');
  const user = aUser(db, { clubId: clubA.id });
  const ok = await get(
    '/private',
    cookieFor({ userId: user.id, role: 'club_admin', clubId: clubA.id }),
  );
  assert.equal(ok.status, 200);
});

test('requirePermission: 401 anonymous, 403 wrong role or club, 200 allowed', async (t) => {
  const { db, clubA, clubB, cookieFor, get } = await setup(t);
  const admin = aUser(db, { clubId: clubA.id, role: 'club_admin' });
  const keeper = aUser(db, { clubId: clubA.id, role: 'time_keeper' });
  const owner = aUser(db, { clubId: null, role: 'owner' });
  const adminCookie = cookieFor({ userId: admin.id, role: 'club_admin', clubId: clubA.id });
  const keeperCookie = cookieFor({ userId: keeper.id, role: 'time_keeper', clubId: clubA.id });
  const ownerCookie = cookieFor({ userId: owner.id, role: 'owner', clubId: null });

  const cases = [
    { path: `/clubs/${clubA.id}/settings`, cookie: undefined, status: 401 },
    { path: `/clubs/${clubA.id}/settings`, cookie: keeperCookie, status: 403 },
    { path: `/clubs/${clubB.id}/settings`, cookie: adminCookie, status: 403 },
    { path: `/clubs/${clubA.id}/settings`, cookie: adminCookie, status: 200 },
    { path: `/clubs/${clubB.id}/settings`, cookie: ownerCookie, status: 200 },
  ];
  for (const c of cases) {
    const res = await get(c.path, c.cookie);
    assert.equal(res.status, c.status, `${c.path} ${c.cookie ? 'with session' : 'anonymous'}`);
    if (c.status === 403)
      assert.equal(/** @type {any} */ (await res.json()).error.code, 'forbidden');
  }
});

test('requirePermission scopes event worker sessions to their event', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const event = anEvent(db, { clubId: clubA.id, seasonId: aSeason(db, clubA.id).id });
  const pin = workerPinsRepo(db).put({
    eventId: event.id,
    role: 'cone_counter',
    pinHash: 'not checked here',
    expiresAt: db.clock() + 60_000,
  });
  const cookie = cookieFor({
    userId: null,
    workerPinId: pin.id,
    role: 'cone_counter',
    clubId: clubA.id,
    eventId: event.id,
  });
  assert.equal((await get(`/events/${event.id}/cones`, cookie)).status, 200);
  assert.equal((await get(`/events/${event.id + 1}/cones`, cookie)).status, 403);
  // A PIN login only holds while its PIN does (P3.7).
  workerPinsRepo(db).remove(pin.id);
  assert.equal((await get(`/events/${event.id}/cones`, cookie)).status, 401);
});

test('requirePermission with resolve finds the club from the record', async (t) => {
  const { db, clubA, clubB, cookieFor, get } = await setup(t);
  const admin = aUser(db, { clubId: clubA.id, role: 'club_admin' });
  const mine = aUser(db, { clubId: clubA.id, role: 'registrar' });
  const theirs = aUser(db, { clubId: clubB.id, role: 'registrar' });
  const cookie = cookieFor({ userId: admin.id, role: 'club_admin', clubId: clubA.id });
  assert.equal((await get(`/users/${mine.id}`, cookie)).status, 200);
  assert.equal((await get(`/users/${theirs.id}`, cookie)).status, 403);
  assert.equal((await get('/users/9999', cookie)).status, 404);
});

test('requirePermission keeps a normal user to their own club’s events', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const tk = aUser(db, { clubId: clubA.id, role: 'time_keeper' });
  const cookie = cookieFor({ userId: tk.id, role: 'time_keeper', clubId: clubA.id });
  assert.equal((await get('/events/7/cones', cookie)).status, 200);
  assert.equal((await get('/events/9/cones', cookie)).status, 403, 'another club’s event');
  assert.equal(
    (await get('/events/7/unscoped', cookie)).status,
    500,
    'an event route without its club fails closed',
  );
});

test('a user session follows the user’s current role and club', async (t) => {
  const { db, clubA, clubB, cookieFor, get } = await setup(t);
  const user = aUser(db, { clubId: clubA.id, role: 'club_admin' });
  const cookie = cookieFor({ userId: user.id, role: 'club_admin', clubId: clubA.id });
  assert.equal((await get(`/clubs/${clubA.id}/settings`, cookie)).status, 200);

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run('registrar', user.id);
  assert.equal((await get(`/clubs/${clubA.id}/settings`, cookie)).status, 403, 'demoted');

  db.prepare('UPDATE users SET role = ?, club_id = ? WHERE id = ?').run(
    'club_admin',
    clubB.id,
    user.id,
  );
  assert.equal((await get(`/clubs/${clubA.id}/settings`, cookie)).status, 403, 'moved away');
  assert.equal((await get(`/clubs/${clubB.id}/settings`, cookie)).status, 200);
});

test('a club admin can’t pass a check on the owner’s own account', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const owner = aUser(db, { clubId: null, role: 'owner' });
  const admin = aUser(db, { clubId: clubA.id, role: 'club_admin' });
  const cookie = cookieFor({ userId: admin.id, role: 'club_admin', clubId: clubA.id });
  assert.equal((await get(`/users/${owner.id}`, cookie)).status, 403);
});

test('a user session that slides forward sends a fresh cookie; a worker session doesn’t', async (t) => {
  const { db, clubA, cookieFor, get } = await setup(t);
  const user = aUser(db, { clubId: clubA.id, role: 'registrar' });
  const userCookie = cookieFor({ userId: user.id, role: 'registrar', clubId: clubA.id });
  const workerCookie = cookieFor({
    userId: null,
    workerPinId: 1,
    role: 'cone_counter',
    clubId: clubA.id,
    eventId: 7,
    expiresAt: db.clock() + 60 * 60 * 1000,
  });
  // Pretend both were last used long ago, so this request renews them.
  db.prepare('UPDATE sessions SET last_seen_at = 0').run();

  const fresh = await get('/whoami', userCookie);
  const cookie = fresh.headers.get('set-cookie') ?? '';
  assert.match(cookie, new RegExp(`^${userCookie.replace('+', '\\+')};`));
  const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1]);
  assert.ok(maxAge > 13 * 24 * 60 * 60, `Max-Age ${maxAge}`);

  assert.equal((await get('/whoami', workerCookie)).headers.get('set-cookie'), null);
  assert.equal(
    (await get('/whoami', userCookie)).headers.get('set-cookie'),
    null,
    'not on every request, only when it slides',
  );
});
