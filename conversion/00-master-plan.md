# AXti.me RM 3 — Modernization Plan

**Status:** draft for review · **Detailed plans:** see [README.md](README.md) in this folder · **Owner:** Chris (SeeTrai) · **Reference code:** [SeeTrai/rm](https://github.com/SeeTrai/rm) v2.3.7 (read-only, last commit 2017)

This plan rebuilds AXti.me RM (autocross registration, timing and results) on a modern, lightweight, fully offline stack. The new app lives in **this repo**. The old `rm` repo is retired: nothing gets copied here unless it has been rewritten on the new stack. Each phase delivers a working, newly built slice of the app.

---

## 1. Requirements

| # | Requirement | How the plan meets it |
|---|---|---|
| R1 | Runs on Windows, macOS, Linux | Pure Node + built-in SQLite. Only one native module (serialport), which ships prebuilt binaries for every target. CI tests on all three OSes. |
| R2 | As light on CPU/RAM as possible; runs well on a new Raspberry Pi | No database server. The server sends JSON and static files, and rendering happens on the client devices. Performance budget below, tested on a Pi 5 every release. |
| R3 | No separate database install | SQLite through Node's built-in `node:sqlite`: one `.db` file next to the app. |
| R4 | Self-contained, no internet needed | All front-end assets are bundled by Vite and served locally, with no CDNs, fonts or analytics from the web. Online features are optional add-ons. |
| R5 | Built in manageable chunks, always working | The phases below are vertical slices. Each one ends with something runnable and tested that a club could use. |

### Performance budget (Raspberry Pi 5, 4 GB)
- Cold start under 2 s. Idle RSS under 120 MB. RSS under 200 MB during an event with 150 drivers and 30 connected phones.
- Time from finish-line trip to a result showing on phones under 250 ms on the LAN.
- Front-end bundle under 250 KB gzipped for the public screens (live results, timer display).

---

## 2. Decisions (from the planning interview)

| Area | Decision | Why |
|---|---|---|
| Runtime | **Node.js LTS** (24 at minimum, 26 recommended), ES modules | Long support window. Includes `node:sqlite`, `node:test`, `fetch` and `crypto.scrypt` built in. |
| Language | **Modern JavaScript** (ESM, async/await). JSDoc types where useful, checked with `tsc --noEmit` in CI. No compile step. | Chris chose modern JS over full TypeScript. |
| Database | **SQLite via `node:sqlite`**, WAL mode, with a thin repository layer and plain-SQL migrations | No install, one file, light on a Pi. WAL gives many concurrent readers and one fast writer, which fits one timing server with many browsers. Replaces Mongo and Mongoose entirely. |
| HTTP server | **Express 5** | Familiar from rm, small, async error handling built in. |
| Front end | **Vue 3 + Vite** single-page app (plain JS single-file components), Vue Router, Pinia. **No React. No server-side templates.** | Replaces Jade, jQuery, jQuery Mobile and Bootstrap 3. The build happens only in dev and release, and the output is bundled into the app. |
| Styling | Plain modern CSS (custom properties, grid) plus a small local icon set. No CSS framework unless a phase shows it's needed. | Small payloads for phones. Nothing loaded from the internet. |
| Real-time | **socket.io 4**, with one room per event and auto-reconnect | Phones on event Wi-Fi drop in and out constantly, and reconnects plus rooms come for free. |
| Auth | **Our own login**: `crypto.scrypt` password hashes, HTTP-only cookie sessions stored in SQLite, role-based access (the existing roles kept) | No dependencies. Replaces everyauth and the reversible `createCipher` "encryption". |
| Timing hardware | **serialport v13** with all three existing parsers: JaCircuits Chrono, JaCircuits Normal, TLink Direct | Chris requires all three. Each parser is a pure function with recorded-stream fixtures and a replay/simulator mode. |
| Tests | `node:test` for unit and integration, Playwright for a few end-to-end smoke tests, Biome for lint and format | Built-in runner, fast, no heavy toolchain. |
| Packaging | Single executable per platform (Node SEA): win-x64, macOS arm64/x64, linux-x64, **linux-arm64 (Pi)**. Plain `npm start` is also supported. | Install by downloading one file. Proven in a Phase 0 spike, then automated in Phase 8. |
| LAN | The server binds to the LAN. Public read-only screens (live results, timer display, announcer) need no login, and operator screens require a role login. | Same model as rm today. |
| Multi-club | **Kept** | Mostly a data concern, and cheap to keep. |
| Existing data | **Start fresh.** Importing an RM 2.3.7 backup zip is a later phase (Phase 9). | |
| Online features | Core is 100% offline. A **new live.axti.me server** comes after the core conversion (Phase 10). **MotorsportReg** is an optional plugin later (Phase 11). The old cloud backup and auto-upgrade are dropped. | |

---

## 3. Target architecture

```
axtimerm/
  server/                 Node app (ESM)
    index.js              boot: config → db → http → sockets → hardware
    config.js             settings file + env, defaults, validation
    db/
      sqlite.js           open db, WAL, pragmas, transactions helper
      migrations/         001_init.sql, 002_….sql (run in order on boot)
      repos/              clubs.js, users.js, members.js, events.js, participants.js, runs.js, …
    domain/               pure logic, no I/O; most of the tests live here
      scoring/            raw/pax/class times, cones, DNF, reruns, calc methods
      rankings/           overall / pax / class / TTOD
      points/             season points & championship
      queue/              run queue, finish matching, move-times-up, replace time
    hardware/
      serial.js           port discovery, open/reconnect
      parsers/            jacircuits-chrono.js, jacircuits-normal.js, tlink-direct.js
      replay.js           feed recorded fixtures as if they were a serial port
    api/                  Express routers: /api/auth, /api/clubs, /api/events/…
    realtime/             socket.io setup, event rooms, typed event names
    auth/                 scrypt hashing, sessions, role middleware
  web/                    Vue 3 + Vite
    src/views/            one folder per area (club, event, timing, results, admin)
    src/components/
    src/stores/           Pinia
  test/                   node:test (unit + integration), fixtures/, e2e/ (Playwright)
  scripts/                build-sea.js, release helpers
  conversion/             these plans and ADRs
```

**Rules of the road**
- Routes stay thin. Business logic lives in `domain/` as pure functions, so the scoring engine (today's 2,200-line `lib/engine.js`) becomes testable without a database or hardware.
- Repos are the only code that writes SQL. Nested data from the Mongo era (run groups, stations, class info) is stored as normalized tables where we query it, and as JSON columns where we only display it.
- Every socket event and API route is listed in one place (`realtime/events.js`, `api/index.js`) so the front end and back end can't drift.
- No secrets in the repo. Config lives in a local `axtime.config.json` that is created on first run and git-ignored.

### Draft data model (SQLite)
`clubs`, `users` (club, username, scrypt hash, role), `sessions`, `seasons`, `club_classes` (name, pax_class, pax_index, flags), `members` (club, name, car, number, external ids), `events` (club, season, date, number, sessions, current session/run group, settings JSON), `event_run_groups`, `participants` (event, member, class snapshot, run group, car number, checked-in/tech/paid/worker role, cached totals and ranks), `runs` (event, participant, run number, driver run number, session, status Q/R/F, raw, cones, DNF, rerun, off-course, splits JSON, finish timestamp, cached pax/ranks), `cone_hits`, `worker_checkins`, `audit_log`, `settings`.
Leaderboard snapshots, which rm stores as 40 `eventN` columns on the event document, become a `season_points` table computed on demand.

---

## 4. Phases

Each phase lists its **scope**, the **rm reference** to read while rewriting (never copy over as-is), and **done when**. The phases are ordered so that a club could run a real event by the end of Phase 6.

### Phase 0 — Foundations and de-risking
**Detailed plan:** [phase-00-foundations.md](phase-00-foundations.md)
**Scope**
- Repo scaffolding: `package.json` (ESM, `engines` set to the Node LTS line), Biome, `tsc --noEmit` JSDoc check, `node:test`, Vite + Vue skeleton, Express 5 serving the built SPA plus `/api/health`.
- SQLite layer: open the db, enable WAL, a migration runner, a transaction helper, and the first migration (`settings` and `audit_log`).
- Config: first-run creates `axtime.config.json` (port, data dir, bind address).
- CI (GitHub Actions): lint, type check and tests on ubuntu, windows, macos and ubuntu-arm64.
- **Spikes, to settle the riskiest unknowns early:**
  1. Build a Node SEA on linux-arm64 and windows-x64 that serves the Vue app and opens SQLite.
  2. Load the `serialport` prebuilt native binding from inside the SEA (copied next to the executable, loaded with `process.dlopen` if needed). Prove it lists ports on a Pi and on Windows.
  3. Measure idle RSS and start time on a Pi 5.
- Security housekeeping: rotate or disable the old mongolab credentials that are committed in `rm`'s `server.js` (they're in git history), and add a security note to rm's README.

**rm reference:** `server.js`, `settings.js`, `package.json`
**Done when:** `npm run dev` shows a Vue page that reads `/api/health`, the db file is created with migrations applied, CI is green on all OSes, and the spike results (including any change of plan for serialport in a SEA) are recorded in `conversion/adr/`.

### Phase 1 — Clubs, users and login
**Detailed plan:** [phase-01-auth-clubs.md](phase-01-auth-clubs.md)
**Scope:** first-run setup wizard (create the first club and admin), login and logout, sessions, roles (Club Admin, Event Admin, Time Keeper, Cone Counter, Car Queuer, Tech Inspector, Registrar, Worker Check-in), user management, change password, club settings, club chooser, and the app shell (navigation, layout, responsive for phones).
**rm reference:** `server.js` (everyauth), `models/user.js`, `models/club.js`, `models/config.js` (roles), `utils.js`, views `initialsetup`, `clubsetup*`, `login*`, `admin_*`, `club_home`, `help-roles`
**Done when:** a fresh install walks through setup, and an admin can log in, add users with roles, and see role-protected pages. Covered by auth unit tests and one Playwright login test.

### Phase 2 — Members, classes and seasons
**Detailed plan:** [phase-02-members-classes-seasons.md](phase-02-members-classes-seasons.md)
**Scope:** member CRUD, member search, member merge, car numbers and the number-in-use check, member CSV import and export. Club classes with PAX indexes, flags (ladies, stock, category) and a default SCCA class/PAX loader. AXware class import. Seasons: create, copy, manage.
**rm reference:** `models/member.js`, `models/clubClass.js`, `models/season.js`, `lib/importer.js`, routes under `/club/:clubname/member*`, `/club/:clubname/*season*`, `/init/loadscca`, `classimport_axware`
**Done when:** a club can be set up with its classes, PAX values, members and a season, entirely offline. Importers have fixture-based tests.

### Phase 3 — Events, registration and check-in
**Detailed plan:** [phase-03-events-registration.md](phase-03-events-registration.md)
**Scope:** create, edit and delete events (sessions, run groups and colors, worker roles, course map upload, count-for-points). Registration: add participants from members or new drivers, class and run-group assignment, assign run groups by class, car-number conflicts. Driver check-in, tech inspection, worker check-in and station assignment. Registration CSV import. Printables (labels, sheets) as print-friendly Vue pages.
**rm reference:** `models/event.js`, `models/participant.js`, routes `/event/edit`, `/event/registration*`, `/event/drivercheckin`, `/event/techinspector`, `/event/workercheckin`, `/event/printables`, `/event/rungroupbyclass`, `/event/:id/importreg`
**Done when:** a club can run registration and check-in for an event on a laptop, with phones on the LAN doing check-in and tech at the same time.

### Phase 4 — Scoring engine (4A), then run queue and manual timing (4B)
**Detailed plans:** [phase-04a-scoring-engine.md](phase-04a-scoring-engine.md), [phase-04b-run-queue-timing.md](phase-04b-run-queue-timing.md). 4A is pure code and can be built in parallel with Phases 1–3.
The heart of the app. This phase is usable **without timing hardware**.
**Scope**
- `domain/scoring` and `domain/rankings` rewritten as pure functions: raw and total time, cones, DNF, off-course, reruns, PAX, the `best` time calc method (rm also listed `multiheatsumbest` and `sumallruns` but never implemented them; see rm-findings.md), the class points methods (`default`, `besttimediffpct`), overall, PAX, class and ladies rankings, TTOD, and diffs to previous and to leader.
- Run queue: car queuer (add to queue, reorder, remove), the start and finish state machine (Q → R → F), finish matching, "move times up", "replace time", "reinsert last finish", and run renumbering.
- Operator screens: Time Keeper queue, Car Queuer, Cone Counter, Manual Timer, and session and run-group switching.
- socket.io 4: an event room, with broadcasts for queue changes, finishes, cone updates and recalculated standings.
- Audit log of every timing change.
**Testing:** build **golden fixtures** from rm's `dummydata.json` and hand-checked real event results. Feed the same runs into the new engine and assert identical times, ranks and points. This is the main protection against regressions in scoring.
**rm reference:** `lib/engine.js` (`finishRun`, `calcRun`, `recalcEvent`, `recalcParticipant`, `calcOverallRankings`, `calcPaxRankings`, `calcClassRankings2`, `doMoveTimesUp`, `doReplaceTime`, `reinsertLastFinish`, `renumberParticipantRuns`), `models/run.js`, `models/ttod.js`, `lib/sockets.js`, views `queue`, `carqueuer*`, `conecounter*`, `manualtimer`
**Done when:** a full event can be timed by hand (stopwatch entry) with live updates on every connected device, and the golden tests pass.

### Phase 5 — Timing hardware
**Detailed plan:** [phase-05-hardware.md](phase-05-hardware.md)
**Scope:** serial port discovery and selection, open with auto-reconnect, and the three parsers (JaCircuits Chrono, JaCircuits Normal, TLink Direct) as pure stream-to-event functions. Start/finish/split events feed the Phase 4 queue. Hardware admin page with port, interface type, status, battery levels, reset start/finish/full and restart. Raw stream logging to a file for diagnostics. **Replay mode:** play a recorded stream file as a virtual port, for development, tests and demos.
**Testing:** derived byte streams built from rm's device formats (P5.1) until real captures from each device exist (see [to do on real hardware](#8-to-do-on-real-hardware)), in `test/fixtures/hardware/`. Parser unit tests assert the decoded events. An integration test replays a stream end to end into a finished, scored run. P5.8 hardware test hardening (fuzzing, wrong baud, model check, an 8-hour event day, the golden events replayed as byte streams, a per-file coverage gate and a nightly job; issue #72) is built, so the 3.0.0 release candidate waits only on hardware and a real event.
**rm reference:** `lib/hardwareEvents.js` (parsers around lines 520–640, port handling around 680–790), `lib/hardware.js.deprecated`, `admin/hardware` route, `public/scripts/hardware.js`
**Done when:** all three devices time a run on Windows, macOS and a Pi, and the replay tests pass in CI.

### Phase 6 — Results and displays (first event-ready release, **3.0.0-beta**)
**Detailed plan:** [phase-06-results-displays.md](phase-06-results-displays.md)
**Scope:** public screens for phones and TVs: live results (overall, PAX, class), event leaderboard, announcer view, on-course view, timer display (big-screen), chrono view, and course map display. Post-results page. Exports: CSV and printable HTML results, and the full event report. Offline-friendly: installable as a PWA on phones and caches its own assets.
**rm reference:** views `liveresults`, `event_leaderboard`, `announcer`, `event_oncourse`, `event_timerdisplay`, `event_chrono`, `event_postresults`, `event_exports`; `public/newlr.html`, `public/Results.html`; `lib/data-export.js`
**Done when:** a club can run a complete event (register, time, and publish results on the LAN) with nothing from rm. **Field test at a real event**, then tag `3.0.0-beta.1`.

### Phase 7 — Season championship
**Detailed plan:** [phase-07-season-championship.md](phase-07-season-championship.md)
**Scope:** season points per class and PAX, drops, leaderboard recalculation, season leaderboard pages and exports, and rookie and member totals.
**rm reference:** `lib/leaderboard.js`, `lib/leaderboard2.js`, `engine.updateMemberTotals`, `club_leaderboard*`, `/club/:clubname/leaderboard/recalc`
**Done when:** season standings match hand-checked results from a past season (golden fixtures again).

### Phase 8 — Packaging, install and backup (**3.0.0**)
**Detailed plan:** [phase-08-packaging-backup.md](phase-08-packaging-backup.md)
**Scope:** release workflow building single executables for win-x64, macOS (arm64 and x64, signed and notarized if a certificate is available), linux-x64 and linux-arm64. Run as a service: a Windows service (replacing `node-windows`), systemd unit, and launchd plist, each installed by a `axtime install-service` command. Optional mDNS so phones can open `http://axtime.local`. A new backup and restore: a consistent SQLite snapshot (`VACUUM INTO`) plus uploaded files, in one zip. A Pi quick-start guide.
**rm reference:** `setup.js`, `SETUP.bat`, `lib/backupRestore.js`, `gulpfile.js`
**Done when:** a non-developer can download one file, run it on Windows or a Pi, and reach it from a phone. Tag `3.0.0`.

### Phase 9 — Import from RM 2.3.7
**Detailed plan:** [phase-09-rm-import.md](phase-09-rm-import.md)
**Scope:** import an RM 2.3.7 backup zip (`settings.json`, `users.json`, `clubs.json`, `events.json`, `members.json`, `participants.json`, `runs.json`, `seasons.json`, and so on, with newline-delimited JSON for events and runs). Map Mongo ObjectIds to new ids, recalculate all results with the new engine, and show a diff report for any event whose results change. Imported users must set a new password, because the old reversible encryption isn't carried over.
**Done when:** a real club's backup imports cleanly and past results match.

### Phase 10 — New live.axti.me (online results)
**Detailed plan:** [phase-10-live-server.md](phase-10-live-server.md)
**Scope:** a separate small service (could live in this repo as `live/` or its own repo) that receives event updates from RM when the laptop is online, queues and retries when it's offline, and serves public results. Built on the same stack (Node, SQLite or Postgres, Vue). Authentication with a per-club key.
**rm reference:** `lib/olr.js`, `/api/event/:eid/rmlive/sync`
**Done when:** results appear online during an event with intermittent connectivity and catch up automatically.

### Phase 11 — MotorsportReg plugin (optional)
**Detailed plan:** [phase-11-motorsportreg.md](phase-11-motorsportreg.md)
**Scope:** an optional integration, off by default, that imports the calendar, registrations and members from MotorsportReg's API when online. Credentials are stored locally and encrypted.
**rm reference:** `lib/msr.js`, `club_msrimport`, `event_importmsr`
**Done when:** a club can pull an event's registration from MSR into Phase 3 registration.

### Phase 12 — Event-day standby and USB live backup
**Detailed plan:** [phase-12-standby-usb-backup.md](phase-12-standby-usb-backup.md)
**Scope:** one change log (SQLite sessions through `node:sqlite`) feeding a live copy of the database on a USB stick in the timing computer, and a warm standby laptop or Pi on the LAN that can take over by hand. Easy restores: from a stick in the setup wizard, or Take over on the standby, with tablets following. Online backup beyond Phase 10 comes later.
**Done when:** nothing in timing waits for either copy; restoring a stick after a power cut loses at most the last few milliseconds of changes, a standby in sync at most the last second, and the timer-gap notice lists the cars to check.

### Phase 14 — Multi-day events
**Detailed plan:** [phase-14-multi-day-events.md](phase-14-multi-day-events.md)
**Scope:** link events as days of one competition; the result is each driver's best from each day added up (combined time, combined PAX, combined class), shown live on day 2 in RM and on live.axti.me, with points from the combined result or from each day. Each day still runs as a normal event. Built on a `combineSegments` scoring function that sessions (P4A.6) or courses could reuse later. (Phase 13 is pencilled in for photos.)
**Done when:** a two-day event shows the combined board live on day 2, a day-1 correction moves it, and unlinked events score exactly as before.

---

## 5. Cross-cutting practices

- **Definition of done for every phase:** tests pass on all CI platforms, the Pi performance budget is checked, the feature works with the network unplugged, docs and the changelog are updated, and there's a short demo note in the PR.
- **Porting method:** for each screen, read the rm route, Jade view and page script; write down the behaviour as tests or acceptance notes; then build it fresh. Behaviour we decide to drop gets logged in [rm-findings.md](rm-findings.md) and the phase plans.
- **Feature inventory:** a checklist in [feature-inventory.md](feature-inventory.md) lists every rm route and screen (around 150 routes, 89 views), marked ported, merged or dropped, so nothing gets lost.
- **Issues:** one GitHub issue per phase (milestone) with sub-issues per screen, in this repo.
- **Branching:** short-lived feature branches, PRs into `main`, with `main` always releasable.
- **Security:** no secrets in git, scrypt for passwords, role checks on every API route, the CSRF-safe same-site cookie setting, input validation on every write, rate-limited login, and rate limits on the API (per address for visitors, per session for staff and volunteers; `server/src/auth/rateLimit.js`) and on realtime connections (`server/src/realtime/limits.js`).

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| `serialport` native binding inside a single executable | Settled by the Phase 0 spike ([ADR 002](adr/002-serialport-in-sea.md)): it loads straight from the executable's virtual file system on Node 26. Fallbacks: extract and `dlopen`, ship the binding next to the executable, or ship a Node runtime plus app folder. |
| Idle memory of the single executable is close to the 120 MB budget ([ADR 001](adr/001-packaging.md)) | Measure on a Pi 5; Phase 8 tries bundling the server code to cut VFS overhead; Phase 6 watches RSS as features land. |
| `node:sqlite` API still maturing (it was a release candidate in 2026) | Keep all SQL behind `db/sqlite.js` and the repos. If needed we can swap to `better-sqlite3` by changing one file. |
| Scoring regressions (rm's engine has many edge cases) | Golden fixtures in Phases 4 and 7, plus the import diff report in Phase 9. |
| Hardware access for testing | No timer is on hand yet: Phase 5 builds on derived streams from rm's device formats, with the assumptions listed. Real captures replace or join them when hardware is available, then replay in CI. |
| Scope creep from rewriting ~17k lines | Feature inventory, dropped-features log, and an event-ready beta at Phase 6 before the extras. |

## 7. Open questions
1. Which Node LTS line should be the floor: 24 (wider OS support) or 26 (newer `node:sqlite`)?
2. Code signing for Windows and macOS: is a certificate available, or are unsigned builds acceptable for now?
3. Which past event and season results can we use as golden fixtures?
4. Should the live.axti.me server live in this repo or its own?

## 8. To do on real hardware
Checks that need hardware nobody on the project has yet. The work goes ahead without them (December 2026: no Raspberry Pi 5 and no timer captures yet). Tick each one and record its result where the item says. How to run each check: [docs/benchmarks.md](../docs/benchmarks.md). Until a Pi 5 is on hand, a Pi 4 stands in for the speed checks: it is slower, so a Pi 4 pass means a Pi 5 pass.

**Pi 4 results so far** (Chris, 7 and 8 December 2026; a 2018 Raspberry Pi 4 Model B, Cortex-A72, 2 GB, running from a plain SD card (no SSD), Node 26.14.0, linux arm64):

| Bench | Before the speed work | After (PR "Faster finishes") | Recheck after Phase 8 (main, 8 December 2026) |
|---|---|---|---|
| `node scripts/bench-scoring.js`, full `scoreEvent` (startup and Recalculate), 300 drivers / 3,000 runs | median 13.05 ms (fastest 10.47, slowest 32.58), over the 10 ms target | median 15.13 ms (fastest 11.37, slowest 25.05), under its new 50 ms target | median 15.35 ms (fastest 11.25, slowest 26.03), under 50 ms |
| `node scripts/bench-scoring.js`, per-finish `rescoreDrivers`, 300 drivers / 3,000 runs | (did not exist) | median 3.89 ms (fastest 3.81, slowest 6.36), under the 10 ms target | median 3.88 ms (fastest 3.74, slowest 6.53), under 10 ms |
| `node scripts/bench-timing.js`, one finish through the timing service | median 94.6 ms, p95 97.0 ms, over the 50 ms target | median 22.1 ms, p95 25.2 ms, under the 50 ms target | median 21.3 ms, p95 23.7 ms, under 50 ms |

The "after" column was measured by Chris on 8 December 2026 on the same Pi 4 (after PR 59).

**Race-day load, Pi 4 over Wi-Fi** (Chris, 8 December 2026; a 2018 Raspberry Pi 4 Model B on a plain SD card, the client on a laptop on the same router; `bench-load-server.js` defaults, then `bench-load.js --bench …` with 150 phones, a finish every 3 s for 180 s, before the PR "Load test: fixes and diagnostics"):

| Measure | Result | Target then |
|---|---|---|
| Finish → phone standings | p50 91 ms, p95 242 ms, p99 1,771 ms, 1.3% over 1 s | 50 / 150 / 300 ms, 0.1%: fail |
| Finish → phone run list | p50 67 ms, p95 163 ms, p99 185 ms | (not a target) |
| `POST /finish` / `POST /queue` | p50 82 / 53 ms, p95 213 / 292 ms | (not a target) |
| HTTP p95, all routes | 118 ms | 200 ms: pass |
| Server CPU / RSS / event loop | 22% average (71% peak) of one core, 181 MB, p99 99.7 ms (max 370 ms) | pass, event loop at the limit |
| Dropped / missed / failed | 0 / 0 / 0 | pass |

Analysis: the run list arrived within 241 ms every time, while the standings, sent right after it in the same burst, sometimes took up to 2 s. The likeliest cause is the bench itself: it could match a later cone call's standings update (0.3 to 1.8 s after the finish) instead of the finish's own. The bench now ties each finish to the standings message sent with it and reports a finish whose standings miss the driver. On the server side, public streams are now sent as one broadcast instead of once per phone. Saves wait for the SD card (`synchronous = FULL`), and node:sqlite holds the whole server during that wait, which fits the 370 ms event loop stall and the 477 ms `POST /queue`; the report now shows save and disk-wait times so the next run can confirm it. The phone targets were set before any Wi-Fi measurement and are now 100 / 250 / 500 ms (see [docs/load-test.md](../docs/load-test.md)); the realistic case is 50 phones, 150 is the stress run. Rerun pending.

**Rerun, 150 phones** (Chris, 8 December 2026, same Pi 4 and router, after the fixes above; a finish every 3 s for 180 s):

| Measure | Result | Target |
|---|---|---|
| Finish → phone standings | p50 80 ms, p95 245 ms, p99 1,566 ms, 1.5% over 1 s | 100 / 250 / 500 ms, 0.1%: p99 and late share fail |
| Finish → phone run list | p50 64 ms, p95 159 ms, max 249 ms | (not a target) |
| `POST /finish` / `POST /start` / `POST /queue` | p50 69 / 30 / 49 ms, p95 185 / 135 / 131 ms | (not a target) |
| Timing save / of which disk wait | p50 26 / 9 ms, p99 87 / 62 ms, max 131 / 115 ms | (not a target) |
| HTTP p95, all routes | 101 ms | 200 ms: pass |
| Server CPU / RSS / event loop | 22% average (66% peak) of one core, 161 MB, p99 75 ms (max 150 ms) | pass |
| Dropped / missed / failed | 0 / 0 / 0 | pass |

Analysis: the whole tail is two finishes (9 and 45), whose standings reached all 150 phones about 1.5 s late while their run list arrived within 250 ms; two finishes × 150 phones is the 1.5% late share. Each of them moved the top of the order, so the place and gaps of about 226 drivers changed, and `results:update` sent every one of them whole: a 105 KB message (the usual one is 0.8 KB), about 16 MB through the router at once. The server itself kept up (saves under 131 ms, event loop max 150 ms), and the SD card wait is no longer a suspect. Fix: `results:update` now carries only the changed fields of a driver already on the board (105 KB → 8 KB, 0.8 KB → 0.4 KB locally), and pages merge them.

**After the fix, 150 phones** (Chris, 8 December 2026, same Pi 4 and router, fresh bench server, a finish every 3 s for 180 s): **every target passes.**

| Measure | Result | Target |
|---|---|---|
| Finish → phone standings | p50 68 ms, p95 211 ms, p99 323 ms, max 552 ms, 0% over 1 s | 100 / 250 / 500 ms, 0.1%: pass |
| Finish → phone run list | p50 58 ms, p95 149 ms, max 208 ms | (not a target) |
| `POST /finish` / `POST /start` / `POST /queue` | p50 63 / 23 / 46 ms, p95 154 / 121 / 176 ms | (not a target) |
| Timing save / of which disk wait | p50 25 / 9 ms, max 64 / 46 ms | (not a target) |
| HTTP p95, all routes | 95 ms | 200 ms: pass |
| Server CPU / RSS / event loop | 21% average (50% peak) of one core, 167 MB, p99 76 ms (max 129 ms) | pass |
| Dropped / missed / failed | 0 / 0 / 0 | pass |

The same two reordering finishes (9 and 45, the bench sends the same times on a fresh server) now reach the phones in 435 and 552 ms at worst instead of about 1.5 s. The Pi 4 on an SD card handles 150 phones, three times the realistic 50, within every target. Still to run: 50 phones, `--synchronous normal` and `--via timer` (informational).

What changed: the timing service keeps the event in memory instead of reading it on every operation, and rescores only the drivers a change touched before placing everyone again ([phase 4B, P4B.2](phase-04b-run-queue-timing.md) "Speed").

| | Check | Command or steps | Record in | Act on it if |
|---|---|---|---|---|
| [ ] | Pi 5: packaging spike (cold start, idle RSS, RSS with 30 sockets, executable size) | [ADR 001 "Still to check on real hardware"](adr/001-packaging.md) | ADR 001 | cold start over 2 s or idle RSS over 120 MB: revisit packaging decision 1 |
| [ ] | Pi 5: SQLite and password hashing speeds | `node scripts/bench-sqlite.js`, `node scripts/bench-scrypt.js` | [phase 0, P0.7](phase-00-foundations.md) | far slower than the laptop numbers there |
| [ ] | Pi 5 (Pi 4 measured, see above): scoring a 300-driver, 3,000-run event | `node scripts/bench-scoring.js` | the table above and [phase 4A](phase-04a-scoring-engine.md) "Done when" | the per-finish rescore over 10 ms or the full rescore over 50 ms |
| [ ] | Pi 5 (Pi 4 measured, see above): one finish through the timing service | `node scripts/bench-timing.js` | the table above and [phase 4B, P4B.2](phase-04b-run-queue-timing.md) | over 50 ms: profile with `node --cpu-prof scripts/bench-timing.js` |
| [ ] | Pi 4 (150 phones passed, see above) or Pi 5: race-day load (finishes and cone calls with the worker screens and 50 phones connected, 150 as a stress run), on one machine and from a laptop over the event router's Wi-Fi | On the Pi: `node scripts/bench-load-server.js`, then on the laptop the `node scripts/bench-load.js --bench …` command it prints. On the Pi alone: `node scripts/bench-load.js`. How-to: [docs/load-test.md](../docs/load-test.md) | a row in the table above (finish → phone standings p50/p95/p99, HTTP p95, server CPU and RSS, dropped or missed updates) | any target in the report fails: profile the bench server with `node --cpu-prof scripts/bench-load-server.js` while the client runs |
| [ ] | Real USB timer read by the spike executable | [ADR 002](adr/002-serialport-in-sea.md) | ADR 002 | the binding fails to load or open the port |
| [ ] | Real byte captures from each timer (JaCircuits Chrono, JaCircuits Normal, TLink Direct) | `scripts/capture-serial.js` (P5.4), see [phase 5, P5.1](phase-05-hardware.md) | `server/test/fixtures/hardware/` next to the derived files | a capture disagrees with the derived fixtures: fix the parser and drop the assumption |
| [ ] | RA6X80 scoreboard shows finish times (built from rm's bytes, never seen on a board) | Hardware page: Scoreboard "Race America RA6X80", the board on the timer's interface (AC4 or TLink Direct), run a few cars including one under 100 s | [phase 5, P5.6](phase-05-hardware.md) | junk or a blank on the left of times under 100 s: try `PAD_BYTE` 48 (the digit 0) in `server/src/hardware/display/ra6x80.js`; nothing at all: the board may need its own port |
| [ ] | Cross-platform hardware check (Windows, macOS, Pi 5, USB-serial adapters) | [phase 5, P5.7](phase-05-hardware.md) | `adr/003-hardware-validation.md` | any platform fails to time runs |
| [ ] | Installed service survives a reboot (Windows, Pi, Mac) | `axtime install-service`, reboot, open it from a phone | [ADR 004](adr/004-windows-service.md) | it doesn't come back: on Windows, switch to WinSW (ADR 004 fallback) |
| [ ] | `http://axtime.local:5181` opens on an iPhone, an Android phone and a Windows laptop at the event, with the server on Windows, a Pi and a Mac | `axtime start`, then type the address on each device | [phase 8, P8.4](phase-08-packaging-backup.md) | it fails on Windows servers: default `mdnsName` to `""` there |
