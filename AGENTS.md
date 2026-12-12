# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Copilot, Cursor, Aider, and others) working in this repository. Human contributors may find it useful too. Read this whole file before changing anything. If something here conflicts with a direct instruction from the human you're working with, follow the human and mention the conflict.

---

## 1. What this project is
**AXti.me RM** is registration, timing and live results software for **autocross** (also called solo): a timed motorsport event where drivers run one at a time through a course of traffic cones. It runs on a laptop or Raspberry Pi at the event site, with no internet, and serves live results to phones on the local Wi-Fi.

**Current state:** the original app (RM 2.x, Node 0.10, MongoDB, Jade, 2014–2017) is being **rebuilt from scratch** as RM 3. The old code is at [SeeTrai/rm](https://github.com/SeeTrai/rm) and is **reference only**. All work follows the plan in [`/conversion`](conversion/README.md).

If `server/` and `web/` don't exist yet, the project is at the very start of Phase 0. Begin with chunk P0.1.

## 2. The non-negotiables
Breaking any of these will get a PR rejected. Check your diff against this list before finishing.

1. **Never copy code from the old `rm` repository.** Read it to understand behaviour, then write new code. (Golden test *outputs* produced from rm are fine; rm source files are not.)
2. **Fully offline.** No CDNs, web fonts, analytics, remote images or any `http(s)://` request to outside hosts at runtime, in the server or the built web app. The only exceptions are the explicitly optional online integrations (Phase 10 live sync, Phase 11 MotorsportReg), which must be off by default and fail gracefully, and **Check for updates** on Server settings (P8.8), which asks GitHub only when an admin presses it.
3. **Times are integer milliseconds** everywhere (`rawMs`, `totalMs`, `paxMs`, `*_ms` columns). PAX index is an integer in ten-thousandths (`paxIndexE4`: 0.857 → 8570). PAX time = `Math.floor(totalMs * paxIndexE4 / 10000)`. Never use floating-point seconds for stored or compared values. Format for display only in the web app or exports.
4. **SQL lives only in `server/src/db/repos/`.** Nothing else imports `node:sqlite` or writes SQL strings.
5. **Migrations are append-only.** Add `server/src/db/migrations/NNN_name.sql`. Never edit or reorder a migration that's on `main`.
6. **Every API write route has validation (valibot schema) and a permission check (`requirePermission(...)`), and tests for both** (a valid request, an invalid body → 400, a user without permission → 403).
7. **State changes go through the HTTP API, never through socket messages from clients.** Sockets only push updates from server to clients.
8. **Domain code is pure.** Files in `server/src/domain/` do no I/O, don't read the clock (take a `now` or `clock` argument), don't use randomness, and don't mutate their inputs.
9. **Use solid libraries for solved problems, and justify each new runtime dependency** in the PR (purpose, install size, maintenance status, native code yes/no, license). Prefer a Node built-in (`node:sqlite`, `node:test`, `node:crypto`, `fetch`), then a well-maintained library (e.g. Papa Parse for CSV), over hand-written code; write our own only when the library would be heavier than the feature (conventions §2). The project is **AGPL-3.0-only**, so dependencies must be AGPL-3.0-compatible (MIT, BSD, ISC, Apache-2.0, MPL-2.0, LGPL, GPL-3.0, AGPL-3.0); never GPL-2.0-only, SSPL or proprietary. No new native modules besides `serialport` without an ADR.
10. **No secrets or real personal data** in code, tests, fixtures, logs or screenshots. Use the test data builders and anonymized fixtures.
11. **Don't change scoring rules silently.** Anything that changes how times, ranks or points are computed must update the golden tests and explain the change in the PR. These results decide real championships.

## 3. Where to find things
| You need | Look in |
|---|---|
| The overall plan and decisions | [`conversion/00-master-plan.md`](conversion/00-master-plan.md) |
| Coding rules (layout, API, sockets, tests, DoD) | [`conversion/conventions.md`](conversion/conventions.md) |
| Database schema | [`conversion/data-model.md`](conversion/data-model.md) and `server/src/db/migrations/` |
| What the old app did, its bugs, hardware protocols | [`conversion/rm-findings.md`](conversion/rm-findings.md) |
| Which old feature maps to which phase | [`conversion/feature-inventory.md`](conversion/feature-inventory.md) (routes) and [`conversion/feature-parity.md`](conversion/feature-parity.md) (screen behaviours) |
| What users see, screen by screen | [`docs/features.md`](docs/features.md) |
| The task you're working on | `conversion/phase-*.md`, find the chunk ID (e.g. `P4B.3`) |
| Past technical decisions | `conversion/adr/` |

### Code layout (target; see conventions §1)
```
server/src/
  index.js  config.js  log.js  app.js  cli.js
  db/          sqlite.js, migrate.js, migrations/*.sql, repos/*.js      ← only place with SQL
  domain/      scoring/, queue/, points/, classes/, importers/, members/ ← pure functions
  services/    timing.js, chrono.js, points.js, backup.js               ← domain + repos + realtime
  api/         routers per resource, schemas/ (valibot)
  realtime/    socket.io server, events.js (all event names), streams
  auth/        password.js, sessions.js, permissions.js
  hardware/    framing.js, parsers/, timer.js, ports.js, replay.js, manager.js
server/test/   mirrors src/; fixtures/ (golden/, hardware/, csv/, axware/); builders.js; helpers/
web/src/
  api/  realtime/  stores/  layouts/  views/<area>/  components/  styles/
web/test/e2e/  Playwright
```

## 4. Commands
| Task | Command |
|---|---|
| Install | `npm ci` |
| Dev (server + web, watch mode) | `npm run dev` |
| All unit/integration tests | `npm test` (with coverage into `coverage/lcov.info`, as CI sends to Codecov: `npm run test:coverage`) |
| One test file | `node --test server/test/domain/scoring/rankings.test.js` |
| Tests matching a name | `node --test --test-name-pattern="reset finish" server/test` |
| E2E tests | `npm run test:e2e` (web coverage into `coverage/e2e/lcov.info`, as CI sends to Codecov: `AXTIME_E2E_COVERAGE=1 npm run test:e2e`) |
| One E2E spec (builds first) | `npm run test:e2e -- event-day` (or `npx playwright test event-day` after `npm run build`, from the root or `web/`) |
| Timer code coverage gate (95% per file in framing, parsers, timer) / more fuzz cases | `npm run test:hardware-coverage` / `AXTIME_FUZZ_CASES=20000 node --test server/test/hardware/fuzz.test.js` (repeat a failure with `AXTIME_FUZZ_SEED=<seed>`); golden events replayed on every timer: `AXTIME_REPLAY_ALL=1 node --test server/test/hardware/goldenReplay.test.js` |
| Lint / format | `npm run lint` / `npm run format` |
| Type check (JSDoc via tsc) | `npm run typecheck` |
| Everything CI runs | `npm run check` |
| Build web app | `npm run build` |
| Offline check of the build | `node scripts/check-offline.js` |
| Single executable for this machine (needs Node 26 and `npm run build` first) | `node scripts/build-sea.js`, then `node scripts/smoke-sea.js dist/release/axtime-*` |
| Add the demo club: members, a season of results, today's event (after the setup wizard) | `npm run demo` (remove: `npm run demo -- remove`) |
| Health report / reset a password from source | `node server/src/cli.js doctor` / `node server/src/cli.js reset-password <user>` |
| Import an RM 2.x backup (zip or folder; server stopped) | `node server/src/cli.js import-rm <backup> --dry-run` (then without `--dry-run`); in the app: `/import-rm` |
| Release notes for a tag / pack a built executable | `node scripts/release-notes.js v3.0.0` / `node scripts/package-release.js dist/release/axtime-<ver>-<target> <target>` (a release is a `v*` tag; the CHANGELOG needs a `## [<version>]` section first) |
| Benchmarks and real-hardware checks (Pi speed, load test, executable memory) | see [docs/benchmarks.md](docs/benchmarks.md) |
| Docs site (docs.axti.me) preview / build | `npm ci --prefix docs` once, then `npm run docs:dev` / `npm run docs:build` |
| Dependency licenses / SPDX headers (both part of `check`) | `npm run check:licenses` / `npm run check:spdx` |
| Styles use design tokens only (part of `check`) | `npm run check:tokens` |

Before saying a task is done, run `npm run check`. If the commands above don't exist yet, you're in Phase 0. Creating them is chunk P0.1.

Gotchas: Biome 2 also formats Markdown, so `biome.json` excludes `*.md` to keep the docs as written. The docs site (`docs/.vitepress/`, its own `docs/package.json` outside the workspaces) builds `docs/*.md` as they are: keep guides plain Markdown that reads on GitHub, add a new guide to the sidebar in `docs/.vitepress/config.js` and to `docs/README.md`, and link files outside `docs/` with relative paths (the site turns them into GitHub links). A bare `<word>` outside backticks breaks the site build (Vue reads it as a tag). `npm run typecheck` uses TypeScript 7 (the native `tsc`) over JSDoc; `.vue` files are not type checked. `db.transaction(fn)` callbacks must be synchronous (`node:sqlite` is synchronous); do any `await` before or after, never inside. For `npm run test:e2e`, either run `npx playwright install chromium` once or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed Chromium. `serialport` (`server/src/hardware/ports.js`) is loaded lazily; never import it at the top of a module, so the app runs when its native binding can't load. The built app has a service worker (`web/sw.js`, built into `dist/sw.js` by the plugin in `web/vite.config.js`): it caches only the public API reads listed in its `CACHED_API`, so add a new public read there if a results screen must open offline. Live sync (Phase 10): triggers from migration 010 note every change to a published event in `sync_outbox`, and `server/src/domain/sync/wire.js` picks the fields sent; a new column the results sheet shows needs both (a new migration that recreates the trigger, and the wire field), and a private one needs neither. The change log (Phase 12, `db/changeLog.js`) records every write through `db.prepare(...)` or `db.transaction`; `db.exec` isn't recorded, so never use it for data writes outside migrations. Every new table needs a primary key (sessions skip tables without one; `changeLog.test.js` checks), and a per-computer setting goes in `MACHINE_SETTING_KEYS` (`db/repos/settings.js`). The GitHub repository (`owner/name`) is named once, in `server/src/project.js`; the About link, the update check, START-HERE.txt and the offline check read it. Worker threads can't load our modules inside the single executable (its virtual file system isn't mounted there), so background work that needs its own thread runs as a helper process: a hidden `axtime` command started with `child_process.spawn` and IPC (see `usb/writerProcess.js`). Realtime `seq` counts per event and stream (since P4B.2): a page that joins a stream must listen to every message of that stream (for example `REG_MESSAGES` in web `registration.js`), even ones it ignores, or it sees a gap and resyncs. Multi-day events (Phase 14): a timing operation on a linked day also writes the combined columns of the days from that one on (day 2 and later; day 1 has none) (`services/combined.js`, same transaction) and sends their results streams an update, and registration or link changes call `timing.recombine`; the combined columns are kept apart from `RESULT_COLUMNS`, so single-day scoring and golden tests never see them. Rate limits (`auth/rateLimit.js`, `realtime/limits.js`) count API requests per address from anyone not logged in and per session from staff, login tries per address, and realtime connections and messages; the e2e server and the load-test bench set `AXTIME_RATE_LIMIT=0` because all their traffic comes from one address, so a test that makes many requests, logins or socket connections through `startTestServer` may need the same.

