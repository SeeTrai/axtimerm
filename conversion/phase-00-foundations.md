# Phase 0 — Foundations and de-risking

**Goal:** an empty but real app. The server boots, the database migrates, the Vue app loads, a socket connects, CI is green on every OS, and we know whether the single-executable plan and `serialport` work on a Pi.

**Outcome you can demo:** `npm run dev` opens a page that shows server version, database status and a live socket "connected" badge. `npm test` passes on Windows, macOS, Linux and a Pi.

**Depends on:** nothing. **Unblocks:** everything.

---

## Chunks

### P0.1 — Repository scaffold and tooling
**Tasks**
- Root `package.json` with npm workspaces `server` and `web`, `"type": "module"`, and `engines.node` set to the chosen LTS floor (see open question 1).
- `.nvmrc` / `.node-version` with the exact dev version.
- Biome (`biome.json`): format and lint rules from [conventions.md](conventions.md) §2.
- `jsconfig.json` files for `tsc --noEmit --checkJs` (strict for `server/src/domain`).
- Scripts at the root:
  - `dev`: runs server (with `node --watch`) and Vite dev server together (`npm-run-all2` or a 20-line `scripts/dev.js`).
  - `build`: builds the web app into `web/dist`.
  - `start`: runs the server serving `web/dist`.
  - `test`, `test:e2e`, `lint`, `typecheck`, `check` (all three).
- Open-source project files already exist (README, LICENSE, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, GOVERNANCE, AGENTS.md, `.editorconfig`, `.gitignore`, issue and PR templates). Update them as the real commands and folders appear, especially the command table in `AGENTS.md` §4.

**Acceptance:** fresh clone → `npm ci && npm run check` passes with placeholder tests.

### P0.2 — Server skeleton
**Tasks**
- `server/src/config.js`: load `axtime.config.json` from the data directory (created with defaults on first run), then overlay env vars (`AXTIME_PORT`, `AXTIME_HOST`, `AXTIME_DATA_DIR`, `AXTIME_LOG_LEVEL`). Validate with valibot and fail fast with a readable message.
  - Defaults: port `5181` (rm used 80/3000; changed from 3000 to stay clear of common dev-server ports), host `0.0.0.0` (LAN access), data dir `./data` in dev, the OS app-data folder when packaged (decided in Phase 8).
- `server/src/log.js`: tiny leveled logger (`debug`/`info`/`warn`/`error`) writing to stdout and a size-rotated file in the data dir. No dependency.
- `server/src/index.js` boot order: config → logger → db (P0.3) → Express app → HTTP server → socket.io (P0.5) → listen → print the LAN URLs (all non-internal IPv4 addresses) so operators know what to type on phones.
- Express 5 app (`server/src/app.js`): `express.json({ limit: '1mb' })`, compression (`compression` package), security headers (a small handwritten middleware: `X-Content-Type-Options`, `Referrer-Policy`, a CSP allowing only `'self'`), request logging at debug level, a 404 JSON handler for `/api`, an error handler producing the shape in conventions §5.
- `GET /api/v1/health` → `{ status: 'ok', version, node, uptimeSec, db: { path, schemaVersion } }`.
- Static serving of `web/dist` with long cache headers for hashed assets, plus SPA history fallback to `index.html` for non-`/api` GETs.
- Graceful shutdown on SIGINT/SIGTERM: stop accepting connections, close sockets, close the db.

**Tests:** config defaults and env overrides; health route; unknown `/api` route returns 404 JSON; error handler shape.

### P0.3 — SQLite layer and migrations
**Tasks**
- `server/src/db/sqlite.js`: open `DatabaseSync` at `<dataDir>/axtime.db`, apply pragmas (conventions §4), export `db`, `transaction(fn)` (BEGIN IMMEDIATE / COMMIT / ROLLBACK, re-entrant via a depth counter), and a `prepare` cache.
- `server/src/db/migrate.js`: read `migrations/*.sql` in order, run unapplied ones each in a transaction, record in `schema_migrations`. Refuse to start if the db has a newer version than the code knows (protects against running an old build on a new db).
- Migration `001_foundations.sql` (see [data-model.md](data-model.md)).
- `server/src/db/repos/settings.js` (get/set JSON values) and `repos/audit.js` (`record({ actor, clubId, eventId, action, detail })`, `listForEvent`).
- Test helper `server/test/helpers/db.js`: creates a temp-dir database, migrates it, and deletes it after the test.
- *As built:* `openDatabase(file)` returns a handle (`prepare`, `exec`, `transaction`, `clock`, `close`) instead of a module-level `db`, so tests and tools can open their own. Nested transactions use savepoints. Repos are factories (`settingsRepo(db)`, `auditRepo(db)`) and take timestamps from `db.clock`. `scripts/bench-sqlite.js` runs the speed check below on any machine.
- Spike note: measure `node:sqlite` insert and query speed on the Pi (10k rows insert in a transaction, 1k-row select) and record numbers in the ADR from P0.7.

**Tests:** migrations apply once and are idempotent; a failing migration rolls back and stops boot; transaction helper commits and rolls back, including nested calls; settings and audit repos.

