# Golden scoring fixtures

Real autocross events with the results rm stored for them, used by the scoring golden tests (plan chunk P4A.5 in [`conversion/phase-04a-scoring-engine.md`](../../../../conversion/phase-04a-scoring-engine.md)). Until the engine exists, `server/test/domain/golden-fixtures.test.js` checks the files themselves.

## Where they come from

`rm-real-01` to `rm-real-05` are five events from one club's rm 2.3.6 backup (database version 1.0.2), taken after round 10 of the 2015 season. [`scripts/rm-golden-fixtures.js`](../../../../scripts/rm-golden-fixtures.js) built them on the machine that holds the backup. **The backup itself is not in this repository and must never be added.** It contains names, email addresses and passwords.

| Fixture | Sessions | Max runs | Participants | Runs | Why it's here |
|---|---|---|---|---|---|
| `rm-real-01` | 2 | 6 | 132 | 761 | Run limit; rm's stored best times ignore it for 4 drivers |
| `rm-real-02` | 2 | 7 | 125 | 850 | Run limit with many DNFs; one PAX rounding difference |
| `rm-real-03` | 2 | 10 | 120 | 913 | Largest event; one PAX rounding difference |
| `rm-real-04` | 1 | unlimited | 83 | 483 | Latest round; raw times with sub-millisecond noise |
| `rm-real-05` | 1 (none set) | unlimited | 109 | 922 | 1 s cone penalty, no session data, earlier season |

## What's anonymized

- Drivers are `Driver 001`, `Driver 002`, … in the order rm created them (rm's unstable sorts kept that order for ties, so it's kept). Car numbers are replaced by that counter, car descriptions are empty, and ids are generated (`p001`, `r0001`).
- Club, event names, locations, dates, emails and member data are not copied. The script refuses to write a fixture if any string in it matches a name, email, car, club or event string from the backup.
- What remains is class names, PAX indexes, points tables and the times themselves. The times are real, so someone holding the club's published results could match a fixture to an event and, through those results, a row to a driver. The fixture itself adds nothing personal to what was published.

## Format

One JSON file per event, one participant or run per line. Field names follow the core types in the phase 4A plan.

- `eventRules`: `conePenaltyMs`, `maxRuns` (0 = unlimited), `timeCalc` (always `best`), `sessions`.
- `seasonRules`: `classPoints` and `paxPoints` (points by position), `classMethod`, `minClassPoints`, `minPaxPoints`.
- `participants`: `id`, `firstName`, `lastName`, `carNumber`, `carDesc`, `className`, `paxClass`, `paxIndexE4`, `isLadies`, `isFun`.
- `runs`: `id`, `participantId`, `runNumber`, `session`, `status` (`F` or `Q`), `rawMs`, `cones`, `penalty` (`''`, `dnf`, `off`, `rerun`), `splits`.
- `expected.participants`: what rm stored, in ms: `bestMs`, `bestPaxMs`, `rankOverall`, `rankPax`, `rankClass`, `diff*Ms`, `classPoints`, `paxPoints`, `totalRuns`, `totalCountedRuns`, `totalCones`, `totalDnfs`, `totalReruns`. `totalCountedRuns` keeps rm's meaning: finished runs that used up a run (everything but reruns), not runs that counted toward best time.
- `expected.runs`: `driverRunNumber`, `totalMs`, `paxMs` as rm stored them.
- `expected.stats`: rm's TTOD record (`ttod`, `pax`, `mens`, `womens`, `fun`, `coneKiller`, `dnfs`, `reruns`), pointing at a participant id (or `null` when rm had none) with `ms` or `count`.
- `notes`: anything the script changed or noticed, such as runs left out because their participant no longer existed.

rm stored float seconds; the script converts with `Math.round(seconds × 1000)`.

## Known differences

[`KNOWN_DIFFERENCES.md`](KNOWN_DIFFERENCES.md) explains where rm's stored values differ from the new rules and why. [`known-differences.json`](known-differences.json) lists each one: fixture, `run` or `participant`, field, rm value, new value and reason, plus `stage: "pipeline"` for the ones that only show end to end. `server/test/domain/golden.test.js` runs the whole engine on each fixture and fails on any difference that isn't listed, and on any listed one that no longer happens; the `server/test/domain/scoring/*-golden` tests do the same per stage.

## Adding or regenerating fixtures

On the machine with an unzipped rm backup:

```sh
node scripts/rm-golden-fixtures.js <backupDir> --list
node scripts/rm-golden-fixtures.js <backupDir> --out /tmp/golden --event 2015-01-18=rm-real-01
```

`--list` prints each event's date and size only. Review the output before copying it here: open it, check that it has no names, and run `npm test`.
