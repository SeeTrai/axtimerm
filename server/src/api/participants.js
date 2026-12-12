// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { membersRepo } from '../db/repos/members.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { runsRepo } from '../db/repos/runs.js';
import { seasonClassesRepo } from '../db/repos/seasonClasses.js';
import { parseEntryCode } from '../domain/entryCode.js';
import { parseCsv } from '../domain/importers/csv.js';
import {
  autoMapRegistration,
  planRegistrationImport,
  REG_FIELDS,
} from '../domain/importers/registrationCsv.js';
import { EVENTS, STREAMS } from '../realtime/events.js';
import { regSnapshotOf } from '../realtime/snapshots.js';
import { carryOverService } from '../services/carryOver.js';
import { SETTLED } from '../services/timing.js';
import { HttpError } from './errors.js';
import { ImportModeSchema, MemberSearchQuerySchema } from './schemas/members.js';
import {
  CarNumberCheckQuerySchema,
  CarryOverSchema,
  CHECKIN_FIELDS,
  CreateParticipantSchema,
  EntryCodeQuerySchema,
  ImportParticipantsSchema,
  TechSchema,
  ToggleSchema,
  UpdateParticipantSchema,
} from './schemas/participants.js';
import { parseBody } from './validate.js';

/** Who may see the full registration list (paid, notes, check-in state). */
const FULL_VIEW = /** @type {const} */ (['registration.manage', 'checkin.drivers', 'tech.inspect']);

/**
 * What anyone may see of an entry: enough for a public entry list, nothing private. The car is on
 * every results sheet, and the Car Queuer shows it on its cards (P4B.4); `isPlaceholder` lets it
 * leave "UNKNOWN DRIVER" entries out of its search.
 * @param {import('../db/repos/participants.js').Participant} p
 */
export const publicEntry = (p) => ({
  id: p.id,
  firstName: p.firstName,
  lastName: p.lastName,
  carNumber: p.carNumber,
  className: p.className,
  runGroupId: p.runGroupId,
  carMake: p.carMake,
  carModel: p.carModel,
  carColor: p.carColor,
  isPlaceholder: p.isPlaceholder,
  entryCode: p.entryCode,
});

const VALIDATION = 'Please check the highlighted fields';

/** The most data rows one import takes. */
const MAX_IMPORT_ROWS = 2000;
const REQUIRED_MISSING = 'Choose the first name, last name, car number and class columns';

/**
 * Event registration (phase-03 P3.3). Every change is audited and pushed to the event's `reg`
 * stream after it is committed.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../realtime/hub.js').Hub} deps.hub
 * @param {Pick<ReturnType<typeof import('../services/timing.js').createTimingService>, 'publishResults' | 'afterDriverRemoved' | 'recombine' | 'apply'>} [deps.timing]
 *   Refreshes public results viewers after a change to who is entered (names, numbers, classes,
 *   run groups), rescores after a driver is removed, and combines a multi-day event's days again
 *   after an entry or its link to the day before changed.
 * @returns {import('express').Router}
 */