### P0.4 — Web app skeleton
**Tasks**
- Vite + `@vitejs/plugin-vue`. Dev server proxies `/api` and `/socket.io` to the Node server.
- `web/src/main.js`, `App.vue`, `router.js` (lazy routes), Pinia installed.
- Layout components `PublicLayout`, `OperatorLayout`, `AdminLayout` (empty shells with slots).
- `styles/tokens.css` (colors, spacing, typography, the seven run-group colors), `base.css` (modern reset, system font stack, so no web fonts are needed), `utilities.css`.
- `api/client.js`: `get/post/patch/del` wrappers, JSON errors become thrown `ApiError` with `code`.
- Home page showing health info from `/api/v1/health`.
- `lucide-vue-next` for icons. *As built: `@lucide/vue`, because `lucide-vue-next` is deprecated in its favour. Layouts live in `web/src/layouts/`. The Playwright smoke test runs at desktop and phone (Pixel 7) sizes.*
- Build check script `scripts/check-offline.js`: fail if `web/dist` contains `http://` or `https://` URLs other than an allowlist (for example the SVG XML namespace).

**Acceptance:** `npm run build && npm start` serves the app with no requests to outside hosts (verified in Playwright by failing on any non-localhost request).

### P0.5 — Realtime skeleton
**Tasks**
- `server/src/realtime/index.js`: attach socket.io 4 to the HTTP server, `serveClient: false` (the web app bundles `socket.io-client`), CORS off (same origin).
- `server/src/realtime/events.js`: the shared list of event names (start with `system:hello`, `system:ping`).
- `web/src/realtime/socket.js`: a single client instance with auto-reconnect, plus a `useConnectionStatus()` composable. A status badge in the layouts (connected / reconnecting / offline).
- The `seq`-based resync design (conventions §6) is documented here but implemented in P4B, when there's state to resync.

*As built:* socket.io also refuses connections whose `Origin` header doesn't match `Host`, because browsers don't apply CORS to WebSockets. The badge lives in the shared `AppHeader`, so every layout shows it.

**Tests:** a socket client connects to a test server and receives `system:hello` with the server version.

### P0.6 — Continuous integration
**Tasks**
- `.github/workflows/ci.yml`: matrix `ubuntu-latest`, `windows-latest`, `macos-latest`, `ubuntu-24.04-arm` × the Node LTS floor and current LTS. Steps: checkout, setup-node with npm cache, `npm ci`, `npm run check`, `npm run build`, `node scripts/check-offline.js`.
- A separate job for Playwright (Ubuntu only) using the pre-built app.
- Branch protection on `main` requiring CI (Chris sets this in GitHub settings).
- Dependabot (or Renovate) for npm and GitHub Actions, weekly, grouped.
- License check: fail CI if any production dependency has a license that isn't GPL-3.0-compatible (a small script reading `node_modules/*/package.json`, or `license-checker-rseidelsohn`), and check that source files carry the SPDX header.

*As built:* the license check walks `dependencies` from the `server` and `web` workspaces itself (`npm query .prod` also counted workspace dev dependencies), so it needs no extra package. Both the license and SPDX checks run inside `npm run check`, so contributors see the same failures locally.

**Acceptance:** a PR shows green checks on all four platforms.

### P0.7 — Spike: single executable, serialport, Pi performance
Timeboxed to about 3 days. The output is an ADR, not production code.

*Result:* [ADR 001](adr/001-packaging.md) and [ADR 002](adr/002-serialport-in-sea.md). Node 26.14's `--build-sea` with a virtual file system runs the unchanged server on linux-x64, linux-arm64, win-x64 and darwin-arm64 (GitHub runners), `node:sqlite` works, and `serialport` loads from inside the executable. Still open: numbers from a real Pi 5 and reading bytes from a real timer, both with the spike executables from the **Spike SEA** workflow. Tracked in the master plan's [to do on real hardware](00-master-plan.md#8-to-do-on-real-hardware).

**Questions to answer**
1. Can we build a Node SEA that bundles the server (bundled to one file with esbuild) plus `web/dist` as SEA assets, on linux-arm64 and win-x64? Does it start and serve the app?
2. Can the SEA load the `@serialport/bindings-cpp` prebuilt `.node` file? Options to try, in order:
   - SEA asset extracted to a temp/app-data dir at first run, then `process.dlopen`.
   - The `.node` file shipped next to the executable in a zip.
   - Fallback: ship "Node runtime + app folder" archives instead of a SEA (still no install, just unzip and run).
3. Does `node:sqlite` work inside the SEA? (It should, as it's built into Node.)
4. Pi 5 numbers: cold start time, idle RSS, RSS with 30 socket clients connected (use a quick load script), and the SQLite speeds from P0.3.
5. Executable size per platform.

**Deliverable:** `conversion/adr/001-packaging.md` with results and the decision, and `conversion/adr/002-serialport-in-sea.md`. If the SEA route fails for serialport, Phase 8 switches to the fallback and the plan is updated.

### P0.8 — Security housekeeping for the old repo (Chris)
Not code in this repo, but should happen now:
- Rotate or disable the hosted MongoDB accounts whose connection strings are committed in `rm/server.js` (they're in git history, so deleting the file doesn't help).
- Add a note to `rm`'s README that it's retired and points here.
- Optionally archive the `rm` repo on GitHub (read-only).

---

## Done when
- [ ] All chunks merged and CI green on four platforms.
- [ ] ADRs 001 and 002 written, and the master plan updated if the packaging approach changed.
- [ ] `npm run dev` demo works on Chris's machine and on a Pi.

## Open questions
1. Node floor: 24 LTS (wider OS support, `node:sqlite` stable enough) or 26 LTS (newer `node:sqlite`)? **Recommendation: develop on 26, keep CI passing on 24 until Phase 8, then decide.** *P0.1 applied this: `.node-version` is 26.14.0 and `engines.node` is `>=24.11.0`.*
2. Default port: 80 lets phones use `http://<ip>` with no port, but needs admin rights on macOS/Linux. **Decision: 5181 by default (was 3000), with an option for 80 and the service installer in Phase 8 handling the privileges.**
