# Live sync protocol (RM 3 → live.axti.me), version 1

How RM sends results to the live server and keeps cloud backups there (Phase 10). The live server is a separate repo (AXtime/rm-live), which keeps its own copy of this contract; change both together. Agreed between the RM and live server threads on 2026-12-09.

## Basics
- **Base URL:** `https://live.axti.me` by default, changeable in RM's settings (for a test server).
- **Auth:** every request carries `Authorization: Bearer <club key>`. A key belongs to one club. RM stores it in `sync_clubs` and never returns it from a public route.
- **Errors:** `{ error: { code, message } }`, as in RM's own API. `401` bad or rotated key, `400` validation (the whole batch is refused), `413` too large, `429` too many requests (with `Retry-After` in seconds), `5xx` try again later.
- RM never depends on the server: everything works offline, and changes wait in the outbox until they can go.

## Check a key
`GET /api/v1/hello` → `{ protocol: 1, club: { name, slug, url } }`. RM's settings use it to test a key and show which club it belongs to.

## Ingest
`POST /api/v1/ingest`, JSON, gzip-compressed (`Content-Encoding: gzip`), at most 5 MB compressed.

```json
{
  "protocol": 1,
  "rmVersion": "3.0.0",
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
- **id (change id):** increases across the install. The server applies a change only if its id is higher than the last one it applied to that row (kind + rowId), so retries, duplicates and batches that arrive out of order are harmless.
- **full: true:** the complete event. The server replaces the event with it (rows not in it are removed) and resets its per-row marks to the snapshot's change id, which every row of a full event carries. RM sends an event whole when it is first published, after it was paused and turned back on, after a restore, after the club key changes, and when the server asks.
- **deleted: true:** the row is gone (`data` is null). `kind: "event"` with `deleted: true` removes the whole event.
- **rowId:** RM's row id; `0` for `event` and `stats`.

### What each kind carries
Only what a public results sheet shows. RM never sends the member link, external ids, notes, payment, tech status or any contact detail; the server drops fields it doesn't know. Times are integer milliseconds, PAX indexes integers in ten-thousandths, points integers × 1000.

| kind | data |
|---|---|
| `event` | `name`, `date` (YYYY-MM-DD), `seasonName`, `eventNumber`, `locationName`, `conePenaltyMs`, `maxRunsPerDriver`, `sessions`, `currentSession`, `runGroups: [{ id, name, color, label }]` |
| `participant` | `firstName`, `lastName`, `carNumber`, `carYear`, `carMake`, `carModel`, `carColor`, `className`, `paxClass`, `paxIndexE4`, `isLadies`, `isFun`, `isRookie`, `runGroupId`, and the cached results: `bestMs`, `bestPaxMs`, `totalRuns`, `countedRuns`, `totalCones`, `totalDnfs`, `totalReruns`, `rankOverall`, `diffOverallMs`, `diffPrevOverallMs`, `rankPax`, `diffPaxMs`, `diffPrevPaxMs`, `paxPointsE3`, `rankClass`, `diffClassMs`, `diffPrevClassMs`, `classPointsE3` |
| `run` | `participantId`, `runNumber`, `driverRunNumber`, `session`, `runGroupId`, `status` (`Q` queued, `F` finished), `rawMs`, `cones`, `penalty` (`''`, `dnf`, `off`, `rerun`), `totalMs`, `paxMs`, `splits`, `coneHits: [{ station, cones }]`, `finishedAt`, `rankOverall`, `rankClass`, `rankPax`, `rankOverallChange`, `rankClassChange`, `rankPaxChange`, `timeOffBestMs`, `timeOffPaxMs` |
| `stats` | RM's event stats object (TTOD, PAX, ladies', men's, FUN, cone killer, most DNFs, most reruns), each naming a `participantId` |

The car queue is the runs with status `Q` in run order, so RM doesn't send the optional `queue` kind. RM has no time zone setting yet, so `event` has no `timeZone`.

### Reply
`200 { ok: true, events: [{ liveId, url, resync }] }`: `url` is the event's public page (RM shows it), `resync: true` asks RM to send that event whole next time (for example after the server lost it).

## Cloud backups (P10.6)
Same key; the server only ever shows the key's own club's backups.
- `POST /api/v1/backups`: the raw backup file as the body, headers `X-Backup-Label` (URL-encoded, since header values are ASCII) and `X-Backup-Format: axtbak`, at most 200 MB. Answers `201 { item }`.
- `GET /api/v1/backups` → `{ items: [{ id, label, format, createdAt, size, sha256 }] }`, where `format` is `axtbak` (RM 3) or `rm2` (an RM 2.3 cloud backup moved from the old site, restored through the Phase 9 importer).
- `GET /api/v1/backups/:id` → the file. `DELETE /api/v1/backups/:id`.

An RM 3 backup holds every club on the install, but a key covers one club, so RM only uploads when the install holds just that club (the demo club aside). RM checks a download against the listed `size` and `sha256` before restoring it.

## The RM side
- Migration `010_live_sync.sql`: `sync_clubs` (key per club), `sync_state` (one row per published event: liveId, on or paused, whole event needed, public URL, last send and error) and `sync_outbox`.
- Triggers note each change to a published event in `sync_outbox`, in the same transaction as the change, so a rollback leaves nothing and every writer is caught (timing, registration, points, imports, cascades). An event that isn't published fires none of them.
- One outbox row per (event, kind, row): a newer change replaces the older row with a new, higher id. The row's data is read when the batch is built, so it is always the latest. A sent row is removed by its id, so a change that came in while a batch was on its way stays for the next.
- `server/src/services/sync.js` builds the batches (one per club) and clears what the server took; `server/src/domain/sync/wire.js` picks the fields above.
- `server/src/services/syncSender.js` sends them: every 2 s while changes wait, waits growing from 2 s to a minute after failures, `Retry-After` honoured. `server/test/helpers/fakeLive.js` is a small stand-in for the live server that follows this contract, for tests on both sides.
