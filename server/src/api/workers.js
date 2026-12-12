// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { ROLES } from '../auth/permissions.js';
import { limitsOf, loginRateLimit } from '../auth/rateLimit.js';
import { sessionCookie, sessionStore } from '../auth/sessions.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { sessionsRepo } from '../db/repos/sessions.js';
import { workerCheckinsRepo } from '../db/repos/workerCheckins.js';
import { workerPinsRepo } from '../db/repos/workerPins.js';
import { endOfEventDay, PIN_ROLES, stationsOf } from '../domain/workers/stations.js';
import { EVENTS, STREAMS } from '../realtime/events.js';
import { HttpError } from './errors.js';
import { meFor } from './me.js';
import {
  CreatePinsSchema,
  CreateWorkerCheckinSchema,
  UpdateWorkerCheckinSchema,
  WorkerLoginSchema,
} from './schemas/workers.js';
import { parseBody } from './validate.js';

const BAD_PIN = 'Wrong role or PIN';
/** A PIN may last at most this long, so a forgotten one can't open the event for weeks. */
const MAX_PIN_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

/** @param {number} y @param {number} m @param {number} d */
const localMidnight = (y, m, d) => new Date(y, m, d).getTime();

/**
 * Event-day volunteers (phase-03 P3.7): per-role PINs, PIN login, and who works which station.
 *
 * PINs are 6 random digits, stored as scrypt hashes and shown only when made, so the cards are
 * printed then. Making a new PIN for a role, or removing it, logs out everyone who used the old
 * one. A PIN login is a session for that event only, ending when the PIN expires.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../realtime/hub.js').Hub} deps.hub
 * @param {ReturnType<typeof import('../auth/throttle.js').createLoginThrottle>} deps.throttle
 * @param {import('express').RequestHandler} [deps.loginLimit] Tries per address
 *   (`auth/rateLimit.js`), shared by every login route.
 * @param {import('../log.js').Logger} deps.log
 * @param {() => string[]} [deps.getLanUrls] This computer's addresses, for the QR cards.
 * @returns {import('express').Router}
 */
