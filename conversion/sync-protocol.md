# Live sync protocol (RM 3 → live.axti.me), version 1

How RM sends results to the live server and keeps cloud backups there (Phase 10). The live server is a separate repo (AXtime/rm-live), which keeps its own copy of this contract; change both together. Agreed between the RM and live server threads on 2026-12-09.

## Basics
- **Base URL:** `https://live.axti.me` by default, changeable in RM's settings (for a test server).
- **Auth:** every request carries `Authorization: Bearer <club key>`. A key belongs to one club. RM stores it in `sync_clubs` and never returns it from a public route.
- **Errors:** `{ error: { code, message } }`, as in RM's own API. `401` bad or rotated key, `400` validation (the whole batch is refused), `413` too large, `429` too many requests (with `Retry-After` in seconds), `5xx` try again later.
- RM never depends on the server: everything works offline, and changes wait in the outbox until they can go.

## Check a key
`GET /api/v1/hello` → `{ protocol: 1, club: { name, slug, url }, install }`. RM's settings use it to test a key and show which club it belongs to. RM sends its install id in `X-RM-Install` on `hello` and `ingest`; `install` is `{ name }` when that computer is on the club's list (see Linking an install), else `null`.

## Ingest
`POST /api/v1/ingest`, JSON, gzip-compressed (`Content-Encoding: gzip`), at most 5 MB compressed and 50 MB once decompressed (413 if either is exceeded). RM sends each whole event in a request of its own and at most 2,000 single changes in one request, which keeps requests far below that.

```json
{
  "protocol": 1,
  "rmVersion": "3.0.0",
  "epoch": "b7e2…",
  "events": [
    {
      "liveId": "3f1c…",
      "full": false,
      "changes": [
        { "id": 1042, "kind": "run", "rowId": 881, "deleted": false, "data": { "…": "…" } },
        { "id": 1043, "kind": "participant", "rowId": 77, "deleted": true, "data": null }
      ]
    }
  ]
}
```

