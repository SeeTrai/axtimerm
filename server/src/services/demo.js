// SPDX-License-Identifier: AGPL-3.0-only

// The demo club: a made-up club that sits beside the install's real clubs, for trying the app,
// training volunteers and screenshots. It has about 150 members, a login for every role, a
// season of finished events with points and standings, and today's event half way through its
// first heat, with cars queued, workers at their stations and a PIN for every event-day role.
// The demo timer (services/demoTimer.js) can then keep today's event running.
//
// Adding it touches nothing outside the demo club, and removing it deletes only that club: the
// install remembers which club is the demo (settings key `demo`), so a real club that happens
// to use the short name "demo" is never mistaken for it. Runs go through the real timing
// service, so the demo is scored exactly like a real event.

import { rmSync } from 'node:fs';
import path from 'node:path';
import { hashPassword } from '../auth/password.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { membersRepo } from '../db/repos/members.js';
import { participantsRepo } from '../db/repos/participants.js';
import { pointsTablesRepo } from '../db/repos/pointsTables.js';
import { DEFAULT_RUN_GROUPS, runGroupsRepo } from '../db/repos/runGroups.js';
import { seasonClassesRepo } from '../db/repos/seasonClasses.js';
import { seasonPointsRepo } from '../db/repos/seasonPoints.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { sessionsRepo } from '../db/repos/sessions.js';
import { settingsRepo } from '../db/repos/settings.js';
import { usersRepo } from '../db/repos/users.js';
import { workerCheckinsRepo } from '../db/repos/workerCheckins.js';
import { workerPinsRepo } from '../db/repos/workerPins.js';
import { classPreset } from '../domain/classes/presets.js';
import {
  DEMO_FUN_CLASS,
  DEMO_POINTS_TABLES,
  DEMO_SEASON,
  demoEvents,
  demoMembers,
  demoRun,
  seededRandom,
} from '../domain/demo.js';
import { DEFAULT_STATIONS } from '../domain/workers/stations.js';

/** Install setting that names the demo club: `{ clubId }`. */
export const DEMO_SETTINGS_KEY = 'demo';

export const DEMO_CLUB = Object.freeze({ name: 'Demo Autocross Club', shortName: 'demo' });

/** Every demo login uses this password; they can only reach the demo club. */
export const DEMO_PASSWORD = 'demo';

/** One login per club role. */
export const DEMO_LOGINS = Object.freeze([
  { username: 'demo-admin', role: 'club_admin', displayName: 'Demo Club Admin' },
  { username: 'demo-eventadmin', role: 'event_admin', displayName: 'Demo Event Admin' },
  { username: 'demo-timekeeper', role: 'time_keeper', displayName: 'Demo Time Keeper' },
  { username: 'demo-registrar', role: 'registrar', displayName: 'Demo Registrar' },
  { username: 'demo-queuer', role: 'car_queuer', displayName: 'Demo Car Queuer' },
  { username: 'demo-cones', role: 'cone_counter', displayName: 'Demo Cone Counter' },
  { username: 'demo-tech', role: 'tech_inspector', displayName: 'Demo Tech Inspector' },
  { username: 'demo-checkin', role: 'worker_checkin', displayName: 'Demo Worker Check-in' },
]);

/** Today's event PINs, one per event-day role (easy to type on a phone). */
export const DEMO_PINS = Object.freeze({
  time_keeper: '111111',
  registrar: '222222',
  car_queuer: '333333',
  cone_counter: '444444',
  tech_inspector: '555555',
  worker_checkin: '666666',
});

export const DEMO_SEED = 20140412;
export const DEMO_MEMBERS = 150;
export const DEMO_RUNS_PER_DRIVER = 4;
/** Cars waiting in today's queue when the demo is added. */
export const DEMO_QUEUE_LENGTH = 6;
/** How long the demo PINs work: the most the PIN page allows. */
const PIN_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

const ACTOR = 'demo';
/** Runs between pauses while adding (a few hundred milliseconds of work on a Pi). */
const PAUSE_EVERY = 20;

