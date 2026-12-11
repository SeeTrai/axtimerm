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

### Decided since (Chris, 2026-12-07)
- **The live server is a separate repo** (open question 1), being rebuilt from the old rm-live code. It accepts uploads from RM 3 and from RM 2.3, so clubs still on the old app keep working.
- **Cloud backup (data only), and restore inside RM.** A club can back its RM data up to the live server, and restore it from there inside RM (for example onto a new laptop or after a dead SD card). Only the data goes up (the same contents as a local backup from Phase 8), never program files. Planned as P10.6; not built before then.
- **No licenses and no downloads** on the live server (rm's cloud had both). In place of licenses, a club registers with **email verification**, plus checks that stop someone taking over an existing club by accident or on purpose and stop duplicate clubs (for example one verified owner per club, a confirmation before a second sign-up with the same name, and the owner approving new admins). The exact checks are designed in P10.2.

---

## Chunks

### P10.1 — Sync outbox in RM
Migration for `sync_outbox` and `sync_state`; writers hooked into the timing, registration and points services; coalescing logic.
**Tests:** the outbox gets exactly the changes; coalescing; transaction rollback leaves no outbox rows.

*As built:* migration `010_live_sync.sql`. **Changed from the plan:** the outbox is filled by SQLite triggers rather than by hooks in each service. Like the data counter of migration 007, a trigger runs in the writer's own transaction and catches every writer (timing, registration, points, imports and foreign key cascades) without each one having to remember; its `WHEN` clause skips events that aren't published, so with sync off nothing is written and the app behaves as before (`node scripts/bench-timing.js 300 3000 --sync` shows no change to a finish). The outbox notes only which row changed; the row's current data is read when the batch is built, which is what coalesces repeated changes. `services/sync.js` (not `server/src/sync/`, to match the layout in conventions §1) publishes and pauses events and builds and acknowledges the batches; `domain/sync/wire.js` picks the fields that may leave the app. The wire format was agreed with the live server's thread: [sync-protocol.md](sync-protocol.md). Each request carries an install **epoch** (renewed by a restore), since a restore can take change ids back to numbers the server has seen; each whole event goes in a request of its own, to stay well under the server's size limit.

### P10.2 — Live server skeleton (new repo)
Repo setup mirroring this one (conventions, CI, AGENTS.md), ingest API with key auth and rate limits, storage schema, public read API, deploy scripts.

### P10.3 — Sender and resync
Background sender with backoff, offline detection, status shown on the event home page ("live sync: up to date / 12 changes waiting / offline"). Full resync button.
**Tests:** sender against a fake server: outage, partial failure, duplicate delivery (ingest must be idempotent by change id).

*As built:* `services/syncSender.js`: a pass every 2 s while there is something to send, gzip'd requests per club (each whole event alone, then the club's waiting changes; a refused request leaves the rest of that club for the next pass; "too large" halves the single changes per request), waits of 2 s doubling to a minute after a failure (longer only when the server's `Retry-After` asks, up to 10 minutes), and a kick that skips the wait (Resync, a new key). Offline is a request that can't reach the server; it stops the pass, since every club would fail the same way, while a refused key for one club doesn't hold up another. A restore pauses the sender (the request under way finishes first), then renews the sync epoch and marks every published event to go whole; the sender starts again whether the restore went through or was rolled back. Each event's status says offline or error from its own last failure, not from the sender's latest. API `GET`/`POST /events/:id/sync` (`results.publish`: publish, pause, resync) and `GET`/`PUT /clubs/:clubId/sync` and `POST /clubs/:clubId/sync/test` (`club.manage`; the key is written, never read back). The server address is the config's `liveUrl` (`AXTIME_LIVE_URL`), default `https://live.axti.me`; the e2e server points it at a closed local port. The event home's **Live results online** card polls the status every 5 s (an admin-only line, so not worth a stream); club settings have the key card. Tests run against `server/test/helpers/fakeLive.js`, which applies changes by change id, epoch and marks as the live server must.

### P10.4 — Public site
Club and event pages, live updates, embeddable widget, season standings. Reuses shared Vue components.

### P10.6 — Cloud backup and restore (data only)
From RM's backup page: send a data backup (Phase 8's backup format) to the live server with the club key, list the club's cloud backups, and restore one inside RM, with the same checks and confirmation as a local restore. Program files are never uploaded or downloaded. Retention and size limits are decided with the hosting (open question 2).
**Tests:** backup and restore against a fake server; an interrupted upload or download leaves the local data untouched; a restore from another club's key is refused.

