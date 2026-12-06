# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Added
- `docs/features.md`: user-facing list of every RM feature, organized by event-day role and screen, with what changes in RM 3; `conversion/feature-parity.md`: the same features mapped to RM 3 chunks with status and open gaps.
- Rebuild plan for RM 3 in `/conversion`: master plan, conventions, data model, findings from rm 2.3.7, feature inventory, and detailed plans for Phases 0–11.
- Open-source project files: README, LICENSE (GPL-3.0-only), CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, SUPPORT, GOVERNANCE, AGENTS.md, issue and PR templates.
- Repository scaffold (P0.1): npm workspaces `server` and `web`, Node 26.14.0 for development (`engines` floor 24.11), Biome lint and format, JSDoc type check with `tsc` (strict in `server/src/domain`), `node:test`, and the `dev`, `build`, `start`, `test`, `test:e2e`, `lint`, `format`, `typecheck` and `check` scripts.
- Server skeleton (P0.2): `axtime.config.json` created on first run with `AXTIME_*` env overrides, a size-rotated file logger, Express 5 app with security headers, compression, JSON errors, `GET /api/v1/health`, static serving of the built web app with an SPA fallback, LAN URLs printed at start, and graceful shutdown.
- SQLite layer (P0.3): `node:sqlite` with WAL and the conventions pragmas, a re-entrant transaction helper (savepoints for nested calls), a migration runner that refuses databases from newer versions, migration `001_foundations`, settings and audit repos, a temp-database test helper, and `scripts/bench-sqlite.js`. `/api/v1/health` now reports the database path and schema version.
- Web app skeleton (P0.4): Vite + Vue 3 SPA with Vue Router (lazy routes), Pinia, Public/Operator/Admin layouts, design tokens with light and dark themes and run-group colors, an API client with `ApiError`, a home page showing server health, `@lucide/vue` icons, `scripts/check-offline.js`, and a Playwright smoke test that fails on any request to an outside host.
- Realtime skeleton (P0.5): socket.io 4 attached to the HTTP server (same-origin only, no client served), shared event names in `server/src/realtime/events.js`, `system:hello` and `system:ping`, a single web client with auto-reconnect, `useConnectionStatus()`, and a connected / reconnecting / offline badge in every layout.
- Continuous integration (P0.6): GitHub Actions on Ubuntu, Windows, macOS and Ubuntu arm64 with Node 24 and 26 (check, build, offline check) plus a Playwright job; Dependabot for npm and Actions; `scripts/check-licenses.js` (production dependencies must be GPL-3.0-compatible) and `scripts/check-spdx.js`, both part of `npm run check`.
- Packaging spike (P0.7): ADR 001 (single executable with Node's SEA virtual file system, no bundler) and ADR 002 (`serialport` loads from inside the executable), with `scripts/spike/` and a **Spike SEA** workflow that builds and smoke-tests executables for linux-x64, linux-arm64, win-x64 and darwin-arm64.
