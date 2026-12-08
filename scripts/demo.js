// SPDX-License-Identifier: GPL-3.0-only

// Adds a demo club with a finished event to this install (phase 6, P6.8), for screenshots,
// training and trying the app: `npm run demo` (or `node scripts/demo.js`). It uses the data
// folder from the usual config (AXTIME_DATA_DIR, default ./data), needs the setup wizard done,
// and refuses if a club with the short name "demo" is already there. Every driver is made up (server/src/domain/demo.js).
// Stop the server first, or restart it afterwards, so its in-memory view of events stays right.

import path from 'node:path';
import { loadConfig } from '../server/src/config.js';
import { migrate } from '../server/src/db/migrate.js';
import { clubsRepo } from '../server/src/db/repos/clubs.js';
import { eventsRepo } from '../server/src/db/repos/events.js';
import { participantsRepo } from '../server/src/db/repos/participants.js';
import { pointsTablesRepo } from '../server/src/db/repos/pointsTables.js';
import { runGroupsRepo } from '../server/src/db/repos/runGroups.js';
import { seasonClassesRepo } from '../server/src/db/repos/seasonClasses.js';
import { seasonsRepo } from '../server/src/db/repos/seasons.js';
import { usersRepo } from '../server/src/db/repos/users.js';
import { DB_FILE_NAME, openDatabase } from '../server/src/db/sqlite.js';
import { DEMO_CLASSES, demoDrivers, demoRun, seededRandom } from '../server/src/domain/demo.js';
import { createHub } from '../server/src/realtime/hub.js';
import { createTimingService } from '../server/src/services/timing.js';

const DRIVERS = 60;
const RUNS_PER_DRIVER = 4;
const SEED = 20140412;

const config = loadConfig({ env: process.env, cwd: process.cwd() });
const db = openDatabase(path.join(config.dataDir, DB_FILE_NAME));
migrate(db);

// The app shows only the setup wizard until it has an admin, so the demo goes into a set-up
// install.
if (usersRepo(db).count() === 0) {
  console.log('Finish the setup wizard first (start the server and open it), then run the demo.');
  process.exit(1);
}
const clubs = clubsRepo(db);
if (clubs.list().some((c) => c.shortName === 'demo')) {
  console.log(`There is already a demo club in ${config.dataDir}. Nothing added.`);
  process.exit(0);
}

const rng = seededRandom(SEED);
const today = new Date();
const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

const club = clubs.create({ name: 'Demo Autocross Club', shortName: 'demo' });
const seasons = seasonsRepo(db);
const season = seasons.create({ clubId: club.id, year: today.getFullYear() });
seasonClassesRepo(db).replaceAll(
  season.id,
  DEMO_CLASSES.map((c) => ({
    name: c.name,
    paxClass: '',
    paxIndexE4: c.paxIndexE4,
    category: c.isFun ? 'Fun' : 'Street',
    description: c.name,
    isLadies: false,
    isStock: false,
    isFun: Boolean(c.isFun),
    includeInPoints: !c.isFun,
  })),
);
pointsTablesRepo(db).replace(season.id, {
  class: [20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  pax: [100, 97, 94, 91, 88, 85, 82, 79, 76, 73, 70, 67, 64, 61, 58],
});
const event = eventsRepo(db).create({
  clubId: club.id,
  seasonId: season.id,
  name: 'Demo Event',
  date,
  locationName: 'Demo Lot',
  sessions: 2,
  conePenaltyMs: 2000,
});
const groups = runGroupsRepo(db).list(event.id);
const participants = participantsRepo(db);
const drivers = demoDrivers(rng, DRIVERS);
const ids = drivers.map((d) => {
  const cls = DEMO_CLASSES.find((c) => c.name === d.className);
  return participants.create({
    eventId: event.id,
    firstName: d.firstName,
    lastName: d.lastName,
    carNumber: d.carNumber,
    carYear: d.carYear,
    carMake: d.carMake,
    carModel: d.carModel,
    carColor: d.carColor,
    className: d.className,
    paxClass: '',
    paxIndexE4: cls?.paxIndexE4 ?? 10000,
    isFun: Boolean(cls?.isFun),
    isLadies: d.isLadies,
    isRookie: d.isRookie,
    runGroupId: groups[d.runGroup]?.id ?? null,
    checkedIn: true,
    teched: true,
  });
});

// Each heat runs its drivers in turn, run after run, through the real timing service.
const timing = createTimingService({ db, hub: createHub() });
const who = { actor: 'demo' };
let finished = 0;
for (const session of [1, 2]) {
  const heat = drivers
    .map((d, i) => ({ d, id: ids[i] }))
    .filter((x) => x.d.runGroup === session - 1);
  for (let n = 0; n < RUNS_PER_DRIVER; n++) {
    for (const { d, id } of heat) {
      const run = demoRun(rng, d, n);
      const queued = timing.apply(event.id, 'queueAdd', { participantId: id, session }, who);
      if (!queued.ok) throw new Error(queued.message);
      const done = timing.apply(event.id, 'finishNext', { rawMs: run.rawMs }, who);
      if (!done.ok) throw new Error(done.message);
      if (run.cones || run.penalty) {
        const edited = timing.apply(
          event.id,
          'finishRun',
          { runId: done.matchedRunId, cones: run.cones, penalty: run.penalty },
          who,
        );
        if (!edited.ok) throw new Error(edited.message);
      }
      finished++;
    }
  }
}
db.close();
console.log(
  `Added "${club.name}" (/c/demo) with "${event.name}" on ${date}: ${DRIVERS} drivers, ${finished} runs, in ${config.dataDir}.`,
);
