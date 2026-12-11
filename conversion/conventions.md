# Conventions

These rules apply to every phase. If a phase plan disagrees with this file, the phase plan should say why.

## 1. Repository layout
```
axtimerm/
  package.json            workspaces: server, web (one repo, one version)
  server/
    src/
      index.js            boot sequence
      config.js
      log.js
      db/                 sqlite.js, migrate.js, migrations/NNN_name.sql, repos/*.js
      domain/             pure logic (no I/O, no Date.now(), no randomness)
      services/           orchestration: domain + repos + realtime (e.g. timing.js)
      api/                Express routers, one file per resource
      realtime/           socket.io server, rooms, message handlers
      auth/               password hashing, sessions, permissions
      hardware/           serial, parsers, replay, display output
    test/                 mirrors src/; fixtures/ holds data files
  web/
    index.html
    src/
      main.js, App.vue, router.js
      api/                fetch wrapper + one module per resource
      realtime/           socket client + composables (useEventStream)
      stores/             Pinia stores
      views/<area>/       route-level components
      components/         shared components
      styles/             tokens.css, base.css, utilities.css
    test/e2e/             Playwright
  conversion/             these plans
  scripts/                build, release, fixtures tooling
```

## 2. JavaScript style
- ES modules everywhere (`"type": "module"`). Node built-ins are imported as `node:fs`, `node:path`, and so on.
- `async`/`await` only, with no callbacks in new code. Wrap callback APIs (for example serialport events) at the edge.
- JSDoc on every exported function, with `@param` and `@returns` types. CI runs `tsc --noEmit --checkJs` (a `jsconfig.json` with `strict: true` for `server/src/domain`, looser elsewhere).
- Biome for lint and format (2-space indent, single quotes, semicolons, line width 100). `npm run check` runs Biome, `tsc` and the tests.
- No default exports, except Vue single-file components.
- Every source file starts with an SPDX header: `// SPDX-License-Identifier: AGPL-3.0-only`.
- The project is AGPL-3.0-only (GPL-3.0-only until 2026-12-09): dependencies must have AGPL-3.0-compatible licenses. CI checks this with a license checker in Phase 0 (P0.6).
- Use a well-maintained, AGPL-3.0-compatible library for solved problems (CSV, dates, uploads, parsing formats) instead of writing our own. Write our own only when the library would be heavier than the feature. Example: CSV reading and writing use Papa Parse.
- A new runtime dependency needs a line in the PR saying why, its license, install size, maintenance status, and whether it has native code. Native code beyond `serialport` needs an ADR.

