# Phase 6 — Results, displays and exports (3.0.0-beta)

**Goal:** everything spectators, drivers and announcers look at, plus result exports. At the end of this phase a club can run a real event start to finish on the new app. That's the **3.0.0-beta** milestone and the first field test.

**Outcome you can demo:** at an event, drivers open `http://<laptop-ip>:5181` on their phones and see live results by class, PAX and overall; a TV shows the big timer display; the announcer has the run-by-run feed; after the event, the results are exported as CSV and a self-contained HTML page.

**Depends on:** Phase 4B (Phase 5 for hardware-driven displays, but every screen works with manual timing). **rm reference:** views `liveresults`, `event_leaderboard`, `announcer`, `event_oncourse`, `event_timerdisplay`, `event_chrono`, `report_event_results`, `event_exports`, `event_postresults`; `public/newlr.html`, `public/Results.html`, `public/tk.html`; scripts `liveresults.js`, `announcer.js`, `eventOncourse.js`, `eventChrono.js`, `timerdisplay.js`; `lib/data-export.js`; routes `/event/liveresults/:id`, `/event/results/:id`, `/event/leaderboard/:id` and `/export/:board/:type`, `/event/announcer/:id`, `/event/oncourse/:id`, `/event/chrono/:id`, `/api/event/:eid/reports/full`, `/api/event/export/:id`, `/api/announcer/:runid`.

---

## Design notes
- All screens here are **public** (no login) and use `PublicLayout`: no navigation chrome, large type, high contrast, auto dark/light, and they never need a reload during an event (socket reconnect + `seq` resync from conventions §6).
- **Bundle size matters most here** (phones on weak event Wi-Fi). These routes are their own lazy chunks, target under 250 KB gzipped total including Vue and socket.io-client. Measured in CI with a size check.
- **Installable PWA**: a web manifest and a small service worker that caches the app shell and assets, so a phone that loses Wi-Fi keeps showing the last results and reconnects by itself. The service worker only caches same-origin files (fits the offline rule).
- The `results` stream (Phase 4B) sends `results:init` then `results:update` with only changed participants. The results store in Pinia merges them and re-sorts locally.

---

## Chunks