## 5. How to do a task
1. **Find the chunk.** Read the phase plan section for your chunk, plus its "Depends on" and "rm reference". If the human gave you a task that isn't a chunk, find where it fits in the plan, or say it doesn't.
2. **Read before writing.** Look at neighbouring code and tests to match patterns. Read `conventions.md` sections relevant to the change.
3. **Check rm only for behaviour.** When the plan points to rm files, read them to learn what the feature did. Note the bugs listed in `rm-findings.md` §2 and don't reproduce them.
4. **Write tests first or alongside.** Domain logic: table-driven `node:test` cases. API: request tests against a server on a random port with a temp database. UI: a Playwright smoke path if the chunk adds a screen.
5. **Keep the change to the chunk.** Don't refactor unrelated code or reformat files you didn't change. If you notice something else that needs fixing, mention it at the end instead of doing it.
6. **Update the paperwork:** tick the chunk's rows in `feature-inventory.md`, update their status in `feature-parity.md` (and `docs/features.md` if user-visible behaviour changed), add a `CHANGELOG.md` line under Unreleased, and update the phase plan if what you built differs from it (say why).
7. **Run `npm run check`** and fix everything it reports.
8. **Summarize** what you changed, how you tested it, anything you weren't sure about, and any follow-ups.

### When to stop and ask the human
- The plan is ambiguous or contradicts itself, or the chunk seems to need a decision listed under the phase's "Open questions".
- You'd need to break one of the non-negotiables (section 2).
- A scoring, ranking or points result changes and you're not sure the change is intended.
- You'd need a native module or an online service.
- Tests fail for reasons unrelated to your change.

