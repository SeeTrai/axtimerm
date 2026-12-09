// SPDX-License-Identifier: AGPL-3.0-only

// Season standings reads (phase-07 P7.3; rm's leaderboard pages and export). All public: the
// standings show what a results sheet shows (names, classes, points), never contact details.

import { Router } from 'express';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { membersRepo } from '../db/repos/members.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { formatCsv } from '../domain/csv.js';
import { standingsCsvRows } from '../domain/exports/standings.js';
import { createPointsService } from '../services/points.js';
import { HttpError } from './errors.js';
import { NoQuerySchema } from './schemas/exports.js';
import { SeasonSummaryQuerySchema, StandingsQuerySchema } from './schemas/standings.js';
import { parseBody } from './validate.js';

/** A file name part with only safe characters. @param {string} text */
const safe = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '') || 'club';

/** The settings a standings page needs to explain itself. */
/** @param {import('../db/repos/seasons.js').Season} s */
const seasonInfo = (s) => ({
  id: s.id,
  clubId: s.clubId,
  year: s.year,
  classMaxEvents: s.classMaxEvents,
  paxMaxEvents: s.paxMaxEvents,
  eventsToQualify: s.eventsToQualify,
  standingsTieRule: s.standingsTieRule,
});

/**
 * @param {{ db: import('../db/sqlite.js').Db }} deps
 * @returns {import('express').Router}
 */
export function standingsRouter({ db }) {
  const router = Router();
  const seasons = seasonsRepo(db);
  const events = eventsRepo(db);
  const members = membersRepo(db);
  const clubs = clubsRepo(db);
  const points = createPointsService({ db });

  /** @param {unknown} raw */
  function seasonOf(raw) {
    const id = Number(raw);
    const season = Number.isInteger(id) ? seasons.getById(id) : null;
    if (!season) throw new HttpError('not_found', 'Season not found');
    return season;
  }

  /**
   * The standings of one board, as of an event of the season when asked.
   * @param {import('express').Request} req
   */
  function boardOf(req) {
    const { board, asOf } = parseBody(StandingsQuerySchema, req.query);
    const season = seasonOf(req.params.id);
    let cut;
    if (asOf !== undefined) {
      const event = events.getById(asOf);
      if (!event || event.seasonId !== season.id) {
        throw new HttpError('validation', 'Please check the highlighted fields', {
          fields: { asOf: 'Choose one of the season’s events' },
        });
      }
      cut = { id: event.id, date: event.date };
    }
    const standings = /** @type {import('../domain/points/standings.js').Standings} */ (
      points.standings(season.id, { asOf: cut })
    );
    return {
      season,
      board,
      asOf: asOf ?? null,
      events: points.events(season.id, { asOf: cut }),
      entries: standings[board],
      // How many entries each board has, so a page can leave out empty boards.
      counts: {
        class: standings.class.length,
        pax: standings.pax.length,
        ladies: standings.ladies.length,
        rookie: standings.rookie.length,
      },
    };
  }

  router.get('/seasons/:id/standings', (req, res) => {
    const { season, ...rest } = boardOf(req);
    res.json({ season: seasonInfo(season), ...rest });
  });

  router.get('/seasons/:id/standings.csv', (req, res) => {
    const { season, board, events: list, entries } = boardOf(req);
    const club = safe(clubs.getById(season.clubId)?.shortName ?? 'club');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${club}-${season.year}-${board}-standings.csv"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    // The BOM makes Excel read the file as UTF-8.
    res.send(`﻿${formatCsv(standingsCsvRows({ events: list, entries, board }))}`);
  });

  // One member's season: their entries on both boards (a class change mid-season gives two
  // class entries). Only the name comes from the member record.
  router.get('/members/:id/season-summary', (req, res) => {
    const { seasonId } = parseBody(SeasonSummaryQuerySchema, req.query);
    const id = Number(req.params.id);
    const member = Number.isInteger(id) ? members.getById(id) : null;
    if (!member) throw new HttpError('not_found', 'Member not found');
    const season = seasons.getById(seasonId);
    if (!season || season.clubId !== member.clubId) {
      throw new HttpError('not_found', 'Season not found');
    }
    const standings = /** @type {import('../domain/points/standings.js').Standings} */ (
      points.standings(season.id)
    );
    res.json({
      member: { id: member.id, name: `${member.firstName} ${member.lastName}`.trim() },
      season: seasonInfo(season),
      events: points.events(season.id),
      class: standings.class.filter((e) => e.memberId === member.id),
      pax: standings.pax.find((e) => e.memberId === member.id) ?? null,
      ladies: standings.ladies.find((e) => e.memberId === member.id) ?? null,
      rookie: standings.rookie.find((e) => e.memberId === member.id) ?? null,
    });
  });

  // Season ranks of everyone in one event, as of that event, for the driver rows on the results
  // and announcer pages.
  router.get('/events/:id/season-ranks', (req, res) => {
    parseBody(NoQuerySchema, req.query);
    const id = Number(req.params.id);
    const event = Number.isInteger(id) ? events.getById(id) : null;
    if (!event) throw new HttpError('not_found', 'Event not found');
    res.json({ seasonId: event.seasonId, items: points.eventRanks(event) });
  });

  return router;
}
