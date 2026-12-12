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

### What a real backup looks like
Findings from one club's backup (rm 2.3.6, dbVersion 1.0.2, 2014–2015, 681 members, 32 events, 18,067 runs, 6,935 timer times), surveyed in December 2026. The backup stays on the owner's machine; see the golden fixtures README for how its events became test data.

- It was an unzipped folder, not a zip, so the reader should accept both. `events.json` and `runs.json` are one document per line; the other files are arrays. There was no `clubClasses` or `audit` file. Version 2.3.6 with dbVersion 1.0.2 must be accepted, not only 2.3.7.
- **Orphans:** 9 runs point to a participant that no longer exists, 3 participants to a missing member, and 1,042 timer times to deleted events. Skip them with a warning in the report.
- **Stored settings can disagree with stored results.** Two events say 2 s per cone, but every coned run was scored with 1 s; rm didn't rescore after the setting was edited. Rescoring would change those results. The diff report (P9.3) should name this cause when every coned run implies the same other penalty, and the preview should offer to keep the penalty the results were scored with.
- Stored `driverRunNumber` is stale on about 1 run in 50; recompute it. rm's `totalCountedRuns` means runs used up (all but reruns), not runs that counted.
- `seasons[].paxClasses` and class `category` were empty everywhere; `paxClass` was `''` on every class. Classes ending in `L` carry `isLadies`.
- 76 groups of members share the same first and last name (likely duplicates), so the import report should point to member merge (P2.5).
- `times.json` holds finish times in float seconds with epoch-ms timestamps and, for most, the `runId` they became. It's usable to replay the timing service and queue, not to test hardware parsers (no raw bytes).
- `users.json` holds reversibly encrypted passwords, events hold worker-role PINs in plain text, and the club holds a plain-text guest password. None of these are imported, and the docs page should tell clubs to delete old backups once imported.

---

## Chunks

### P9.1 — Reader and validator
`server/src/import/rm/read.js`: open the zip (a small zip reader such as `yauzl`, or `fflate`, pure JS), stream newline-delimited files, validate each document with lenient schemas, collect warnings (unknown fields, missing references, bad dates). Output an in-memory model plus a report.
**Tests:** a synthetic backup built from rm's `dummydata.json`, plus at least one real backup from Chris (kept out of the public repo if it contains personal data; see open question 2).

**Built (P9.1):** the reading is pure, in `server/src/domain/importers/rm/read.js` (`readRmBackup(files)` takes the file texts and returns the model in rm units plus a report of grouped warnings), so the layout's rule that I/O stays out of `domain/` holds; `server/src/services/rmImport.js` loads a zip (fflate, already a dependency since P8.5; only the backup's own `*.json` files are unpacked, at the top or in one folder, with an expansion limit) or an unzipped folder. Choices made:
- Secrets are dropped while reading, so they never reach the model or a report: user passwords, worker-role passwords, the guest password, MSR/AXR credentials.
- An entry whose member was deleted is **kept** without a member link (the plan said skip): its runs and results are part of the event rm showed. Runs, entries and times whose event or driver is missing are skipped.
- Event dates are read as rm's form stored them (`7/11/2015`, `7-11-2015`, `07-11-2015`, month first), or ISO, else from `dateInt`.
- Entries from before database version 1.0.1 take the member id from `driver.id` (rm `lib/dbupgrade.js`), and a full-name-only driver is split at the last space.
- Links are checked within their club and event: an entry linked to another club's member keeps no member link, and a timer time linked to another event's run keeps no run link (warnings `member_other_club`, `time_other_event`). Non-object records in array files are counted as `bad_line`. A damaged `users.json` or `times.json` is left out with a warning; any other damaged file refuses the backup.
- `seasons[].paxClasses` are kept in the model. RM 3 requires a class's PAX class to be a class in the same list, so the mapper (P9.2) adds each group that only rm's `paxClasses` named as a class with index 1.000 and rm's description.
- Tests use synthetic backups from `server/test/helpers/rmBackup.js` (invented names, rm 2.3.6 field shapes) instead of `dummydata.json`, which is not a backup.
- Checked on the 5 real backups on Chris's machine (2.1.0 to 2.3.6, all dbVersion 1.0.2): each reads in under 130 ms. One copy has a truncated `events.json` (edited by hand after the backup); the reader skips the broken line and reports the entries, runs and times left without their event, so the import screen must make that warning prominent.

