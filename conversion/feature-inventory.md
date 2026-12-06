# Feature inventory

Every route in rm 2.3.7 (from `server.js`, `routes/routes.js`, `routes/api.js`, `routes/test.js`), mapped to the phase that replaces it, or marked dropped. Tick the box (☑) when the replacement is merged. Commented-out routes in rm are not listed.

New URLs don't match the old ones (the new app is a Vue SPA with a `/api/v1` JSON API), so this list tracks **features**, not URL compatibility.

For the behaviours inside each screen (what volunteers actually use), see [feature-parity.md](feature-parity.md).

Dropped features are also explained in [rm-findings.md](rm-findings.md) or the phase plan that drops them.

## Features that aren't routes
| Feature | rm source | Replaced in | Status |
|---|---|---|---|
| Scoring engine (times, PAX, rankings, points, TTOD) | `lib/engine.js` | P4A | ☐ |
| Realtime streams (queue, runs, results, reg, chrono, manualtimer, admin) | `lib/sockets.js` | P0.5, P3.3, P4B.2 | ☐ |
| JaCircuits Normal / Chrono, TLink Direct parsers | `lib/hardwareEvents.js` | P5 | ☐ |
| RA6X80 scoreboard output | `lib/hardwareEvents.js` | P5.6 (optional) | ☐ |
| Season leaderboards with drops | `lib/leaderboard2.js` | P7 | ☐ |
| Member totals (events, runs) | `engine.updateMemberTotals` | P7.2 | ☐ |
| CSV / AXware importers | `lib/importer.js` | P2.6, P3.4 | ☐ |
| Backup / restore (local) | `lib/backupRestore.js` | P8.5 | ☐ |
| Live results upload | `lib/olr.js` | P10 | ☐ |
| MotorsportReg client | `lib/msr.js` | P11 | ☐ |
| Windows service install | `setup.js`, `SETUP.bat` | P8.3 | ☐ |
| Auto-upgrade from live.axti.me | `lib/upgrade.js` | Dropped (notify-only, P8) | ☐ |
| Database upgrades between rm versions | `lib/dbupgrade.js` | Replaced by migrations (P0.3) | ☐ |
| Demo data | `lib/dummy.js`, `dummydata.json` | P6.8 | ☐ |

