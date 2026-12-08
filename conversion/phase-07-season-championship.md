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
- `season_points` table (migration 010; 006–008 were taken by Phase 4B and 5, and 009 by the season tie rule) holds one row per (season, board, class key, member, event). It's rewritten for an event whenever that event is rescored (a hook in `services/timing.js` after `scoreEvent`, debounced to at most once every 5 s during a live event).
- Standings are computed on request from `season_points` (a season has at most a few thousand rows) and cached in memory until the next change.

---

## Chunks

### P7.1 — Standings domain logic
`standings.js` and tests: drops (fewer events than N, exactly N, more than N), qualification, dense ranking and tie rules, class key changes mid-season, prior rank and rank change, a driver missing events in the middle.
**Golden test:** reproduce a full past season's standings from Chris's rm data (same approach as P4A.5). As built: `scripts/rm-golden-standings.js` makes an anonymized season fixture from an rm backup (`--list`, then `--out <dir> --season 2015=rm-season-01`), refusing to write if any personal data is left. Fixtures `server/test/fixtures/golden/standings/rm-season-01..03` are the club's full 2015, 2016 and 2017 seasons from a 2018 backup (`--allow-class SSM`: that class name equals something personal in the backup, checked by hand). `standings-golden.test.js` matches rm on every driver apart from the categories in `KNOWN_DIFFERENCES.md`, which the test works out from the fixture's own rows.

### P7.2 — Points storage and recalculation
- Migration `010_season_points.sql`.
- `services/points.js`: `rewriteEventPoints(eventId)`, `recalcSeason(seasonId)`; hooked into event rescoring and into changes to an event's `counts_for_points` or date.
- `POST /api/v1/seasons/:id/recalc` (`club.manage`).
- Member totals refresh (`total_events`, `total_runs`) in the same job.

**Tests:** finishing a run in a counting event updates `season_points`; toggling counts-for-points removes or adds the event; season recalculation is idempotent.

### P7.3 — Season leaderboard API and pages
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/seasons/:id/standings?board=class\|pax` | public |
| GET | `/api/v1/seasons/:id/standings.csv?board=` | public |
| GET | `/api/v1/members/:id/season-summary?seasonId=` | public (name, class, points per event, rank) |

**UI:** season leaderboard page (class board grouped by class, PAX board), with per-event columns that scroll horizontally on phones, drops shown struck through, and rank change arrows. Printable version. The driver page from Phase 6 and the announcer view gain "season rank" and points.

---

## Done when
- [x] A past season's standings match rm's (golden test), with differences documented.
- [ ] Standings update automatically after events and stay fast during a live event on a Pi.
- [ ] Feature inventory rows for leaderboards and recalc ticked.

## Open questions
1. Should "events to qualify" exclude drivers from ranking, or just mark them?
2. ~~Tie rules~~ Answered (Chris, 2026-12-07): both, as a season setting (rm's rule by default, or countback by finishes).
3. Do any clubs run additional boards (ladies, novice/rookie, overall raw time)? rm tracked `is_rookie` but had no rookie board.