/**
 * @typedef {object} DemoStatus
 * @property {number} clubId
 * @property {string} shortName
 * @property {string} name
 * @property {number | null} todayEventId Today's event when the demo was added.
 * @property {number | null} seasonYear The demo season's year.
 */

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('./timing.js').createTimingService>} deps.timing
 * @param {() => number} [deps.clock] Epoch ms.
 * @param {Partial<typeof import('../auth/password.js').SCRYPT_PARAMS>} [deps.hashParams] Faster hashing
 *   in tests.
 * @param {string} [deps.uploadsDir] Where course maps are kept, to delete the demo's.
 * @param {number} [deps.members] How many members (a smaller club makes tests quicker).
 * @param {() => Promise<void>} [deps.pause] Called every few runs while adding, so a server
 *   keeps answering other requests (the whole season takes several seconds, longer on a Pi).
 */
export function createDemoService({
  db,
  timing,
  clock = Date.now,
  hashParams,
  uploadsDir,
  members: memberCount = DEMO_MEMBERS,
  pause = () => new Promise((resolve) => setImmediate(resolve)),
}) {
  const settings = settingsRepo(db);
  const clubs = clubsRepo(db);
  /** @type {Promise<unknown> | null} */
  let adding = null;

  return {
    /**
     * The demo club, or null when there is none.
     * @returns {DemoStatus | null}
     */
    status() {
      const saved = /** @type {{ clubId?: number, todayEventId?: number } | undefined} */ (
        settings.get(DEMO_SETTINGS_KEY)
      );
      const club = saved?.clubId ? clubs.getById(saved.clubId) : null;
      if (!club) return null;
      const today = saved?.todayEventId ? eventsRepo(db).getById(saved.todayEventId) : null;
      return {
        clubId: club.id,
        shortName: club.shortName,
        name: club.name,
        todayEventId: today && today.clubId === club.id ? today.id : null,
        seasonYear: seasonsRepo(db).listByClub(club.id)[0]?.year ?? null,
      };
    },

    /** Whether the demo is being added right now. */
    get adding() {
      return adding !== null;
    },

    /**
     * Adds the demo club. Refused (ok: false) before the setup wizard is done, while another add
     * runs, or when a real club already uses the short name "demo"; an existing demo club is
     * left as it is.
     * @param {{ today: string }} options Today's date, YYYY-MM-DD, in the club's time zone.
     * @returns {Promise<{ ok: boolean, added: boolean, message: string, status: DemoStatus | null }>}
     */
    async add({ today }) {
      if (usersRepo(db).count() === 0) {
        return {
          ok: false,
          added: false,
          message:
            'Finish the setup wizard first (start the server and open it), then add the demo.',
          status: null,
        };
      }
      const existing = this.status();
      if (existing) {
        return {
          ok: true,
          added: false,
          message: `There is already a demo club (/c/${existing.shortName}). Nothing added.`,
          status: existing,
        };
      }
      if (adding) {
        return { ok: false, added: false, message: 'The demo club is being added.', status: null };
      }
      if (clubs.getByShortName(DEMO_CLUB.shortName)) {
        return {
          ok: false,
          added: false,
          message: `A club already uses the short name "${DEMO_CLUB.shortName}". Rename it to add the demo club.`,
          status: null,
        };
      }
      // Thousands of small commits: skip the per-commit flush while they run (db/sqlite.js).
      const run = db.withFastWrites(() => build(today));
      adding = run;
      try {
        const summary = await run;
        return {
          ok: true,
          added: true,
          message: `Added "${DEMO_CLUB.name}" (/c/${DEMO_CLUB.shortName}): ${summary.members} members, ${summary.events} events, ${summary.runs} runs.`,
          status: this.status(),
        };
      } catch (err) {
        // Half a demo is no use: take away whatever was made.
        removeClub();
        throw err;
      } finally {
        adding = null;
      }
    },

    /**
     * Removes the demo club and everything in it. Other clubs are never touched.
     * @returns {{ removed: boolean }}
     */
    remove() {
      if (adding) return { removed: false };
      return { removed: removeClub() };
    },
  };

  /** @returns {boolean} */
  function removeClub() {
    const saved = /** @type {{ clubId?: number } | undefined} */ (settings.get(DEMO_SETTINGS_KEY));
    // Course maps someone uploaded while trying the demo live outside the database.
    const maps = saved?.clubId
      ? eventsRepo(db)
          .listByClub(saved.clubId)
          .map((e) => eventsRepo(db).courseMapPath(e.id))
          .filter((p) => p !== null)
      : [];
    const removed = db.transaction(() => {
      const clubId = saved?.clubId;
      const found = clubId ? clubs.getById(clubId) : null;
      settings.remove(DEMO_SETTINGS_KEY);
      if (!found) return false;
      sessionsRepo(db).removeForClub(found.id);
      auditRepo(db).removeForClub(found.id);
      clubs.remove(found.id);
      auditRepo(db).record({ actor: ACTOR, action: 'demo.remove', detail: { clubId: found.id } });
      return true;
    });
    // The timing service may still hold the demo's events in memory.
    if (removed) timing.forgetAll();
    if (removed && uploadsDir) {
      for (const map of maps) {
        rmSync(path.join(uploadsDir, path.dirname(map)), { recursive: true, force: true });
      }
    }
    return removed;
  }

  /**
   * @param {string} today
   * @returns {Promise<{ members: number, events: number, runs: number }>}
   */
  async function build(today) {
    // Hash before any transaction: node:sqlite transactions must stay synchronous.
    const passwordHash = await hashPassword(DEMO_PASSWORD, hashParams);
    /** @type {[string, string][]} */
    const pinHashes = await Promise.all(
      Object.entries(DEMO_PINS).map(
        async ([role, pin]) =>
          /** @type {[string, string]} */ ([role, await hashPassword(pin, hashParams)]),
      ),
    );

    const rng = seededRandom(DEMO_SEED);
    const year = Number(today.slice(0, 4));
    const classes = [
      .../** @type {import('../domain/classes/validate.js').ClassDef[]} */ (
        classPreset('scca-2026')
      ),
      DEMO_FUN_CLASS,
    ];
    const classByName = new Map(classes.map((c) => [c.name, c]));
    const people = demoMembers(
      rng,
      memberCount,
      (name) => classByName.get(name)?.paxIndexE4 ?? 10000,
    );
    const plan = demoEvents(rng, people, { today, count: DEMO_SEASON.totalEvents });

    const { club, season, memberIds } = db.transaction(() => {
      const club = clubs.create(DEMO_CLUB);
      clubs.update(club.id, { settings: { demo: true } });
      settings.set(DEMO_SETTINGS_KEY, { clubId: club.id });
      const users = usersRepo(db);
      for (const login of DEMO_LOGINS) {
        users.create({ clubId: club.id, email: '', passwordHash, ...login });
      }
      const season = seasonsRepo(db).create({ clubId: club.id, year, ...DEMO_SEASON });
      seasonClassesRepo(db).replaceAll(season.id, classes);
      pointsTablesRepo(db).replace(season.id, {
        class: [...DEMO_POINTS_TABLES.class],
        pax: [...DEMO_POINTS_TABLES.pax],
      });
      const members = membersRepo(db);
      const memberIds = people.map(
        (p) =>
          members.create({
            clubId: club.id,
            firstName: p.firstName,
            lastName: p.lastName,
            clubMemberNo: p.clubMemberNo,
            isMember: p.isMember,
            membershipExpiresOn: p.isMember ? `${year}-12-31` : null,
            dedicatedNumber: p.carNumber,
            dedicatedClass: p.className,
            lastClass: p.className,
            email: p.email,
            region: 'Demo Region',
            cars: [
              {
                year: p.carYear,
                make: p.carMake,
                model: p.carModel,
                color: p.carColor,
                description: '',
              },
            ],
          }).id,
      );
      auditRepo(db).record({ actor: ACTOR, clubId: club.id, action: 'demo.add' });
      return { club, season, memberIds };
    });

    let runs = 0;
    const pastEvents = plan.slice(0, -1);
    for (const planned of pastEvents) {
      runs += await addPastEvent(club.id, season.id, planned);
    }
    await pause();
    const todayPlan = /** @type {import('../domain/demo.js').DemoEvent} */ (plan.at(-1));
    const todayRun = await addTodayEvent(club.id, season.id, todayPlan, pinHashes);
    runs += todayRun.runs;
    settings.set(DEMO_SETTINGS_KEY, { clubId: club.id, todayEventId: todayRun.eventId });
    seasonPointsRepo(db).refreshMemberTotals(club.id);
    return { members: memberIds.length, events: plan.length, runs };

    /**
     * @param {number} clubId
     * @param {number} seasonId
     * @param {import('../domain/demo.js').DemoEvent} planned
     * @param {{ live?: boolean }} [options]
     */
    function createEvent(clubId, seasonId, planned, { live = false } = {}) {
      return db.transaction(() => {
        const event = eventsRepo(db).create(
          {
            clubId,
            seasonId,
            name: planned.name,
            date: planned.date,
            eventNumber: planned.eventNumber,
            countsForPoints: true,
            locationName: planned.locationName,
            sessions: 2,
            conePenaltyMs: 2000,
            maxRunsPerDriver: DEMO_RUNS_PER_DRIVER,
            courseDesigner: 'Demo Course Crew',
          },
          DEFAULT_RUN_GROUPS.slice(0, 2),
        );
        const groups = runGroupsRepo(db).list(event.id);
        // Heats by class, as a club would set them up (registration then places drivers).
        runGroupsRepo(db).replaceClassGroups(
          event.id,
          [...new Set(planned.entries.map((e) => people[e.member].className))].map((className) => ({
            className,
            runGroupId:
              groups[
                planned.entries.find((e) => people[e.member].className === className)?.runGroup ?? 0
              ].id,
          })),
        );
        if (live && !eventsRepo(db).getLive()) eventsRepo(db).setLive(event.id);
        return { event, groups };
      });
    }

    /**
     * Registers the event's drivers; `state` says who has checked in, teched and paid.
     * @param {number} eventId
     * @param {import('../db/repos/runGroups.js').RunGroup[]} groups
     * @param {import('../domain/demo.js').DemoEvent} planned
     * @param {(index: number) => { checkedIn: boolean, teched: boolean, paid: boolean }} state
     * @returns {{ id: number, member: number, runGroup: number, ready: boolean }[]}
     */
    function register(eventId, groups, planned, state) {
      const participants = participantsRepo(db);
      return db.transaction(() =>
        planned.entries.map((entry, i) => {
          const p = people[entry.member];
          const cls = classByName.get(p.className);
          const s = state(i);
          const id = participants.create({
            eventId,
            memberId: memberIds[entry.member],
            firstName: p.firstName,
            lastName: p.lastName,
            carNumber: p.carNumber,
            carYear: p.carYear,
            carMake: p.carMake,
            carModel: p.carModel,
            carColor: p.carColor,
            className: p.className,
            paxClass: cls?.paxClass ?? '',
            paxIndexE4: cls?.paxIndexE4 ?? 10000,
            isFun: Boolean(cls?.isFun),
            isLadies: p.isLadies,
            isRookie: p.isRookie,
            runGroupId: groups[entry.runGroup]?.id ?? null,
            ...s,
          });
          return {
            id,
            member: entry.member,
            runGroup: entry.runGroup,
            ready: s.checkedIn && s.teched,
          };
        }),
      );
    }

    /**
     * One run through the timing service: queue, finish, then cones or a penalty as a cone
     * counter or the Time Keeper would add them.
     * @param {number} eventId
     * @param {{ id: number, member: number }} driver
     * @param {number} session
     * @param {number} runIndex
     */
    function runOnce(eventId, driver, session, runIndex) {
      const run = demoRun(rng, people[driver.member], runIndex);
      const who = { actor: ACTOR, source: /** @type {const} */ ('replay') };
      ok(timing.apply(eventId, 'queueAdd', { participantId: driver.id, session }, who));
      const done = ok(timing.apply(eventId, 'finishNext', { rawMs: run.rawMs }, who));
      if (run.cones || run.penalty) {
        ok(
          timing.apply(
            eventId,
            'finishRun',
            { runId: done.matchedRunId, cones: run.cones, penalty: run.penalty },
            who,
          ),
        );
      }
    }

    /**
     * A finished event: everyone ran all their runs, heat by heat.
     * @param {number} clubId
     * @param {number} seasonId
     * @param {import('../domain/demo.js').DemoEvent} planned
     * @returns {Promise<number>} Runs added.
     */
    async function addPastEvent(clubId, seasonId, planned) {
      const { event, groups } = createEvent(clubId, seasonId, planned);
      const drivers = register(event.id, groups, planned, () => ({
        checkedIn: true,
        teched: true,
        paid: true,
      }));
      let count = 0;
      for (const session of [1, 2]) {
        const heat = drivers.filter((d) => d.runGroup === session - 1);
        for (let n = 0; n < DEMO_RUNS_PER_DRIVER; n++) {
          for (const d of heat) {
            runOnce(event.id, d, session, n);
            if (++count % PAUSE_EVERY === 0) await pause();
          }
        }
      }
      eventsRepo(db).setSession(event.id, 2, groups[1]?.id ?? null);
      return count;
    }

    /**
     * Today's event, half way through the first heat: most drivers checked in and teched (a few
     * walk-ups still to come), the first heat on its third run with cars queued, the second heat
     * working the course, and a PIN for each event-day role.
     * @param {number} clubId
     * @param {number} seasonId
     * @param {import('../domain/demo.js').DemoEvent} planned
     * @param {[string, string][]} pinHashes
     * @returns {Promise<{ eventId: number, runs: number }>}
     */
    async function addTodayEvent(clubId, seasonId, planned, pinHashes) {
      const { event, groups } = createEvent(clubId, seasonId, planned, { live: true });
      const drivers = register(event.id, groups, planned, () => {
        const roll = rng();
        return roll < 0.06
          ? { checkedIn: false, teched: false, paid: false }
          : roll < 0.1
            ? { checkedIn: true, teched: false, paid: true }
            : { checkedIn: true, teched: true, paid: true };
      });
      eventsRepo(db).setSession(event.id, 1, groups[0]?.id ?? null);

      const firstHeat = drivers.filter((d) => d.runGroup === 0 && d.ready);
      let count = 0;
      for (let n = 0; n < 2; n++) {
        for (const d of firstHeat) {
          runOnce(event.id, d, 1, n);
          if (++count % PAUSE_EVERY === 0) await pause();
        }
      }
      const who = { actor: ACTOR };
      for (const d of firstHeat.slice(0, DEMO_QUEUE_LENGTH)) {
        ok(timing.apply(event.id, 'queueAdd', { participantId: d.id, session: 1 }, who));
      }

      db.transaction(() => {
        const checkins = workerCheckinsRepo(db);
        const stations = DEFAULT_STATIONS.filter((s) => s !== 'Other');
        const workers = drivers.filter((d) => d.runGroup === 1 && d.ready);
        workers.forEach((d, i) => {
          const p = people[d.member];
          checkins.insert({
            eventId: event.id,
            participantId: d.id,
            name: `${p.firstName} ${p.lastName}`,
            station: stations[i % stations.length],
            session: 1,
            runGroupId: groups[0]?.id ?? null,
            checkedIn: i % 5 !== 4,
          });
        });
        const pins = workerPinsRepo(db);
        for (const [role, pinHash] of pinHashes) {
          pins.put({ eventId: event.id, role, pinHash, expiresAt: clock() + PIN_LIFE_MS });
        }
      });
      return { eventId: event.id, runs: count };
    }
  }
}

/**
 * @template {{ ok: boolean }} T
 * @param {T} result
 * @returns {any}
 */
function ok(result) {
  if (!result.ok) {
    throw new Error(`Demo timing refused: ${/** @type {any} */ (result).message}`);
  }
  return result;
}

/**
 * YYYY-MM-DD of a date in this computer's time zone.
 * @param {Date} date
 */
export function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
