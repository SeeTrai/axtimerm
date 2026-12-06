// SPDX-License-Identifier: GPL-3.0-only
import { Router } from 'express';
import * as v from 'valibot';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { membersRepo } from '../db/repos/members.js';
import { formatCsv } from '../domain/csv.js';
import { mergeLimitProblems, planMerge } from '../domain/members/merge.js';
import { HttpError } from './errors.js';
import { CreateMemberSchema, MergeMembersSchema, UpdateMemberSchema } from './schemas/members.js';
import { parseBody } from './validate.js';

const SearchQuerySchema = v.object({
  q: v.optional(v.pipe(v.string(), v.maxLength(100, 'Use at most 100 characters')), ''),
  limit: v.optional(
    v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(1), v.maxValue(200)),
    '50',
  ),
  offset: v.optional(v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(0)), '0'),
});

const NumberQuerySchema = v.object({
  number: v.pipe(v.string('Enter a number'), v.trim(), v.minLength(1, 'Enter a number')),
  className: v.optional(v.pipe(v.string(), v.trim()), ''),
  exceptId: v.optional(v.pipe(v.string(), v.toNumber(), v.integer())),
});

/** Columns of the members export, in order. Contact details are included: this is a member list. */
const EXPORT_HEADER = [
  'First name',
  'Last name',
  'Member #',
  'Member',
  'Expires',
  'Number',
  'Class',
  'Last class',
  'Email',
  'Phone',
  'Street',
  'City',
  'State',
  'Postal code',
  'Country',
  'Region',
  'Car year',
  'Car make',
  'Car model',
  'Car color',
  'Events',
  'Runs',
];

/**
 * Club members (phase-02 P2.4). Members carry contact details, so even reads need a permission:
 * `members.manage`, or `registration.manage` for the search used at registration.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @returns {import('express').Router}
 */
export function membersRouter({ db }) {
  const router = Router();
  const clubs = clubsRepo(db);
  const members = membersRepo(db);
  const audit = auditRepo(db);

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {import('express').Request} req */
  function clubOf(req) {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    return club;
  }

  /** @param {import('express').Request} req */
  function memberOf(req) {
    const member = members.getById(Number(req.params.id));
    if (!member) throw new HttpError('not_found', 'Member not found');
    return member;
  }

  // `/members/:id` routes: the club comes from the member.
  const manageMember = requirePermission('members.manage', {
    resolve: (req) => ({ clubId: memberOf(req).clubId }),
  });

  router.get(
    '/clubs/:clubId/members',
    requirePermission(['members.manage', 'registration.manage']),
    (req, res) => {
      const club = clubOf(req);
      const query = parseBody(SearchQuerySchema, req.query);
      res.json(members.search(club.id, query));
    },
  );

  router.post('/clubs/:clubId/members', requirePermission('members.manage'), (req, res) => {
    const body = parseBody(CreateMemberSchema, req.body);
    const club = clubOf(req);
    const member = db.transaction(() => {
      const created = members.create({ ...body, clubId: club.id });
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'member.create',
        detail: { memberId: created.id },
      });
      return created;
    });
    res.status(201).json({ member });
  });

  router.get(
    '/clubs/:clubId/members/number-in-use',
    requirePermission('registration.manage'),
    (req, res) => {
      const club = clubOf(req);
      const query = parseBody(NumberQuerySchema, req.query);
      const items = members.numberInUse(club.id, query.number, {
        className: query.className,
        uniquePerClass: club.uniqueNumberPerClass,
        exceptId: query.exceptId,
      });
      res.json({ inUse: items.length > 0, uniquePerClass: club.uniqueNumberPerClass, items });
    },
  );

  router.get(
    '/clubs/:clubId/members/export.csv',
    requirePermission('members.manage'),
    (req, res) => {
      const club = clubOf(req);
      const rows = members.listAll(club.id).map((m) => {
        const address = m.contact.addresses[0];
        const car = m.cars[0];
        return [
          m.firstName,
          m.lastName,
          m.clubMemberNo,
          m.isMember ? 'yes' : 'no',
          m.membershipExpiresOn ?? '',
          m.dedicatedNumber,
          m.dedicatedClass,
          m.lastClass,
          m.email,
          m.contact.phones[0]?.number ?? '',
          address?.street ?? '',
          address?.city ?? '',
          address?.region ?? '',
          address?.postalCode ?? '',
          address?.country ?? '',
          m.region,
          car?.year ?? '',
          car?.make ?? '',
          car?.model ?? '',
          car?.color ?? '',
          m.totalEvents,
          m.totalRuns,
        ];
      });
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'member.export',
        detail: { count: rows.length },
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${club.shortName}-members.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      // The BOM makes Excel read the file as UTF-8.
      res.send(`﻿${formatCsv([EXPORT_HEADER, ...rows])}`);
    },
  );

  router.post('/clubs/:clubId/members/merge', requirePermission('club.manage'), (req, res) => {
    const body = parseBody(MergeMembersSchema, req.body);
    const club = clubOf(req);
    const mergeIds = [...new Set(body.mergeIds)];
    if (mergeIds.includes(body.keepId)) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { mergeIds: 'The member to keep cannot also be merged away' },
      });
    }
    const member = db.transaction(() => {
      const ofClub = (/** @type {number} */ id) => {
        const found = members.getById(id);
        if (!found || found.clubId !== club.id) {
          throw new HttpError('not_found', 'Member not found');
        }
        return found;
      };
      const keep = ofClub(body.keepId);
      const duplicates = mergeIds.map(ofClub);
      const plan = planMerge(keep, duplicates);
      const problems = mergeLimitProblems(plan);
      if (problems.length > 0) {
        throw new HttpError(
          'conflict',
          `The merged member would have ${problems.join(', ')}. Remove some from the records first.`,
        );
      }
      // Phase 3 adds participants; their member_id must be re-pointed to keep.id here then.
      for (const duplicate of duplicates) members.remove(duplicate.id);
      const merged = members.update(keep.id, plan);
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'member.merge',
        detail: { keepId: keep.id, mergedIds: mergeIds },
      });
      return merged;
    });
    res.json({ member });
  });

  router.get('/members/:id', manageMember, (req, res) => {
    res.json({ member: memberOf(req) });
  });

  router.patch('/members/:id', manageMember, (req, res) => {
    const changes = parseBody(UpdateMemberSchema, req.body);
    const member = db.transaction(() => {
      const current = memberOf(req);
      const updated = members.update(current.id, changes);
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        action: 'member.update',
        // Only which fields changed: the values can be personal details.
        detail: { memberId: current.id, fields: Object.keys(changes) },
      });
      return updated;
    });
    res.json({ member });
  });

  // Phase 3: deleting a member who has event entries must be refused (merge instead).
  router.delete('/members/:id', manageMember, (req, res) => {
    db.transaction(() => {
      const member = memberOf(req);
      members.remove(member.id);
      audit.record({
        actor: actorOf(req),
        clubId: member.clubId,
        action: 'member.delete',
        detail: { memberId: member.id },
      });
    });
    res.status(204).end();
  });

  return router;
}
