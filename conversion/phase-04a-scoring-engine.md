# Phase 4A — Scoring and rankings engine (pure code)

**Goal:** the rules that turn runs into results, as pure, fully tested functions with no database, sockets, clock or hardware. This is the heart of the app, and it's where rm's bugs lived (see [rm-findings.md](rm-findings.md) §2).

**Outcome you can demo:** `npm test` runs a golden suite showing the new engine reproduces rm's results for the demo events in `dummydata.json` and for real past events, with any intentional differences listed and explained.

**Depends on:** Phase 0 only. **This phase can run in parallel with Phases 1–3.**
**rm reference:** `lib/engine.js` — `replaceTime` (l.32), `calcOverallRankings` (l.1199), `calcPaxRankings` (l.1293), `calcClassRankings` (l.1348), `finishRun` (l.1634), `recalcParticipantRecord` (l.2129), `renumberParticipantRuns` (l.2093), `recalcEvent` (l.1979); `models/run.js`, `models/participant.js`, `models/ttod.js`, `models/season.js`; `dummydata.json`, `lib/dummy.js`.

---

## Design

Everything lives in `server/src/domain/scoring/`. Inputs and outputs are plain objects using the field names from [data-model.md](data-model.md) (camelCased). No function reads the clock or mutates its inputs. Each returns new objects.

```
domain/scoring/
  time.js          scoreRun, paxTime, formatTime, parseTime
  runs.js          driverRunNumbers, countedRuns
  participant.js   summarizeParticipant
  rankings.js      rankOverall, rankPax, rankClass
  stats.js         eventStats (TTOD and fun stats)
  event.js         scoreEvent (the whole pipeline) and diffResults
  snapshot.js      runSnapshot (rank changes, time off best for the announcer)
  methods.js       time calc methods registry
  index.js
```

### Core types (JSDoc typedefs in `domain/scoring/types.js`)
```js
/** @typedef {{ coneP: number, maxRuns: number, timeCalc: 'best'|'sum_best_per_session'|'sum_all' }} EventRules  (coneP = cone penalty ms) */
/** @typedef {{ id, participantId, runNumber, session, status: 'Q'|'F', rawMs, cones, penalty: ''|'dnf'|'off'|'rerun', splits: number[] }} RunInput */
/** @typedef {{ id, firstName, lastName, carNumber, carDesc, className, paxClass, paxIndexE4, isLadies, isFun }} ParticipantInput */
/** @typedef {{ classPoints: number[], paxPoints: number[], classMethod: 'table'|'besttimediffpct', minClassPoints, minPaxPoints }} SeasonRules */
```

### Functions and their rules

**`scoreRun(run, { conePenaltyMs, paxIndexE4 })` → `{ totalMs, paxMs }`**
- `rawMs <= 0` → `{ 0, 0 }`.
- `totalMs = rawMs + cones × conePenaltyMs`.
- `paxMs = Math.floor(totalMs × paxIndexE4 / 10000)`.
- Same result whatever penalty the run has. Whether it *counts* is decided elsewhere.

**`driverRunNumbers(runsOfOneDriver)` → `Map<runId, number>`**
- Sorted by `runNumber`. The counter goes up after each run except reruns, so a rerun shares the number of the run that replaces it (rm `renumberParticipantRuns`).

**`countedRuns(runs, { maxRuns })` → runs that count toward best time**
- Only `status = 'F'`. Walk in run order. Every finished run except reruns uses up a run (rm counts DNF and off-course runs as used). A run counts if: penalty is `''`, `rawMs > 0`, and the used-run count so far ≤ `maxRuns` (or `maxRuns = 0`).

