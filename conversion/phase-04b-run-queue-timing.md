# Phase 4B — Run queue, manual timing, cones and live updates

**Goal:** run a whole event without timing hardware: queue cars, enter times by hand (or with the manual timer), count cones, fix mistakes, and have every phone update live.

**Outcome you can demo:** Car Queuer on one phone queues cars, the Time Keeper on a laptop types in times, a Cone Counter on a third phone adds cones, and a fourth browser shows the run list updating within a second of each change.

**Depends on:** Phase 3 and Phase 4A. **rm reference:** `lib/engine.js` (queue operations l.475–1170: `deleteRunKeepTimes`, `changeTimeMoveUp`, `runSwapDriver`, `reorderQueue`, `deleteRun`, `deleteQueue`, `conesAdvanced`, `conesBasic`, `addUnknownToQueue`, `addQueue`, `finishQueue`, `runQuickChange`, `resetFinish`; the chrono state l.243–470), `lib/sockets.js` (streams and handlers), `models/run.js`, `models/times.js`; views `timekeeper*`, `queue`, `carqueuer*`, `conecounter*`, `manualtimer`, `runs`, `run`, `times`, `eventtimes`, `audit`, `event/audit_report`; scripts `queue.js`, `carqueuer*.js`, `conecounter*.js`, `manualtimer.js`, `runs.js`, `run.js`.

---

## Design