## Routes
| rm route | Methods | Replaced in | Status |
|---|---|---|---|
| `/` | GET | P1 | ☐ |
| `/admin/:clubname/dbupgrade` | GET/POST | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/admin/:clubname/settings` | GET | P1 | ☐ |
| `/admin/:clubname/upgrade` | GET | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/admin/hardware` | GET | P5 | ☐ |
| `/api/:clubname/backup/cloud/:cloudKey` | GET | Drop (cloud backup) | ☐ |
| `/api/:clubname/liveevent/login/:role` | POST | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/:clubname/members` | GET | P2 (members) | ☐ |
| `/api/:clubname/members/export` | GET | P2 (members) | ☐ |
| `/api/:clubname/members/numexists` | GET | P2 (members) | ☐ |
| `/api/:clubname/restore` | POST | P8.5 | ☐ |
| `/api/:clubname/settings` | POST | P1 | ☐ |
| `/api/announcer/:runid` | GET | P6 | ☐ |
| `/api/checkLatestVersion` | GET | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/api/club/:clubname/events` | GET | P3 (events) | ☐ |
| `/api/club/:clubname/getliveevent` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/club/:clubname/importmsr` | POST | P11 | ☐ |
| `/api/clubs` | GET | P1 | ☐ |
| `/api/driver/:pid` | GET | P3 (registration) | ☐ |
| `/api/drivercheckin/:eventid` | POST | P3 (registration) | ☐ |
| `/api/driverinfo/:eventid` | GET | P3 (registration) | ☐ |
| `/api/drivers/:clubname` | GET | P2 (members) | ☐ |
| `/api/event/:eid/participants` | GET | P3 (registration) | ☐ |
| `/api/event/:eid/recalcEvent` | GET | P4B | ☐ |
| `/api/event/:eid/reports/full` | GET | P6 | ☐ |
| `/api/event/:eid/reports/uploadtocloud` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/event/:eid/reports/uploadtocloud/:cloudKey` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/event/:eid/rmlive/sync` | POST | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/event/:eid/run/:id` | DELETE | P4B | ☐ |
| `/api/event/:eventId/checkcarnumber` | POST | P3 (registration) | ☐ |
| `/api/event/:id/assignrungroups` | POST | P3 (registration) | ☐ |
| `/api/event/:id/importmsr` | POST | P11 | ☐ |
| `/api/event/:id/importmsr2` | POST | P11 | ☐ |
| `/api/event/:id/msrevents` | POST | P11 | ☐ |
| `/api/event/changesession/:id` | POST | P3.1 | ☐ |
| `/api/event/export/:id` | GET | P6 | ☐ |
| `/api/events` | POST | P3 (events) | ☐ |
| `/api/events/:clubname` | GET | P3 (events) | ☐ |
| `/api/events/:id` | DELETE/GET | P3 (events) | ☐ |
| `/api/hardware` | GET/POST | P5 | ☐ |
| `/api/hardware/batterylevels` | GET | P5 | ☐ |
| `/api/hardware/resetfinish` | POST | P5 | ☐ |
| `/api/hardware/resetfull` | POST | P5 | ☐ |
| `/api/hardware/resetstart` | POST | P5 | ☐ |
| `/api/hardware/restart` | GET | P5 | ☐ |
| `/api/hardware/start` | GET | P5 | ☐ |
| `/api/initclasses/:clubname` | GET | P2 (seasons/classes) | ☐ |
| `/api/liveevent/login` | POST | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/api/member/:id` | POST | P2 (members) | ☐ |
| `/api/membermerge` | POST | P2 (members) | ☐ |
| `/api/participants/:eventid` | POST | P3 (registration) | ☐ |
| `/api/participants/:pid` | DELETE | P3 (registration) | ☐ |
| `/api/registration/:eventid` | GET | P3 (registration) | ☐ |
| `/api/runs/:clubname/:eventnumber` | POST/PUT | P4B.3 | ☐ |
| `/api/season/:clubid` | POST | P2 (seasons/classes) | ☐ |
| `/api/season/:year` | DELETE | P2 (seasons/classes) | ☐ |
| `/api/techinspector/:eventid` | PUT | P3 (registration) | ☐ |
| `/api/test/data/:eid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/api/upgrade/:buildId` | POST | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/api/upgrade/builds` | GET | Drop (auto-upgrade); notify-only in P8 | ☐ |
| `/api/workercheckin/:eventid` | POST | P3 (registration) | ☐ |
| `/api/workercheckin/:eventid/:checkinid` | DELETE | P3 (registration) | ☐ |
| `/audit` | GET | P4B | ☐ |
| `/club/:clubname` | GET | P3 (events) | ☐ |
| `/club/:clubname/admin/changepassword` | GET/POST | P1 | ☐ |
| `/club/:clubname/backup` | GET/POST | P8.5 | ☐ |
| `/club/:clubname/classimport_axware` | GET/POST | P2 (seasons/classes) | ☐ |
| `/club/:clubname/copyseason` | GET/POST | P2 (seasons/classes) | ☐ |
| `/club/:clubname/datawipe` | GET | P8.5 (admin data wipe, behind typed confirmation) | ☐ |
| `/club/:clubname/import` | GET/POST | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/importevent/csv` | GET/POST | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/importhome` | GET | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/leaderboard` | GET | P7 | ☐ |
| `/club/:clubname/leaderboard/recalc/:year?` | GET | P7 | ☐ |
| `/club/:clubname/login` | GET/POST | P1 | ☐ |
| `/club/:clubname/manageseasons` | GET | P2 (seasons/classes) | ☐ |
| `/club/:clubname/member/:mid` | GET/POST | P2 (members) | ☐ |
| `/club/:clubname/memberimport` | GET/POST | P2 (members) | ☐ |
| `/club/:clubname/membermerge/:mid` | GET | P2 (members) | ☐ |
| `/club/:clubname/members` | GET | P2 (members) | ☐ |
| `/club/:clubname/msrimport` | GET | P11 | ☐ |
| `/club/:clubname/newevent` | GET | P3 (events) | ☐ |
| `/club/:clubname/newmember` | GET | P2 (members) | ☐ |
| `/club/:clubname/newseason` | GET | P2 (seasons/classes) | ☐ |
| `/club/:clubname/restore` | GET | P8.5 | ☐ |
| `/club/:clubname/restore/cloud` | GET | Drop (cloud backup) | ☐ |
| `/club/:clubname/restore/cloud/:clubkey/:filename` | GET | Drop (cloud backup) | ☐ |
| `/club/:clubname/restore/local` | GET/POST | P8.5 | ☐ |
| `/club/:clubname/restore/local/:filename` | GET | P8.5 | ☐ |
| `/club/:clubname/season/:year` | GET | P2 (seasons/classes) | ☐ |
| `/club/:clubname/settings` | GET/POST | P1 | ☐ |
| `/club/:clubname/upload` | GET | P9.5 (import past events: AXware/CSV), confirm need | ☐ |
| `/club/:clubname/user` | GET/POST | P1 | ☐ |
| `/club/:clubname/user/:username` | GET | P1 | ☐ |
| `/club/:clubname/users` | GET | P1 | ☐ |
| `/demo/:clubname/dataload` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/demo/dummydata/:id` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/event/:eventid/printlabel/:pid` | GET | P3 (registration) | ☐ |
| `/event/:id` | GET | P3 (events) | ☐ |
| `/event/:id/importmsr` | GET | P11 | ☐ |
| `/event/:id/importreg` | GET/POST | P3 (registration) | ☐ |
| `/event/:id/postresults` | GET | P10 (live.axti.me); interim HTML export P6.6 | ☐ |
| `/event/:id/registrationimport` | GET | P3 (registration) | ☐ |
| `/event/:id/rungroupbyclass` | GET | P3 (registration) | ☐ |
| `/event/announcer/:id` | GET | P6 | ☐ |
| `/event/carqueuer/:id` | GET | P4B | ☐ |
| `/event/carqueuer1/:id` | GET | P4B | ☐ |
| `/event/carqueuer2/:id` | GET | P4B | ☐ |
| `/event/chrono/:id` | GET | P6 | ☐ |
| `/event/conecounter-old/:id` | GET | P4B | ☐ |
| `/event/conecounter/:id` | GET | P4B | ☐ |
| `/event/coursemap/:id` | GET/POST | P3 (events) | ☐ |
| `/event/drivercheckin/:id` | GET | P3 (registration) | ☐ |
| `/event/edit/:id` | GET | P3 (events) | ☐ |
| `/event/exports/:id` | GET | P6 | ☐ |
| `/event/leaderboard/:id` | GET | P6.5 event / P7 season | ☐ |
| `/event/leaderboard/:id/export/:board/:type` | GET | P6.5 event / P7 season | ☐ |
| `/event/liveresults/:id` | GET | P6 | ☐ |
| `/event/login/:id` | GET/POST | P3.7 (worker PINs) | ☐ |
| `/event/manualtimer/:id` | GET | P4B | ☐ |
| `/event/oncourse/:id` | GET | P6 | ☐ |
| `/event/printables/:id` | GET | P3 (registration) | ☐ |
| `/event/queue/:id` | GET | P4B | ☐ |
| `/event/registration/:id` | GET | P3 (registration) | ☐ |
| `/event/registration2/:id` | GET | P3 (registration) | ☐ |
| `/event/registrationimport/:id` | GET/POST | P3 (registration) | ☐ |
| `/event/reports/audit/:id` | GET | P4B | ☐ |
| `/event/results/:id` | GET | P6 | ☐ |
| `/event/runs/:eventid` | GET | P4B | ☐ |
| `/event/techinspector/:id` | GET | P3 (registration) | ☐ |
| `/event/times/:eventid` | GET | P4B | ☐ |
| `/event/times/:id` | GET | P4B | ☐ |
| `/event/workercheckin/:id` | GET | P3 (registration) | ☐ |
| `/help/:clubname/faqs` | GET | P1 (roles help) / docs | ☐ |
| `/help/:clubname/roles` | GET | P1 (roles help) / docs | ☐ |
| `/init/loadscca` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/initialsetup` | POST | P1 | ☐ |
| `/newgrid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/participant/:pid` | GET | P3 (registration) | ☐ |
| `/resetit` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/run/:id` | GET | P4B | ☐ |
| `/test` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
| `/test/loadclasses/:clubid` | GET | Drop (dev/test). Demo data → P6.8 | ☐ |
