# Phase 14 — Multi-day events

**Goal:** a club runs one competition over two (or more) days, and the result is the **combined** one: each driver's best from day 1 added to their best from day 2. Each day still runs exactly like any event today (its own registration, queue, timing, results), and day 2's results also show the combined standings, live, as day 2 runs.

**Asked by Chris (2026-12-11):** "A club might run an event over 2 days. The first day's event gets added to the second day. By that, I mean a driver's best score is added to the second day's best score or best time. And the combined best times are the result."

**Outcome you can demo:** in the demo club, finish Saturday's event, press **Add next day** on its event home, and Sunday is created with the same setup and every entry carried over. Time a few Sunday runs: Sunday's results page opens on **Combined**, where each driver's line shows Sat best, Sun best and the total, ranked overall, by PAX and by class. Fix a cone on a Saturday run: Sunday's combined board moves by itself. On live.axti.me the Sunday page shows the same Combined board, and the season standings have one column for the weekend.

**Depends on:** Phases 4A/4B (scoring and the timing service), 6 (results screens and exports), 7 (season standings), 10 (live sync). It can ship in any 3.x release. **rm reference:** none. rm 2.3.7 had no multi-day events: its season `timeCalcMethod` listed `multiheatsumbest` and `sumallruns` but never implemented them (Phase 4A, P4A.6; the Phase 9 importer reports them as unsupported). Clubs that ran two-day events in rm ran two unrelated events and added the times up by hand.

**Phase number:** 13 is pencilled in for photos (its plan is a doc, not yet in this folder), so this is 14.

**Not in this phase:** several heats or sessions in one day summed into one result (that is P4A.6, `sum_best_per_session`, still parked; see "Beyond days" and open question 9), and ProSolo's two-course format, Challenges and timing (see "Beyond days"). Different scoring per day (each day keeps its own cone penalty and run limit, which is enough).

---

## Design

### Why linked events, not one event with two days
A day is already everything an event is: a date, one live event at a time, its own course and course map, worker PINs that expire, a run queue numbered from 1, check-in and tech for that morning. Making one event span two days would touch every one of those. Instead **each day stays a normal event**, and a small **multi-day** record links them in order. Only scoring, results screens, points and sync learn about the link; the Time Keeper, Car Queuer, cone counters, hardware and registration screens don't change (registration only gains the carry-over and the link to the previous day's entry).