export function participantsRouter({ db, hub, timing }) {
  const router = Router();
  const events = eventsRepo(db);
  const members = membersRepo(db);
  const participants = participantsRepo(db);
  const runGroups = runGroupsRepo(db);
  const seasonClasses = seasonClassesRepo(db);
  const audit = auditRepo(db);
  const runs = runsRepo(db);
  const regSnapshot = regSnapshotOf(db);
  const carry = carryOverService(db);

  /**
   * After the commit of a change to who is entered: on a day of a multi-day event, combine the
   * days again (an entry, its class or its link moves the combined results, phase-14 P14.4), and
   * send this event's results viewers a fresh snapshot.
   * @param {number} eventId
   */
  function refreshResults(eventId) {
    const multiDayId = events.getById(eventId)?.multiDayId ?? null;
    const sent = multiDayId !== null ? (timing?.recombine(multiDayId) ?? []) : [];
    if (!sent.includes(eventId)) timing?.publishResults(eventId);
  }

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

  /** @param {import('express').Request} req */
  function participantOf(req) {
    const participant = participants.getById(Number(req.params.id));
    if (!participant) throw new HttpError('not_found', 'Entry not found');
    return participant;
  }

  const onEvent = requirePermission('registration.manage', {
    resolve: (req) => {
      const event = eventById(Number(req.params.id));
      return { clubId: event.clubId, eventId: event.id };
    },
  });
  /** @param {import('../auth/permissions.js').Permission | import('../auth/permissions.js').Permission[]} permission */
  const onEntry = (permission) =>
    requirePermission(permission, {
      resolve: (req) => {
        const event = eventById(participantOf(req).eventId);
        return { clubId: event.clubId, eventId: event.id };
      },
    });
  const onParticipant = onEntry('registration.manage');
  // The check-in desk may fix car, number, class, run group and worker role (P3.6).
  const onCheckinEdit = onEntry(['registration.manage', 'checkin.drivers']);
  const onCheckinEvent = requirePermission(['registration.manage', 'checkin.drivers'], {
    resolve: (req) => {
      const event = eventById(Number(req.params.id));
      return { clubId: event.clubId, eventId: event.id };
    },
  });

  /**
   * The season class with this name (any case), or a 400 on `className`.
   * @param {import('../db/repos/events.js').Event} event
   * @param {string} className
   */
  function classOf(event, className) {
    const wanted = className.trim().toUpperCase();
    const found = seasonClasses.list(event.seasonId).find((c) => c.name.toUpperCase() === wanted);
    if (!found) {
      throw new HttpError('validation', VALIDATION, {
        fields: { className: `${className} is not a class in this event’s season` },
      });
    }
    return found;
  }

  /**
   * The class details copied onto an entry (phase-03 "Participant snapshot").
   * @param {import('../db/repos/seasonClasses.js').SeasonClass} cls
   */
  const classSnapshot = (cls) => ({
    className: cls.name,
    paxClass: cls.paxClass,
    paxIndexE4: cls.paxIndexE4,
    isLadies: cls.isLadies,
    isFun: cls.isFun,
  });

  /**
   * 409 when another entry of the event already has this number (in this class, when numbers
   * only need to be unique per class).
   * @param {import('../db/repos/events.js').Event} event
   * @param {string} carNumber
   * @param {string} className
   * @param {number} [excludeId]
   */
  function assertNumberFree(event, carNumber, className, excludeId) {
    const [taken] = participants.withNumber(event.id, carNumber, {
      className,
      uniquePerClass: event.uniqueNumberPerClass,
      excludeId,
    });
    if (taken) {
      throw new HttpError('conflict', `Car ${taken.carNumber} is already registered`, {
        fields: {
          carNumber: `Already used by ${taken.firstName} ${taken.lastName} (${taken.className})`,
        },
      });
    }
  }

  /**
   * @param {import('../db/repos/events.js').Event} event
   * @param {number | null | undefined} runGroupId
   */
  function assertRunGroup(event, runGroupId) {
    if (runGroupId == null) return;
    if (!runGroups.list(event.id).some((g) => g.id === runGroupId)) {
      throw new HttpError('validation', VALIDATION, {
        fields: { runGroupId: 'Choose one of this event’s run groups' },
      });
    }
  }

  /**
   * A link to the day before must name an entry of the day before that no other entry of this
   * day is linked to (phase-14).
   * @param {import('../db/repos/events.js').Event} event
   * @param {number} entryId
   * @param {number | null} previousId
   */
  function assertPreviousDay(event, entryId, previousId) {
    if (previousId === null) return;
    const fromId = carry.previousEventId(event);
    const previous = participants.getById(previousId);
    if (fromId === null || !previous || previous.eventId !== fromId) {
      throw new HttpError('validation', VALIDATION, {
        fields: { previousDayParticipantId: 'Choose an entry of the day before' },
      });
    }
    const other = participants
      .listByEvent(event.id)
      .find((p) => p.previousDayParticipantId === previousId && p.id !== entryId);
    if (other) {
      throw new HttpError('conflict', 'That entry is already linked', {
        fields: {
          previousDayParticipantId: `Already linked to ${other.firstName} ${other.lastName} (car ${other.carNumber})`,
        },
      });
    }
  }

  // The day before's entries, for linking on a later day of a multi-day event (phase-14).
  router.get('/events/:id/previous-day', onCheckinEvent, (req, res) => {
    const event = eventById(Number(req.params.id));
    const fromId = carry.previousEventId(event);
    if (fromId === null) {
      res.json({ event: null, items: [] });
      return;
    }
    const from = /** @type {import('../db/repos/events.js').Event} */ (events.getById(fromId));
    /** @type {Map<number, number>} */
    const linkedFrom = new Map();
    for (const p of participants.listByEvent(event.id)) {
      if (p.previousDayParticipantId !== null) linkedFrom.set(p.previousDayParticipantId, p.id);
    }
    const results = participants.resultsByEvent(fromId);
    res.json({
      event: { id: from.id, name: from.name, date: from.date, dayNumber: from.dayNumber },
      items: participants
        .listByEvent(fromId)
        .filter((p) => !p.isPlaceholder)
        .map((p) => ({
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          carNumber: p.carNumber,
          className: p.className,
          paxClass: p.paxClass,
          bestMs: results.get(p.id)?.bestMs ?? 0,
          linkedFromId: linkedFrom.get(p.id) ?? null,
        })),
    });
  });

  // Carry the day before's entries in: new entries for drivers not here yet, links for the rest.
  router.post('/events/:id/carry-over', onEvent, (req, res) => {
    const options = parseBody(CarryOverSchema, req.body);
    const event = eventById(Number(req.params.id));
    if (carry.previousEventId(event) === null) {
      throw new HttpError('conflict', 'This event is not a later day of a multi-day event');
    }
    const result = db.transaction(() => {
      const done = carry.carryOver(event, options);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'participant.carry_over',
        detail: { created: done.created, linked: done.linked, skipped: done.skipped.length },
      });
      return done;
    });
    hub.publish(event.id, STREAMS.REG, EVENTS.REG_INIT, regSnapshot(event.id));
    refreshResults(event.id);
    res.json(result);
  });

  router.get('/events/:id/participants', (req, res) => {
    const event = eventById(Number(req.params.id));
    const scope = { clubId: event.clubId, eventId: event.id };
    const auth = authOf(req);
    const items = participants.listByEvent(event.id);
    const full = FULL_VIEW.some((perm) => can(auth, perm, scope));
    res.json({ full, items: full ? items : items.map(publicEntry) });
  });

  // Find the entry behind a scanned label code (issue #157), for the Car Queuer and check-in in
  // the web app and the AXti.me app. Public like the entry list above, and with the same detail.
  // A code from another event is refused, so last week's label can't queue someone today.
  router.get('/events/:id/entry-code', (req, res) => {
    const event = eventById(Number(req.params.id));
    const query = parseBody(EntryCodeQuerySchema, req.query);
    const code = parseEntryCode(query.code);
    if (!code) {
      throw new HttpError('validation', 'Didn’t recognise that code', {
        fields: { code: 'Not an AXti.me entry code' },
      });
    }
    if (code.eventId !== event.id) {
      // Named only when it is one of this club's events.
      const other = events.getById(code.eventId);
      throw new HttpError(
        'conflict',
        other && other.clubId === event.clubId
          ? `This code is for another event (${other.name}, ${other.date})`
          : 'This code is for another event',
      );
    }
    // A different check is an old label: that entry was removed and its id given to a new one.
    const entry = participants.getById(code.participantId);
    if (!entry || entry.eventId !== event.id || entry.entryCode !== code.code) {
      throw new HttpError('not_found', 'This driver isn’t registered for this event');
    }
    const full = FULL_VIEW.some((perm) =>
      can(authOf(req), perm, { clubId: event.clubId, eventId: event.id }),
    );
    res.json({
      code: entry.entryCode,
      full,
      entry: full ? entry : publicEntry(entry),
      queuedRunId: runs.queuedId(entry.id),
    });
  });

  router.post('/events/:id/participants', onEvent, (req, res) => {
    const body = parseBody(CreateParticipantSchema, req.body);
    const event = eventById(Number(req.params.id));

    const participant = db.transaction(() => {
      let member = null;
      if (body.memberId !== undefined) {
        member = members.getById(body.memberId);
        if (!member || member.clubId !== event.clubId) {
          throw new HttpError('validation', VALIDATION, {
            fields: { memberId: 'Choose a member of this club' },
          });
        }
        const existing = participants.getByMember(event.id, member.id);
        if (existing) {
          throw new HttpError('conflict', 'This member is already registered', {
            fields: { memberId: `Already registered as car ${existing.carNumber}` },
          });
        }
      }

      // A member's record fills in whatever the form left out.
      const car = member?.cars[0];
      const entry = {
        firstName: body.firstName ?? member?.firstName ?? '',
        lastName: body.lastName ?? member?.lastName ?? '',
        carNumber: body.carNumber ?? member?.dedicatedNumber ?? '',
        className: body.className ?? (member?.dedicatedClass || member?.lastClass || ''),
        carYear: body.carYear !== undefined ? body.carYear : (car?.year ?? null),
        carMake: body.carMake ?? car?.make ?? '',
        carModel: body.carModel ?? car?.model ?? '',
        carColor: body.carColor ?? car?.color ?? '',
      };
      /** @type {Record<string, string>} */
      const missing = {};
      if (!entry.firstName) missing.firstName = 'Enter a name';
      if (!entry.lastName) missing.lastName = 'Enter a name';
      if (!entry.carNumber) missing.carNumber = 'Enter a car number';
      if (!entry.className) missing.className = 'Choose a class';
      if (Object.keys(missing).length > 0) {
        throw new HttpError('validation', VALIDATION, { fields: missing });
      }

      const snapshot = classSnapshot(classOf(event, entry.className));
      assertNumberFree(event, entry.carNumber, snapshot.className);
      assertRunGroup(event, body.runGroupId);

      let memberId = member?.id ?? null;
      if (!member && body.createMember) {
        memberId = members.create({
          clubId: event.clubId,
          firstName: entry.firstName,
          lastName: entry.lastName,
          lastClass: snapshot.className,
          cars:
            entry.carMake || entry.carModel
              ? [
                  {
                    year: entry.carYear,
                    make: entry.carMake,
                    model: entry.carModel,
                    color: entry.carColor,
                    description: '',
                  },
                ]
              : [],
        }).id;
      } else if (member) {
        members.update(member.id, { lastClass: snapshot.className });
      }

      const id = participants.create({
        eventId: event.id,
        memberId,
        ...entry,
        ...snapshot,
        runGroupId:
          body.runGroupId !== undefined
            ? body.runGroupId
            : runGroups.groupForClass(event.id, snapshot.className),
        paid: body.paid,
        isRookie: body.isRookie,
        workerRole: body.workerRole,
        notes: body.notes,
      });
      // On a later day of a multi-day event, the same driver's entry on the day before.
      carry.autoLink(event, id);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'participant.create',
        detail: { participantId: id, memberId, memberCreated: !member && body.createMember },
      });
      return /** @type {import('../db/repos/participants.js').Participant} */ (
        participants.getById(id)
      );
    });
    // `seq` lets the client tell whether the live stream already brought something newer.
    const seq = hub.publish(event.id, STREAMS.REG, EVENTS.REG_UPSERT, { participant });
    refreshResults(event.id);
    res.status(201).json({ participant, seq });
  });

  router.post('/events/:id/participants/import', onEvent, (req, res) => {
    const { mode } = parseBody(ImportModeSchema, req.query);
    const body = parseBody(ImportParticipantsSchema, req.body);
    const event = eventById(Number(req.params.id));
    const { rows, separator } = parseCsv(body.csv);
    const [headers = [], ...dataRows] = rows;
    if (dataRows.length === 0) {
      throw new HttpError('validation', 'Please check the file', {
        fields: { csv: 'The file needs a header row and at least one driver' },
      });
    }
    if (dataRows.length > MAX_IMPORT_ROWS) {
      throw new HttpError('validation', 'Please check the file', {
        fields: { csv: `Import at most ${MAX_IMPORT_ROWS} drivers at a time` },
      });
    }
    const mapping = body.mapping ?? autoMapRegistration(headers);
    const fieldIds = new Set(REG_FIELDS.map((f) => f.id));
    const used = mapping.filter((field) => field !== null);
    const required = /** @type {const} */ (['firstName', 'lastName', 'carNumber', 'className']);
    const mappingProblem =
      mapping.length !== headers.length
        ? 'Choose a field for each column of the file'
        : used.some((field) => !fieldIds.has(/** @type {any} */ (field)))
          ? 'Unknown field'
          : new Set(used).size !== used.length
            ? 'Each field can only come from one column'
            : required.some((field) => !used.includes(field))
              ? REQUIRED_MISSING
              : '';
    const typedMapping =
      /** @type {(import('../domain/importers/registrationCsv.js').RegField | null)[]} */ (mapping);
    // Headers we don't recognise leave required columns unchosen. The preview still returns the
    // columns so the person can pick them (as the member import does); nothing is planned or
    // saved until the mapping is complete.
    if (mode === 'preview' && mappingProblem === REQUIRED_MISSING) {
      res.json({
        headers,
        sample: dataRows[0],
        separator,
        mapping: typedMapping,
        fields: REG_FIELDS,
        counts: { register: 0, skip: 0, newMembers: 0 },
        items: [],
        mappingProblem,
      });
      return;
    }
    if (mappingProblem) {
      throw new HttpError('validation', 'Please check the column mapping', {
        fields: { mapping: mappingProblem },
      });
    }
    const plan = () =>
      planRegistrationImport(dataRows, typedMapping, {
        classes: seasonClasses.list(event.seasonId),
        members: members.listAll(event.clubId),
        entries: participants.listByEvent(event.id),
        uniquePerClass: event.uniqueNumberPerClass,
      });

    if (mode === 'preview') {
      const { items, counts } = plan();
      res.json({
        headers,
        sample: dataRows[0],
        separator,
        mapping: typedMapping,
        fields: REG_FIELDS,
        counts,
        items: items.map(({ entry: _entry, ...item }) => item),
      });
      return;
    }

    const counts = db.transaction(() => {
      // Planned again inside the transaction, so the checks see the current entries.
      const { items } = plan();
      const classes = seasonClasses.list(event.seasonId);
      const done = { registered: 0, skipped: 0, membersCreated: 0, carsAdded: 0 };
      for (const item of items) {
        if (item.action !== 'register') {
          done.skipped += 1;
          continue;
        }
        const { entry } = item;
        const cls = /** @type {import('../db/repos/seasonClasses.js').SeasonClass} */ (
          classes.find((c) => c.name === item.className)
        );
        const snapshot = classSnapshot(cls);
        let memberId = item.memberId;
        if (memberId === null && body.createMembers) {
          memberId = members.create({
            clubId: event.clubId,
            firstName: entry.firstName,
            lastName: entry.lastName,
            clubMemberNo: entry.clubMemberNo,
            msrId: entry.msrId,
            lastClass: snapshot.className,
            cars: entry.car ? [entry.car] : [],
          }).id;
          done.membersCreated += 1;
        } else if (memberId !== null) {
          const member = /** @type {import('../db/repos/members.js').Member} */ (
            members.getById(memberId)
          );
          const addCar = body.updateMemberCars && item.addCar && entry.car !== null;
          members.update(memberId, {
            lastClass: snapshot.className,
            ...(addCar ? { cars: [...member.cars, entry.car].slice(0, 20) } : {}),
          });
          if (addCar) done.carsAdded += 1;
        }
        const createdId = participants.create({
          eventId: event.id,
          memberId,
          firstName: entry.firstName,
          lastName: entry.lastName,
          carNumber: entry.carNumber,
          carYear: entry.car?.year ?? null,
          carMake: entry.car?.make ?? '',
          carModel: entry.car?.model ?? '',
          carColor: entry.car?.color ?? '',
          ...snapshot,
          runGroupId: runGroups.groupForClass(event.id, snapshot.className),
          paid: entry.paid,
          notes: entry.notes,
        });
        carry.autoLink(event, createdId);
        done.registered += 1;
      }
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'participant.import',
        detail: done,
      });
      return done;
    });
    // One fresh snapshot instead of an upsert per row.
    hub.publish(event.id, STREAMS.REG, EVENTS.REG_INIT, regSnapshot(event.id));
    refreshResults(event.id);
    res.json({ counts });
  });

  // Member search for the registration desk, through the event so registrar PIN logins (scoped to
  // one event) can use it (P3.7). Only what registering needs: no contact details.
  router.get('/events/:id/member-search', onEvent, (req, res) => {
    const event = eventById(Number(req.params.id));
    const { q, limit } = parseBody(MemberSearchQuerySchema, req.query);
    const { items } = members.search(event.clubId, { q, limit });
    res.json({
      items: items.map((m) => ({
        id: m.id,
        firstName: m.firstName,
        lastName: m.lastName,
        clubMemberNo: m.clubMemberNo,
        dedicatedNumber: m.dedicatedNumber,
        dedicatedClass: m.dedicatedClass,
        lastClass: m.lastClass,
        cars: m.cars,
      })),
    });
  });

  router.get('/events/:id/car-number-check', onCheckinEvent, (req, res) => {
    const event = eventById(Number(req.params.id));
    const query = parseBody(CarNumberCheckQuerySchema, req.query);
    const taken = participants
      .withNumber(event.id, query.number, {
        className: query.className,
        uniquePerClass: event.uniqueNumberPerClass,
        excludeId: query.excludeId,
      })
      .map(publicEntry);
    // A member's dedicated number is only a warning: the registrar may give it out for the day.
    const dedicated = members.numberInUse(event.clubId, query.number, {
      className: query.className,
      uniquePerClass: event.uniqueNumberPerClass,
      exceptId: query.memberId,
    });
    res.json({
      available: taken.length === 0,
      uniquePerClass: event.uniqueNumberPerClass,
      taken,
      dedicated,
    });
  });

  router.patch('/participants/:id', onCheckinEdit, (req, res) => {
    const changes = parseBody(UpdateParticipantSchema, req.body);
    const { participant, eventId, classChanged } = db.transaction(() => {
      const current = participantOf(req);
      const event = eventById(current.eventId);
      const scope = { clubId: event.clubId, eventId: event.id };
      if (!can(authOf(req), 'registration.manage', scope)) {
        const allowed = new Set(/** @type {readonly string[]} */ (CHECKIN_FIELDS));
        const other = Object.keys(changes).filter((field) => !allowed.has(field));
        if (other.length > 0) {
          throw new HttpError('forbidden', `Only registration can change ${other.join(', ')}`);
        }
      }
      const { previousDayParticipantId, ...rest } = changes;
      /** @type {import('../db/repos/participants.js').ParticipantFields} */
      const update = { ...rest };
      let className = current.className;
      // Edit forms send the class every time. Only a real change re-snapshots: the season's
      // index or flags may have changed since registration, and an unrelated edit (paid, notes)
      // must not quietly move this entry to the new values or fail because the class was removed.
      if (changes.className?.trim().toUpperCase() === current.className.toUpperCase()) {
        delete update.className;
      } else if (changes.className !== undefined) {
        // A class change copies the class details again. Results are recalculated from Phase 4.
        const snapshot = classSnapshot(classOf(event, changes.className));
        Object.assign(update, snapshot);
        className = snapshot.className;
      }
      if (event.resultsSettled && className !== current.className) {
        throw new HttpError('conflict', SETTLED);
      }
      if (changes.carNumber !== undefined || className !== current.className) {
        assertNumberFree(event, changes.carNumber ?? current.carNumber, className, current.id);
      }
      assertRunGroup(event, changes.runGroupId);
      if (previousDayParticipantId !== undefined) {
        assertPreviousDay(event, current.id, previousDayParticipantId);
        participants.setPreviousDay(current.id, previousDayParticipantId);
      }
      const updated = /** @type {import('../db/repos/participants.js').Participant} */ (
        participants.update(current.id, update)
      );
      if (current.memberId !== null && className !== current.className) {
        members.update(current.memberId, { lastClass: className });
      }
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'participant.update',
        // Values help settle disputes (class, number, paid); notes are free text, so only flag them.
        detail: {
          participantId: current.id,
          changes: { ...changes, notes: changes.notes === undefined ? undefined : '(changed)' },
        },
      });
      return {
        participant: updated,
        eventId: event.id,
        classChanged: className !== current.className,
      };
    });
    const seq = hub.publish(eventId, STREAMS.REG, EVENTS.REG_UPSERT, { participant });
    // A new class brings a new PAX index and class group: rescore the event (and any later days
    // of a multi-day event) now rather than at its next timed run.
    if (classChanged) timing?.apply(eventId, 'recalc', {}, { actor: actorOf(req) });
    refreshResults(eventId);
    res.json({ participant, seq });
  });

  /**
   * Set one flag from check-in or tech, with an audit entry and a live update.
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   * @param {string} action Audit action.
   * @param {import('../db/repos/participants.js').ParticipantFields} fields
   */
  function setFlags(req, res, action, fields) {
    const { participant, eventId } = db.transaction(() => {
      const current = participantOf(req);
      const event = eventById(current.eventId);
      const updated = /** @type {import('../db/repos/participants.js').Participant} */ (
        participants.update(current.id, fields)
      );
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action,
        detail: { participantId: current.id, ...fields },
      });
      return { participant: updated, eventId: event.id };
    });
    const seq = hub.publish(eventId, STREAMS.REG, EVENTS.REG_UPSERT, { participant });
    res.json({ participant, seq });
  }

  router.post('/participants/:id/check-in', onEntry('checkin.drivers'), (req, res) => {
    const { value } = parseBody(ToggleSchema, req.body);
    setFlags(req, res, 'participant.check_in', { checkedIn: value });
  });

  router.post('/participants/:id/paid', onEntry('checkin.drivers'), (req, res) => {
    const { value } = parseBody(ToggleSchema, req.body);
    setFlags(req, res, 'participant.paid', { paid: value });
  });

  router.post('/participants/:id/tech', onEntry('tech.inspect'), (req, res) => {
    const { value, note } = parseBody(TechSchema, req.body);
    setFlags(req, res, 'participant.tech', {
      teched: value,
      ...(note === undefined ? {} : { techNote: note }),
    });
  });

  // The member's saved cars, so check-in can pick one instead of typing it (parity DC-03). Cars
  // only: no contact details.
  router.get('/participants/:id/cars', onCheckinEdit, (req, res) => {
    const current = participantOf(req);
    const member = current.memberId === null ? null : members.getById(current.memberId);
    res.json({ items: member?.cars ?? [] });
  });

  // Removing a driver takes their runs with them (foreign key cascade), so once they have
  // finished runs it needs `?force=1`, and only an event manager may (phase-03 P3.3, parity
  // RG-08). A slip at the registration desk can't wipe a driver's times.
  router.delete('/participants/:id', onParticipant, (req, res) => {
    const force = req.query.force === '1';
    const { id, eventId, removedRunIds } = db.transaction(() => {
      const current = participantOf(req);
      const event = eventById(current.eventId);
      if (event.resultsSettled) throw new HttpError('conflict', SETTLED);
      const finishedIds = runs.finishedIds(current.id);
      const finished = finishedIds.length;
      if (finished > 0) {
        const runsText = finished === 1 ? '1 finished run' : `${finished} finished runs`;
        if (!force) {
          throw new HttpError(
            'conflict',
            `Car ${current.carNumber} has ${runsText}. Removing the entry deletes them too.`,
          );
        }
        const scope = { clubId: event.clubId, eventId: event.id };
        if (!can(authOf(req), 'events.manage', scope)) {
          throw new HttpError(
            'forbidden',
            `Car ${current.carNumber} has ${runsText}. Only an event manager can remove it.`,
          );
        }
      }
      participants.remove(current.id);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'participant.delete',
        detail: {
          participantId: current.id,
          memberId: current.memberId,
          carNumber: current.carNumber,
          className: current.className,
          ...(finished > 0 ? { finishedRuns: finished } : {}),
        },
      });
      return { id: current.id, eventId: event.id, removedRunIds: finishedIds };
    });
    const seq = hub.publish(eventId, STREAMS.REG, EVENTS.REG_REMOVE, { id });
    // Places, stats, the runs list and the queue all change without the driver.
    timing?.afterDriverRemoved(eventId, { removedRunIds, actor: actorOf(req) });
    res.json({ id, seq });
  });

  return router;
}
