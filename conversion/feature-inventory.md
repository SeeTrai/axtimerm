# Feature inventory

Every route in rm 2.3.7 (from `server.js`, `routes/routes.js`, `routes/api.js`, `routes/test.js`), mapped to the phase that replaces it, or marked dropped. Tick the box (☑) when the replacement is merged. Commented-out routes in rm are not listed.

New URLs don't match the old ones (the new app is a Vue SPA with a `/api/v1` JSON API), so this list tracks **features**, not URL compatibility.

For the behaviours inside each screen (what volunteers actually use), see [feature-parity.md](feature-parity.md).

Dropped features are also explained in [rm-findings.md](rm-findings.md) or the phase plan that drops them.

## Features that aren't routes
| Feature | rm source | Replaced in | Status |
|---|---|---|---|
| Scoring engine (times, PAX, rankings, points, TTOD) | `lib/engine.js` | P4A | ☑ P4A.1–P4A.5 (golden-tested against 5 real events; multi-heat methods P4A.6 only if wanted) |
| Realtime streams (queue, runs, results, reg, chrono, manualtimer, admin) | `lib/sockets.js` | P0.5, P3.3, P4B.2 | ☐ partly built: reg, queue, runs, results, chrono (P4B.2); manualtimer not needed (P4B.7 acks over HTTP), admin later |
| JaCircuits Normal / Chrono, TLink Direct parsers | `lib/hardwareEvents.js` | P5.2, P5.3 | ☑ |
| RA6X80 scoreboard output | `lib/hardwareEvents.js` | P5.6 | ☑ |
| Season leaderboards with drops | `lib/leaderboard2.js` | P7 | ☑ `computeStandings` (P7.1), `/c/:club/seasons/:year/standings` (P7.3) |
| Member totals (events, runs) | `engine.updateMemberTotals` | P7.2 | ☐ |
| CSV / AXware importers | `lib/importer.js` | P2.6, P3.4 | ☑ CSV (AXware on hold) |
| Backup / restore (local) | `lib/backupRestore.js` | P8.5 | ☑ |
| Live results upload | `lib/olr.js` | P10 | ☐ |
| MotorsportReg client | `lib/msr.js` | P11 | ☑ P11.1 (`server/src/integrations/msr/`) |
| Windows service install | `setup.js`, `SETUP.bat` | P8.3 | ☐ |
| Auto-upgrade from live.axti.me | `lib/upgrade.js` | Dropped (notify-only, P8) | ☐ |
| Database upgrades between rm versions | `lib/dbupgrade.js` | Replaced by migrations (P0.3) | ☐ |
| Demo data | `lib/dummy.js`, `dummydata.json` | P6.8 | ☑ |