### The timing service
`server/src/services/timing.js` is the single place that changes runs. Every operation:
1. Opens a `BEGIN IMMEDIATE` transaction (one writer at a time, so two phones can't corrupt the queue).
2. Loads the event's participants and runs (a few thousand rows at most; cheap).
3. Applies the operation to the in-memory lists.
4. Runs `scoreEvent` (Phase 4A) and `diffResults`.
5. Writes only changed rows, plus an `audit_log` entry and, for times, a `timer_events` row.
6. Commits, then broadcasts the minimal socket messages with the next `seq`.

Operations are plain functions `(state, args, clock) → { state, effects }` in `server/src/domain/queue/`, so the tricky ones (move times up, delete keep times) are unit tested without a database. The service is the thin I/O wrapper.

### On-course state ("chrono")
Starts that haven't finished yet (cars on course), split times, and the last finish (for reset-finish) live in memory in `services/chrono.js`, mirrored to `timer_events` so a server restart mid-event rebuilds the on-course list. Phase 5's hardware feeds this. In this phase it's fed by the manual timer.

### Operations (all from rm, reworked)
| Operation | What it does | rm |
|---|---|---|
| `queueAdd(participantId \| carNumber, position?)` | Add a run at the end or after a given run. Takes the current session and the driver's run group. | `addQueue` |
| `queueAddUnknown(position?)` | Add a placeholder driver ("UNKNOWN DRIVER", `0XXX`) for a car not found. | `addUnknownToQueue` |
| `queueReorder(order[])` | New order for queued runs; run numbers rewritten in one transaction. | `reorderQueue` |
| `queueRemove(runId)` | Remove a queued run, close the gap. | `deleteQueue` |
| `finishNext(rawMs, splits?, source)` | Give a time to the lowest-numbered queued run. No queued run → the time is kept as an unmatched `timer_events` row and the Time Keeper is warned. | `timerFinish`, `timerStop` |
| `finishRun(runId, { rawMs, cones, penalty })` | Time Keeper enters or edits a specific run. | `finishQueue` |
| `quickChange(runId, { rawMs, cones, penalty })` | Edit a finished run. | `runQuickChange` |
| `setCones(runId, { station?, cones, penalty? })` | Advanced mode: cones per station (0 removes the station), plus penalty. Basic mode: `{ delta: ±1 }`. Works on queued or finished runs. | `conesAdvanced`, `conesBasic` |
| `resetFinish()` | Last finished run back to queued, time cleared, its start restored on course. | `resetFinish`, `timerResetFinish` |
| `resetStart()` | Drop the most recent start from on course. | `timerResetStart` |
| `deleteRunKeepTimes(runId)` | Remove a run and shift every later finished time back one run. | `deleteRunKeepTimes` |
| `changeTimeMoveUp(runId, rawMs)` | Put a new time on a run and shift the original times down. | `changeTimeMoveUp` |
| `swapDriver(runId, participantId)` | Move a run to another driver; PAX recomputed with their class. | `runSwapDriver` |
| `deleteRun(runId)` | Delete a finished run, renumber the rest. | `deleteRun` |
| `recalcEvent()` | Rescore everything (after class changes, imports, and so on). | `recalcEvent` |

### Realtime streams (conventions §6)
| Stream | Init message | Incremental messages | Who |
|---|---|---|---|
| `queue` | `queue:init` (queued runs) | `queue:add`, `queue:remove`, `queue:reorder` | Time Keeper, Car Queuer, Cone Counter |
| `runs` | `runs:init` (last 50 finished, newest first) | `runs:upsert`, `runs:remove` | Time Keeper, Cone Counter, run list |
| `results` | `results:init` (participants + stats) | `results:update` (changed participants + stats; a driver already on the board gets only the changed fields, see [master plan §8](00-master-plan.md)) | everyone (Phase 6 screens) |
| `chrono` | `chrono:state` | `chrono:state` (starts on course, splits, server time) | Time Keeper, chrono display |
| `manualtimer` | — | `manualtimer:ack` | manual timer (not built: the HTTP answers are the acks, see P4B.7) |

---

## Chunks

### P4B.1 — Queue domain logic
`server/src/domain/queue/*.js` with every operation above as pure functions over `{ participants, runs }`.
**Tests:** one test file per operation, including the awkward cases from rm: move-times-up across queued and finished runs, delete-keep-times when later runs are partly queued, reorder with a stale list (rejected with `conflict`), finish with an empty queue, swapping to a driver in a different class, a rerun flag change renumbering driver runs.

**As built:** operations take `{ participants, runs }` and return `{ ok: true, state, ... }` or a refusal `{ ok: false, code: 'not_found' | 'conflict' | 'validation', message }` that P4B.3 maps to the API error codes; they never throw for user mistakes. Rows an operation creates (a queued run, an unknown-driver placeholder) get temporary negative ids, and `diffState(before, after)` gives the timing service the inserts, updates and deletes to write. Runs carry `coneHits` (`{ station, cones }`, station 0 = not given) with `cones` always their sum: advanced cone counting replaces one station's count (0 removes it), basic ±1 adds on station 0 and takes off station 0 first, never below 0, and a cone total typed by the Time Keeper replaces the stations. Queue positions use `afterRunId`: left out = end of the line, 0 = front (next car), an id = after that queued car; a car that is no longer queued is a `conflict`. Reorder must list exactly the queued runs (a stale list is a `conflict`), so P4B.3 may not need the planned `baseVersion`. `finishNext` with nothing queued returns `matchedRunId: null` and leaves the state alone. `finishRun` on a queued car needs a time or a penalty; `quickChange` is `finishRun` for finished runs only. `resetFinish` undoes the latest finish by finish time (a car can finish out of turn), puts that car at the front of the queue, and is refused if the driver is already queued again. Delete-keep-times and change-time-move-up both hand each time (with its splits and finish stamp) to the next run, stop at the first queued car (which finishes), and leave cones and penalties where they were; delete-keep-times also works on the last run (rm did nothing, rm-findings §2). `deleteRun` refuses queued runs (they go through `queueRemove`). `resetStart` and `recalcEvent` have no queue logic: on-course starts are `services/chrono.js` and recalc is `scoreEvent`, both in P4B.2.

### P4B.2 — Runs schema, repos and timing service
- Migration `005_runs_timing.sql`: `runs`, `run_cone_hits`, `timer_events`, `event_stats`.
- Repos: `runs.js` (bulk upsert of changed rows), `timerEvents.js`, `eventStats.js`.
- `services/timing.js` and `services/chrono.js` as designed above, with an injected clock.
- `realtime/eventStreams.js`: join handling with permission checks per stream, snapshots, `seq` tracking per event, resync.

**Tests:** service tests on a temp db for each operation (state after, audit entry, broadcast messages); concurrent operations from two "clients" are serialized correctly; restart rebuilds on-course state from `timer_events`.

**As built:** the migration is `006_runs_timing.sql` (005 was taken by the P3.6 tech note); `timer_events.source` also allows `keeper` (times typed by the Time Keeper) and `kind` gains `clear`. `services/timing.js` exposes `apply(eventId, operation, args, { actor, source?, stamp? })` for every P4B.1 operation plus `recalc`, `start`, `timerEvent(reset_start | clear)`, and the stream snapshots; refusals roll back and return `{ ok: false, code, message }`. One timing service per process (created in `index.js`, exposed as `running.timing`), because it holds the cars on course in memory. On-course state is a pure fold over the timer events since the last `clear` (`domain/queue/chrono.js`), so the live state and the rebuild after a restart are the same code; `finishNext` without `rawMs` takes the time from the oldest start. A run gets its announcer snapshot when it first finishes; later edits keep it. **Realtime `seq` is now per event and stream** (it was per event): one timing change updates several streams, and a page that joined only the queue would otherwise see gaps and resync after every finish. Messages: `queue:init`/`queue:update` (the whole queue, each item with its `driver`; it's a few cars, so no deltas), `runs:init` (last 50 finished, newest first)/`runs:upsert`/`runs:remove`, `results:init`/`results:update` (changed drivers plus stats), `chrono:state`; a placeholder driver also goes out as `reg:upsert`. `runs` and `results` are public streams (no contact details, payment or notes); `queue` and `chrono` need `queue.manage`, `timing.manage` or `cones.enter`. The two-clients test uses two database connections one after the other, since `node:sqlite` is synchronous and `BEGIN IMMEDIATE` already serializes writers. The API routes and wiring the service into the app are P4B.3. **Speed:** every finish (and every late cone call, which is just as common) rescores the whole event, so `scripts/bench-timing.js` times one finish through the whole service: median 17 ms for 300 drivers and 3,000 runs on a 2.3 GHz Xeon, about 3 ms of it scoring and most of the rest reading the event's runs. The service reads the event once per operation and builds the live messages from what it already has. If a Raspberry Pi 5 measures well above 50 ms, the next step is caching the event's runs in the service (it is their only writer), checked against a cheap row count and last-update stamp so deletes from registration still show.

**Speed, as built after the Pi 4 bench (December 2026):** a Pi 4 measured 94.6 ms per finish. A profile showed 63% of it reading the event, 11% scoring and 15% comparing rows. Now:
- The service keeps the last two events it worked on in memory (drivers, results, runs, stats, each driver's totals) and writes every change through to SQLite in the same transaction as before.
- Instead of a row count and timestamp, migration `007_event_data_rev.sql` adds `events.data_rev`, set from an install-wide sequence (`data_rev_seq`, so a new event that reuses a deleted event's id never shows a value seen before) by triggers on any driver insert or delete, any edit of a column timing uses (name, car number, class, PAX class and index, ladies, FUN, run group, placeholder), any run insert, update or delete, and any run group delete. Triggers also catch foreign key cascades and future writers. The service compares the counter at the start of each operation and reads the event again when it moved. Event settings (cone penalty, max runs) are read each time; a change makes the next operation score everyone.
- The queue operations return unchanged runs as the same objects, so the service knows which drivers an operation touched and calls `rescoreDrivers` (phase 4A) for just those, then places everyone. Only touched runs are compared and written.
- After a fresh read the first operation scores the whole event, since stored totals may predate a registration edit. Recalculate always reads the event from the database and scores every driver, whatever is in memory.
- `server/test/services/timing-memory.test.js` runs random event days (queue, finish, cones, penalties, time edits, reset, swap, delete, class changes and settings changes mid-day) and checks after every few operations that a fresh service recalculating from the database finds nothing to change.

- **Power cuts and crashes.** SQLite stays the record; memory is only a copy. An operation writes in one transaction, the copy in memory is replaced only after the commit returns, and only then are the live messages pushed and the caller answered. A failed commit rolls back and drops the copy, so the next operation reads the database again. After a restart nothing is in memory: the first operation reads the event and scores it whole, and the cars on course are rebuilt from the stored timer events (as before). The database now opens with `synchronous = FULL` instead of `NORMAL`, so every commit is flushed to disk before it returns; with `NORMAL` in WAL mode a power cut could lose the last few finishes (never corrupt the file). `server/test/services/timing-crash.test.js` kills a process timing cars (SIGKILL) twice mid-event and checks that every acknowledged finish and cone call is stored, the file passes `integrity_check`, stored results equal a full rescore and a restarted service carries on. `bench-timing.js` now keeps its database in the current folder rather than the system temp folder (which can be a RAM disk), so a Pi run includes the cost of the flush.

Result: `scripts/bench-timing.js` went from 31.7 ms to about 3 ms on the same 2.1 GHz Xeon, with the flush per commit. On the Pi 4 it went from 94.6 ms to 22.1 ms (p95 25.2 ms), under the 50 ms target (Chris, 8 December 2026).

### P4B.3 — Timing API
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/events/:id/runs?status=&limit=&offset=` | public |
| POST | `/api/v1/events/:id/queue` | `queue.manage` (`{ participantId \| carNumber \| unknown: true, afterRunId? }`) |
| PUT | `/api/v1/events/:id/queue/order` | `queue.manage` (`{ runIds[], baseVersion }`) |
| DELETE | `/api/v1/runs/:id/queue` | `queue.manage` |
| POST | `/api/v1/events/:id/finish` | `timing.manage` (`{ rawMs, splits? }`, manual timer) |
| PATCH | `/api/v1/runs/:id` | `timing.manage` (`{ rawMs?, cones?, penalty? }`) |
| PUT | `/api/v1/runs/:id/cones` | `cones.enter` (`{ station, cones }` or `{ delta }`, plus `penalty?`) |
| POST | `/api/v1/runs/:id/swap-driver` | `timing.manage` |
| POST | `/api/v1/runs/:id/change-time-move-up` | `timing.manage` |
| DELETE | `/api/v1/runs/:id?keepTimes=1` | `timing.manage` |
| POST | `/api/v1/events/:id/reset-finish`, `/reset-start` | `timing.manage` |
| POST | `/api/v1/events/:id/recalc` | `timing.manage` |
| GET | `/api/v1/events/:id/timer-events` | `timing.manage` (raw times screen) |
| GET | `/api/v1/events/:id/audit` | `audit.view` |

**Tests:** permission and validation for each route; an API write produces the expected socket messages on a connected test client.

**As built:** `api/timing.js` with valibot schemas in `api/schemas/timing.js`; every write goes through the shared timing service, and its refusals become 404, 409 or 400. Added beyond the table: `POST /events/:id/start` (manual timer start, `timing.manage`) and `POST /events/:id/clear-course` (manual timer "Clear all"). `PUT /queue/order` takes `{ runIds, fromRunIds }` instead of `baseVersion`: `fromRunIds` is the order the screen saw, and it must match the queue now, so two screens moving cars at once can't quietly undo each other (409); a `runIds` list that isn't exactly the queued runs is also a 409. `GET /events/:id/runs` pages in SQL (`runs.listPage`). The reset, clear and recalc commands take an empty body. `POST /events/:id/queue` uses the event's current session (and, for an unknown car, its current run group). `POST /finish` without `rawMs` takes the time from the oldest car on course; with nothing queued it returns `matchedRunId: null` and a `warning`, and the time is kept as a timer event. `PATCH /runs/:id` is the Time Keeper's edit and also finishes a queued car out of turn. Times are capped at 10 minutes and cones at 99 as typo guards. `GET /events/:id/audit` takes `limit` and `offset`. An API test checks that a finish reaches a phone on the `runs` stream.

### P4B.4 — Car Queuer screen
Phone-first. Big number pad to type a car number → shows the matching driver(s) → tap to queue. "Unknown car" button. The live queue below, with drag to reorder and swipe to remove. Run group and session shown at the top. (rm had three car queuer variants; this replaces all of them.)

Also from rm's `carqueuer3` (Chris confirmed as features on 2026-12-06, parity CQ-02 to CQ-09):
- **Auto-add:** when the typed number matches exactly one driver not already queued, queue them at once (with a short undo toast).
- **Name search:** an `abc` toggle switches to a letter pad that searches name, first name, last name and class from 2 letters.
- **Insertion point:** "Start line", "Last in line" or between any two cars; the chosen point is where new cars go (`afterRunId` in P4B.3).
- **Hardware keyboard:** digits and letters type, Backspace/Delete edit, Enter adds, Esc closes, arrow keys move the insertion point.
- Drivers already in the queue are left out of search results.

**As built:** `/c/:club/events/:id/queue` (`queue.manage`, the Car Queuer PIN's home), with the matching, insertion point and key handling as pure functions in `web/src/carQueuer.js`. The queue follows the `queue` stream; the driver list comes from `GET /events/:id/participants` (a car queuer can't join `reg`), loaded again at the start of each search (if older than 5 s; auto-add waits for it, so a number registration just reassigned can't queue the old driver), when a typed number matches nobody, or when the queue names a driver the page hasn't seen. Session and run group are re-read every 30 s and on each queue snapshot. Typing the next car while an add is on its way is kept, and a car just added stays the insertion anchor until the queue stream shows it. The public entry list gained the car (make, model, color) and `isPlaceholder` for the cards. Auto-add waits while another waiting car's number starts with what was typed (1 doesn't block 12). After a car is added at a chosen point, the next one goes right behind it, so cars typed in order stay in order. Reorder and remove use ▲ ▼ and a bin button, as in rm, instead of the drag and swipe this plan described: they work the same with a thumb, a mouse and a screen reader. Esc clears what was typed. Toasts can now carry one action button (Undo).

### P4B.5 — Time Keeper console
Laptop-first, the main event-day screen:
- Left: the queue (next car highlighted), with insert, reorder and remove.
- Centre: the last 20 finished runs with inline edit of time, cones and penalty (keyboard: type time, Enter; `C` adds a cone; `D` DNF; `O` off course; `R` rerun).
- Right: on-course cars (from chrono), session and run-group switcher, and the action menu (reset finish, reset start, swap driver, delete keep times, change time move up, recalc), each with a confirm dialog explaining what it does.
- Connection badge and an obvious warning banner when the socket is disconnected (times typed while offline are not lost: the page blocks entry until reconnected, rather than silently queueing).

**As built:** `/c/:club/events/:id/time-keeper` (`timing.manage`, the Time Keeper PIN's home), with time parsing, the live run list and the edit keys as pure functions in `web/src/timeKeeper.js`. It joins `reg` (drivers, live), `queue`, `runs`, `chrono` (cars on course) and `results` (counted runs per driver). Editing is a dialog rather than inline in the run list: one tap opens it on a phone or a laptop, and the time box gets focus, so the keyboard flow is the same (type the time, `c`/`C` cone ±1, `d` DNF, `o` off course, `r` rerun, `n` none, Enter saves). The queue shows a Finish button per car (finish out of turn). Run options hold edit, swap driver, change time and move up, remove driver but keep times, and delete; the course actions (reset finish, reset start, clear course, recalculate) sit beside the session, each with a confirm that says what it does. Reset finish undoes the latest finish rather than a chosen run, as the timer does. Times are typed as seconds (`45.123`) or `m:ss.mmm` and parsed as text, never as floats. While disconnected every write is refused with a message (open question 2). "View driver info" waits for the driver page in P6.2. Operator pages can now go full width with `.wide-console`.

### P4B.6 — Cone Counter screen
Phone-first, works in the sun (high contrast, large buttons). Shows cars in the order they'll reach the cone counter's station (queued and recently finished runs).
- Basic mode: big +1 / −1 per car.
- Advanced mode: pick station, set cones, and choose penalty (DNF, off course, rerun).
- Multiple cone counters at different stations can work at once.

**As built:** `/c/:club/events/:id/cones` (`cones.enter`, the Cone Counter PIN's home); box order and station helpers in `web/src/coneCounter.js`. Boxes are the last 3 finished runs then the queue, in run order (the order cars pass a station), so a box stays put as its car finishes. The mode is the event's `coneCounterMode`: advanced opens a picker (station ?? or 1–12, cones 0–7 at that station, result) that replaces that station's count and starts from what the station already called; basic shows big −1 / +1 per box. Stations are 1–12 to match the "Course #1–#12" worker stations rather than read from club settings, which a cone counter PIN can't see. Drivers come from the public entry list (a cone counter can't join `reg`), loaded again when a run names a driver the page doesn't know. Calls are refused while disconnected, and the event (mode, run groups) is re-read every 30 s and on each resync.

### P4B.7 — Manual timer
A phone or laptop page with a big Start and Stop button pair, or "Finish" only for finish-only timing, that posts times to the live event. Like rm, it also has **Split**, **Reset finish**, **Reset start** and **Clear all**, and shows a running timer for every car on course (Chris confirmed on 2026-12-06, parity MT-02 to MT-04); resets use the same timing operations as the hardware buttons. Keeps a local list of what was sent and the server's ack, and warns if no car was queued. This makes the app usable with a stopwatch-style setup and is how Phase 4B gets demoed before hardware exists.

**As built:** `/c/:club/events/:id/manual-timer` (`timing.manage`, linked from the event page); helpers in `web/src/manualTimer.js`. The cars on course are the server's `chrono` stream, so the page shows a running timer for every car whoever started it (another phone, later the hardware). A start pressed here sends this device's clock reading as its `stamp`; when that car finishes here, the time is measured on this device's clock alone (no Wi-Fi delay) and sent as `rawMs`. A car started elsewhere is timed by the server from its start (`POST /finish` without `rawMs`). Times are taken when the button goes down, not on the click. Splits are kept on the page per car (up to the event's number of splits, at least one) and sent with that car's finish. "Finish only" (remembered per device) hides Start and Reset start for a finish-line phone. Reset finish and Clear all ask first. The acks are the HTTP answers, shown in a log of what this device sent (with the car each finish went to, and a warning when no car was queued), so there is no `manualtimer` stream.

### P4B.8 — Run list, run detail, raw times and audit
- All runs page (public, filter by driver, class, run group), run detail page, raw timer events page (Time Keeper), and the audit report (Event Admin), replacing `runs`, `run`, `times`, `eventtimes`, `audit`, `audit_report`.

**As built:** `/c/:club/events/:id/runs` (public) reads every finished run in pages of 1,000 and stays live on the `runs` stream (`web/src/composables/useAllRuns.js`); filters (name, car number prefix, class, run group) in `web/src/runPages.js`. `/runs/:runId` (public) reads the new public `GET /runs/:id` and reads it again when the stream touches that run; it is read-only and links Time Keepers to their console for fixes, rather than repeating its dialogs (parity EA-10). `/raw-times` (`timing.manage`) lists `timer_events` newest first and reads them again when the `chrono` or `runs` stream moves. `/audit` (`audit.view`) shows the event's audit log newest first, 100 a page, and a printable run report (`?view=report`: run, car, class, time, penalty or cones), like rm's audit report.

### P4B.9 — End-to-end smoke
Playwright: register 3 drivers → queue them on the car queuer page → enter times on the Time Keeper page → add a cone on the cone counter page → the run list on a fourth page shows the right totals and ranks.

**As built:** `web/test/e2e/event-day.spec.js`: three drivers registered on the Registration page, queued on the Car Queuer's number pad, finished by typed times on the Time Keeper console, a late cone call (after the run finished) on the Cone Counter, then a logged-out visitor's run list checks raw, cones, total and PAX times, and the run detail checks the places after the last run. All four screens are open at once. Ranks are checked on the run detail page, since the run list has no rank column and the results pages come in Phase 6.

---

## Done when
- [x] An entire event can be run by hand with several devices at once (P4B.9 smoke).
- [x] Every rm queue operation is implemented and unit tested (P4B.1).
- [x] Restarting the server mid-event loses nothing (runs are stored as they change; cars on course are rebuilt from timer events, tested in P4B.2).
- [x] Feature inventory rows for queue, timing, cones, manual timer, runs, raw times and audit ticked.

## Open questions
1. Which of rm's three car queuer layouts (and two cone counter layouts) do volunteers actually prefer?
2. Should the Time Keeper be able to type times while offline and sync later? **Recommendation: no for 3.0 (block entry while disconnected); it avoids conflicting edits.**
3. Keyboard shortcuts above: any existing muscle memory from rm to keep?
