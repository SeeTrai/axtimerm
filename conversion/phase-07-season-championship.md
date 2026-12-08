# Phase 7 — Season championship

**Goal:** season standings for class and PAX, with drops and qualification, recalculated automatically as events finish, and shown on public pages.

**Outcome you can demo:** finish event 3 of the season → the season leaderboard updates by itself, showing totals with drops, rank and rank change since the last event, and per-event points.

**Depends on:** Phase 6 (results) and Phase 4A (points per event). **rm reference:** `lib/leaderboard2.js` (the active version; `leaderboard.js` is older), `engine.updateMemberTotals` (`lib/engine.js` l.1179), `models/event.js` (`classLeaderBoard`, `paxLeaderBoard` with 40 `eventN` fields), routes `/club/:clubname/leaderboard`, `/club/:clubname/leaderboard/recalc/:year?`, views `club_leaderboard`, `club_leaderboardrecalc`.

---

## Rules (from `leaderboard2.js`, with fixes noted)
- Events that count: `counts_for_points = 1`, ordered by date. Event number in the season is their position in that order (rm's `actualEventNumber`).
- Who scores: participants linked to a member (`member_id` not null) and not in a FUN class.
- **Class board key:** the participant's PAX class if set, otherwise class name (so a driver who changes class has two separate class entries, as in rm).
- **PAX board key:** member only.
- Points per event come from Phase 4A (`class_points_e3`, `pax_points_e3`).
- **Total with drops:** if a driver has more events than the season's `class_max_events` / `pax_max_events` (0 = no limit), only their best N count.
- **Events to qualify:** rm passed `eventsToQualify` into the leaderboard but never used it. New: drivers below the threshold are listed but marked "not yet qualified" and ranked after qualified drivers. Confirm with Chris (open question 1).
- **Ranking:** by total with drops, descending. rm used *dense* ranking (1, 1, 2). Class ties were broken by *fewer* events first. Each season picks its tie rule (Chris, 2026-12-07; `seasons.standings_tie_rule`, migration 009): `rm` keeps rm's rule (the default), `finishes` breaks ties by countback over the events that make the total (most wins, then most 2nd places, and so on, from the event's class or PAX places); drivers still tied share the place.
- **Prior rank and rank change:** compared with the standings after the previous counting event.
- **Member totals** (events attended, total runs), recomputed for the member page.

## Design
- `server/src/domain/points/standings.js`: pure function `computeStandings({ events, rows, season })` → `{ eventIds, class: [...], pax: [...] }`, each entry `{ memberId, name, classKey, perEventE3: { [eventId]: points }, droppedEventIds, totalE3, totalWithDropsE3, eventCount, qualified, rank, priorRank, rankChange }`. Points stay integers × 1000 like Phase 4A. Prior rank = the same boards built without the latest event. (As built in P7.1: `rows` are per-participant points rows with `memberId`, `className`, `paxClass` and `isFun`, so the function works out class keys itself.)
- ~~`season_points` table~~ *As built (P7.2):* no separate table. Every entry already carries its event's class and PAX points and places (written by the timing service on each rescore), so standings are computed on request from the season's counting events (`db/repos/seasonPoints.js`, `services/points.js`). A copy would have to be kept in step with every correction, which is exactly how rm's stored boards went stale (see the golden test). A season of 1,500 entries (the club's 2015 season) computes in about 5 ms on a 2.1 GHz Xeon, so there is no cache either; P7.3 can add one if a Pi measurement asks for it.

---

## Chunks

### P7.1 — Standings domain logic
`standings.js` and tests: drops (fewer events than N, exactly N, more than N), qualification, dense ranking and tie rules, class key changes mid-season, prior rank and rank change, a driver missing events in the middle.
**Golden test:** reproduce a full past season's standings from Chris's rm data (same approach as P4A.5). As built: `scripts/rm-golden-standings.js` makes an anonymized season fixture from an rm backup (`--list`, then `--out <dir> --season 2015=rm-season-01`), refusing to write if any personal data is left. Fixtures `server/test/fixtures/golden/standings/rm-season-01..03` are the club's full 2015, 2016 and 2017 seasons from a 2018 backup (`--allow-class SSM`: that class name equals something personal in the backup, checked by hand). `standings-golden.test.js` matches rm on every driver apart from the categories in `KNOWN_DIFFERENCES.md`, which the test works out from the fixture's own rows.