export function workersRouter({
  db,
  hub,
  throttle,
  loginLimit = loginRateLimit(limitsOf()),
  log,
  getLanUrls = () => [],
}) {
  const router = Router();
  const events = eventsRepo(db);
  const clubs = clubsRepo(db);
  const participants = participantsRepo(db);
  const runGroups = runGroupsRepo(db);
  const pins = workerPinsRepo(db);
  const checkins = workerCheckinsRepo(db);
  const sessions = sessionStore(db);
  const sessionRows = sessionsRepo(db);
  const audit = auditRepo(db);
  // Checked when a role has no PIN, so a login for it takes as long as a wrong PIN.
  const dummyHash = hashPassword('000000');

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {number} id */
  function eventById(id) {
    const event = events.getById(id);
    if (!event) throw new HttpError('not_found', 'Event not found');
    return event;
  }

  /** @param {import('../auth/permissions.js').Permission | import('../auth/permissions.js').Permission[]} permission */
  const onEvent = (permission) =>
    requirePermission(permission, {
      resolve: (req) => {
        const event = eventById(Number(req.params.id));
        return { clubId: event.clubId, eventId: event.id };
      },
    });

  /** @param {import('express').Request} req */
  function checkinOf(req) {
    const found = checkins.getById(Number(req.params.id));
    if (!found) throw new HttpError('not_found', 'Worker check-in not found');
    return found;
  }

  const onCheckin = requirePermission('checkin.workers', {
    resolve: (req) => {
      const event = eventById(checkinOf(req).eventId);
      return { clubId: event.clubId, eventId: event.id };
    },
  });

  /** @param {import('../db/repos/workerPins.js').WorkerPin} pin */
  const pinView = (pin) => ({
    role: pin.role,
    roleName: ROLES[/** @type {keyof typeof ROLES} */ (pin.role)] ?? pin.role,
    expiresAt: pin.expiresAt,
  });

  // ---- PINs -------------------------------------------------------------------------------

  router.get('/events/:id/worker-pins', onEvent('events.manage'), (req, res) => {
    const event = eventById(Number(req.params.id));
    res.json({
      roles: PIN_ROLES.map((role) => ({ role, roleName: ROLES[role] })),
      items: pins.list(event.id).map(pinView),
      // Phones can't open "localhost", so cards made on the server's own screen use these.
      lanUrls: getLanUrls().filter((url) => !/\/\/(localhost|127\.|\[::1\])/.test(url)),
    });
  });

  router.post('/events/:id/worker-pins', onEvent('events.manage'), async (req, res) => {
    const body = parseBody(CreatePinsSchema, req.body);
    const event = eventById(Number(req.params.id));
    const now = db.clock();
    const expiresAt = body.expiresAt ?? endOfEventDay(event.date, localMidnight);
    if (expiresAt <= now) {
      throw new HttpError(
        'validation',
        'This event’s day is over. Choose when the PINs stop working.',
        {
          fields: { expiresAt: 'Choose a time in the future' },
        },
      );
    }
    if (expiresAt > now + MAX_PIN_LIFE_MS) {
      throw new HttpError('validation', 'PINs can last at most 7 days', {
        fields: { expiresAt: 'Choose a time within 7 days' },
      });
    }
    const roles = [...new Set(body.roles)];
    // Hash before the transaction: node:sqlite transactions must stay synchronous.
    const made = await Promise.all(
      roles.map(async (role) => {
        const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
        return { role, pin, pinHash: await hashPassword(pin) };
      }),
    );
    const items = db.transaction(() => {
      eventById(event.id);
      const saved = made.map(({ role, pin, pinHash }) => {
        const record = pins.put({ eventId: event.id, role, pinHash, expiresAt });
        // A new PIN replaces the old one: whoever logged in with the old one is logged out.
        sessionRows.removeForWorkerPin(record.id);
        return { ...pinView(record), pin };
      });
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.worker_pins.create',
        detail: { roles, expiresAt },
      });
      return saved;
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ items });
  });

  router.delete('/events/:id/worker-pins/:role', onEvent('events.manage'), (req, res) => {
    const event = eventById(Number(req.params.id));
    const role = String(req.params.role);
    db.transaction(() => {
      const found = pins.list(event.id).find((p) => p.role === role);
      if (!found) throw new HttpError('not_found', 'This role has no PIN');
      pins.remove(found.id);
      sessionRows.removeForWorkerPin(found.id);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.worker_pins.remove',
        detail: { role },
      });
    });
    res.status(204).end();
  });

  // Public: the PIN login page lists the roles that have a working PIN (no PINs, no hashes).
  router.get('/events/:id/worker-roles', (req, res) => {
    const event = eventById(Number(req.params.id));
    const now = db.clock();
    res.json({
      items: pins
        .list(event.id)
        .filter((p) => p.expiresAt > now)
        .map(({ role }) => ({ role, roleName: ROLES[/** @type {keyof typeof ROLES} */ (role)] })),
    });
  });

  router.post('/events/:id/worker-login', loginLimit, async (req, res) => {
    const { role, pin } = parseBody(WorkerLoginSchema, req.body);
    const event = eventById(Number(req.params.id));
    const key = `${req.ip}|event:${event.id}|${role}`;
    const gate = throttle.reserve(key);
    if ('retryAfterMs' in gate) {
      const seconds = Math.ceil(gate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(seconds));
      throw new HttpError('unauthorized', `Too many failed attempts. Try again in ${seconds} s.`, {
        status: 429,
      });
    }
    try {
      const record = pins.getForLogin(event.id, role);
      const usable = record && record.expiresAt > db.clock() ? record : null;
      const ok = await verifyPassword(pin, usable ? usable.pinHash : await dummyHash);
      if (!usable || !ok) {
        throttle.fail(key);
        log.info('Failed worker login', { eventId: event.id, role, ip: req.ip });
        throw new HttpError('unauthorized', BAD_PIN);
      }
      throttle.succeed(key);
      const { session, token } = db.transaction(() => {
        // Changed or removed while the PIN was being checked: the old PIN no longer counts.
        const current = pins.getForLogin(event.id, role);
        if (!current || current.pinHash !== usable.pinHash || current.expiresAt <= db.clock()) {
          throw new HttpError('unauthorized', BAD_PIN);
        }
        const created = sessions.create({
          userId: null,
          role,
          clubId: event.clubId,
          eventId: event.id,
          workerPinId: current.id,
          expiresAt: current.expiresAt,
          userAgent: req.get('user-agent') ?? null,
        });
        audit.record({
          actor: `worker:${role}`,
          clubId: event.clubId,
          eventId: event.id,
          action: 'auth.worker_login',
        });
        return created;
      });
      res.setHeader('Set-Cookie', sessionCookie(token, session.expiresAt - db.clock()));
      res.json(meFor({ session, user: null, role, clubId: event.clubId, eventId: event.id }));
    } finally {
      throttle.release(key);
    }
  });

  // ---- Worker check-ins ---------------------------------------------------------------------

  router.get(
    '/events/:id/worker-checkins',
    onEvent(['checkin.workers', 'checkin.drivers']),
    (req, res) => {
      const event = eventById(Number(req.params.id));
      const club = clubs.getById(event.clubId);
      res.json({
        stations: club ? stationsOf(club) : [],
        items: checkins.listByEvent(event.id),
      });
    },
  );

  router.post('/events/:id/worker-checkins', onEvent('checkin.workers'), (req, res) => {
    const body = parseBody(CreateWorkerCheckinSchema, req.body);
    const checkin = db.transaction(() => {
      const event = eventById(Number(req.params.id));
      /** @type {Record<string, string>} */
      const fields = {};
      const entry = participants.getById(body.participantId);
      if (!entry || entry.eventId !== event.id)
        fields.participantId = 'Choose a driver in this event';
      const club = clubs.getById(event.clubId);
      const station = club
        ? stationsOf(club).find((s) => s.toLowerCase() === body.station.toLowerCase())
        : undefined;
      if (!station) fields.station = 'Choose one of the club’s stations';
      if (body.session > event.sessions)
        fields.session = `This event has ${event.sessions} sessions`;
      if (
        body.runGroupId !== null &&
        !runGroups.list(event.id).some((g) => g.id === body.runGroupId)
      ) {
        fields.runGroupId = 'Choose one of this event’s run groups';
      }
      if (Object.keys(fields).length > 0 || !entry || !station) {
        throw new HttpError('validation', 'Please check the highlighted fields', { fields });
      }
      // One station per driver per session and run group (rm refused the same).
      const existing = checkins.findFor(entry.id, body.session, body.runGroupId);
      if (existing) {
        throw new HttpError(
          'conflict',
          `${existing.name} is already on ${existing.station} in session ${existing.session}`,
          { fields: { station: `Already on ${existing.station}` } },
        );
      }
      const created = checkins.insert({
        eventId: event.id,
        participantId: entry.id,
        name: `${entry.firstName} ${entry.lastName}`,
        station,
        session: body.session,
        runGroupId: body.runGroupId,
        checkedIn: body.checkedIn,
      });
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'worker_checkin.create',
        detail: { id: created.id, participantId: entry.id, station, session: body.session },
      });
      return created;
    });
    const seq = hub.publish(checkin.eventId, STREAMS.REG, EVENTS.REG_WORKER_UPSERT, { checkin });
    res.status(201).json({ checkin, seq });
  });

  router.patch('/worker-checkins/:id', onCheckin, (req, res) => {
    const { checkedIn } = parseBody(UpdateWorkerCheckinSchema, req.body);
    const checkin = db.transaction(() => {
      const current = checkinOf(req);
      const updated = /** @type {import('../db/repos/workerCheckins.js').WorkerCheckin} */ (
        checkins.setCheckedIn(current.id, checkedIn)
      );
      const event = eventById(current.eventId);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'worker_checkin.update',
        detail: { id: current.id, checkedIn },
      });
      return updated;
    });
    const seq = hub.publish(checkin.eventId, STREAMS.REG, EVENTS.REG_WORKER_UPSERT, { checkin });
    res.json({ checkin, seq });
  });

  router.delete('/worker-checkins/:id', onCheckin, (req, res) => {
    const { id, eventId } = db.transaction(() => {
      const current = checkinOf(req);
      checkins.remove(current.id);
      const event = eventById(current.eventId);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'worker_checkin.remove',
        detail: { id: current.id, name: current.name, station: current.station },
      });
      return current;
    });
    const seq = hub.publish(eventId, STREAMS.REG, EVENTS.REG_WORKER_REMOVE, { id });
    res.json({ id, seq });
  });

  return router;
}
