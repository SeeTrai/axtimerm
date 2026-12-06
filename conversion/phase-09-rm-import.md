# Phase 9 — Import from RM 2.3.7

**Goal:** clubs moving from the old app bring their history (members, seasons, classes, events, runs) with them.

**Outcome you can demo:** in the new app, upload an RM 2.3.7 backup zip → see a preview of what will be imported → apply → past events show the same results as they did in rm, and a report lists anything that changed and why.

**Depends on:** Phase 8 (backup infrastructure), Phases 4A and 7 (rescoring). **rm reference:** `lib/backupRestore.js` (backup writer, lines ~30–100: `settings.json`, `versions.json`, `users.json`, `clubs.json`, `events.json` (newline-delimited), `members.json`, `participants.json`, `runs.json` (newline-delimited), `seasons.json`, and others such as `clubClasses`, `ttods`, `audit` if present), all `models/*.js` (field meanings), `lib/dbupgrade.js` (older db versions and their differences).

---

## Design

### Source format
The rm backup zip holds Mongoose documents serialized as JSON. `events.json` and `runs.json` are one JSON document per line; the others are arrays. `versions.json` gives `{ version, dbVersion }`. Supported: dbVersion `1.0.2` (rm 2.3.7). Older versions are accepted if they parse, with warnings.

### Mapping (summary)
| rm | New | Notes |
|---|---|---|
| `clubs` | `clubs` | `name` → `short_name` slug; MSR/AXR/cloud fields dropped (MSR re-entered in Phase 11) |
| `users` | `users` | Password **not** imported (it was reversibly encrypted; see rm-findings). `password_hash = NULL`, `must_change_password = 1`. Event-scoped users (`eventId`) are skipped; Phase 3 PINs replace them. |
| `seasons` (+ embedded `classes`, `paxClasses`, `classPoints`, `paxPoints`) | `seasons`, `season_classes`, `season_points_table` | `index` → `pax_index_e4` (round to 4 dp); `timeCalcMethod` → `best` |
| `members` (+ `cars`, `emails`, `phones`, `addresses`) | `members`, `member_cars`, `contact_json` | |
| `events` (+ `runGroups`, `classRunGroups`, `stations`) | `events`, `event_run_groups`, `event_class_run_groups` | `date` (MM/DD/YYYY) → `YYYY-MM-DD`; `conePenalty` (s) → ms; `workerRoles` passwords dropped; leaderboard fields dropped (recomputed) |
| `participants` | `participants` | `driver.*`, `axClass.*` flattened; cached result fields recomputed, not imported |
| `runs` | `runs`, `run_cone_hits` | `rawTime` (s, float) → `raw_ms` (round to nearest ms); `isDnf/isOff/getsRerun` → `penalty`; derived fields recomputed |
| `times` | `timer_events` | optional (raw history) |
| `ttods`, `audit` | — | recomputed / not imported (audit optional as JSON) |

All rows keep their Mongo `_id` in `legacy_id`, so re-running an import updates instead of duplicating.

---

## Chunks

### P9.1 — Reader and validator
`server/src/import/rm/read.js`: open the zip (a small zip reader such as `yauzl`, or `fflate`, pure JS), stream newline-delimited files, validate each document with lenient schemas, collect warnings (unknown fields, missing references, bad dates). Output an in-memory model plus a report.
**Tests:** a synthetic backup built from rm's `dummydata.json`, plus at least one real backup from Chris (kept out of the public repo if it contains personal data; see open question 2).

### P9.2 — Mapper and importer
`map.js` (pure functions per entity, following the table above) and `apply.js` (one transaction per club; idempotent via `legacy_id`).
**Tests:** each mapper; unit conversions; re-import updates rather than duplicates; a failure rolls back the whole club.

### P9.3 — Rescore and diff report
After import, rescore every event with Phase 4A and recompute season standings with Phase 7, then compare with the values stored in the backup (participant `bestTime`, `rankClass`, `rankPax`, points, and event leaderboards).
Report per event: drivers whose results changed, the field, old vs new, and the reason when known (rounding fix, tie rule, cone-basic bug). Saved as HTML and CSV in the data dir and shown in the UI.

### P9.4 — Import UI and CLI
- Admin page: upload → preview (counts per entity, warnings, the clubs found, a choice to import all or some clubs) → apply with progress → diff report.
- `axtime import-rm <backup.zip> [--club <name>] [--dry-run]`.
- After import: a checklist (tell users to set new passwords, review the diff report, re-enter MSR credentials).

### P9.5 — Import past events from AXware or CSV (only if needed)
rm could import whole past events (with results) from an AXware export (`/club/:clubname/import`, `importaxwareevent`, `lib/importer.js` `eventFromCsv`). Useful for clubs with history in AXware and not in rm. Build only if a club asks for it: parse the file, create the event, participants and runs, then rescore.

---

## Done when
- [ ] A real club's full rm history imports cleanly, and differences are explained.
- [ ] Re-importing is safe.
- [ ] Docs page "Moving from RM 2.x".

## Open questions
1. Which clubs (and how many years of data) need importing first?
2. Can test backups with real people's data be used in CI? **Recommendation: no. Keep real backups out of the public repo. CI uses an anonymized backup generated by a script from a real one.**
3. Import audit history and raw times, or only results?