## Routes
| rm route | Methods | Replaced in | Status |
|---|---|---|---|
| `/` | GET | P1.4 | ☑ |
| `/admin/:clubname/dbupgrade` | GET/POST | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/admin/:clubname/settings` | GET | P1.4 | ☑ |
| `/admin/:clubname/upgrade` | GET | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/admin/hardware` | GET | P5.5 | ☑ |
| `/api/:clubname/backup/cloud/:cloudKey` | GET | P10.6 (cloud backup returned, data only: `POST /clubs/:clubId/cloud-backups`) | ☑ |
| `/api/:clubname/liveevent/login/:role` | POST | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/:clubname/members` | GET | P2.4 | ☑ |
| `/api/:clubname/members/export` | GET | P2.4 | ☑ |
| `/api/:clubname/members/numexists` | GET | P2.4 | ☑ |
| `/api/:clubname/restore` | POST | P8.5 | ☑ |
| `/api/:clubname/settings` | POST | P1.4 | ☑ |
| `/api/announcer/:runid` | GET | P6 | ☑ P6.3 (the run's snapshot fields arrive on the public runs stream; no separate route) |
| `/api/checkLatestVersion` | GET | Drop (auto-upgrade); notify-only in P8 | ☑ P8.8 (Server settings → Check for updates asks GitHub's releases; downloads and checks the file, never installs) |
| `/api/club/:clubname/events` | GET | P3.1 | ☑ |
| `/api/club/:clubname/getliveevent` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/club/:clubname/importmsr` | POST | P11 | ☑ P11.3 (`POST /clubs/:clubId/msr/members` + the P2.6 import) |
| `/api/clubs` | GET | P1.4 | ☑ |
| `/api/driver/:pid` | GET | P3 (registration) | ☑ P3.3 |
| `/api/drivercheckin/:eventid` | POST | P3 (registration) | ☑ P3.6 (`POST /participants/:id/check-in`, `…/paid`, `PATCH /participants/:id`) |
| `/api/driverinfo/:eventid` | GET | P3 (registration) | ☐ |
| `/api/drivers/:clubname` | GET | P2.4 | ☑ |
| `/api/event/:eid/participants` | GET | P3 (registration) | ☑ P3.3 |
| `/api/event/:eid/recalcEvent` | GET | P4B | ☑ `POST /events/:id/recalc` (P4B.3) |
| `/api/event/:eid/reports/full` | GET | P6 | ☑ P6.6 (`/c/:club/events/:id/results/print`) |
| `/api/event/:eid/reports/uploadtocloud` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/event/:eid/reports/uploadtocloud/:cloudKey` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/event/:eid/rmlive/sync` | POST | P10 (live.axti.me): P10.3 `POST /events/:id/sync` (publish, pause, resync) and the background sender | ☑ |
| `/api/event/:eid/run/:id` | DELETE | P4B | ☑ `DELETE /runs/:id` (P4B.3) |
| `/api/event/:eventId/checkcarnumber` | POST | P3 (registration) | ☑ P3.3 |
| `/api/event/:id/assignrungroups` | POST | P3 (registration) | ☑ P3.5 (`PUT /events/:id/class-run-groups`, `POST …/apply`) |
| `/api/event/:id/importmsr` | POST | P11 | ☑ P11.2 (`POST /events/:id/msr/entries` + the P3.4 import) |
| `/api/event/:id/importmsr2` | POST | P11 | ☑ P11.2 (same) |
| `/api/event/:id/msrevents` | POST | P11 | ☑ P11.2 (`GET /events/:id/msr/events`) |
| `/api/event/changesession/:id` | POST | P3.1 | ☑ |
| `/api/event/export/:id` | GET | P6 | ☑ P6.6 (`GET /events/:id/export.csv`) |
| `/api/events` | POST | P3.1 | ☑ |
| `/api/events/:clubname` | GET | P3.1 | ☑ |
| `/api/events/:id` | DELETE/GET | P3.1 | ☑ |
| `/api/hardware` | GET/POST | P5.5 | ☑ |
| `/api/hardware/batterylevels` | GET | P5.5 | ☑ |
| `/api/hardware/resetfinish` | POST | P5.5 | ☑ |
| `/api/hardware/resetfull` | POST | P5.5 | ☑ |
| `/api/hardware/resetstart` | POST | P5.5 | ☑ |
| `/api/hardware/restart` | GET | P5.5 | ☑ |
| `/api/hardware/start` | GET | P5.5 | ☑ |
| `/api/initclasses/:clubname` | GET | P2.2 | ☑ |
| `/api/liveevent/login` | POST | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/member/:id` | POST | P2.4 | ☑ |
| `/api/membermerge` | POST | P2.4 | ☑ |
| `/api/participants/:eventid` | POST | P3 (registration) | ☑ P3.3 |
| `/api/participants/:pid` | DELETE | P3 (registration) | ☑ P3.3 |
| `/api/registration/:eventid` | GET | P3 (registration) | ☑ P3.3 |
| `/api/runs/:clubname/:eventnumber` | POST/PUT | P4B.3 | ☐ |
| `/api/season/:clubid` | POST | P2.2 | ☑ |
| `/api/season/:year` | DELETE | P2.2 | ☑ |
| `/api/techinspector/:eventid` | PUT | P3 (registration) | ☑ P3.6 (`POST /participants/:id/tech`) |
| `/api/test/data/:eid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/api/upgrade/:buildId` | POST | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/api/upgrade/builds` | GET | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/api/workercheckin/:eventid` | POST | P3 (registration) | ☑ P3.7 (`GET/POST /events/:id/worker-checkins`, `PATCH /worker-checkins/:id`) |
| `/api/workercheckin/:eventid/:checkinid` | DELETE | P3 (registration) | ☑ P3.7 (`DELETE /worker-checkins/:id`) |
| `/audit` | GET | P4B | ☑ P4B.8 (per event: `/c/:club/events/:id/audit`) |
| `/club/:clubname` | GET | P3.2 | ☑ |
| `/club/:clubname/admin/changepassword` | GET/POST | P1.2 | ☑ |
| `/club/:clubname/backup` | GET/POST | P8.5 | ☑ |
| `/club/:clubname/classimport_axware` | GET/POST | P2.3 (on hold: AXware on the back burner) | ☐ |
| `/club/:clubname/copyseason` | GET/POST | P2.2 | ☑ |
| `/club/:clubname/datawipe` | GET | P8.5 (admin data wipe, behind typed confirmation) | ☐ |
| `/club/:clubname/import` | GET/POST | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/importevent/csv` | GET/POST | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/importhome` | GET | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/leaderboard` | GET | P7 | ☑ `/c/:club/seasons/:year/standings`, `GET /seasons/:id/standings` (P7.3) |
| `/club/:clubname/leaderboard/recalc/:year?` | GET | P7 | ☑ `POST /seasons/:id/recalc` (P7.2) |
| `/club/:clubname/login` | GET/POST | P1.2 | ☑ |
| `/club/:clubname/manageseasons` | GET | P2.2 | ☑ |
| `/club/:clubname/member/:mid` | GET/POST | P2.5 | ☑ |
| `/club/:clubname/memberimport` | GET/POST | P2.6 | ☑ |
| `/club/:clubname/membermerge/:mid` | GET | P2.5 | ☑ |
| `/club/:clubname/members` | GET | P2.5 | ☑ |
| `/club/:clubname/msrimport` | GET | P11 | ☑ P11.3 (Import members, From MotorsportReg) |
| `/club/:clubname/newevent` | GET | P3.2 | ☑ |
| `/club/:clubname/newmember` | GET | P2.5 | ☑ |
| `/club/:clubname/newseason` | GET | P2.2 | ☑ |
| `/club/:clubname/restore` | GET | P8.5 | ☑ |
| `/club/:clubname/restore/cloud` | GET | P10.6 (Backups page, Cloud backups) | ☑ |
| `/club/:clubname/restore/cloud/:clubkey/:filename` | GET | P10.6 (`POST /clubs/:clubId/cloud-backups/:id/restore`) | ☑ |
| `/club/:clubname/restore/local` | GET/POST | P8.5 | ☑ |
| `/club/:clubname/restore/local/:filename` | GET | P8.5 | ☑ |
| `/club/:clubname/season/:year` | GET | P2.2 | ☑ |
| `/club/:clubname/settings` | GET/POST | P1.4 | ☑ |
| `/club/:clubname/upload` | GET | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/user` | GET/POST | P1.3 | ☑ |
| `/club/:clubname/user/:username` | GET | P1.3 | ☑ |
| `/club/:clubname/users` | GET | P1.3 | ☑ |
| `/demo/:clubname/dataload` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/demo/dummydata/:id` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/event/:eventid/printlabel/:pid` | GET | P3 (registration) | ☑ P3.8 |
| `/event/:id` | GET | P3.2 | ☑ |
| `/event/:id/importmsr` | GET | P11 | ☑ P11.2 (Import registrations, From MotorsportReg) |
| `/event/:id/importreg` | GET/POST | P3 (registration) | ☑ P3.4 |
| `/event/:id/postresults` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/event/:id/registrationimport` | GET | P3 (registration) | ☑ P3.4 |
| `/event/:id/rungroupbyclass` | GET | P3 (registration) | ☑ P3.5 |
| `/event/announcer/:id` | GET | P6 | ☑ P6.3 (`/c/:club/events/:id/announcer`) |
| `/event/carqueuer/:id` | GET | P4B | ☑ P4B.4 (one screen at `/c/:club/events/:id/queue`) |
| `/event/carqueuer1/:id` | GET | P4B | ☑ P4B.4 (one screen at `/c/:club/events/:id/queue`) |
| `/event/carqueuer2/:id` | GET | P4B | ☑ P4B.4 (one screen at `/c/:club/events/:id/queue`) |
| `/event/chrono/:id` | GET | P6 | ☑ P6.4 (`/c/:club/events/:id/chrono` and `/timer-display`) |
| `/event/conecounter-old/:id` | GET | P4B | ☑ P4B.6 (one screen at `/c/:club/events/:id/cones`) |
| `/event/conecounter/:id` | GET | P4B | ☑ P4B.6 (one screen at `/c/:club/events/:id/cones`) |
| `/event/coursemap/:id` | GET/POST | P3.2 | ☑ |
| `/event/drivercheckin/:id` | GET | P3 (registration) | ☑ P3.6 |
| `/event/edit/:id` | GET | P3.2 | ☑ |
| `/event/exports/:id` | GET | P6 | ☑ P6.6 (Print and export page) |
| `/event/leaderboard/:id` | GET | P6.5 event / P7 season | ☑ P6.5 event points at `/c/:club/events/:id/leaderboard`, linking to the season standings as of the event (`?asOf=`, P7.3) |
| `/event/leaderboard/:id/export/:board/:type` | GET | P6.5 event / P7 season | ☑ `GET /seasons/:id/standings.csv?board=&asOf=` and the page's Print (P7.3); no TSV or HTML file |
| `/event/liveresults/:id` | GET | P6 | ☑ P6.2 (`/c/:club/events/:id/results`) |
| `/event/login/:id` | GET/POST | P3.7 (worker PINs) | ☑ P3.7 (`/c/:club/events/:id/login`, `POST /events/:id/worker-login`) |
| `/event/manualtimer/:id` | GET | P4B | ☑ P4B.7 (`/c/:club/events/:id/manual-timer`) |
| `/event/oncourse/:id` | GET | P6 | ☑ P6.4 (`/c/:club/events/:id/on-course`) |
| `/event/printables/:id` | GET | P6 (exports) | ☑ P6.6 (rm's "printables" is a CSV export of results: `GET /events/:id/export.csv`) |
| `/event/queue/:id` | GET | P4B | ☑ P4B.5 (Time Keeper console at `/c/:club/events/:id/time-keeper`) |
| `/event/registration/:id` | GET | P3 (registration) | ☑ P3.3 |
| `/event/registration2/:id` | GET | P3 (registration) | ☑ P3.3 |
| `/event/registrationimport/:id` | GET/POST | P3 (registration) | ☑ P3.4 |
| `/event/reports/audit/:id` | GET | P4B | ☑ P4B.8 (run report on the audit page) |
| `/event/results/:id` | GET | P6 | ☑ P6.2 (same live results page; it shows final results after the event) |
| `/event/runs/:eventid` | GET | P4B | ☑ P4B.8 (`/c/:club/events/:id/runs`) |
| `/event/techinspector/:id` | GET | P3 (registration) | ☑ P3.6 |
| `/event/times/:eventid` | GET | P4B | ☑ P4B.8 (`/c/:club/events/:id/raw-times`) |
| `/event/times/:id` | GET | P4B | ☑ P4B.8 (`/c/:club/events/:id/raw-times`) |
| `/event/workercheckin/:id` | GET | P3 (registration) | ☑ P3.7 |
| `/help/:clubname/faqs` | GET | P1 (roles help) / docs | ☐ |
| `/help/:clubname/roles` | GET | P1.3 (`/help/roles`) | ☑ |
| `/init/loadscca` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/initialsetup` | POST | P1.2 | ☑ |
| `/newgrid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/participant/:pid` | GET | P3 (registration) | ☑ P3.3 |
| `/resetit` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/run/:id` | GET | P4B | ☑ P4B.8 (`/c/:club/events/:id/runs/:runId`, `GET /runs/:id`) |
| `/test` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/test/loadclasses/:clubid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