### P7.2 — Points storage and recalculation
- ~~Migration `010_season_points.sql`; `rewriteEventPoints` hooked into rescoring~~ not needed (see Design, as built).
- `services/points.js`: `standings(seasonId)` and `recalcSeason(seasonId, { timing, actor })`, which rescores every event of the season through the timing service (so changed points tables or settings reach every entry) and recounts member totals.
- `POST /api/v1/seasons/:id/recalc` (`club.manage`, no body, audited as `season.recalc`).
- Member totals refresh (`total_events`, `total_runs`, all of a member's entries in the club) in the same job.

**Tests:** finishing a run in a counting event updates the standings; toggling counts-for-points removes or adds the event; season recalculation is idempotent.

### P7.3 — Season leaderboard API and pages
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/seasons/:id/standings?board=class\|pax` | public |
| GET | `/api/v1/seasons/:id/standings.csv?board=` | public |
| GET | `/api/v1/members/:id/season-summary?seasonId=` | public (name, class, points per event, rank) |

**UI:** season leaderboard page (class board grouped by class, PAX board), with per-event columns that scroll horizontally on phones, drops shown struck through, and rank change arrows. Printable version. The driver page from Phase 6 and the announcer view gain "season rank" and points.

*As built:*
- Both standings reads take `asOf=<eventId>` (an event of the season): the standings as they were after it, which is rm's "pick an event" and the event leaderboard's "as of this event". An event that doesn't count cuts the season at its date. The JSON names the counting events (id, date, name) for the column headings. The routes live in `api/standings.js`.
- `GET /api/v1/events/:id/season-ranks` (public, added): every member entry's class and PAX season place and total as of that event. The results page's driver rows and the announcer's driver and class dialogs fetch it when a driver opens (at most every 30 s), not on every finish.
- The page is `/c/:club/seasons/:year/standings` (public), linked from the club home page (which loses its "Coming in Phase 7" card), the event leaderboard and the admin season page. The printable version is the same page: Print hides the controls and lets the event columns run full width, so there is no second route.
- The CSV has a Dropped column naming the dropped events, so every per-event cell stays a number (docs/exports.md).
- The admin season page gets a Standings card with **Recalculate standings** (the P7.2 route) and a link to the page.
- The page reads the board again every minute while it is in view (and when it comes back into view), so totals follow scoring and recalculations; a failed board load clears the table instead of leaving the previous board under the new selection.
- No cache: one standings read is a few ms; a Pi measurement during a live event is still to do (Done when, second box).

### P7.4 — Ladies and rookie boards
Added after open question 3 (Chris, 2026-12-08: "Add ladies and rookie boards"). rm had neither.
- Two more boards from the same standings code: **Ladies** (entries in a ladies class at that event, `participants.is_ladies`) and **Rookies** (entries registered as rookies, `is_rookie`). One entry per member, like PAX.
- Each event is re-placed among those entries only, in their PAX order, so PAX ties stay ties (1, 2, 2, 4), and the place earns points from the season's PAX points table (minimum PAX points past its end). Drops, events to qualify, tie rule and prior rank work as on the PAX board (PAX maximum). Non-member ladies and rookies take places but don't score, as on every board. A rookie flag counts only the events it was set for.
- `board=ladies|rookie` on both standings reads and the CSV; the JSON gains `counts` per board so the page shows the Ladies and Rookies tabs only when someone is on them. Season ranks and the member summary include both boards; the driver row line adds "P1 Ladies" / "P2 Rookies".
- No migration and no setting: the flags already exist, and a board with nobody on it isn't shown.

---

## Done when
- [x] A past season's standings match rm's (golden test), with differences documented.
- [ ] Standings update automatically after events and stay fast during a live event on a Pi.
- [x] Feature inventory rows for leaderboards and recalc ticked.

## Open questions
1. Should "events to qualify" exclude drivers from ranking, or just mark them?
2. ~~Tie rules~~ Answered (Chris, 2026-12-07): both, as a season setting (rm's rule by default, or countback by finishes).
3. ~~Additional boards~~ Answered (Chris, 2026-12-08): ladies and rookie boards (P7.4). No overall raw-time board.