*As built:* `services/cloudBackup.js` and `api/cloudBackups.js` (owner only, `backups.manage`, like local backups): `GET`/`POST /clubs/:clubId/cloud-backups`, `GET .../:id/file`, `POST .../:id/restore`, `DELETE .../:id`. Sending makes a normal manual backup (kept locally too) and uploads it with an optional label; a restore downloads the file, checks it against the size and SHA-256 the server lists, then runs Phase 8's restore with its checks, so a cut-off or damaged download changes nothing. The live server only shows a key's own club's backups (another club's id is a 404). **Decided here:** a backup holds every club on the install but a key covers one club, so a backup only goes up when the install holds just that club (the demo club aside); building a one-club backup can come later if a shared install needs it. RM 2.3 cloud backups (`format: rm2`) are listed and can be downloaded for Import from RM 2, not restored directly. The restore route is one of the requests a restore doesn't wait for (`RESTORE_ROUTE` in `app.js`).

### P10.7 — Linking an install from club setup (the pairing plan)
Added 2026-12-10 from the plan Chris approved ([Connect RM to live.axti.me from club setup](https://claude.ai/artifact/5fB5uso6xM2iA2VEgPdqks), decisions of 2026-12-09: one key per club shared by every computer, prefill the admin's name and email, Admins only on live, codes 30 minutes and 7 days, no auto-publish, keep paste-a-key under Advanced, RM 2.3 imports send the old cloud key). Protocol: [sync-protocol.md](sync-protocol.md) "Linking an install" (rm-live L12).
- **P10.7a server:** install id file, a link per club (pairing or connect code), background polling, routes, `liveEnabled` config, fake live server learns the calls.
- **P10.7b web:** setup-ready card, club home banner with Don't ask again, the Live results card in club settings (code, QR, countdown, connect code, Advanced paste, Disconnect), event home link.
- **P10.7c RM 2.3 key:** the RM 2.3 import keeps the club's cloud key and sends it with the pairing as `rm2CloudKey`.

*As built (P10.7a, P10.7c):* `server/src/install.js` keeps the install id in `install.id` in the data folder (not in the database, so a restored backup doesn't pose as another computer) and names the computer from its host name (60 characters at most). Migration `012_live_link.sql`: `sync_links`, `sync_clubs.live_name`/`live_url`, `sync_rm2_keys`. `services/liveLink.js` starts a pairing (`POST /clubs/:clubId/sync/link`, `club.manage`; club name and short name, and the admin's name and email when they have one, prefill live's forms), polls at live's interval in the background whether or not the page is open (10 minutes while a new club waits for review; live's answer decides when a pairing ends, since an Admin may approve it for a week's review while RM is offline, and RM gives up by itself only after 8 days; `Retry-After` obeyed up to a day; offline keeps trying; a pairing is tied to the install that started it, so one in a database restored on another computer is dropped; an answer that arrives after a cancel, a restart or a hand-set key is dropped), saves a connect code and uses it at once or as soon as live can be reached (`POST /clubs/:clubId/sync/link/code`), cancels (`DELETE /clubs/:clubId/sync/link`) and disconnects (`POST /clubs/:clubId/sync/disconnect`: tells live, then forgets the key even if live can't be told). A key that arrives goes through `sync.setClubKey` like a pasted one and kicks the sender. `GET /clubs/:clubId/sync` now also returns `enabled`, the live club, this computer's name and the link under way (never the poll secret). The live client sends `X-RM-Install` with the key. `liveEnabled: false` (`AXTIME_LIVE_ENABLED=0`) leaves the sender and the poller stopped and the club's live settings and cloud backups refused (503), so nothing goes out. **Changed from the plan:** the RM 2.3 cloud key is stored in the database like the club key, not sealed with `secret.key` as the MSR password is: the club key it sits beside is stored the same way, and a spare computer restored from a backup should be able to pair with it too.

*As built (P10.7b):* `components/LiveConnectCard.vue` replaces the key card in club settings and ends the setup wizard (`variant="setup"`, with Not now). It shows the pairing code large, a QR code of live's approval link drawn by `uqr` (already used for the phone QR cards), a **Continue on live.axti.me** link, the time left and the state, and checks the server every 3 s only while a link is under way (the server does the waiting). If live can't be reached it offers the connect code; Advanced keeps the paste-a-key form. `components/LiveBanner.vue` on the club home for `club.manage` users: `GET /clubs/:clubId/sync` returns `prompt` (live on, no key, nothing under way, not the demo club, not hidden) and `PUT /clubs/:clubId/sync/prompt` saves Don't ask again (settings key `live.prompt.<clubId>`). The event's live card links to club settings while the club has no key. Words in `web/src/liveSync.js` (`linkStatusText`, `timeLeftText`).

### P10.8 — Season standings on live
Added 2026-12-10 (Chris: "plan and build season standings", RM pushes and live shows them; live's side is rm-live L14). Protocol: [sync-protocol.md](sync-protocol.md) "Season standings". For each club with a key and each season with at least one published event, RM sends the season's class, PAX, ladies and rookie boards whole, as its own standings page shows them (Phase 7), whenever they change; and takes a season off live when none of its events is published any more.
**Tests:** domain test of the body (event order, points per event, drops as indexes, no member id); service tests against the fake live server: nothing before a publish, sent once and again after a finish, again after a restore or a new key, removal once (never with another key), a refused body not retried, offline and server errors retried.

*As built:* `domain/sync/standings.js` (`standingsBody`), `db/repos/syncStandings.js` (published seasons, the events' live ids and numbers), `services/standingsSender.js` (its own 30 s loop beside the results sender, paused around a restore, started only when `liveEnabled`), `liveClient.postStandings`/`deleteStandings`, `sync.epoch()`. What live last took is a hash in `settings` (`sync.standings`), so no migration. The season's name is empty (RM seasons have no name; live shows the year). An entry entered at an event without points there sends `0`, not `null` (null means not entered), as RM's standings page shows it; live's contract agrees. Not yet shown in RM's live status card: a failure is only logged.

### P10.9 — Connect info for apps (iOS app plan, chunk A2)
Groundwork for the AXti.me iPhone and iPad app, which lives in its own repo. RM advertises the Bonjour service `_axtime._tcp` beside `axtime.local` (P8.4), and a public `GET /api/v1/connect` (also sent with `system:hello`, and as `system:status` when it changes) gives RM's version, its capabilities and the live event with its session, run group and live sync status, so the app can tell whether a followed car's notifications come from live.axti.me or from RM's own streams. The contract is in [docs/app-api.md](../docs/app-api.md). Not in the original plan: added when Chris decided on the app (2026-12-10).
**Tests:** DNS-SD answers (PTR, SRV, TXT, A), the public route with and without a live event, the public sync status (word and link only, never the error), the hello payload and the change watcher.

### P10.5 — Hardening and launch
Security review (key handling, rate limits, input validation), load test with several clubs live at once, privacy page, and DNS cutover for `live.axti.me` (Chris's domain).

---

## Done when
- [ ] A real event syncs through an unreliable connection with no lost updates.
- [ ] The local app behaves identically with sync on, off, or offline.

## Open questions
1. Separate repo for the live server (recommended) or a folder in this one? *Answered: a separate repo (Chris, 2026-12-07).*
2. Hosting provider and budget, and who operates it.
3. Should the live server also accept results from other timing software later?
4. Data retention: keep results forever (permanent links), or let clubs delete?