### Linking the days
- **`multi_day_events`** (new table): `id`, `club_id`, `season_id`, `name` (for example "Spring Doubleheader", shown above the combined board and as the season standings column), `points_from` (`'combined'` | `'each_day'`, see Points), `missing_day` (`'unranked'` | `'after'`, see Drivers missing a day), `created_at`, `updated_at`.
- **`events.multi_day_id`** (nullable, `REFERENCES multi_day_events(id) ON DELETE SET NULL`) and **`events.day_number`** (1, 2, …; `UNIQUE (multi_day_id, day_number)`).
- Rules the API checks: every day in the same club and season; day numbers follow the dates (day 2's date after day 1's; the dates don't have to be consecutive); a day belongs to at most one multi-day event; removing a day renumbers the rest. Two or more days are supported everywhere; screens are designed for two or three.
- **How a club makes one:**
  - **Add next day** on an event's event home (`events.manage`): makes the multi-day record if there isn't one (named after the event, editable), and creates the next day as a copy of this day's setup (season, location, cone penalty, run limit, run groups, class-to-run-group assignments, splits, cone counter mode), dated the next day (editable before saving). It then offers to carry the entries over (below).
  - **Link to another event** on event setup, for days created separately or imported from RM 2.x: pick an earlier event of the same season. **Unlink** takes a day out; its own results are untouched and the remaining days rescore. Unlinking a middle day bridges the entry chain in the same transaction: each next-day entry that pointed at an entry of the removed day is re-pointed at that entry's own previous-day entry (day 3's #41 → day 2's #30 → day 1's #17 becomes #41 → #17), or cleared when there is none; nothing is guessed again. The confirmation says how many links change.
- **Day 1 knows about day 2 too:** its event home and results page show "Day 1 of Spring Doubleheader · Combined results on day 2 →".

### Which entry on day 2 is which driver on day 1
Combined results need to know that entry #41 on Sunday is the same driver and car as entry #17 on Saturday. That is an explicit link, not a guess made at scoring time:
- **`participants.previous_day_participant_id`** (nullable, `REFERENCES participants(id) ON DELETE SET NULL`): the same driver's entry on the day before. Day 3's entry points at day 2's, so a chain reaches back to day 1.
- **Carry-over** (on Add next day, or later from registration: **Carry over entries from day 1**) copies each day-1 entry into the new day with the link set: name, car, number, class, PAX class and index, ladies, FUN, rookie, member, run group, worker role, external id. What resets and what carries is open question 6 (recommended: check-in resets; paid and tech carry, with a switch).
- **Registering a driver on day 2 by hand** (or importing a CSV or from MotorsportReg) links automatically when exactly one unlinked day-1 entry has the same member; failing that, the same first name, last name and car number. The registration row shows "Day 1: #17 SS 46.123" with **Change** and **Not the same driver**, so a wrong match is a click to fix. Two cars for one member (two classes, or a co-driven car) are fine: each entry links to its own day-1 entry.
- A day-1 entry links to at most one day-2 entry (`UNIQUE` on the column where not null).

### What "combined" means
For a day N entry with a chain back to day 1:
- **Combined time** = the sum of the driver's **best total time** (raw + cones × that day's penalty, as `bestMs` today) of each day 1..N.
- **Combined PAX time:** when the driver's PAX index is the same every day (the normal case), the index is applied **once to the combined time**: `Math.floor(combinedMs * paxIndexE4 / 10000)`. That is how SCCA ProSolo scores its index classes ("the best combined time" multiplied by the index, section 20 of the rules linked under "Beyond days"). When the index differs between days (a class change), it is the **sum of each day's best PAX time**, each with that day's index, which keeps every day's PAX time as that day showed it. The two ways differ by at most 1 ms per day from truncation, so the rule only matters for ties; open question 1 confirms it.
- **"Best time or best score":** we read Chris's "best score" as the PAX (indexed) time and "best time" as the raw-plus-cones time, so the combined board has overall (time), PAX (score) and class (time, or PAX time for classes grouped by a PAX class, exactly as a single day ranks them). If "score" meant something else, such as points-based events, open question 1 covers it.
- **Class combined:** grouped by the entry's class key on the latest day (PAX class if set, else class name, as on a single day).
- Everything stays integer milliseconds; combined values are sums of stored integers, so no rounding rule changes.

### Ranking the combined boards
- Same functions as a single day (`rankOverall`, `rankPax`, `rankClass` in `domain/scoring/rankings.js`), fed a combined view of each driver: `bestMs` = combined time, `bestPaxMs` = combined PAX time.
- **Ties:** a single day breaks ties by the next-best run (SCCA rule, Chris 2026-12-07). For the combined result there is no "next run", so the recommendation is: tied combined times are broken by the **better single-day best**, then the other day, then they share the place (open question 5). That is the existing `timesMs` mechanism with the list `[combined, day bests fastest first]`.
- **FUN classes** stay out of combined PAX, as on a single day.
- **Gaps:** to P1 and to the car ahead, as on a single day.
- **Combined top times:** fastest combined time and fastest combined PAX, with ladies and men's, worked out from the combined columns (no new stored stats).

### Drivers missing a day
A driver with no time on some day (didn't enter, entered but never ran, or every run a DNF, off course or not counted) has no combined time. Two rules, a setting on the multi-day record (open question 3):
- **`unranked`** (recommended default): listed under the ranked drivers with the days they have ("Sat —  Sun 47.210"), no place and no combined points. This is what most two-course formats do and matches P4A's note for summed sessions ("drivers missing a session get 0, not ranked").
- **`after`:** placed after everyone who has every day, ordered by the number of days with a time, then by the sum of those days. They take places, so they earn points from the place.

A driver who only enters day 2 is a day-2 entry with no link: on day 2's own results as usual, and on the combined board under the rule above. Day 1 drivers who don't come back stay in day 1's results and appear on the combined board (from day 1's entries with no next-day link) under the same rule, so the combined board lists everyone who ran any day.

