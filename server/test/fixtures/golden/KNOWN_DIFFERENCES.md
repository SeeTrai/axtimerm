# Known differences from rm

Places where the results rm stored for the golden fixtures differ from the new engine's rules, and why. Each run-level difference is listed in [`known-differences.json`](known-differences.json). Never add an entry to make a failing test pass without explaining it here and in the PR (AGENTS.md §9).

## Run totals

### `rm-pax-float-floor`: PAX time 1 ms low
rm computed PAX in float seconds and then truncated, so a product like 57.800 × 0.870 = 50.28599999… became 50.285. The new rule, `Math.floor(totalMs × paxIndexE4 / 10000)`, gives the exact 50.286. Truncation itself is the same in both: in all 18,000 runs of the source backup, rm's PAX time was never rounded up.

Runs: `rm-real-02` r0179 (a rerun), `rm-real-03` r0249 (a rerun), `rm-real-04` r0157.

### `rm-raw-sub-ms`: raw time with sub-millisecond noise
Three raw times in `rm-real-04` were stored with float noise below a millisecond. The fixture rounds the raw time to the nearest ms, while rm's stored total came from the unrounded value, so total (and PAX) are 1 ms apart.

Runs: `rm-real-04` r0185 and r0332 (both DNF, so no effect on results), r0244.

## Participant totals (P4A.2)

`summarizeParticipant` is checked against rm's stored totals for every driver in every fixture (`server/test/domain/scoring/participant-golden.test.js`). Participant-level entries in `known-differences.json` carry `participant` instead of `run`.

### `rm-stale-max-runs`: best time ignores the run limit
Four drivers in `rm-real-01` (`p009`, `p012`, `p014`, `p114`, max runs 6) have a 7th run that rm counted, or a best run it skipped. The results were probably stored before the event's limit or runs were edited, and rm didn't rescore. The new engine applies the limit as rm's own full recalculation did. Every other driver in the five fixtures matches.

### `rm-deleted-run-not-rescored`: one run fewer than rm counted
`rm-real-04` `p011` and `p016`: rm's totals count 7 runs, but the backup holds 6 for each, so a run was probably deleted without a rescore. Their best times match.

### `rm-stale-cone-total`: cones of a rerun left out
`rm-real-04` `p027`: rm stored 1 cone, but the driver's runs hold 2 (one on a rerun). rm's own full recalculation counts cones on every finished run, reruns included, so its stored total came from an older incremental update.

### Not compared: `totalReruns`
rm's stored rerun totals are far higher than the reruns in the backup for about 100 drivers (for example 19 stored against 1 rerun run), in three of the five fixtures, while its full recalculation would count the rerun runs. The stored value looks like a counter that went up each time a run was marked for rerun. The new engine counts rerun runs, so the test leaves this field out rather than list 100 entries. It only feeds the "most reruns" fun stat, which the TTOD check (`server/test/domain/scoring/stats.test.js`) leaves out for the same reason; the rest of rm's stored TTOD block matches in all five fixtures.

## Rankings and points (P4A.3)

`rankOverall`, `rankPax` and `rankClass` are checked against rm's stored places, gaps and points for every driver (`server/test/domain/scoring/rankings-golden.test.js`). They are fed rm's stored best times, so this checks ranking alone; best times are checked above. Fixtures `rm-real-01`, `-03` and `-05` match completely, including the one tie at 55.178 s in `rm-real-01`, which the next-best-time rule orders the same way rm's stored places do.

### `rm-diff-float-floor`: gaps 1 ms low (a rule, not listed)
rm stored gaps as `Math.floor((a − b) × 1000) / 1000` on float seconds, so most come out 1 ms below the exact difference. The test accepts a gap that is exactly 1 ms below ours instead of listing about 1,400 entries. Any other gap difference fails.

### `rm-deleted-driver-still-ranked`
`rm-real-02`: a driver was probably deleted after the results were stored (the backup has 7 runs whose participant is gone, which fits). rm's places still count them: overall place 35, PAX place 54 and a place in BSP are taken by nobody, so every driver below is one place lower in rm, with the points that go with it. The gaps to the missing driver show the same thing.

### `rm-stale-after-all-dnf`
`rm-real-04` `p052`: all six runs are DNF now. rm set their places to 0 but kept their old gaps and 1 PAX point (rm never resets those for a driver without a time; the new engine does, rm-findings.md §2). The drivers next to them (`p028`, `p036`, `p064`) still have gaps measured to `p052`'s old time.

## End to end (P4A.5)

`server/test/domain/golden.test.js` runs `scoreEvent` on each fixture and compares everything above at once. It finds the differences listed above, plus these.

### `rm-stale-max-runs` (`stage: "pipeline"`): places around the four stale best times
The rankings test ranks on rm's stored best times, so the four `rm-real-01` drivers whose stored best ignored the run limit (above) change nothing there. End to end, the new engine ranks them on their correct best times, and the places, gaps and PAX points of the drivers around them move with them: 119 entries, all in `rm-real-01`, marked `stage: "pipeline"` so the stage tests leave them out.

### Not compared: `driverRunNumber`
92 runs across the fixtures have a stored driver run number that doesn't match their order (duplicates, gaps, 9 before 8), because rm only renumbered in some code paths. The new engine always derives it from run order (`driverRunNumbers`, tested on its own), so the golden tests don't compare this field.

## Season standings (P7.1)

`computeStandings` is checked against the class and PAX standings rm stored on the last event of three full club seasons (`standings/rm-season-01` to `-03`, 19, 16 and 15 events; `server/test/domain/points/standings-golden.test.js`). They come from a 2018 backup taken after the club's corrections, so rm's stored standings are current. The comparison ranks everyone together (rm never used events to qualify, rm-findings §2) with rm's tie rule. Every entry must match rm's per-event points, totals, event count, place and prior place, or fall in one of the categories below. The test works out each category from the fixture's own rows, so the lists in [`standings/known-differences.json`](standings/known-differences.json) can't hide another kind of difference. Regenerate them with `UPDATE_GOLDEN=1` only after explaining the change here.

### `rm-duplicate-entry`: one member, two cars in one event
The member has two rows in the same event and class group (or two on the PAX board). rm added both rows' points to the total, counted the event twice and showed one of the two rows for that event; the new code counts the event once with the better result (rm-findings §2). The test checks exactly that: rm's event count is ours plus the extra rows, rm's total is the sum of every row, and each of rm's per-event points is one of that event's rows.

### `rm-stale-board`: participant points changed after rm stored the standings
rm's per-event points for the driver disagree with the points on the driver's participants (a corrected or deleted entry, or a member merge), so rm's board was stored before the change. The test checks that rm's own per-event points add up to rm's total. 2 entries per board in 2015 and 2016.

### `rm-rank-shift`: same totals, place moved by one of the above
The driver's points match rm exactly, but the place differs. The test ranks every group again with rm's totals for the duplicate and stale entries (and rm's entries without a member) and requires rm's place for every driver, so a place may only differ because of those entries. A prior place may differ only in a group that has one of them, since rm's totals after the earlier event aren't stored.

### `rm-relinked-member`: rm's board names a member id no participant has any more
After a member merge or relink, rm's stored entry points at a member that no longer has entries (it shows as "no member" in the fixture), and the new code lists the driver under the member their entries now belong to. Not pinned by id: each such entry of ours must pair one to one with an rm entry without a member in the same group and with the same total.

The two 2015 seasons from the earlier 2015 backup were not used: that backup's boards were stored before the last event had results, and many stored entries had gone stale.