### P6.1 — Results store and shared components
- `stores/results.js`: subscribes to `results`, keeps participants and stats, exposes sorted views (overall, PAX, by class, by run group), and "my driver" (a driver can star their car number; it's highlighted everywhere, stored in `localStorage`).
- Components: `ResultsTable` (virtualized for 300 rows), `DriverRow` with expandable run list, `TimeCell` (formats ms, shows DNF/OFF/RRN and cones like `45.123+2`), `ClassPicker`, `RunGroupBadge`, `TtodCard`.

*As built:* the sorting and formatting are pure functions in `web/src/results.js` (tested in `server/test/web/results.test.js`): `mergeResults`, `overallOrder`, `paxOrder` (placed drivers by place, then the rest by car number in reading order), `classGroups` (by the scoring's class group, so a PAX class groups its classes and `ST:L` shows as `STL`), `runGroupGroups`, `searchResults` (car, name or class, case and accents ignored), `runTimeText` (`45.123+2`, `DNF 45.123`, `OFF`, `RRN`), `bestRunId`, `runsByDriver`, `statCards` (TTOD, PAX, ladies', men's, FUN and cone killer, empty ones left out) and the starred cars (`loadStarred`/`toggleStarred`, key `axtime.results.starred`). **Changed from the plan:** the live list is a composable, `composables/useEventResults.js`, like the other per-event live data (`useAllRuns`, `useEventEntries`), rather than a Pinia store; it keeps `updatedAt` for "updated 3 s ago". Runs for the expanded rows come from `useAllRuns`. `ResultsTable` is not virtualized: rows are light and only an opened row renders its runs, so 300 drivers is a few hundred list items. The components are on the UI kit page with made-up drivers.

### P6.2 — Live results page
Replaces `liveresults`, `newlr.html`, `Results.html`. Tabs: Class (default, grouped with class headers), PAX, Overall, Run group, plus TTOD cards. Search by name or number. Each driver row expands to show all runs with cones and penalties, best run highlighted. Shows "updated 3 s ago" and a reconnecting banner. Works for past events too (no socket, just a fetch).
**Tests:** Playwright with a seeded event; result updates appear without reload when a time is entered via the API.

*As built:* `/c/:club/events/:id/results` (`ResultsView.vue`, public, linked from the event page's Results section). Tabs Class (default), PAX, Overall and Run group, kept in the address (`?tab=pax`) so a link opens the same view; the class tab has the class picker. TTOD cards (TTOD, PAX, ladies', men's, FUN, cone killer, most DNFs, most reruns; empty ones left out). Search by car, name or class. Starred cars (this device) are listed at the top with their place in the current tab and highlighted everywhere. Each driver opens to show every run (`45.123+2`, DNF, OFF, RRN, best marked); a run links to its run page for splits and cones by station. The line under the title shows the run count and "updated 3 s ago"; a lost connection shows a banner until it's back. **Changed from the plan:** past events use the same stream as live ones (joining a stream sends the full snapshot, so there is nothing extra to fetch), rather than a separate HTTP read.

### P6.3 — Announcer view
Replaces `announcer`. A feed of finishes, newest first: driver, car, class, time, cones, rank after the run, rank change (▲3), time off their previous best, class leader and gap, plus "on course now" (from chrono) and "up next" (from the queue). Tap a driver for their full event history and season stats (season stats once Phase 7 lands). Uses the run snapshot fields from Phase 4A.

*As built:* `/c/:club/events/:id/announcer` (`AnnouncerView.vue`, public, linked from the event page), helpers in `web/src/announcer.js`. The feed shows the last 30 finishes, newest first: driver (tap for their event), class and driver run number, time (`45.123+2`, DNF…), then for a clean run the class place after it with the move (`▲1`, read out as "up 1"), the time cut from their best, the gap to today's class leader (PAX time for a PAX class; left out when the run left the driver leading, so it never reads "Leads SS, 0.3 back"), and overall and PAX places. The side column has the TTOD cards on top, **Next to finish** (the oldest car on course with their best, places and runs so far, rm's pre-finish block), **On course now**, **Up next** (5 cars) and a **class list** that opens each class's standings. **Changed:** to show who is queued and on course without a login, the `queue` and `chrono` streams are now public (read only; names, cars and classes as on the results sheet; every change still needs a role through the API). rm's announcer page was public too. Season stats wait for Phase 7.

### P6.4 — Timer display, on course and chrono screens
- **Timer display** (big screen, replaces `event_timerdisplay`): last finish huge (car number, driver, time, cones, rank in class), with the next few cars. Designed for a TV at 1080p and readable from 15 m.
- **On course** (replaces `event_oncourse`): cars currently on course with running elapsed time computed in the browser from the start timestamp and server clock offset.
- **Chrono** (replaces `event_chrono`): starts, splits and finishes as they happen, for the timing crew.

*As built:* three public screens linked from the event page, helpers in `web/src/displays.js`, live data from a new `useCourse` composable (the public `queue` and `chrono` streams, with the server clock offset from each chrono message) plus `useAllRuns` and `useEventResults`. **On course** (`/c/:club/events/:id/on-course`): each car on course with a running clock in tenths (`45.1`, `1:02.3`), its cones and penalty as they're called; the 10 newest finishes with time, class place and splits; the next 5 cars at the start line. **Chrono** (`/chrono`): four timer boxes (car, running clock, driver, cones, penalty; "Ready" when empty, a note when more cars are on course than boxes) and the 20 newest runs with raw time, splits and total. **Timer display** (`/timer-display`): the last finish in type sized from the viewport (car, driver, class, `45.123+1`, total, class place after the run), then up to 3 cars on course with clocks and the next 3 cars; a Full screen button; light or dark from the theme menu (UI-01). **Changed from the plan:** splits show with the finished run, not live on the running car, because the timer service only reports splits with the finish (phase-05). Small shared composables `useEventPage` (club and event from the route) and `useNow` (a ticking clock) keep the three views short.

### P6.5 — Event leaderboards and course map
- Event leaderboard page (replaces `event_leaderboard`): class and PAX points for this event (from `class_points_e3` and `pax_points_e3`).
- Course map viewer: image or PDF from Phase 3, zoomable on phones.

*As built:* **Event leaderboard** at `/c/:club/events/:id/leaderboard` (`LeaderboardView.vue`, public, linked from the event page; helpers in `web/src/leaderboard.js`). Tabs Class points and PAX points (`?board=pax`). Class boards follow the results page's class groups (PAX time for a PAX class), drivers with no place last with no points; the PAX board lists drivers with a PAX place. Points come live from the results stream (`classPointsE3`, `paxPointsE3`) and show without trailing decimals (`100`, `987.654`). An event that doesn't count for points says so. Season standings as of the event wait for P7.3. **Course map viewer** at `/course-map` (`CourseMapView.vue`), which the event page's Course map link now opens: an image fits the width and zooms in steps to 400% inside a scrolling frame; a PDF shows in an iframe (the CSP already allows same-origin frames) with an "Open the PDF" link for phones that can't show one inline. The event payload gains `courseMapIsPdf` so the page knows which.

### P6.6 — Exports and printable results
- **CSV exports** (`GET /api/v1/events/:id/export.csv?board=overall|pax|class&penaltyColumn=separate|combined`), replacing `data-export.js` and `/api/event/export/:id` (rm offered "CSV" and "CSV with separate penalty column"). Columns documented in `docs/exports.md`, and include member number, rookie flag and one column per run as rm did (parity EA-14).
- **All runs CSV** for scoring audits.
- **Printable results** page (replaces `report_event_results` and `/reports/full`): class results with all runs, PAX, overall and TTOD, laid out for paper with `@media print`.
- **Self-contained HTML results** (`GET /api/v1/events/:id/export.html`): one file with inline CSS and no scripts that a club can email or upload to its website. This replaces rm's "post results to AXti.me Cloud" until Phase 10.

**Tests:** CSV golden files for a fixture event; the HTML export contains no external URLs.

*As built:* pure builders in `server/src/domain/exports/` (`results.js`: `resultsCsvRows`, `allRunsCsvRows`, `boardOrder`; `html.js`: `resultsHtml`), routes in `server/src/api/exports.js` (`export.csv`, `runs.csv`, `export.html`), columns in `docs/exports.md`. Golden CSVs in `server/test/fixtures/exports/` from a hand-scored fixture (`UPDATE_GOLDEN=1` rewrites them). **Printable results** at `/c/:club/events/:id/results/print` (`PrintResultsView.vue`, public; `/print` was taken by the P3.8 printables), linked from the event page as "Print and export": TTOD, class results with every run and best underlined, diff and diff prev, then PAX and overall each on a new printed page; organizers see the export links there. **Changed from the plan:** the exports need `results.publish` (the results CSV has member numbers; one permission for all three keeps it simple); missing values are empty cells instead of rm's `-`, which the CSV formula guard would turn into `'-`.

### P6.7 — PWA and offline behaviour
Web manifest (icons ported from rm's `public/*-icon-*.png` set, or regenerated), service worker (precache the shell, network-first for API), install prompt on the results page. Test: Playwright with network throttled and then offline shows the last results and recovers.

*As built:* `web/public/manifest.webmanifest` (rm's orange mark at 192 and 512 px), a hand-written service worker `web/sw.js` that a small Vite plugin in `web/vite.config.js` builds into `dist/sw.js` with the shell list and a version (no Workbox: the plugin and worker are ~120 lines, Workbox would add a large build dependency tree). Hashed `/assets/` files are cache first; pages network first with the cached shell offline; a short list of public API reads that answer everyone the same (`/clubs`, a club's event list, `/events/:id`, its runs and course map) network first with the last answer offline. The entry list is not cached: a registrar gets full records from the same URL. Only an HTML answer replaces the cached shell. Nothing else under `/api` is cached, and socket.io is left alone. **Changed from the plan:** results arrive only over the socket, so a service worker can't cache them; `useEventResults` keeps the last event's results in `localStorage` (`axtime.results.last`, written at most once a second) and shows them at once on the next visit, with their "updated" time and the reconnecting banner until the stream is back. The Install button on the results page appears where the browser offers it (`beforeinstallprompt`). The first visit loads before the worker takes over, so offline works from the second page load on. **Limit:** browsers run service workers and offer install only on a secure origin (https or localhost). The RM server serves plain http on the LAN, so phones at the event get the in-page results cache (kept while the page is open, written on `pagehide` too) but not offline reloads or install; those work on the server's own computer, or behind https. Serving https on the LAN needs a certificate phones trust, which is a separate decision for later. The e2e test goes offline and back (`context.setOffline`); throttling isn't tested separately.

### P6.8 — Beta hardening and field test
- Load test: a script that opens 100 socket clients on the results stream and enters 1,000 times through the API; check Pi CPU, memory and broadcast latency against the budget in the master plan.
- A "demo mode" seeding command (`axtime demo`) that creates a club, season and finished event from rm's `dummydata.json` shape, used for screenshots and trying the app.
- Field test checklist (`conversion/field-test.md`): equipment, fallback plan (rm on a second laptop), what to record (raw hardware capture, server log, any issues).
- Tag `3.0.0-beta.1` after a successful real event.

*As built (so far):* `npm run demo` (`scripts/demo.js`) adds a "Demo Autocross Club" (`/c/demo`) with a finished two-heat event of 60 made-up drivers and 240 runs through the real timing service, from the pure, seeded generator in `server/src/domain/demo.js` (invented names, cars and times; the same seed gives the same event). **Changed from the plan:** it's an npm script, since the `axtime` command arrives with packaging (Phase 8), and it generates rm's dummydata *shape* rather than copying the file; it needs the setup wizard done (the app shows only the wizard until there's an admin). `conversion/field-test.md` is the field test checklist. The load test is its own PR (#65, `scripts/bench-load*.js`, `docs/load-test.md`). Still open: running a real event and tagging the beta (Chris).

*Demo club (December 2026, after Phase 8):* Chris asked for demo data a person can click through, as a separate club beside their real one. `services/demo.js` builds it from the pure generator (`domain/demo.js`): 150 members, a login per role, the SCCA preset plus FUN, seven finished points events and today's event part way through its first heat (queue, worker stations, PINs), all runs through the timing service. The install setting `demo` names the demo club, so removal (`DELETE /api/v1/demo`, `axtime demo remove`) deletes only that club, never a real club that uses the short name. `services/demoTimer.js` is the virtual timer from rm's demo site (parity CA-32): it queues, starts, finishes and adds cones through the timing service, only on demo club events. The owner adds and removes it from `/demo` (offered at the end of setup). **Changed from the plan:** much more than one event, and a web page as well as the command.

---

## Done when
- [ ] A real event was run on the new app (with rm as standby), and issues are logged.
- [ ] Public screens meet the bundle-size and latency targets on a Pi.
- [ ] Exports verified by a club's results person.
- [ ] Feature inventory rows for every results and display screen ticked.

## Open questions
1. Which result layouts do drivers and announcers use most? (Helps decide what goes on the default tab.)
2. Does any club need results in a specific format for a series or region (for example a particular CSV layout)?
3. Should the timer display support a second, separate "class leaders" screen for a second TV?
