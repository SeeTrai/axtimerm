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
rm's stored rerun totals are far higher than the reruns in the backup for about 100 drivers (for example 19 stored against 1 rerun run), in three of the five fixtures, while its full recalculation would count the rerun runs. The stored value looks like a counter that went up each time a run was marked for rerun. The new engine counts rerun runs, so the test leaves this field out rather than list 100 entries. It only feeds the "most reruns" fun stat.

## Participant results (to confirm in P4A.3 and P4A.5)

These were found while building the fixtures, checking by hand against the rules in the phase 4A plan. They aren't in `known-differences.json` yet, because nothing tests participant results until the engine exists. Whoever builds P4A.5 should confirm each one and add it there.

- **Stored `driverRunNumber` goes stale.** 92 runs across the fixtures have a driver run number that doesn't match their order (duplicates, gaps, 9 before 8). rm only renumbered in some code paths. The new engine always derives it from run order, so don't compare this field.
- **Overall ranks in `rm-real-02`** differ from a plain sort by best time from about 35th place down (each driver one place lower), which suggests a stored rank from a driver whose result later changed. Check when ranking is built.