### Class changes between days
Usually a car keeps its class all weekend. When a day-2 entry's class key differs from its day-1 entry's:
- Registration warns when it happens ("Day 1 ran in SS; this entry is in STR. The combined class result will not place it.") and the carry-over never changes a class by itself.
- **Recommended (open question 4):** overall and PAX combined boards are unaffected (each day's PAX time used that day's index, so the sum is still fair). On the combined class board the entry is listed under its latest class, marked "changed class", with no class place and no combined class points.
- A change of class with the same class key (for example two classes sharing one PAX class) is not a change for this purpose.
- A change of car number or name between days doesn't matter: the link is between entries.

### Beyond days: segments
The same "add up each driver's best from each part" rule shows up in other formats, so the scoring code is written for **segments**, of which a day is one kind ([2026 SCCA ProSolo rules](https://www.scca.com/wp-content/uploads/2026/08/ProSolo_Rulebook.pdf), section 20):
- **Days** (this phase): ProSolo's one-course format PS-1 scores best day-1 run + best day-2 run, exactly Chris's ask. Each segment is a linked event.
- **Sessions within one day** (P4A.6, parked): the one-day PS-1 variant adds the best morning run to the best afternoon run. Each segment would be a session of one event (`runs.session`).
- **Courses** (later, if ProSolo is ever supported): PS-2 adds the best left-course run to the best right-course run, over the whole event. Each segment would be a course or lane on each run, which RM doesn't record today. ProSolo also needs reaction times, red lights, two cars timed at once and Challenge brackets: a separate plan.
- Segments are not heats: at ProSolo, heats are run/work groups and don't line up with days (two heats Friday, one Saturday).

So the pure function is `combineSegments`: it takes, for each driver, one best (total and PAX, with the index used) per segment and the rules, and knows nothing about events. This phase builds the days case: segments come from linked events. P4A.6 would feed it sessions from one event without touching the ranking code.

### Where the combined results are stored
- **New columns on `participants`** (migration, filled only on day 2 and later, 0 elsewhere): `combined_ms`, `combined_pax_ms`, `combined_days` (days with a time), `rank_combined_overall`, `rank_combined_pax`, `rank_combined_class`, `diff_combined_overall_ms`, `diff_prev_combined_overall_ms`, `diff_combined_pax_ms`, `diff_prev_combined_pax_ms`, `diff_combined_class_ms`, `diff_prev_combined_class_ms`, `combined_flags` (bit set: changed class, missing a day). Kept like the other cached results: rewritten by the scoring service, never edited by hand.
- Why columns, not computed on each read: live sync (triggers on result columns), standings and exports all read stored participant results today, and a correction on day 1 has to move day 2's stored places just as a correction on day 2 does.
- Day 1's drivers who didn't come back have no day-2 row to hold their combined line. The combined board adds them on read from day 1's stored bests. `combineSegments` always ranks everyone, them included, so the places stored on day-2 entries already allow for them (under `unranked` they have no place; under `after` they sit in the after group by days and time). Their own lines are worked out on read by the same function from the same stored values. A test pins that this equals a full combine (P14.3).

### Scoring and the timing service
- **Pure function** `combineSegments({ segments, rules })` in `server/src/domain/scoring/combined.js`: takes each linked driver's best per day (as stored, with the index used each day) and the multi-day rules, and returns each latest-day entry's combined columns, plus the not-returning day-1 lines. No I/O, no clock, inputs not mutated, strict types.
- **Every rescore of day N also combines.** `services/timing.js` loads, with day N's participants, each linked entry's bests on the earlier days (`best_ms`, `best_pax_ms`, `pax_index_e4` and class key, following the chain; one indexed read per earlier day, cached with the event like today's participants and checked by `data_rev`). After `scoreEvent`/`rescoreDrivers` places day N, `combineSegments` places the combined boards. Same transaction, same broadcast; `diffResults` compares the combined columns too. Cost is one extra pass over a few hundred rows: well inside the 10 ms per-finish budget, and the timing bench checks it.
- **A correction on an earlier day reaches the later days.** When a rescore of day N changes any entry's `best_ms` or `best_pax_ms` (or its class key), the service rescores day N+1's combined columns **in the same transaction** (and so on down the chain), and broadcasts results to the later days' streams too. Linking, unlinking, carry-over and editing an entry's link do the same. **Recalculate** on any day recalculates the whole chain.
- **Golden tests are untouched:** an event with no `multi_day_id` scores exactly as today. New tests cover combining, and a two-day golden pair is made from two of the real fixtures (`rm-real-*` events of the same season, linked by member) with hand-checked expected totals (P14.3).

### Results screens and displays
- **Results page** (`/c/:club/events/:id/results`, P6.2) on day 2+: a **Combined** tab group (Overall, PAX, Class) next to the day's own tabs, and it **opens on Combined** once day 1 has results (open question 8). Each row: place, driver, car, class, one column per day (that day's best, cones shown as on the day board), combined time, gap. Drivers with a missing day and "changed class" lines are shown as described above. Search, starred cars and the driver row (run list per day, season line) work as today; the driver row gains "Day 1" runs read from day 1.
- **Day 1's results page:** a link to the combined board, and after day 2 exists, its rows show "Combined: P3" on open.
- **Announcer** (P6.3): the feed line for a finish adds the combined move on day 2+ ("Combined P3 ▲2, +0.412 to P2"), and the class dialog has a Combined switch.
- **Race-day Leaderboard** (P6.5 / #160): in `points_from = 'combined'` it shows combined points; in `each_day` it shows the day's points with a Combined board beside it.
- **Timer display, On course, Chrono, Time Keeper, Car Queuer, cone counters:** unchanged. They are about this run on this day.
- **Exports** (P6.6): `export.csv` and the printable page take `board=combined-overall|combined-pax|combined-class`, with one column per day and the combined columns (docs/exports.md). Only on a day that has a previous day.
- **Club home and event lists:** days of one multi-day event sit together ("Spring Doubleheader · Day 1, Day 2").
- **Service worker:** the combined board comes from the same public results read and stream, so nothing new for `CACHED_API`; if P14.5 adds a read (for day 1's lines), it goes in the list so the board opens offline.

### Points and season standings
`points_from` on the multi-day record (open question 2):
- **`combined`** (recommended default): the weekend is **one points event**. Only the last day counts for points (`counts_for_points` is set off on the other days and shown read-only with "Counts as part of Spring Doubleheader"). On the last day, the existing `class_points_e3` and `pax_points_e3` hold points from the **combined** class and PAX places (and `besttimediffpct` uses combined times), and `rank_class`/`rank_pax` stay the day's places. Season standings (Phase 7) then need one change: the ladies and rookie boards, which re-place entries by PAX place, use `rank_combined_pax` for a combined last day. The standings column is labelled with the multi-day name.
- **`each_day`:** every day is its own points event, as two unlinked events are today; the combined board is for show (trophies for the weekend) and scores no points.
- A third option, both (each day scores and the weekend also scores), is possible later but makes "best N events" drops strange; not planned.
- Changing `points_from` rescores the days and the season standings move, as any points setting change does (P7.2).

### live.axti.me
Each day is published as its own event, as today (its own `liveId`, page and outbox). Additive changes to the sync protocol (change `conversion/sync-protocol.md` here and in AXtime/rm-live together):
- `event` gains `multiDay: { name, dayNumber, days: [{ liveId, date, name }], pointsFrom, missingDay }` or `null`. `liveId` is null for a day not published.
- `participant` gains the combined columns (`combinedMs`, `combinedPaxMs`, `combinedDays`, `rankCombinedOverall`, …, `combinedFlags`) and `dayBestMs`/`dayBestPaxMs` (one per day, in day order, `0` for none), so live can draw the per-day columns without joining across events. Migration recreates the participant trigger so these columns fill the outbox (AGENTS.md gotcha), and `domain/sync/wire.js` sends them.
- Day 1's drivers who didn't come back: live adds them from day 1's own rows, as RM does.
- A correction on day 1 changes day 2's combined columns, which already flows through day 2's outbox.
- Protocol stays **1**: every field is new, and live drops fields it doesn't know, so an older live server just doesn't show the combined board.
- Season standings (`POST /api/v1/standings`) need no change: the weekend is one event in `events`, named after the multi-day record, with day 2's `liveId`.
- **Live side (rm-live, its own chunk after L17; L18–L21 are pencilled in for photos):** store `multiDay` and the new fields, show a Combined tab (default on day 2+) and day links on event pages, group the days on the club home, and push notifications for followed drivers mention combined place on day 2+.

### RM 2.x import (Phase 9)
Nothing to import: rm had no link between days, and its unbuilt summed-time methods already map to `best` with a note. After an import, a club can link two imported events with **Link to another event** and match entries (auto-match by member, then name and car number), and the combined board appears. The importer doesn't guess links from names or dates. The old live site's data (rm-live L11) has no multi-day information either.

### MotorsportReg (Phase 11)
An MSR event that covers both days has one registration list. Importing it into day 1 and then **Add next day** with carry-over gives day 2 the same entries. Importing the same MSR event into day 2 too should link by member or name and number, and not duplicate. Nothing MSR-specific is planned beyond a test of that.

---

## Chunks

### P14.1 — Linking days
Migration `NNN_multi_day.sql` (next free number): `multi_day_events`, `events.multi_day_id`, `events.day_number`, `participants.previous_day_participant_id` with its unique index. Repo `db/repos/multiDay.js`. API: `POST /api/v1/events/:id/next-day` (Add next day: copy setup, optional `carryEntries`), `PUT /api/v1/events/:id/multi-day` (link to an earlier event, set name and rules), `DELETE /api/v1/events/:id/multi-day` (unlink), all `events.manage`, audited. `GET /api/v1/events/:id` gains `multiDay` (public: name, days with ids, dates and names, rules). Event home and event setup: Add next day, Link, Unlink, day banner.
**Tests:** valid, invalid body → 400, no permission → 403 for each route; same club and season only; dates must follow the day order; no cycles; unlink renumbers; unlinking the middle of three days bridges day 3's links to day 1 (and clears links with no day-1 entry), and the combined board then sums days 1 and 3 only (checked again in P14.4 with stored results); deleting a day's event unlinks it; the copy has the same run groups and assignments.

*As built:* migration `014_multi_day.sql`, `db/repos/multiDay.js`, `api/multiDay.js`. Linking and the settings are two routes instead of one `PUT`: `POST /api/v1/events/:id/multi-day` (`{ previousEventId, multiDayName? }`, appends this event after the last day) and `PATCH /api/v1/events/:id/multi-day` (`{ name?, pointsFrom?, missingDay? }`); the settings are stored now and shown in P14.6. A day can only be added after the last day and only from the last day, so the chain never has a gap. Event `PATCH` refuses a date that would put the days out of order and a season change for a day. `GET /events/:id` returns `multiDay` (null when not a day), and every event carries `multiDayId` and `dayNumber`. Unlinking returns how many entry links changed (the toast says it); the confirmation says what happens rather than counting first. Event home: "Day N of …" with links to the other days, and **Add next day** (only on the last day). Event setup: the Multi-day event card. e2e `multi-day.spec.js` (years 2090/2091).

### P14.2 — Entries across days
Carry-over (`POST /api/v1/events/:id/carry-over`, `registration.manage`), auto-link on create/import (member, then name + number), link editing (`PATCH /participants/:id` accepts `previousDayParticipantId`, checked to be an entry of the previous day and not already linked), class-change warning. Registration row "Day 1: …" with Change / Not the same driver; **Carry over entries from day 1** on registration.
**Tests:** carry-over copies the listed fields and resets check-in; an entry carried twice isn't duplicated; auto-link picks exactly one match and leaves ambiguous ones unlinked; two cars for one member link separately; a link to another event's entry → 400; `reg` stream sends the changed rows.

*As built:* `domain/multiDay/entries.js` (pure matching: same member first, the car number decides between a member's cars; without a member, exactly one first name + last name + number match, ignoring case and spaces; an entry is never matched to a different member's entry, and placeholders never match) and `services/carryOver.js`. Carry-over also runs from **Add next day** (`carryEntries`, on by default when the day has entries), and `POST /events/:id/carry-over` takes `{ keepPaid?, keepTech? }` (both default true). An entry whose car number is already someone else's on this day is skipped and named in the result instead of failing the whole carry-over. New `GET /events/:id/previous-day` lists the previous day's entries (number, class, best) for the registration rows and the link picker, so registration doesn't load the whole earlier event. The link is changed in the entry's edit dialog ("Same driver at …", including "Not at …") rather than separate Change / Not the same driver buttons; only `registration.manage` can change it, not check-in. A link already used → 409 naming the other entry.

### P14.3 — Combined scoring (pure)
`domain/scoring/combined.js` (`combineSegments`, built for days; sessions and courses only need a different caller), table-driven tests: two and three days, missing day both rules, all-DNF day, class change, PAX class grouping, FUN, ties (open question 5 rule), gaps, combined top times, not-returning day-1 drivers ranked on read equal what a full combine gives. A two-day golden pair from two real fixtures with hand-checked totals. Strict `tsc`, coverage as the scoring folder (over 95%).

*As built:* `combineSegments({ drivers, segmentCount, rules: { missingSegment } })` in `domain/scoring/combined.js`, exported from `domain/scoring/index.js`. Each driver carries the latest entry's identity and class and one `{ bestMs, bestPaxMs, paxIndexE4, classKey }` (or `null`) per segment; the caller (P14.4) follows the entry links. It reuses `rankOverall`, `rankPax` and `rankClass` tier by tier, so ties, FUN and PAX-class grouping are the single-day rules. Results use `combinedSegments` for the plan's `combined_days`, and `combinedFlags` bits `COMBINED_CHANGED_CLASS` (1) and `COMBINED_MISSING` (2). Under `after`, drivers below the full field have gaps of 0 (a time over fewer days can't be compared). Points are not worked out here: P14.6 takes them from the combined places. `combinedTopTimes(results, drivers)` gives fastest combined overall, PAX, men's and ladies'. The golden pair is `fixtures/golden/multi-day/rm-real-01-02.json`: the fixtures are anonymized per event, so entries are paired by class in id order rather than by member (its README says why that still tests real times), and the expected places come from a separate script, with the podium checked by hand.

### P14.4 — Storing and rescoring the chain
Migration adding the combined columns to `participants`; `participants` repo `RESULT_COLUMNS`; timing service combines on every rescore of a linked day and rescores later days in the same transaction when bests or class keys change; recalc covers the chain; results stream carries the combined fields and `dayBests`; link, unlink, carry-over and link edits rescore.
**Tests:** a finish on day 2 moves combined places; a cone added on day 1 moves day 2's combined board and broadcasts to day 2's stream; unlink clears combined columns; recalc on day 1 equals recalc on day 2; an unlinked event's results are byte-for-byte as before (golden suite unchanged); timing bench before/after on the same machine.

*As built:* migration `015_combined_results.sql`; `services/combined.js` (`createCombiner`: `recombine(multiDayId, { fromDay })`, `dayBests(event)`, `clearNonDays(eventIds)`) and participants repo `combineRows`, `combinedByEvent`, `saveCombined`, `clearCombined`. The combined columns are kept apart from `RESULT_COLUMNS`, so a single day's scoring, its diffing and its stream messages don't change. A timing operation on a linked day whose bests moved recombines that day and every later day in its transaction (Recalculate: from day 2); combined lines go out as their own `results:update` on each day's stream, whole lines with `dayBestsMs` and `dayBestsPaxMs`. The results snapshot of day 2 and later carries the combined columns and day bests; other events' snapshots are unchanged. Recalculate on a day rescores that day's runs and recombines the whole chain, but doesn't rescore the other days' runs. A class change in registration doesn't rescore a single day (as before), but on a linked day it recombines. Link, unlink, next day, carry-over, an entry added, imported, edited or removed, and a change of the missing-day rule recombine after their own commit (`timing.recombine`), and a day that leaves (unlink or delete), or one that becomes day 1, has its combined columns cleared in the same transaction. Bench on the cloud machine: one finish, 300 drivers and 3,000 runs, median 3.8 ms before and after on an unlinked event; recombining two linked days of 300 drivers adds about 6 ms (p95 10 ms) to a linked day's finish. If the Pi bench gets close to its 50 ms target, caching the earlier days' rows is the next step. At startup (and after a restore) `timing.recombineAll()` fills in combined results stored before this migration. `timing.recombine` sends every later day a fresh snapshot even when no stored total moved, because a link change can move the per-day bests alone.

### P14.5 — Combined results screens and exports
Results page Combined tabs (default on day 2+), day 1 link and "Combined: P3", announcer combined move and class dialog switch, event lists grouping days, CSV and printable `board=combined-*`, docs/exports.md. UI kit entries for the per-day columns.
**Tests:** Playwright `multi-day.spec.js` (two events in a fresh season year, link, carry over, time runs on both, combined board order, correction on day 1 shows on day 2); export golden CSVs for a combined board.

*As built (part 1, this PR):* public `GET /api/v1/events/:id/combined` (`{ board }`, null on day 1 and other events; in the service worker's `CACHED_API`) returns the whole board worked out fresh by `createCombiner().board(event)`, including the earlier days' drivers who didn't come back. The results page of day 2 and later gets **Combined**, **Combined PAX** and **Combined class** tabs before the day's own, and opens on Combined once any day has a time (an explicit `?tab=` still wins). It reads the board on load and again 1.5 s after the results stream goes quiet, rather than merging the stream's combined lines, because the drivers who didn't come back aren't on this day's stream. A missing day shows "—" and an unplaced driver is greyed with no place; the combined time shows only when every day has one (the CSV keeps the partial sum with a Days column). Every day's results page has a "Day N of …" line, linking to the last day's combined board from the earlier days. CSV `board=combined-overall|combined-pax|combined-class` with one column per day (`docs/exports.md`), and links in the exports card. Tests: API (board, CSV rows, 400 on day 1), web helpers, and the e2e covers the default tab, order, changed class, gaps, a day-1 cone correction moving day 2's board live, and the day-1 link.

*Left for part 2 (P14.5b):* the announcer's combined move and class dialog switch, grouping days in event lists, the day-1 rows' "Combined: P3", combined sections on the printable page, combined top times cards, and the UI kit entry.

### P14.6 — Points and standings
`points_from` and `missing_day` on event setup's multi-day card; counts-for-points handling on earlier days; combined points on the last day; ladies and rookie boards use combined PAX places; standings column label; race-day Leaderboard combined.
**Tests:** `combined` gives one standings column with points from combined places; `each_day` gives two; switching rescores; a driver missing day 1 under `unranked` scores no points and under `after` scores by place; drops count the weekend as one event.

*As built:* nothing is stored and no `counts_for_points` flag is changed. The points service (`services/points.js`) builds the season's counting events and rows on read: for a multi-day event with `points_from = 'combined'`, only the last day is a points event (its own *Counts for points* decides), named after the whole event, and its rows come from the combined board (`combiner.board(event, { withMembers: true })`, so day-1 drivers who didn't come back are in it) with points from `combinedPointsE3` (pure, in `domain/scoring/combined.js`: the single day's table and best-time % rules on the combined places). The class and PAX places in those rows are the combined ones, so the ladies and rookie boards, standings to live.axti.me (P10.8) and drops all see the weekend as one event. `each_day` leaves the days as they are. Switching needs no rescore. Event setup's Multi-day card has **Season points** and **Drivers missing a day**. Left for P14.5b: the race-day Leaderboard's combined view, and a read-only note on the earlier days' *Counts for points* switch.

### P14.7 — Live sync
Wire fields and `multiDay` (`domain/sync/wire.js`), migration recreating the participant sync trigger with the combined columns, `sync-protocol.md` here and in rm-live in the same pair of PRs, standings event name. The rm-live chunk is planned in its own repo.

*As built:* migration `016_multi_day_sync.sql` (participant trigger recreated with the combined columns; triggers that queue the days' `event` rows on a link, day number, name, rule or publish change). `wire.js`: `eventData` takes `multiDay` (always present, `null` off a day), `participantData` takes the combined input and adds `COMBINED_FIELDS`, `dayBestMs` and `dayBestPaxMs` only on day 2 and later, so a day-1 or ordinary entry's payload is unchanged. `services/sync.js` builds both. The protocol text is the new "Multi-day events" section of `sync-protocol.md`, added in the same words to AXtime/rm-live. A change that only moves the per-day bests (a relink) without moving any stored combined column isn't queued; the next whole-event send or result change carries it.
**Tests:** wire picks only the listed fields; a day-1 correction puts day 2's participants in the outbox; an unlinked event's wire is unchanged apart from `multiDay: null`.

### P14.8 — Docs
`docs/features.md` (Multi-day events section), a short guide (`docs/multi-day-events.md`, in the docs site sidebar and `docs/README.md`), CHANGELOG, feature-parity (new IDs, since rm had none), AGENTS.md gotcha if one emerges (for example "a rescore can touch two events").

*As built:* `docs/multi-day-events.md` (guide, in the docs site sidebar under Running events and in `docs/README.md`), a Multi-day events section in `docs/features.md`, feature-parity rows MD-01 to MD-06, and an AGENTS.md gotcha: a timing operation on a linked day also writes the combined columns of the later days, so their caches and streams move too.

---

## Done when
- [ ] A two-day demo event shows the combined board on day 2, live, and a day-1 correction moves it.
- [ ] Unlinked events score exactly as before (golden suites unchanged).
- [ ] Season standings count the weekend as configured (one event or two).
- [ ] live.axti.me shows the combined board for a published day 2.
- [ ] Per-finish rescore on a linked day stays under the 10 ms Pi budget.

## Open questions
Each has a recommendation; building goes ahead on the recommendation unless Chris says otherwise.

1. **What is "best score"?** *Recommended:* the PAX (indexed) time, so the combined result has overall (time), PAX (score) and class boards. Combined PAX = the combined time × the index when the index is the same every day (as ProSolo does), else the sum of each day's PAX time. If some clubs run points-scored days (not times), that is a different event type and a later plan.
2. **Points for the weekend:** one points event from the combined result, each day its own points event, or a club choice? *Recommended:* a club choice per multi-day event, defaulting to **one points event from the combined result**, since Chris called the combined times "the result".
3. **Drivers missing a day** (or with no clean run on a day): *Recommended:* listed but **unranked** and scoring no combined points by default, with an option to place them after the full finishers.
4. **Class change between days:** *Recommended:* allowed with a warning; counts on combined overall and PAX, but no place on the combined class board. The alternative is to refuse the change at registration.
5. **Combined ties:** *Recommended:* the better single-day best breaks the tie, then the other day, then the place is shared. Clubs that follow a sanctioning body's rule (for example SCCA's national event rules) should confirm theirs.
6. **What carries over to day 2:** *Recommended:* the entry (driver, car, class, number, run group, worker role, member) always; **paid** and **tech** carry by default with switches (a weekend entry fee and weekend tech are common); **check-in** resets every day.
7. **More than two days:** *Recommended:* the data and scoring support any number of days (each day sums all days so far); screens are designed and tested for two and three.
8. **Which board opens first on day 2:** *Recommended:* Combined, in RM and on live.axti.me, once day 1 has results; the day's own board is one tap away.
9. **P4A.6 (sessions summed in one day, like the one-day PS-1 variant):** *Recommended:* leave it parked until a club asks. `combineSegments` is built so that it then only needs sessions as segments, not new ranking code.