### P9.2 — Mapper and importer
`map.js` (pure functions per entity, following the table above) and `apply.js` (one transaction per club; idempotent via `legacy_id`).
**Tests:** each mapper; unit conversions; re-import updates rather than duplicates; a failure rolls back the whole club.

**Built (P9.2):** `server/src/domain/importers/rm/map.js` (pure mappers) and `importRmModel` / `rescoreImport` in `server/src/services/rmImport.js`; the only new SQL is `server/src/db/repos/legacy.js` (`legacy_id` lookups, clearing an event's imported runs and times). No migration: `timer_events` has no `legacy_id`, so an event's imported times (source `import`) are deleted and written again on each import. Choices made:
- **Target club:** each rm club goes into a new club (short name made a URL slug, numbered if taken) or into a club chosen by the caller, such as the one the setup wizard made; that club keeps its name and URL. Once imported, a club is always found again by its rm id.
- **Seasons:** a year that has events but no season settings gets a season with default settings and the classes its drivers ran in. A season the club already uses in RM 3 (it has events that weren't imported) keeps its settings; only missing classes are added. rm's `multiheatsumbest`/`sumallruns` time calculations don't exist in RM 3's engine yet, so those seasons score on best time, with a warning. Tie rule `rm`.
- **Classes:** FUN is decided by name (`/fun/i`, as the golden fixtures do); rm's `include: false` means not in points.
- **Users** get no password and must set one (an owner resets it with `axtime reset-password`); unknown roles and usernames already taken in the club are skipped with a warning.
- **Runs:** the import owns an imported event's runs and writes them again each time, unless runs were added in RM 3 since (then that event's runs are left alone, with a warning). Rerun wins over DNF over off course. Cones come from the station hits unless rm's count disagrees, then one hit at station 0 with the count rm scored. Derived fields start at 0 and `rescoreImport` recalculates every event of the seasons touched (`points.recalcSeason`), then standings and member totals.
- **Open question 3:** raw timer times are imported (source `import`, kind `finish`, linked to their run); audit history is not (rm backups have no audit file).
- Speed: a synthetic backup the size of the real one (680 members, 32 events, 17,920 runs) reads in 0.25 s, imports in 0.3 s and rescores in 0.5 s on a 2.1 GHz Xeon.

### P9.3 — Rescore and diff report
After import, rescore every event with Phase 4A and recompute season standings with Phase 7, then compare with the values stored in the backup (participant `bestTime`, `rankClass`, `rankPax`, points, and event leaderboards).
Report per event: drivers whose results changed, the field, old vs new, and the reason when known (rounding fix, tie rule, cone-basic bug). Saved as HTML and CSV in the data dir and shown in the UI.

**Built (P9.3):** `server/src/domain/importers/rm/diff.js` (pure: comparisons, reasons, CSV and HTML) and `buildDiffReport` / `saveDiffReport` in `server/src/services/rmImport.js` (files `imports/rm-import-<time>.html` and `.csv` in the data folder). Choices made:
- Compared per entry: best time, best PAX time, overall/class/PAX place, class and PAX points. Not compared: totals of runs, cones and reruns (rm's stored counters are unreliable, KNOWN_DIFFERENCES.md) and gaps (rm floored them in float seconds).
- Reasons, from KNOWN_DIFFERENCES.md: `pax_rounding`, `sub_ms`, `cone_penalty`, `run_limit`, `no_time` (all runs DNF/off/rerun now), `stale` (rm's stored best isn't any of the driver's runs: changed or deleted without a rescore), `others` (own time unchanged, place or points moved with someone else's), else `unexplained`.
- **Cone penalty:** when every coned run's stored total implies one penalty and it differs from the event setting, the import scores with the implied penalty by default (`conePenalty: 'scored'`), so results stay as rm published them; `'setting'` uses the setting, and those changes show with reason `cone_penalty`. P9.4 offers the choice.
- **Season standings** are compared with the boards rm saved on the season's last event that has them, as of that event. rm saved boards only when it worked them out, so its copy is often older than the results: the report shows a summary per season and the per-driver differences folded away, with `follows_events` when the driver had a changed event result.
- Tests: `goldenRmBackup` (test helper) turns the five anonymized golden events and rm's stored results into a backup; after import and rescore every difference has a known reason, and `rm-real-03`/`-05` match completely.
- Real backup (Chris's 2015 copy, 32 events, 18,058 runs, run on his Mac, counts only): read, import, rescore and compare take under a second. 20 of 32 events match rm exactly; the other 12 differ only by known reasons (no `unexplained` entry). The two 2014 events scored with 1 s cones under a 2 s setting were detected and kept at 1 s. Season standings differ widely from rm's saved boards (2014 throughout; 2015 mostly the last board, saved before its results): rm's boards were stale, as the P7.1 golden work found. A follow-up could pick, per season, the board that matches its events' points instead of the last one.
- **Standings report fixed after Chris's test import of a damaged backup (2026-12-11).** Its `events.json` is cut off: 20 of 32 events were lost, and the report filled 2,541 of its 2,710 rows with standings compared against part of a season. Now the reader warns `missing_events` first (also after the import and at the top of the report), and a season whose board counts a points event the backup lacks is named as not compared (board columns are matched on `actualEventNumber`, the number rm last gave the event by date). The board comes from the last event that counts for points (a 2015 test day was used before). Reasons added: `place_only`, `member_gone`, `old_copy`; `follows_events` now needs changed points on that board, not just a moved place. A board entry whose member was merged away is matched by name and class. On the undamaged copy, most 2014 entries turned out to have the same points as rm: 453 of the 640 that differ do so in place only.
- **Past seasons keep rm's results (Chris, 2026-12-11).** "We don't try to change results on events that happened years ago"; only the current season is rescored. An event whose season is before the current year (the install's clock) gets `events.results_settled` (migration 017) and rm's stored times, places and points (`domain/importers/rm/settled.js`); RM 3 works out only the gaps, the run, cone and DNF counts and the event stats. The timing service refuses every operation on a settled event and a season recalculation skips it, until someone unticks it in Event setup. Standings add up the kept points; rm's saved boards are not imported, since they are often older than the results. Settled events are left out of the event comparison. An event with runs added in RM 3 is never settled over, and one where rm stored no results is scored.
- rm users with an empty role (all 4 in the real backup) are club admins, as rm's login treated them.

### P9.4 — Import UI and CLI
- Admin page: upload → preview (counts per entity, warnings, the clubs found, a choice to import all or some clubs) → apply with progress → diff report.
- `axtime import-rm <backup.zip> [--club <name>] [--dry-run]`.
- After import: a checklist (tell users to set new passwords, review the diff report, re-enter MSR credentials).

**Built (P9.4):** `axtime import-rm <backup> [--club <short name>] [--dry-run] [--cone-penalty scored|setting]` (`server/src/cli/importRm.js`; refuses while the server runs, makes a `before-import` backup first) and the **Import from RM 2** page (`/import-rm`, `web/src/views/RmImportView.vue`) on `POST /api/v1/rm-import/preview` (raw zip upload, kept as `imports/pending-<uuid>.zip`, only the latest), `POST /rm-import/apply` and `GET /rm-import/reports/:name` (download only: the report's inline styles would break the app's CSP). Install owner only (`clubs.create`): it adds clubs and users and reads every member's contact details. Choices made:
- **Clubs:** each club in the backup goes to a new club, an existing club or nowhere ("import all or some clubs"); a club imported before defaults to where it went. The CLI takes `--club` only for one-club backups.
- **No progress bar:** the whole import of the 18,000-run real backup takes under a second, so the page shows "Importing…"; it runs in the request with backups held (`holdRequest`), like a restore.
- **Checklist:** reset passwords, read the report, delete the old backups (they hold readable passwords and PINs). MSR credentials are left out until Phase 11 brings MotorsportReg back.
- Docs: [Moving from RM 2.x](../docs/moving-from-rm2.md).

### P9.5 — Import past events from AXware or CSV (only if needed)
rm could import whole past events (with results) from an AXware export (`/club/:clubname/import`, `importaxwareevent`, `lib/importer.js` `eventFromCsv`). Useful for clubs with history in AXware and not in rm. Build only if a club asks for it: parse the file, create the event, participants and runs, then rescore.

---

## Done when
- [x] A real club's full rm history imports cleanly, and differences are explained (2015 backup, 2026-12-08: 32 events, none unexplained).
- [x] Re-importing is safe (tests import twice and compare).
- [x] Docs page "Moving from RM 2.x".

## Open questions
1. Which clubs (and how many years of data) need importing first?
2. Can test backups with real people's data be used in CI? **Recommendation: no. Keep real backups out of the public repo. CI uses an anonymized backup generated by a script from a real one.**
3. Import audit history and raw times, or only results?
