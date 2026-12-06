# Phase 10 — New live.axti.me (online results)

**Goal:** when the event laptop or Pi has internet (even intermittently), results also appear on a public website, so people not at the event can follow along and clubs get a permanent results link. The local app never depends on it.

**Outcome you can demo:** during an event with a phone hotspot that drops in and out, results appear on `https://live.axti.me/<club>/<event>` within seconds of each run when connected, and catch up automatically after an outage.

**Depends on:** 3.0.0 (Phase 8). **rm reference:** `lib/olr.js` (the old client: event set, `newrun`, `delrun`, `initq`, `delq`, `reg` updates, gzip uploads, metrics), routes `/api/event/:eid/rmlive/sync`, `/api/club/:clubname/getliveevent`, `/api/:clubname/liveevent/login/:role`, `/api/event/:eid/reports/uploadtocloud`, `event_postresults` view, `models/event.js` (`uploadResults`, `rmLiveUrl`), `models/club.js` (`cloudKey`).

---

## Design

### Two parts
1. **Sync client** inside RM (`server/src/sync/`): an outbox table plus a background sender.
2. **Live server**: a separate small service.

### Where the live server lives
Open question 1. **Recommendation:** a separate repo (`SeeTrai/axtime-live`), because it's deployed and secured differently, but built on the same stack (Node, Express 5, Vue 3, SQLite or Postgres) and sharing the domain package for formatting and the results components. To share code without publishing packages, this repo can expose `server/src/domain` and `web/src/components/results` as an npm workspace package (`@axtime/shared`) that the live server installs from git.

### Sync protocol
- Each club registers on the live server and gets a **club key** (a long random secret), entered in RM's club settings.
- RM writes every result-affecting change into a local `sync_outbox` table in the same transaction as the change (event metadata, participants, runs, stats), coalescing repeated changes to the same row.
- A sender posts batches to `POST https://live.axti.me/api/v1/ingest` with the club key (HTTPS, gzip), retrying with backoff. On success it marks rows sent. Outbox survives restarts.
- A "full resync" for an event sends a complete snapshot (used on first publish or after the server asks for it).
- The live server is read-only to the public, stores the latest state per event, and pushes updates to browsers with socket.io or SSE.
- Nothing personal beyond what's on a public results sheet is sent (name, car, class, number, times). Member contact details never leave the local app.

### Live server features (first version)
- Club page listing events, event results page (reusing Phase 6 components), season standings snapshot, and embeddable results widget (iframe) for club websites.
- Admin: register a club, rotate its key, hide or delete an event.
- Hosting: one small VM or container. Backups of its database daily. Chris decides the hosting provider (open question 2).

---

## Chunks

### P10.1 — Sync outbox in RM
Migration for `sync_outbox` and `sync_state`; writers hooked into the timing, registration and points services; coalescing logic.
**Tests:** the outbox gets exactly the changes; coalescing; transaction rollback leaves no outbox rows.

### P10.2 — Live server skeleton (new repo)
Repo setup mirroring this one (conventions, CI, AGENTS.md), ingest API with key auth and rate limits, storage schema, public read API, deploy scripts.

### P10.3 — Sender and resync
Background sender with backoff, offline detection, status shown on the event home page ("live sync: up to date / 12 changes waiting / offline"). Full resync button.
**Tests:** sender against a fake server: outage, partial failure, duplicate delivery (ingest must be idempotent by change id).

### P10.4 — Public site
Club and event pages, live updates, embeddable widget, season standings. Reuses shared Vue components.

### P10.5 — Hardening and launch
Security review (key handling, rate limits, input validation), load test with several clubs live at once, privacy page, and DNS cutover for `live.axti.me` (Chris's domain).

---

## Done when
- [ ] A real event syncs through an unreliable connection with no lost updates.
- [ ] The local app behaves identically with sync on, off, or offline.

## Open questions
1. Separate repo for the live server (recommended) or a folder in this one?
2. Hosting provider and budget, and who operates it.
3. Should the live server also accept results from other timing software later?
4. Data retention: keep results forever (permanent links), or let clubs delete?
