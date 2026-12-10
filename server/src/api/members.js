// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import * as v from 'valibot';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { membersRepo } from '../db/repos/members.js';
import { participantsRepo } from '../db/repos/participants.js';
import { formatCsv } from '../domain/csv.js';
import { parseCsv } from '../domain/importers/csv.js';
import { autoMap, IMPORT_FIELDS, planImport, rowChanges } from '../domain/importers/memberCsv.js';
import { mergeLimitProblems, planMerge } from '../domain/members/merge.js';
import { HttpError } from './errors.js';
import {
  CreateMemberSchema,
  ImportMembersSchema,
  ImportModeSchema,
  MergeMembersSchema,
  UpdateMemberSchema,
} from './schemas/members.js';
import { parseBody } from './validate.js';

const NAMES_MISSING = 'Choose the first name and last name columns';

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

/** The most data rows one import takes. */
const MAX_IMPORT_ROWS = 5000;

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
  const participants = participantsRepo(db);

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
      // Event entries move to the kept member before the duplicates go.
      const moved = participants.repointMember(
        duplicates.map((d) => d.id),
        keep.id,
      );
      for (const duplicate of duplicates) members.remove(duplicate.id);
      const merged = members.update(keep.id, plan);
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'member.merge',
        detail: { keepId: keep.id, mergedIds: mergeIds, entriesMoved: moved },
      });
      return merged;
    });
    res.json({ member });
  });

  // Import a spreadsheet of members (phase-02 P2.6). The file comes as text in a JSON body, which
  // needs no upload library. `preview` changes nothing; `apply` repeats the same plan and saves it
  // in one transaction, so either every row is saved or none is.
  router.post('/clubs/:clubId/members/import', requirePermission('members.manage'), (req, res) => {
    const { mode } = parseBody(ImportModeSchema, req.query);
    const body = parseBody(ImportMembersSchema, req.body);
    const club = clubOf(req);
    const { rows, separator } = parseCsv(body.csv);
    const [headers = [], ...dataRows] = rows;
    if (dataRows.length === 0) {
      throw new HttpError('validation', 'Please check the file', {
        fields: { csv: 'The file needs a header row and at least one member' },
      });
    }
    if (dataRows.length > MAX_IMPORT_ROWS) {
      throw new HttpError('validation', 'Please check the file', {
        fields: { csv: `Import at most ${MAX_IMPORT_ROWS} members at a time` },
      });
    }
    const mapping = body.mapping ?? autoMap(headers);
    const fieldIds = new Set(IMPORT_FIELDS.map((f) => f.id));
    const used = mapping.filter((field) => field !== null);
    const mappingProblem =
      mapping.length !== headers.length
        ? 'Choose a field for each column of the file'
        : used.some((field) => !fieldIds.has(/** @type {any} */ (field)))
          ? 'Unknown field'
          : new Set(used).size !== used.length
            ? 'Each field can only come from one column'
            : !used.includes('firstName') || !used.includes('lastName')
              ? NAMES_MISSING
              : '';
    const typedMapping =
      /** @type {(import('../domain/importers/memberCsv.js').ImportField | null)[]} */ (mapping);
    // Headers we don't recognise leave the name columns unchosen. The preview still returns the
    // columns so the person can pick them; nothing is planned or saved until they do.
    if (mode === 'preview' && mappingProblem === NAMES_MISSING) {
      res.json({
        headers,
        sample: dataRows[0],
        separator,
        mapping: typedMapping,
        fields: IMPORT_FIELDS,
        counts: { create: 0, update: 0, skip: 0 },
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

    if (mode === 'preview') {
      const plan = planImport(dataRows, typedMapping, members.listAll(club.id));
      res.json({
        headers,
        sample: dataRows[0],
        separator,
        mapping: typedMapping,
        fields: IMPORT_FIELDS,
        counts: plan.counts,
        items: plan.items.map(({ member: _member, ...item }) => item),
      });
      return;
    }

    const counts = db.transaction(() => {
      const plan = planImport(dataRows, typedMapping, members.listAll(club.id));
      for (const item of plan.items) {
        const row = item.member;
        if (item.action === 'create') {
          members.create({
            clubId: club.id,
            firstName: row.firstName,
            lastName: row.lastName,
            ...row.fields,
            contact: { addresses: row.address ? [row.address] : [], phones: row.phones, notes: '' },
            cars: row.car ? [row.car] : [],
          });
        } else if (item.action === 'update' && item.memberId !== null) {
          const current = /** @type {import('../db/repos/members.js').Member} */ (
            members.getById(item.memberId)
          );
          members.update(current.id, rowChanges(current, row).update);
        }
      }
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'member.import',
        detail: plan.counts,
      });
      return plan.counts;
    });
    res.json({ counts });
  });

  router.get('/members/:id', manageMember, (req, res) => {
    res.json({ member: memberOf(req) });
  });

  // The events a member entered, newest first, with their results (parity CA-12).
  router.get('/members/:id/events', manageMember, (req, res) => {
    res.json({ items: participants.historyOfMember(memberOf(req).id) });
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

  // A member with event entries can't be deleted (their results would lose the driver); merge
  // them into the right record instead.
  router.delete('/members/:id', manageMember, (req, res) => {
    db.transaction(() => {
      const member = memberOf(req);
      if (participants.countByMember(member.id) > 0) {
        throw new HttpError(
          'conflict',
          'This member has entered events, so they can’t be deleted. Merge them into another member instead.',
        );
      }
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
