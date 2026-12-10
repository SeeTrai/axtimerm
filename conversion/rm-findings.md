# What we learned reading rm 2.3.7

Notes from reading the old code, so nobody has to rediscover them. Line numbers refer to [SeeTrai/rm@master](https://github.com/SeeTrai/rm).

## 1. Behaviours to keep

### Scoring (from `lib/engine.js`)
- **Total time** = raw time + cones × event cone penalty. A run with `rawTime = 0` has total 0 and is not counted.
- **PAX time** = total × class PAX index, truncated to 3 decimals (`Math.floor(x * 1000) / 1000`).
- A run **counts** toward the best time only if it isn't DNF, isn't off-course, isn't a rerun, and has a time, and only if the driver hasn't exceeded the event's `maxRunsPerDriver` (0 means unlimited) (`recalcParticipantRecord`, lines 2129–2170).
- **Reruns don't use up a run.** `driverRunNumber` skips reruns (`renumberParticipantRuns`, lines 2093–2128).
- DNFs and off-course runs **do** use up a run (`totalCountedRuns++`).
- Participant totals: `totalRuns`, `totalCountedRuns`, `totalCones`, `totalDnfs`, `totalReruns`, `bestTime`, `bestPaxTime`.
- **Overall ranking:** sort by best total time, and drivers with no time get rank 0. `diffOverall` is the gap to first, and `diffPrevOverall` is the gap to the driver ahead (`calcOverallRankings`, lines 1199–1292).
- **PAX ranking:** excludes any class whose name contains "fun" (case-insensitive). PAX points come from the season's `paxPoints` table by position, falling back to `minimumPaxParticipationPoints` (`calcPaxRankings`, lines 1293–1347).
- **Class ranking:** drivers are grouped by `paxClass` if set (for example all "Street" sub-classes ranked together on PAX time), otherwise by class name with `:` removed. A group ranks on PAX time if it has a PAX class, otherwise on raw best time. Class points come from the season's `classPoints` table, or with `besttimediffpct` they are `classBest / driverBest × 1000` truncated to 3 decimals (`calcClassRankings`, lines 1348–1428).
- **Top times of the day (TTOD):** overall, PAX, men's (first non-ladies), women's (first `isLadies`), FUN class, plus "cone killer" (most cones), most DNFs and most reruns. The `showroomStock` slot exists in the model but is never filled.
- **Per-run rank snapshot:** each finished run stores the driver's overall, class and PAX rank after that run and the change from before (`rankOverallChange` and so on), plus `timeOffBest` and `timeOffPax`. The announcer screen uses these.

### Run queue and timing (`lib/engine.js`, `lib/sockets.js`)
- Runs have a global `runNumber` per event and a per-driver `driverRunNumber`. Status goes `Q` (queued) → `F` (finished). (`R` for "running" is in the model comments but the code never sets it; "on course" is derived from the hardware start queue.)
- A finish time is always matched to the **lowest-numbered queued run**.
- **Reset finish** ("someone tripped the finish"): the last finished run goes back to queued, its time is cleared, and the hardware's last start is put back on course.
- **Reset start:** drops the most recent start from the on-course list.
- **Delete run, keep times:** removes a run and shifts every later time back by one run (used when a car was queued that never ran).
- **Change time, move up:** sets a new time on a run and shifts the original times down the following runs.
- **Swap driver:** reassigns a finished run to another participant (wrong car queued), and recomputes PAX with the new class.
- **Unknown driver:** queue a placeholder participant ("UNKNOWN DRIVER", car number `0XXX`, class `___`) and fix it later with swap driver.
- **Reorder queue** and **insert at position**.
- **Cones, basic mode:** +1/−1 per run. **Advanced mode:** cones per station, plus a penalty selection (`dnf`, `off`, `rerun`, or none) set by the cone counter.
- **Sessions and run groups:** each event has `sessions` and a `currentSession` and `currentRunGroup`. New queue entries take the current session.

### Roles (`models/config.js`)
Club Admin, Event Admin, Time Keeper, Cone Counter, Car Queuer, Tech Inspector, Registrar, Worker Check-in. A user with an `eventId` is scoped to that one event.

### Worker stations (`models/config.js`)
Gate Keeper, Time Keeper, Cone Counter, Car Queuer, Announcer, Course Setup, Starter, Timing Slips, Grid or Paddock, Other, Course #1–#12.

### Default run groups
Red, Blue, Green, Yellow, Orange, Purple, Cyan (each with a display color).

## 2. Bugs and quirks not to copy
| Where | What | New behaviour |
|---|---|---|
| `engine.conesBasic` (~line 838) | Operator precedence bug: `Math.floor(rawTime + (penalty * cones) * 1000) / 1000` multiplies only the penalty part by 1000, so basic-mode cone changes produce wrong totals until a recalc. | One `scoreRun()` function used everywhere. |
| `finishQueue`, `timerFinish`, `conesAdvanced`, `recalcEvent` | Mixed rounding: some paths use `Math.round`, some `Math.floor`, and `recalcEvent` doesn't round the total at all. Results could differ by 0.001 depending on which path last touched a run. | Integer milliseconds everywhere (see conventions §3). |
| `finishRun` (lines 1634–1728) | Incremental best-time update and the full recalculation use different rules (the incremental path only bumps `totalCountedRuns` for clean runs and DNF/off, and the update path only compares with the previous run). | Always recompute the participant from their runs (cheap with SQLite: an event has a few hundred runs at most), then re-rank. |
| `calcOverallRankings`, `calcPaxRankings`, `calcClassRankings` | Drivers with the same best time got consecutive places in whatever order the sort left them, which could change between recalculations. | SCCA rule (Chris, 2026-12-07): next-best counted times break the tie; drivers whose counted times are all equal share the place and its points (1, 2, 2, 4). |
| `calcOverallRankings`, `calcPaxRankings` | A driver who loses their time (all DNF) gets rank 0 but keeps their old gaps and PAX points; FUN drivers keep stale PAX gaps and points too. Gaps are floored float seconds, often 1 ms low. | Unranked drivers get 0 for rank, gaps and points. Gaps are exact integer ms. |
| `engine.deleteRunKeepTimes` | Does nothing at all when no run comes after the deleted one, so the last run can't be removed this way. | The run is always deleted; later times shift only if there are later runs (P4B.1). |
| `lib/leaderboard2.js` (line 56) | A season maximum of 0 events (rm's default) made the drop loop sum nothing, so every season total was 0. | 0 means every event counts (P7.1). |
| `lib/leaderboard2.js` | A member entered twice in one event in the same class group (two cars) had both results added, counting the event twice. `eventsToQualify` was passed in and never used. | The better result counts once. Drivers short of the events to qualify are marked and ranked after qualified drivers (P7.1). |
| `setLiveEvent` (line 179) | The "live event" is found by matching today's date, and the comment admits it breaks with two clubs on one day. | An explicit "go live" switch on the event. One live timing event per install. |
| Sockets | State-changing actions arrive over the socket (`addq`, `cones`, `finq`…) with role checks done per handler. | State changes go over HTTP, and the socket only pushes (conventions §6). |
| `utils.js` | Passwords "encrypted" with `crypto.createCipher` and a hardcoded key, so they're reversible. `createCipher` no longer exists in Node 22+. | scrypt hashes. Imported users reset their password. |
| `server.js` | Hardcoded hosted-Mongo connection strings with credentials, in git history. | No secrets in the repo. Chris should rotate or disable those accounts. |
| Event `workerRoles` | Per-event role passwords stored in plain text. | Per-event worker PINs, hashed, with expiry (Phase 3). |
| Event `paxLeaderBoard` | Leaderboards stored on the event with 40 hard-coded `eventN` fields. | A `season_points` table (Phase 7). |
| Hardware | `_hardwareRawLog.txt` grows forever in the working directory. | Rotating log in the data folder. |
| `handleTlinkDirect` | An error frame from the finish sensor (`B` + `E` + code) is handled as a finish: the oldest car leaves the course with a time computed from letters (`NaN`). Errors from sensors C–G are dropped. | Every error frame is a `device_error` warning; only a sensor A error makes the timer ignore the next start (P5.3). |
| `hardwareEvents.js`, Time Keeper | A car that leaves the course without crossing the finish keeps its start in the FIFO: every later finish pairs with the start before its own until someone clears the course, and the Time Keeper fixes each time by hand. | **Left course** on the Time Keeper: a DNF for the car, and a `remove_start` timer event takes its start off course in the timing service and the timer (Chris, 2026-12-07). |
| `handleJaChrono` | A stamp that isn't six digits is parsed anyway (`parseInt`), giving nonsense times. | The frame is a `malformed_frame` warning. |
| `calcTime2` | TLink wraps at 10^(digits of the start stamp after dropping leading zeros), not at the stamp's width. | Wrap at 10^9 (the 9-digit field). |
| `hardwareEvents.js` | A finish with no car on course, duplicate starts and short frames are only written to the console. | They are warnings shown on the Hardware page (P5.5). |
| `/api/event/:id/assignrungroups` | "Apply to existing" sets every entry's run group from the class list, clearing it for drivers in classes without one (and a class with no group selected crashes the save). | Only entries in assigned classes move; others keep their group (P3.5). |

## 3. Never finished in rm
- **Season `timeCalcMethod`** has the options `default`, `multiheatsumbest` and `sumallruns` in `models/config.js`, but **no code implements them**. Only `default` (best single run) works. The new engine implements `best` first. The other two are a later chunk (P4A.6) if Chris wants them: "sum of best run per heat (session)" and "sum of all runs".
- **`timePaxCalcMethod`**: only `default` exists.
- **TTOD `showroomStock`**: never computed.
- **`hardwareEvents.js`** writes each finish time to an RA6X80 scoreboard on the timer's own port (`sendTimeToDisplay`, `convertTimeToHexForRA6880Display`; set in Settings as "Display Hardware"). Built in RM 3 as P5.6 with the same bytes.
- **Chrono mode splits** have TODOs saying only one split is supported in places, though the JaCircuits parser handles two (`C` and `D` codes).

## 4. Hardware protocols (from `lib/hardwareEvents.js` comments and parsers)
All three run over serial at **9600 baud, 8N1**. Digits are ASCII `48–57`.

| Device | Message | Bytes |
|---|---|---|
| JaCircuits Normal | finished time | `128 d d d d d d 13 10` (time digits, reversed order; see parser) |
| JaCircuits Chrono | start | `65 d d d d d d 13 10` (`A` + 6-digit clock stamp) |
| | finish | `66 d d d d d d 13 10` (`B`) |
| | time | `128 d d d d d d 13 10`. All zeros means the timer's "reset finish" button. |
| | split 1 / split 2 | `67 …` (`C`) / `68 …` (`D`) |
| | reset start | `83 …` (`S`) |
| Both JaCircuits | hardware disconnected | `248` |
| RA TLink, direct to Z | start | `65 d×9 13` (`A` + 9-digit stamp) |
| | finish | `66 d×9 13` (`B`) |
| | battery levels | `90 66 d×8 13` (`Z B` + one digit per sensor A–G and Z) |
| | integrity | `90 87 d×8 13` (`Z W`) |
| | error | stamp begins with `E` + code 1–5. The next start must be ignored. |

- JaCircuits elapsed time: `(finish − start)` on a 6-digit ms clock that wraps at 1,000,000 (`calcTime`).
- TLink elapsed time: same, but the wrap is 10^(number of digits) (`calcTime2`).
- TLink sends duplicate starts after an error. rm ignores a start whose stamp equals the previous one.
- Starts form a FIFO queue (cars on course). A finish pairs with the oldest start. Splits pair by position.
- **We need real byte captures from each device.** The parsers in rm were written against live hardware and the comments may not cover every case. Until then, phase 5 works from derived fixtures built from this section ([`server/test/fixtures/hardware/`](../server/test/fixtures/hardware/README.md), with the assumptions listed there).

## 5. Size of the job
| Area | rm files | Lines |
|---|---|---|
| Page routes | `routes/routes.js` | 4,482 |
| JSON API | `routes/api.js` | 3,194 |
| Scoring and timing | `lib/engine.js` | 2,202 |
| Importers (CSV, AXware) | `lib/importer.js` | 960 |
| Hardware | `lib/hardwareEvents.js` | 809 |
| Backup and restore | `lib/backupRestore.js` | 806 |
| Live results upload | `lib/olr.js` | 570 |
| Sockets | `lib/sockets.js` | 565 |
| MotorsportReg | `lib/msr.js` | 486 |
| Leaderboards | `lib/leaderboard*.js` | 612 |
| Views | 89 Jade templates | |
| Page scripts | ~60 files in `public/scripts` | |