**`summarizeParticipant(participant, runs, eventRules)` → totals**
- `totalRuns`, `countedRuns`, `totalCones` (all finished runs, as in rm's recalculation), `totalDnfs`, `totalReruns`, `bestMs` and `bestPaxMs` (minimum over counted runs; 0 if none).
- With `timeCalc = 'sum_best_per_session'` or `'sum_all'` (rm listed these but never implemented them), `bestMs` becomes that sum. Drivers missing a session get 0 (not ranked). These two methods are chunk P4A.6 and only built if Chris confirms they're wanted.

**`rankOverall(participants)`**
- Sort by `bestMs` ascending. Drivers with `bestMs = 0` get rank 0 and sort last.
- **Ties:** rm gave tied drivers consecutive ranks in input order (an unstable sort). Chris chose the SCCA rule (2026-12-07): the next-best counted times break the tie (2nd, then 3rd, …); drivers whose counted times are all equal share the rank (1, 2, 2, 4), listed by car number. Flagged as an intentional difference.
- `diffOverallMs` = gap to P1, `diffPrevOverallMs` = gap to the driver directly ahead.

**`rankPax(participants, seasonRules)`**
- Excludes `isFun` participants (rank 0). Same tie rule as overall, using `bestPaxMs`.
- `paxPointsE3 = (seasonRules.paxPoints[rank-1] ?? seasonRules.minPaxPoints) × 1000`.

**`rankClass(participants, seasonRules)`**
- Group key = `paxClass` if non-empty, else `className` with `:` removed.
- A group ranks on `bestPaxMs` if its `paxClass` is non-empty, else on `bestMs`.
- `diffClassMs`, `diffPrevClassMs` as above.
- Points: `table` → `classPoints[rank-1] ?? minClassPoints`; `besttimediffpct` → `floor(classBest / driverTime × 1000 × 1000) / 1000` (so 1000.000 for the winner), stored ×1000 as an integer.
- Drivers with no time: rank 0, diffs 0, points 0.

**`eventStats(participants)` → TTOD block**
- `ttod` (fastest overall), `pax` (fastest PAX, excluding FUN), `mens` (first non-ladies by overall), `womens` (first ladies), `fun` (first FUN), `coneKiller` (most cones), `mostDnfs`, `mostReruns`. Each holds driver name, car, number, and time or count. Ties go to the earliest entry, as in rm. (`showroomStock` dropped; it was never computed.)

**`scoreEvent({ participants, runs, eventRules, seasonRules })` → `{ participants, runs, stats }`**
The full pipeline, used for every change:
1. For each run: `scoreRun` (with the participant's PAX index).
2. Group runs by participant: `driverRunNumbers`, `summarizeParticipant`.
3. `rankOverall` → `rankClass` → `rankPax` → `eventStats`.
4. Return new participant and run objects. Callers diff them against the old ones (`diffResults`) to decide what to save and broadcast.

**Why always the whole event:** rm used incremental updates (`finishRun` + `calcRun`) for speed in 2014, and the incremental and full paths disagreed. An event is at most ~300 participants and ~3,000 runs. Benchmarks in P4A.5 must show `scoreEvent` under 10 ms on a Pi 5 for that size. If it is, there's only one code path.

*Changed December 2026:* a Pi 4 took 13 ms for a full `scoreEvent` and 95 ms for one finish through the timing service, so `rescoreDrivers` was added. It rebuilds the totals of only the drivers whose runs changed, each from all of that driver's runs exactly as `scoreEvent` does, takes everyone else's totals from the previous scoring, then ranks, scores points and builds the TTOD block for the whole event as before. That keeps rm's problem away: no total is ever patched, only reused when its driver's runs did not change, and `scoreEvent` is itself `rescoreDrivers` with nothing to reuse, so there is still one code path. `server/test/domain/scoring/rescore.test.js` checks on 400 random events with 5 random changes each (late cones, penalties, reruns, max runs, ties, moved and deleted runs) that it always equals a full `scoreEvent`.

**`runSnapshot(prevParticipant, nextParticipant, run)`** → rank-after-run, rank changes, time off previous best and PAX best, for the announcer (rm's `rankOverallChange`, `timeOffBest`, and so on).

**`diffResults(before, after)`** → `{ changedParticipants, changedRuns }` by comparing the result fields, used to keep socket messages small.

---

## Chunks

### P4A.1 — Time and run basics
`time.js`, `runs.js`: `scoreRun`, `paxTime`, `driverRunNumbers`, `countedRuns`, plus `formatTime(ms)` (`45.123`, `DNF`, `OFF`, `RRN` labels) and `parseTime('45.123')` for manual entry (accepts `45.1`, `45`, `1:05.123`).
**Tests:** table-driven cases for every penalty, zero times, max runs (0, 1, and the run exactly at the limit), reruns before and after the limit, rounding at PAX boundaries (for example `totalMs = 45999`, index `0.8350`).

**As built:** `time.js`, `runs.js` and `types.js` (the `RunInput` typedef; the other typedefs arrive with the chunks that use them), exported from `scoring/index.js`. `formatTime(ms, penalty)` shows seconds only (`75.010`, never `1:15.010`), as results sheets do, `''` for no time, and the penalty label (`DNF`, `OFF`, `RRN`) when a penalty is passed. `parseTime` refuses more than three decimals (and `1:5`, `45,1`) instead of rounding, so a typo can't change a result. `countedRuns` and `driverRunNumbers` sort by `runNumber` themselves (rm walked runs in database order). A pure `aRun()` builder was added to `server/test/builders.js`.

### P4A.2 — Participant summary
`participant.js`. **Tests:** clean runs, all-DNF driver, a rerun that becomes the best run, max runs with DNFs using up runs, totals.

**As built:** `summarizeParticipant({ paxIndexE4 }, runs, { conePenaltyMs, maxRuns })` scores the runs itself, so callers pass raw runs. `countedRuns` in the summary is the number of runs used (finished, not reruns), which is what rm's `totalCountedRuns` held and showed next to each driver, and what the `counted_runs` column stores; the runs eligible for best time are `countedRuns()` in `runs.js`. `totalDnfs` counts DNF only (rm kept no off-course total). Queued runs are left out of every total. The rule-object field is `conePenaltyMs` (not `coneP`), matching `scoreRun`. It is checked against rm's stored totals for every driver in the five golden fixtures; the few differences (stale stored results, and rm's inflated rerun counter) are listed in `KNOWN_DIFFERENCES.md`.

### P4A.3 — Rankings and points
`rankings.js`: overall, PAX, class, with both points methods and the tie rule. **Tests:** grouping by PAX class vs class name; FUN exclusion; `:` removal; ties; no-time drivers; points table shorter than the field (falls back to minimum points); besttimediffpct precision.

**As built:** `rankOverall`, `rankPax(participants, season)` and `rankClass(participants, season)` return new participant objects in the order given, with `rank*`, `diff*Ms`, `diffPrev*Ms`, `paxPointsE3` and `classPointsE3`; `classGroupOf` gives the class group. **Ties (Chris, 2026-12-07):** the SCCA rule instead of "same rank, then second-best time": next-best counted times break the tie (2nd, then 3rd, …; having another time beats not having one), and only drivers whose counted times are all equal share a place and its points (1, 2, 2, 4), listed by car number. For this `summarizeParticipant` now also returns `timesMs` and `paxTimesMs` (counted runs' times, fastest first). A class group ranks on PAX time if any member has a PAX class (rm looked at whichever member sorted first). All `:` are removed from class names for the group key (rm removed the first). FUN drivers are ranked in their own class and get class points, as in rm; leaving FUN out of season points is Phase 7. Drivers without a time get 0 for rank, gaps and points (rm kept stale gaps and PAX points). Checked against rm's stored places, gaps and points in all five golden fixtures (`KNOWN_DIFFERENCES.md`).

### P4A.4 — Event stats and full pipeline
`stats.js`, `event.js`, `snapshot.js`. **Tests:** TTOD categories; `scoreEvent` is deterministic (same input → identical output, including order); `diffResults`.

**As built:** `scoreEvent({ participants, runs, eventRules, seasonRules })` returns `{ participants, runs, stats }` with new objects in the order given: runs gain `driverRunNumber`, `totalMs` and `paxMs`; participants gain the summary (P4A.2) and ranking (P4A.3) fields. A run whose participant isn't in the list scores 0. `PARTICIPANT_RESULT_FIELDS` and `RUN_RESULT_FIELDS` name what the pipeline writes, and `diffResults` compares only those (so a renamed driver isn't a results change). `eventStats` returns each category as `{ participantId, ms }` or `{ participantId, count }` (null when nobody qualifies) instead of copying names and cars, which screens look up; the keys are `ttod`, `pax`, `mens`, `womens`, `fun`, `coneKiller`, `mostDnfs`, `mostReruns`. As in rm, men's is the fastest driver not marked ladies (FUN included) and a count goes to the first driver with the most in overall order (drivers without a time after the ranked ones). The TTOD block matches rm's stored one in all five golden fixtures, except most reruns (rm's inflated rerun counter, `KNOWN_DIFFERENCES.md`). `runSnapshot(before, after, run)` gives places after the run, changes as new − old (negative is a move up, as rm stored them) and time cut from the best. Two fixes on rm: a driver's first place shows no change (rm stored the whole place as the change), and a first time cuts nothing (rm stored minus the run's time). Snapshots are taken by the timing service when a run finishes (P4B), not by `scoreEvent`, because they record the moment.

### P4A.5 — Golden fixtures and benchmark
**Building the expected results** (so we never copy rm code into this repo):
1. Outside this repo, run rm's pure ranking functions (`calcOverallRankings`, `calcPaxRankings`, `calcClassRankings`, and the `recalcParticipantRecord` logic, which are plain functions over arrays) on modern Node against:
   - the demo events in rm's `dummydata.json`, and
   - 3–5 real past events that Chris exports from an rm install (backup zip or the CSV export).
2. Save inputs and rm's outputs as JSON in `server/test/fixtures/golden/<event>.json`.
3. `server/test/domain/golden.test.js` runs `scoreEvent` on each input and compares ranks, best times, diffs, points and TTOD.
4. Intentional differences (ties, rounding fixes from [rm-findings.md](rm-findings.md)) are listed in `server/test/fixtures/golden/KNOWN_DIFFERENCES.md`, and the test skips exactly those fields for exactly those drivers, so any *new* difference fails.

**Real events (done ahead of the engine):** `server/test/fixtures/golden/rm-real-01` to `rm-real-05` are five events from a real club backup (rm 2.3.6, 2014–2015), built by `scripts/rm-golden-fixtures.js` with names, cars, numbers, dates and the club removed. For these, the expected values are what rm *stored* at the event, not a fresh run of rm's functions, because that's what drivers saw. Stored values can be stale where rm didn't rescore after an edit; those cases are in `KNOWN_DIFFERENCES.md`. Run-level differences are listed in `known-differences.json` and checked by `server/test/domain/golden-fixtures.test.js`; participant-level ones were confirmed and listed in P4A.2–P4A.5. The fixtures' README describes the format.

**Benchmark:** `scripts/bench-scoring.js` generates a 300-driver, 3,000-run event and times `scoreEvent` (median of 50 runs). Results recorded for a laptop and a Pi 5. Target under 10 ms on the Pi. *Since the speed work:* it times both the rescore after one finish (`rescoreDrivers`, target 10 ms, about 1 ms on a 2.1 GHz Xeon) and the full `scoreEvent` (only at first load and Recalculate, target 50 ms, about 3 ms on the Xeon). Pi 4 numbers are in the master plan's [to do on real hardware](00-master-plan.md#8-to-do-on-real-hardware).

**As built:** `server/test/domain/golden.test.js` runs `scoreEvent` end to end on each real fixture and compares every run's total and PAX time, every driver's totals, places, gaps and points, and the TTOD block with what rm stored. All five pass with every difference listed in `known-differences.json` (participant-level entries carry `participant` instead of `run`; the ones that only show end to end carry `stage: "pipeline"`) and explained in `KNOWN_DIFFERENCES.md`. The per-stage tests (`scoring/participant-golden`, `scoring/rankings-golden`, `scoring/stats`) stay, because they show which stage a difference comes from. The `dummydata.json` demo events were not used: they are generated data (runs handed out to drivers in turn, PAX classes folded into class names like `COMP1-SS`) with no stored results, so they would need rm's code run against a database and would test nothing the real events don't. Benchmark: `node scripts/bench-scoring.js [drivers] [runs]` (seeded, so every machine scores the same event); 300 drivers and 3,000 runs take a median of 3 ms on a cloud Xeon (Node 22) and 3.2 ms with 6,000 runs. The Pi 5 figure is still to be recorded on real hardware.

### P4A.6 — Extra time calc methods (only if wanted)
`methods.js` with `sum_best_per_session` and `sum_all`, plus tests. Skipped unless Chris confirms clubs use multi-heat formats.

---

## Done when
- [x] `server/src/domain/scoring` has over 95% line and branch coverage (100% lines, 98% branches).
- [x] Golden suite passes for all fixtures, with every known difference documented.
- [ ] Benchmark meets the Pi target (3 ms on a laptop-class CPU; a Pi 4 now passes, 3.9 ms per-finish rescore and 15 ms full; Pi 5 run pending, see the master plan's [to do on real hardware](00-master-plan.md#8-to-do-on-real-hardware)).
- [x] `tsc` strict mode is clean for this folder.

## Open questions
1. ~~**Tie-break rule.**~~ Answered 2026-12-07: SCCA rule, next-best time breaks ties (see P4A.3 As built).
2. **Rounding.** We truncate PAX to the millisecond (rm's main behaviour). Some series round. Confirm truncation. *Evidence (2026-12): in a real club backup, all 18,000 stored PAX times are truncated, never rounded up; the only differences are float errors where rm landed 1 ms low.*
3. **Multi-heat methods** (P4A.6): needed?
4. Can Chris provide backup zips or exports from 3–5 real events with known-correct printed results? *Partly answered: five events from a 2015 club backup are in the golden fixtures. Printed results to confirm them are still welcome.*