## 3. Time and numbers (important for scoring)
- **All times are stored and computed as integer milliseconds** (`raw_ms`, `total_ms`, `pax_ms`). rm used floating-point seconds and mixed `Math.floor` and `Math.round`, which led to off-by-one-thousandth differences (see [rm-findings.md](rm-findings.md)).
- PAX index is stored as an integer in ten-thousandths (`pax_index_e4`, so 0.857 is 8570, and 1.000 is 10000).
- PAX time: `pax_ms = Math.floor(total_ms * pax_index_e4 / 10000)` (truncate to the millisecond, matching rm's dominant behaviour).
- Cone penalty is stored per event in ms (`cone_penalty_ms`, default 2000 for SCCA rules, but the importer keeps rm's per-event value, which defaulted to 1 s).
- Formatting for display (`45.123`) happens only in the web app and exports, via one shared `formatTime(ms)` helper.
- Timestamps are stored as integer epoch ms (`*_at` columns). Dates without times (event date) are ISO strings `YYYY-MM-DD`.

## 4. Database
- One SQLite file, `data/axtime.db`, opened with `node:sqlite` `DatabaseSync`. Settings on open: `journal_mode=WAL`, `synchronous=FULL` (every commit is on disk before it returns, so a power cut can't lose a finish; NORMAL could lose the last commits), `foreign_keys=ON`, `busy_timeout=5000`. Bulk work that makes thousands of small commits (adding the demo club) runs inside `db.withFastWrites()`, which uses NORMAL until it ends: a flush per commit is cheap on Linux but slow on Windows.
- Only files in `server/src/db/repos/` contain SQL. Repos take plain objects and return plain objects (camelCase in JS, snake_case in SQL; the repo maps them).
- Migrations are numbered SQL files (`001_init.sql`). They run in order on boot inside a transaction, recorded in `schema_migrations`. **Never edit a merged migration.** Add a new one.
- Writes that touch more than one row go through `db.transaction(fn)`.
- Integer primary keys (`id INTEGER PRIMARY KEY`). Rows imported from rm keep their old Mongo id in `legacy_id TEXT` (Phase 9).
- Nested data that is only displayed (for example address lists) goes in a `*_json TEXT` column, validated on the way in. Anything we filter, sort or join on gets real columns.

## 5. HTTP API
Security level for the RM server on the club LAN: enough to stop snoopy people and cheaters, not public-app grade (AGENTS.md §10). This does not carry over to the internet-facing live server in Phase 10. Every write is still validated and permission-checked, but volunteers shouldn't pay for threats beyond that.

- JSON over `/api/v1/...`. Resource-style routes: `GET /api/v1/events/:eventId/participants`, `POST /api/v1/events/:eventId/participants`, `PATCH /api/v1/participants/:id`, `DELETE ...`.
- Every write route validates its body with a shared schema (`server/src/api/schemas/*.js`, using **valibot**, which is small and tree-shakable and runs in the browser too). Invalid input returns 400 with `{ error: { code: 'validation', message, fields } }`.
- Errors use one shape: `{ error: { code, message } }`, with codes `validation`, `unauthorized`, `forbidden`, `not_found`, `conflict` and `internal`.
- Every route declares its permission with `requirePermission('event.timing')` and similar (see Phase 1). There are no unguarded write routes.
- Lists that can grow large (members, runs) support `?limit=&offset=` and return `{ items, total }`.
- File uploads (course maps, CSV imports) use `multipart/form-data`, parsed with Express 5 plus `busboy`, with size limits.

## 6. Realtime (socket.io 4)
- One namespace (`/`). The client joins **streams** for an event, using the stream names from rm so concepts carry over: `queue`, `runs`, `results`, `reg`, `chrono`, `manualtimer`, `admin`.
- Room naming: `event:<id>:<stream>` and `admin`.
- The server sends a full snapshot when a client joins a stream (`<stream>:init`), then incremental messages (`queue:add`, `queue:remove`, `queue:reorder`, `runs:upsert`, `runs:remove`, `results:update`, `reg:upsert`, `chrono:state`, and so on). All names are listed in `server/src/realtime/events.js` and imported by the web app, so the two can't drift.
- Every message the server sends includes a monotonically increasing `seq` per event and stream (one change can update several streams; a client only sees the streams it joined, so a shared counter would look like gaps). On reconnect, the client sends its last `seq`. If it missed anything, the server resends a snapshot. This handles flaky Wi-Fi without lost updates.
- Client-to-server actions (for example `cones:set`) are **not** accepted over the socket for state changes. State changes go through the HTTP API, which checks permissions and validation in one place, then broadcasts. The socket is for push. (rm mixed both, which spread auth checks around.)
- The socket handshake reuses the HTTP session cookie, so public streams (`results`, `runs`, `queue`, `chrono`; the last two since P6.3) need no login, and operator streams check permissions on join.

## 7. Web app
- Vue 3 `<script setup>` single-file components in plain JavaScript. Vue Router with lazy-loaded route chunks, so public screens stay small. Pinia stores per area.
- Layouts: `PublicLayout` (results, displays; no chrome, big type), `OperatorLayout` (event-day consoles; the event bar with a tab per race-day screen, large touch targets), `AdminLayout` (club setup; the club menu as a strip of tabs). None caps the page width: screens use the whole window and set their own columns (see [ui-redesign.md](ui-redesign.md)).
- Plain CSS with design tokens in `styles/tokens.css` (colors, spacing, type scale, run-group colors). Themes: Match device (`prefers-color-scheme`), Light, Dark, **Sunlight** (black on white, AAA contrast, heavier lines, 112.5% type, for screens in direct sun) and High contrast dark, chosen per device from the header's theme menu and stored in `localStorage`. Themes only change token values, so components never check the theme: use `var(--border-width)` for borders and the `--color-*` tokens, and `server/test/web/theme-contrast.test.js` keeps every theme readable.
- Icons: `@lucide/vue` (the successor to the deprecated `lucide-vue-next`; tree-shaken SVG components, bundled locally).
- Every network call goes through `web/src/api/client.js`, which handles JSON, errors, and redirect-to-login on 401.
- Accessibility basics: real buttons and labels, focus states, color is never the only signal (run groups show the name as well as the color).
- **Offline rule:** no `http(s)://` URLs to outside hosts in the built app. CI greps `web/dist` for external URLs and fails if any are found.

### UI rules (consistency)
No CSS or component framework: shared Vue components plus design tokens. To keep screens consistent:
- **Reuse before you build.** Open `/dev/ui` (the UI kit page) first. Use `FormField`/`SelectField` for inputs, `SearchField` for search boxes, `AppDialog` for dialogs (always centered on the screen), `useConfirmStore().ask()` before destructive actions, `useToastsStore()` for "saved"/"failed" feedback, `PageHeader` at the top of every page, `EmptyState` for empty lists and missing records, and the `.btn`, `.btn-primary`, `.btn-danger`, `.btn-link`, `.icon-btn`, `.card`, `.alert`, `.form` utilities.
- **Form controls are styled once**, in `styles/base.css`: every `input`, `select` and `textarea` gets the same height, padding, border, corner, invalid border (`aria-invalid="true"`) and focus ring, in every theme. Don't restyle them in a view; set only layout (width, flex) there. Put a checkbox or radio and its text in `<label class="check">` (add `check-top` when the text wraps). `web/test/e2e/form-controls.spec.js` compares the controls on the UI kit page.
- **Tokens only.** Colors, spacing (margin, padding, gap), font sizes, radii and shadows come from `styles/tokens.css`. `npm run check:tokens` (part of `check`) fails on raw colors, pixel sizes over 4px and numeric spacing or font sizes in `.css` files and `<style>` blocks. Need a new value? Add a token. A real exception gets `/* tokens-ok: reason */` on that line.
- **A new shared component** goes in `web/src/components/`, gets a section on the UI kit page, and is used by at least two screens (otherwise keep it local to its view).
- **Navigation** comes from `web/src/navigation.js`; don't hand-build nav links in views.
- Destructive buttons use `.btn-danger` and always ask first. Primary action on the right in dialogs and forms. Icons from `@lucide/vue` sit beside text, never instead of it (except `.icon-btn`, which needs an `aria-label`).

## 8. Testing
| Layer | Tool | Where | Expectation |
|---|---|---|---|
| Domain (scoring, parsers, points) | `node:test` | `server/test/domain/**` | Close to 100% branch coverage. Golden fixtures for scoring. |
| Repos and services | `node:test` with a temporary SQLite file per test | `server/test/db/**`, `server/test/services/**` | Every repo method, plus transactions and constraints. |
| API | `node:test` + `fetch` against a server started on a random port | `server/test/api/**` | Happy path, validation errors, and permission denial for each route. |
| Realtime | `node:test` + `socket.io-client` | `server/test/realtime/**` | Join snapshot, broadcast after an API write, reconnect with `seq`. |
| Hardware | `node:test` + recorded byte streams | `server/test/hardware/**` | Each parser against real captures, plus replay into the timing service. |
| UI | Playwright (Chromium) | `web/test/e2e/**` | A smoke path per phase (for example: register, queue, time, see results). |

- Coverage: `node --test --experimental-test-coverage` (`npm run test:coverage`), reported in CI and on each PR by Codecov with the Playwright run's browser coverage of the web app (informational to start; see `codecov.yml`). Domain code must stay above 90% lines.
- Test data builders live in `server/test/builders.js` (`aClub()`, `anEvent()`, `aParticipant()`, `aRun()`), so tests stay short.
- Time is injected (a `clock` parameter) in services and domain code, so tests never sleep.

## 9. Definition of done (every chunk)
- [ ] Tests for the new behaviour, all passing in CI on Linux, Windows, macOS and linux-arm64.
- [ ] `npm run check` is clean (Biome, `tsc`, tests).
- [ ] Works with the network cable unplugged (no outside requests).
- [ ] New API routes have permission checks and validation, with tests for both.
- [ ] Migrations are new files, never edits to merged ones.
- [ ] `feature-inventory.md` is updated for any rm feature ported or dropped.
- [ ] The PR description has a short "how to try it" section.
- [ ] For phases with UI: checked on a phone-sized viewport.

## 10. Branches, commits and releases
- `main` is always releasable. Work on `feat/<chunk-id>-short-name` branches, for example `feat/P4B.2-queue-api`.
- One chunk per PR where possible. Squash-merge, with the chunk ID in the title.
- Version tags: `3.0.0-alpha.N` while Phases 0 to 5 are in progress, `3.0.0-beta.N` from Phase 6, then `3.0.0` after Phase 8.
- `CHANGELOG.md` uses Keep a Changelog sections.

## 11. Architecture decision records
Significant choices go in `conversion/adr/NNN-title.md` (context, decision, consequences). The first ADRs come from the Phase 0 spikes.