- **liveId:** a UUID RM makes once, when an event is first published, and keeps (it is in the database, so it survives a backup and restore). The server keys events by (club, liveId).
- **epoch:** a UUID per install, renewed each time RM restores a backup. A restore can take the change ids back to numbers the server has already seen, so ids only compare within one epoch. The server keeps the epoch it last saw per event.
- **id (change id):** increases across the install, within an epoch. The server applies a change only if its id is higher than the last one it applied to that row (kind + rowId), so retries, duplicates and batches that arrive out of order are harmless. A removal leaves its mark too (the row is gone, its mark stays), so an older update that arrives late can't bring the row back.
- **full: true:** the complete event, every row carrying the same change id (the snapshot's). Within the event's epoch, the server applies it only if that id is at least the highest mark it holds for the event; otherwise it is an old snapshot that arrived late and is ignored (`resync` is not needed: newer changes already came). It then applies each row in it, and marks rows that are not in it as removed at the snapshot's id. From a new epoch, a full send is always applied: the server drops the event's rows and marks, keeps the new epoch, and ignores any delta (`full: false`) that still carries an older epoch. A delta for an event whose epoch the server doesn't know yet (no full send from that epoch) is ignored and answered with `resync: true`. RM sends an event whole when it is first published, after it was paused and turned back on, after a restore, after the club key changes, and when the server asks.
- **deleted: true:** the row is gone (`data` is null). `kind: "event"` with `deleted: true` removes the whole event; the server keeps its mark, so an older change that arrives later doesn't bring it back (a full send from a new epoch does).
- **rowId:** RM's row id; `0` for `event` and `stats`.

### What each kind carries
Only what a public results sheet shows. RM never sends the member link, external ids, notes, payment, tech status or any contact detail; the server drops fields it doesn't know. Times are integer milliseconds, PAX indexes integers in ten-thousandths, points integers × 1000.

| kind | data |
|---|---|
| `event` | `name`, `date` (YYYY-MM-DD), `seasonName`, `eventNumber`, `locationName`, `conePenaltyMs`, `maxRunsPerDriver`, `sessions`, `currentSession`, `runGroups: [{ id, name, color, label }]` |
| `participant` | `firstName`, `lastName`, `carNumber`, `carYear`, `carMake`, `carModel`, `carColor`, `className`, `paxClass`, `paxIndexE4`, `isLadies`, `isFun`, `isRookie`, `runGroupId`, and the cached results: `bestMs`, `bestPaxMs`, `totalRuns`, `countedRuns`, `totalCones`, `totalDnfs`, `totalReruns`, `rankOverall`, `diffOverallMs`, `diffPrevOverallMs`, `rankPax`, `diffPaxMs`, `diffPrevPaxMs`, `paxPointsE3`, `rankClass`, `diffClassMs`, `diffPrevClassMs`, `classPointsE3` |
| `run` | `participantId`, `runNumber`, `driverRunNumber`, `session`, `runGroupId`, `status` (`Q` queued, `F` finished), `rawMs`, `cones`, `penalty` (`''`, `dnf`, `off`, `rerun`), `totalMs`, `paxMs`, `splits`, `coneHits: [{ station, cones }]`, `finishedAt`, `rankOverall`, `rankClass`, `rankPax`, `rankOverallChange`, `rankClassChange`, `rankPaxChange`, `timeOffBestMs`, `timeOffPaxMs` |
| `stats` | `ttod`, `pax`, `mens`, `womens`, `fun` as `{ participantId, ms }`, and `coneKiller`, `mostDnfs`, `mostReruns` as `{ participantId, count }` (`participantId` null when nobody qualifies). A new category is a protocol change: tell the live server's side. |

The car queue is the runs with status `Q` in run order, so RM doesn't send the optional `queue` kind. RM has no time zone setting yet, so `event` has no `timeZone`.

### Multi-day events
A club can run one competition over two or more days (RM phase 14). Each day is still its own event with its own `liveId`; RM adds, protocol still 1 (live drops what it doesn't know):
- `event.multiDay`: `null` for an event that isn't a day, else `{ name, dayNumber, pointsFrom, missingDay, days: [{ liveId, date, name }] }`. `days` lists every day in order; `liveId` is `null` for a day that isn't published. `pointsFrom` is `combined` (the whole event is one points event, scored on the last day) or `each_day`; `missingDay` is `unranked` (drivers without a time on every day get no combined place) or `after` (placed after everyone with every day). RM sends a day's `event` row again whenever any of this changes, including another day being published or paused.
- `participant`, on day 2 and later only: the combined results `combinedMs`, `combinedPaxMs`, `combinedDays` (days with a time), `rankCombinedOverall`, `diffCombinedOverallMs`, `diffPrevCombinedOverallMs`, `rankCombinedPax`, `diffCombinedPaxMs`, `diffPrevCombinedPaxMs`, `rankCombinedClass`, `diffCombinedClassMs`, `diffPrevCombinedClassMs`, `combinedFlags` (bit 1: changed class, no combined class place; bit 2: missing a day), plus `dayBestMs` and `dayBestPaxMs` (the best of each day from day 1 to this one, in day order, so `dayNumber` values; `0` for no time or not entered). A place of `0` means none. A correction on an earlier day changes these, so the later days' entries come as ordinary `participant` changes.
- Drivers of an earlier day who didn't come back have no later-day entry: live shows them on the combined board from that day's own rows (their `dayBestMs` would be that day's `bestMs`), without a place under `unranked`. Under `after` RM's places for the others already allow for them.
- Season standings need nothing new: with `pointsFrom: combined` only the last day is in `events`, named after the whole event.

### Reply
`200 { ok: true, events: [{ liveId, url, resync }] }`: `url` is the event's public page (RM shows it), `resync: true` asks RM to send that event whole next time (for example after the server lost it).

## Season standings
RM works the standings out (Phase 7) and sends each season whole; live only stores and shows them. Added 2026-12-10 (live L14).

`POST /api/v1/standings`, the club key, JSON, gzip allowed, the same size limits as ingest:

```json
{
  "protocol": 1,
  "rmVersion": "3.1.0",
  "epoch": "b7e2…",
  "seq": 1765400000000,
  "year": 2027,
  "season": { "name": "2027 Championship", "classMaxEvents": 8, "paxMaxEvents": 8, "eventsToQualify": 4 },
  "events": [{ "liveId": "3f1c…", "date": "2027-04-11", "name": "Season Opener", "eventNumber": 1 }],
  "boards": {
    "class": [{ "name": "Sam Driver", "classKey": "SS", "rank": 1, "priorRank": 2, "totalE3": 190000,
                "totalWithDropsE3": 100000, "eventCount": 2, "qualified": true,
                "points": [90000, null], "dropped": [0] }],
    "pax": [], "ladies": [], "rookie": []
  }
}
```

- **year:** the season. Live keeps one standings per club and year.
- **season.name:** may be empty (RM 3's seasons have no name): live then shows the year.
- **events:** the season's counting events in season order (at most 60). `liveId` is the event's live id when it was published, else `null`; live links the column to the event's page.
- **boards:** `class` (grouped by `classKey`, each group in rank order), `pax`, `ladies` and `rookie` (left out or empty when nobody is on them), at most 5,000 entries each. An entry is what RM's standings show: `name` (as at the driver's latest event), `classKey` (`''` off the class board), `rank` (within the class group on the class board), `priorRank` (after the previous counting event, or `null`), `totalE3`, `totalWithDropsE3`, `eventCount`, `qualified`, `points` (one per event, in `events` order: points × 1000; `0` when the driver entered but scored nothing, as RM's own standings show it; `null` where they didn't enter) and `dropped` (indexes into `events` left out of the total with drops). Never a member id or anything a results sheet doesn't show; live drops fields it doesn't know.
- **epoch and seq:** the install's sync epoch, and a number that grows with each standings send (RM uses the time in ms). Live applies a send unless it holds one from the same epoch with an equal or higher `seq`; a different epoch always wins (a restore, or another of the club's computers).
- Reply `200 { ok: true, applied, url }`: `applied: false` when the send was older than what live holds; `url` is the season's page on the club's address.
- `DELETE /api/v1/standings/<year>`, the club key, `{ protocol: 1, epoch, seq }` → `200 { ok: true, applied }`: the season is gone from live (deleted in RM, or none of its events is published any more). An older send can't bring it back; a newer one can.
- **When RM sends:** a season once at least one of its events is published, whenever its standings change (RM compares a hash of the body with the last one live took), after a restore or a key change, and a removal when it no longer qualifies. `400` means RM built a bad body: it logs it and doesn't retry that body.
- Anyone reads them on the club's address: `GET /api/v1/standings` → `{ seasons: [{ year, name, updatedAt }] }`, newest first; `GET /api/v1/standings/<year>` → `{ year, season, events: [{ date, name, eventNumber, url }], boards, updatedAt }`.

## Cloud backups (P10.6)
Same key; the server only ever shows the key's own club's backups.
- `POST /api/v1/backups`: the raw backup file as the body, headers `X-Backup-Label` (URL-encoded, since header values are ASCII; at most 100 characters once decoded, and RM sends at most 60) and `X-Backup-Format: axtbak`, at most 200 MB. Answers `201 { item }`.
- `GET /api/v1/backups` → `{ items: [{ id, label, format, createdAt, size, sha256 }] }`, where `format` is `axtbak` (RM 3) or `rm2` (an RM 2.3 cloud backup moved from the old site, restored through the Phase 9 importer).
- `GET /api/v1/backups/:id` → the file. `DELETE /api/v1/backups/:id` → `200 { ok: true }` (RM reads the JSON body).

An RM 3 backup holds every club on the install, but a key covers one club, so RM only uploads when the install holds just that club (the demo club aside). RM checks a download against the listed `size` and `sha256` before restoring it.

## Linking an install
How RM gets its club key without anyone copying it (the pairing plan, 2026-12-09). One key per club: every computer the club connects gets the same key, which live keeps sealed with its server secret, so connecting a computer never cuts off another. A club whose key live never kept (made before this) gets a new one on its first connection, and its Admins are emailed that the old one stopped working. Every connection is emailed to all the club's Admins. Making a new key on the club admin page cuts off every computer.

The **install** is `{ id, name }`: `id` a UUID RM makes once and keeps in its data folder, `name` the computer's name (at most 60 characters), shown on the club's list of computers.

### A. RM is online: pairing
1. `POST /api/v1/link/start`, no key: `{ protocol: 1, rmVersion, install, club?: { name, shortName }, contact?: { name, email }, rm2CloudKey? }` → `201 { code, pollSecret, url, interval, expiresIn }`. `club` and `contact` only fill in live's forms, and only once the person presses Connect in RM; live deletes them when the pairing ends. `code` is 8 characters of Crockford base32 shown as `XXXX-XXXX`; `url` is `https://live.axti.me/link/<code>`, which RM opens in the browser. The code lasts 30 minutes (`expiresIn`, seconds). 30 starts an hour per IP. Only RM's server holds `pollSecret`, never the browser.
   - `rm2CloudKey` (optional, at most 64 characters): the RM 2.3 cloud key RM kept from an RM 2.3 import. Live keeps only its hash and first 6 characters. When the pairing is approved it is checked as an Admin entering the old key would be: if it belongs to a club brought from the old site that nobody has claimed, approving for that club claims it (the approver becomes its Admin; the page asks for a time zone) with its old backups and old-site data; otherwise the RM 2.3 backups made with it go to the chosen club, and it becomes that club's RM 2.3 key unless another club holds it. Starts that carry it are limited to 10 an hour per IP.
2. `POST /api/v1/link/poll` with `Authorization: Bearer <pollSecret>`, every `interval` seconds → `{ status }`:
   - `waiting` (with `interval`): nobody has approved it yet.
   - `review` (with `interval`, 600): an Admin approved it for a club that waits for the site admin's approval; the pairing lasts 7 days.
   - `linked`, with `key` and `club: { name, slug, url }`: store the key as for a pasted one. Given once; the next poll answers `expired`.
   - `expired`: the code ran out (or the key was already given). Start again.
   - `cancelled`: turned down on live, or the club was suspended.
   Polling faster than `interval` is answered `429` with `Retry-After` (`slow_down`). `401` for an unknown secret.
3. On live, a signed-in Admin of the club opens the page and approves it for one of their clubs. Only Admins can approve.

### B. RM is offline: a connect code
An Admin makes a connect code on the club admin page (`POST /api/v1/club/link-codes` → `{ code, expiresAt }`; 7 days, one use) and types it into RM. When RM can reach live: `POST /api/v1/link/redeem`, no key: `{ protocol: 1, rmVersion, code, install }` → `{ key, club }`. `404` unknown or used, `410` expired, `403` the club isn't active, `429` after 10 failed tries an hour per IP. Codes forgive case, spaces, dashes and the look-alikes I, L and O.

### Disconnecting
`DELETE /api/v1/link/install` with the club key and `{ installId }` → `{ ok: true }`: takes the computer off the club's list. The key keeps working on the club's other computers; RM forgets it locally.

## The RM side
- Migration `010_live_sync.sql`: `sync_clubs` (key per club), `sync_state` (one row per published event: liveId, on or paused, whole event needed, public URL, last send and error) and `sync_outbox`.
- Triggers note each change to a published event in `sync_outbox`, in the same transaction as the change, so a rollback leaves nothing and every writer is caught (timing, registration, points, imports, cascades). An event that isn't published fires none of them.
- One outbox row per (event, kind, row): a newer change replaces the older row with a new, higher id. The row's data is read when the batch is built, so it is always the latest. A sent row is removed by its id, so a change that came in while a batch was on its way stays for the next.
- `server/src/services/sync.js` builds the batches (per club: one per whole event, then one with the club's waiting changes, read per club so one club whose key is refused can't hold up another) and clears what the server took. The epoch lives in `settings` (`sync.epoch`); `server/src/domain/sync/wire.js` picks the fields above.
- `server/src/services/syncSender.js` sends them: every 2 s while changes wait, waits growing from 2 s to a minute after failures, `Retry-After` honoured. After a refused request it skips the rest of that club's requests for the pass. During a restore it stops and finishes the request under way first. `server/test/helpers/fakeLive.js` is a small stand-in for the live server that follows this contract (epochs and marks included), for tests on both sides.
- `server/src/services/standingsSender.js` sends the season standings (P10.8): every 30 s it builds each published season's body (`server/src/domain/sync/standings.js` picks the fields) from the points service and sends it when the SHA-256 of the key and body differs from the one live last took (kept in `settings` as `sync.standings`, per club and year, with a tag of the key it went with). The body carries the epoch, so a restore sends every season again, and so does a new key. A season that no longer has a published event gets the `DELETE`, but only with the key it was sent with. A `400` or `413` is logged and that body isn't sent again; other failures wait 30 s, doubling up to 5 minutes.