## 6. Domain glossary
Get these right; they appear in names, UI text and tests.

| Term | Meaning |
|---|---|
| **Event** | One autocross day. Belongs to a club and a season. |
| **Season** | A year of events for a club, with its own class list, PAX indexes and points tables. |
| **Class** | A competition category for cars (e.g. `SS`, `STR`). Drivers compete within their class. |
| **PAX index** | A handicap factor per class (e.g. 0.857). **PAX time** = total time × index, which lets different classes be compared. |
| **PAX class** | A grouping key: classes that share a PAX class compete together on PAX time in class results. Empty means the class competes on raw time. |
| **Raw time** | The measured time from start to finish (`rawMs`). |
| **Cones** | Penalty count for hitting cones. **Total time** = raw + cones × cone penalty (usually 2 s, set per event). |
| **DNF** | Did not finish (missed a gate, wrong course). The run doesn't count but uses up a run. |
| **Off course** | Similar to DNF; tracked separately. |
| **Rerun** | A run that must be repeated (timing fault, course obstruction). Doesn't count and doesn't use up a run. |
| **Counted run** | A run eligible for best time (no penalty, has a time, within max runs). |
| **Max runs per driver** | Limit of runs that can count (0 = unlimited). |
| **Run number / driver run number** | Global order of runs in the event / the driver's own run count (reruns don't increment it). |
| **Queue** | Cars waiting to start, in order. A finish time goes to the lowest-numbered queued run. |
| **On course** | Cars that have started but not finished (from the start-time FIFO). |
| **Session / heat** | A block of the event; drivers usually run in one session and work another. |
| **Run group** | A colored group of drivers that runs together (Red, Blue, …). |
| **Worker station** | Volunteer job (cone counter at station #3, starter, timing…). |
| **TTOD** | Top Time Of the Day (fastest raw time). Also PAX TTOD, ladies/men's TTOD, cone killer (most cones). |
| **Overall / PAX / class ranking** | Ranking by best total time / best PAX time / within class group. |
| **Points** | Per-event class and PAX points from a points table by position, or class "best time %" (winner = 1000). |
| **Drops** | Only a driver's best N events count toward season totals. |
| **FUN class** | Non-competitive class, excluded from PAX ranking and points. |
| **Time Keeper / Car Queuer / Cone Counter / Registrar / Tech Inspector / Worker Check-in** | Event-day roles, each with its own screen and permissions. |
| **Live event** | The one event that timing hardware and the manual timer feed into right now. |
| **Chrono** | Start/split/finish timing mode (vs "normal" mode where the timer sends only finished times). |
| **Stamp** | A timing device's clock reading (6 digits for JaCircuits, 9 for TLink) used to compute elapsed time, with wraparound. |

## 7. Architecture in one page
- **Server:** Express 5 JSON API under `/api/v1`, socket.io 4 for push, SQLite (`node:sqlite`, WAL) for storage. Boot order: config → log → db/migrate → app → http → realtime → hardware.
- **Writes to runs** go through `services/timing.js`: one `BEGIN IMMEDIATE` transaction → load the event's participants and runs → apply a pure operation from `domain/queue/` → rescore the whole event with `domain/scoring/scoreEvent` → save changed rows + audit entry → commit → broadcast minimal socket messages, each stream with its own `seq`.
- **Realtime:** clients join streams (`queue`, `runs`, `results`, `reg`, `chrono`, `manualtimer`, `admin`) for an event; they get `<stream>:init` then incremental messages. Clients send their last `seq` on reconnect and get a fresh snapshot if they missed anything. Event names come only from `server/src/realtime/events.js`.
- **Auth:** scrypt password hashes, `axt_sid` HttpOnly session cookie stored in SQLite, permissions (not role names) checked via `server/src/auth/permissions.js`. Event-day volunteers log in with per-event role PINs that create event-scoped sessions.
- **Hardware:** bytes → `framing` → device `parsers` → `timer` state machine (all pure) → `manager` (I/O) → timing service. Replay files (`.axtcap`) feed the same path for tests and demos.
- **Web:** Vue 3 SPA (plain JS `<script setup>`), Vue Router (lazy routes), Pinia stores, plain CSS with tokens, three layouts (Public, Operator, Admin). Public screens must stay small and work on weak Wi-Fi. UI rules (reuse the shared components, tokens only, UI kit at `/dev/ui`) are in conventions §7.

## 8. Coding style quick reference
- Start every new source file with `// SPDX-License-Identifier: AGPL-3.0-only` (or `<!-- … -->` in `.vue`/HTML, `--` in SQL).
- ES modules, `async`/`await`, named exports only (except Vue SFCs), `node:` prefix for built-ins.
- JSDoc types on every export. Strict type checking in `server/src/domain`.
- Biome formatting: 2 spaces, single quotes, semicolons, width 100. Run `npm run format`; don't hand-format.
- Names: `camelCase` in JS, `snake_case` in SQL, `kebab-case` file names for scripts, `PascalCase.vue` for components. Repos map between camel and snake case.
- Errors from the API: `{ error: { code, message, fields? } }` with codes `validation`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `internal`.
- Prefer small, boring code over clever code. Volunteers will maintain this.
- Comments explain *why* (especially rules carried over from rm, with a reference to `rm-findings.md`), not *what*.

## 9. Testing rules
- Tests live in `server/test/` mirroring `server/src/`, named `*.test.js`, using `node:test` and `node:assert/strict`.
- Use builders from `server/test/builders.js` (`aClub()`, `anEvent()`, `aParticipant()`, `aRun()`) instead of large inline objects.
- Database tests use the temp-db helper (`server/test/helpers/db.js`); never touch a developer's real data directory.
- Inject time (`clock`); never `setTimeout`-sleep in tests.
- **Golden tests** (`server/test/fixtures/golden/`) compare the scoring engine with known results. Never "fix" a failing golden test by editing expected values unless the change is intended and documented in `KNOWN_DIFFERENCES.md` and the PR.
- **Hardware tests** use recorded `.axtcap` captures; feed them in random chunk sizes to prove framing is robust.
- A bug fix starts with a failing test that reproduces the bug.
- Don't weaken, skip or delete existing tests to make a change pass.

## 10. Security and privacy
**How much security:** for the RM server on a club's own Wi-Fi, enough to stop snoopy people and cheaters, not public-app or finance grade (Chris, 2026-12-07). It serves a community that knows each other; what matters is that results stay accurate, only the right volunteers can change them, and members' contact details stay private. The internet-facing live results service (Phase 10) is not covered by this and needs its own threat model. See [SECURITY.md](SECURITY.md) for the full picture. Keep the rules below, which are cheap, but don't add friction for volunteers (extra logins, short timeouts, 2FA, password rules) for threats beyond that. Ask before adding security that costs volunteers time.

- Every route that changes data checks permission; public GET routes must not return contact details or PIN hashes.
- Validate and size-limit every upload. Never trust file names from clients; store uploads under generated names in the data dir. Uploads send the raw file with an `X-AXTime-Upload: 1` header (the CSRF guard in `api/validate.js` allows that instead of JSON); check the type from the file's bytes.
- Passwords and PINs: `crypto.scrypt` via `server/src/auth/password.js` only. Never log them, never return them.
- Parameterized SQL only (prepared statements with `?` placeholders). No string-built SQL with user input.
- Exports and the online sync contain only what's on a public results sheet unless the user explicitly exports members.

## 11. Git and pull requests
- Branch: `feat/<chunk-id>-short-name` (e.g. `feat/P4B.2-timing-service`), `fix/<issue>-…`, `docs/…`.
- Commits: Conventional Commits with the chunk ID, e.g. `feat(timing): add reset-finish operation (P4B.1)`. Sign off with `-s`.
- One chunk per PR when possible; fill in the PR template; link the issue.
- Never force-push to `main`, rewrite shared history, or commit generated files (`dist/`, coverage, databases).
- Mention significant AI assistance in the PR description.

## 12. Working with the old rm code (reference only)
- rm 2.3.7 lives at https://github.com/SeeTrai/rm. Clone it outside this repo if you need to read it.
- The most useful files: `lib/engine.js` (scoring and queue), `lib/hardwareEvents.js` (serial protocols), `lib/sockets.js` (realtime streams), `routes/routes.js` and `routes/api.js` (features), `models/*.js` (data), `lib/importer.js` (CSV/AXware).
- rm has hardcoded credentials in its history; never copy, use or repeat them.
- rm's behaviour is the default expectation **except** where `rm-findings.md` §2 lists a bug or quirk; follow the "new behaviour" column there.

## 13. Keeping this file useful
If you learn something every future agent should know (a gotcha, a command, a convention that emerged), add it here in the right section in the same PR, keeping it short. Don't add task-specific notes; those belong in the phase plan or the PR.
