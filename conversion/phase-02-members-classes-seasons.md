# Phase 2 — Members, classes and PAX, seasons

**Goal:** everything a club sets up before its first event: the season, its classes and PAX indexes, its points tables, and its member list.

**Outcome you can demo:** create the 2027 season → load a class/PAX list from a file → set points tables → import 200 members from CSV → search, edit and merge duplicates.

**Depends on:** Phase 1. **rm reference:** `models/member.js`, `models/season.js`, `models/clubClass.js`; `routes/routes.js` members (`/club/:clubname/members`, `/member/:mid`, `/newmember`, `/memberimport` ~line 2573, `/membermerge/:mid`), seasons (`/newseason`, `/season/:year`, `/manageseasons`, `/copyseason`), AXware class import (~line 2214); `routes/api.js` (`/api/:clubname/members`, `/members/export`, `/members/numexists`, `/api/membermerge` line 460, `/api/season/*`, `/api/initclasses` line 3106); `lib/importer.js` (`parseCSVLine`, `parseCsvData`); views `members`, `member*`, `memberimport`, `club_newseason`, `club_season*`, `club_manageseasons`, `classimport_axware`, `classimport_complete`.

---

## Design notes
- **Classes belong to a season** (as in rm's `season.classes`), so changing next year's PAX values never rewrites last year's results. Participants snapshot their class name, PAX class and index at registration (Phase 3).
- **"PAX class" grouping**, kept from rm: a class with a `pax_class` set competes in that group on PAX time (for example several Street sub-classes in one "STR" group). A class with no `pax_class` competes on raw time within itself.
- **FUN class** gets an explicit `is_fun` flag instead of rm's "name contains fun" check. The class importer sets it when the name contains "fun", so behaviour matches.
- PAX index stored as `pax_index_e4` (rm's default class list uses four decimals, for example `0.9930`).
- **Default class list:** rm hard-coded an old list in `/api/initclasses`. Instead we ship `server/src/domain/classes/presets/*.json` (for example `scca-2026.json`), which Chris can update each year, and the UI offers "start from preset". The preset files are data, so updating them doesn't need code changes.

---

## Chunks

### P2.1 — Seasons and classes data layer
**Tasks**
- Migration `003_members_seasons.sql`: `members`, `member_cars`, `seasons`, `season_classes`, `season_points_table` (see [data-model.md](data-model.md)).
- Repos: `seasons.js` (CRUD, `getWithClasses`, `copyFrom(seasonId, newYear)`), `seasonClasses.js` (bulk replace in a transaction, reorder), `pointsTables.js`.
- Domain: `domain/classes/validate.js` (names unique per season, PAX index between 0.5000 and 1.5000, `pax_class` must refer to a real grouping name or be empty).

**Tests:** season copy duplicates classes and points tables; class validation; unique `(club, year)`.

**As built:** presets load through `domain/classes/presets.js` (JSON import), and `validateClasses` returns `{ index, field, message }` problems so the API can point at the bad row. There is no separate reorder call: `replaceAll` stores the list in the order given. Class names are unique ignoring case.

### P2.2 — Seasons and classes API and UI
**API**
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/clubs/:clubId/seasons` | public (needed by results pages) |
| POST | `/api/v1/clubs/:clubId/seasons` | `club.manage` (`{ year, copyFromSeasonId?, preset? }`) |
| GET/PATCH/DELETE | `/api/v1/seasons/:id` | GET public, others `club.manage` (delete blocked if events exist) |
| GET/PUT | `/api/v1/seasons/:id/classes` | GET public, PUT `club.manage` (whole list, so edits are atomic) |
| GET/PUT | `/api/v1/seasons/:id/points-tables` | GET public, PUT `club.manage` |
| GET | `/api/v1/class-presets` | `club.manage` |

**UI**
- Seasons list, with "new season" (blank, copy from last year, or from a preset).
- Season settings form: cone penalty, best-N events for class and PAX, events to qualify, class points method (table or best-time %), minimum participation points.
- Classes editor: an editable table (name, PAX class, index, category, ladies, stock, FUN, include in points), sortable, with add, remove and paste-from-spreadsheet (tab-separated paste is the fastest way to enter 80 classes).
- Points tables editor: two columns (class, PAX), position → points, with "fill with the usual 20/17/15… table" helpers.

**Tests:** API permission and validation; Playwright: create a season from a preset and edit an index.

**As built:** season pages live at `/c/:club/admin/seasons` and `/c/:club/admin/seasons/:year` (the year is the URL, as in rm). New seasons default to copying the newest season, or the first preset when there is none. Class list errors come back as `classes.N.field`, and the editor lists them by row and outlines the bad cells. Paste accepts tab- or comma-separated `class, index, PAX class, category, description` and skips a header row. "Delete season" isn't blocked yet because events don't exist until Phase 3; P3.1 must add the "season has events" check.

### P2.3 — Class import from AXware
**Tasks**
- `domain/importers/axwareClasses.js`: parse AXware's tab-separated class export. Format from rm (`routes.js` ~2240): column 0 name, 1 index, 3 description, 4 `pax` marks a PAX grouping row, 6 `exclude` skips the row, 7 category. Names are uppercased with `-` removed. "ladies" in the description sets `is_ladies`.
- A preview step: upload → parsed classes shown with warnings → confirm to replace or merge into the season's classes.
- `POST /api/v1/seasons/:id/classes/import` (`club.manage`, multipart, `?mode=preview|apply&merge=replace|merge`).

**Tests:** parser against a real AXware export (get a sample file from Chris for `server/test/fixtures/axware/`) plus edge cases (blank lines, Windows line endings, excluded rows).

### P2.4 — Members data layer and API
**Tasks**
- Repos: `members.js` (CRUD; search by name, number or member number using `LIKE` with an index on name; `numberInUse(clubId, number, { seasonId, className })` that honours "unique number per class"), `memberCars.js`.
- `domain/members/merge.js`: merge plan (which member survives, cars combined without duplicates, participant rows re-pointed, counts recalculated).

**API**
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/clubs/:clubId/members?q=&limit=&offset=` | `members.manage` or `registration.manage` |
| POST | `/api/v1/clubs/:clubId/members` | `members.manage` |
| GET/PATCH/DELETE | `/api/v1/members/:id` | `members.manage` |
| GET | `/api/v1/clubs/:clubId/members/number-in-use?number=&className=` | `registration.manage` |
| POST | `/api/v1/clubs/:clubId/members/merge` | `club.manage` (`{ keepId, mergeIds[] }`) |
| GET | `/api/v1/clubs/:clubId/members/export.csv` | `members.manage` |

**Tests:** search; number-in-use with and without unique-per-class; merge moves participants and cars inside one transaction and writes an audit entry.

**As built:** search matches every word against a first or last name prefix, or exactly against the car number, member number or email. `numberInUse` takes the club's `uniqueNumberPerClass` and an `exceptId` (the member being edited) instead of a season, because members don't belong to a season. Merge keeps the chosen member's name and non-empty fields, fills blanks from the duplicates, combines cars, addresses and phones without repeats, joins notes and adds up the totals; participants don't exist until Phase 3, so P3.x must re-point `participants.member_id` inside the same transaction (marked in `api/members.js`). Deleting a member isn't blocked yet; P3.x must refuse it when the member has event entries. The CSV export includes contact details (first phone, first address, first car), starts with a BOM for Excel, defuses cells that look like formulas, and is audited. Member updates are audited by field name only, so personal details stay out of the audit log.

### P2.5 — Members UI
**UI**
- Members list: instant search, columns (name, number, class, member #, member yes/no and expiry, events, runs), pagination, and "export CSV".
- Member page: details, cars (add, edit, remove), contact info, history (events attended, filled in by Phase 3+), and a "merge with…" action that shows a side-by-side preview.
- New member form, also usable as a dialog from registration in Phase 3.

**As built:** pages at `/c/:club/admin/members` and `/c/:club/admin/members/:id`, for `members.manage` (club admins, event admins, registrars). The fields are one component, `views/club/member/MemberForm.vue`, used by the New member dialog and the member page, so P3 registration can reuse it. Form conversions live in `web/src/memberForm.js` (tested with Node). The merge preview runs the same `planMerge` as the server, so what it shows is what will be saved; the Merge button only shows for `club.manage`, which the API requires. The car number check warns but doesn't block, since a club may let two members share a number. Event history is an empty state until Phase 3.

### P2.6 — Member import (CSV and AXware)
**Tasks**
- `domain/importers/csv.js`: a small RFC 4180 CSV parser (quoted fields, embedded commas and newlines, BOM, `,` `;` or tab separator detection). This replaces rm's `parseCSVLine`, which didn't handle all of these.
- `domain/importers/memberCsv.js`: header mapping with aliases (rm accepted `first name`/`firstname`, `car color`/`color`, and so on; reuse that list from `lib/importer.js`), producing new/updated/skipped rows. The AXware member export (`axware-rgg.txt` in rm shows the columns: Class, Number, First Name, Last Name, Car Model, Car Color, Member, Member #, Expires, Paid…) is just another header alias set.
- Matching existing members: by member number, then by first + last name (case-insensitive). The preview shows what will happen to each row.
- `POST /api/v1/clubs/:clubId/members/import?mode=preview|apply` (`members.manage`, multipart).
- UI: upload → column-mapping screen (auto-mapped, adjustable) → preview with counts → apply.

**Tests:** CSV parser edge cases; header alias mapping; match logic; apply is atomic (all or nothing).

**As built:** the file is read in the browser and sent as text in a JSON body (`{ csv, mapping? }`), not multipart, so no upload library is needed; the API's 1 MB body limit allows thousands of members, and the route takes at most 5000 rows. `preview` returns the headers, the first row, the auto-mapping and a summary per line; `apply` repeats the same plan inside one transaction. Rows update a member only by adding: filled-in cells replace that field, and new phones, an address or a car are added without repeats; empty cells never clear anything. A name shared by several members is skipped ("merge them first") rather than guessed, and a second row for the same driver is skipped. Values longer than the API allows skip the row; bad yes/no, dates (ISO or US `m/d/yyyy`) and emails are left out with a warning. "Class" maps to the usual class (as in our export) and "Last class" to the last class. The AXware-specific header set is on hold with P2.3, but the common AXware names (Class, Number, First Name, Last Name, Car Model, Car Color, Member, Member #, Expires) are already aliases; "Car Model" with a leading year (`2019 …` or `'08 …`) is split as rm did.

---

## Done when
- [ ] A club can be fully configured for a season with no rm involvement.
- [ ] Importers tested against real sample files from Chris.
- [ ] Feature inventory rows for members, seasons, classes and imports ticked.

## Decisions (Chris, 2026-12-06)
1. **First preset:** SCCA national classes for the current year. `scca-2026.json` holds the 52 national classes with the 2026 SCCA index. Ladies classes aren't in the preset; clubs add the ones they run.
2. **AXware:** on the back burner. P2.3 and the AXware member header aliases in P2.6 wait until a club asks for them.
3. **Member contact details:** keep addresses and phones as well as email. They live in `members.contact_json` (see P2.4).
