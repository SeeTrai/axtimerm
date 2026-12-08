# Timer fixtures

Byte streams from timing hardware, for the hardware tests in phase 5 ([`conversion/phase-05-hardware.md`](../../../../conversion/phase-05-hardware.md)). Each stream is a `.axtcap` file with a `.truth.json` next to it that says what the timer state machine must report.

## Derived, not captured

**Every file here today is derived, not captured.** Nobody on the project has a timer to record yet (December 2026), so the streams are built from the device formats that rm 2.3.7 expected, as read from its `lib/hardwareEvents.js` (summarized in [`rm-findings.md` §4](../../../../conversion/rm-findings.md)). No rm code is copied; the generator is new.

You can tell a derived file by:
- its name starts with `derived-`,
- the `.axtcap` header has `"derived": true` and `"capturedAt": null`,
- the `.truth.json` has `"derived": true`,
- both carry a `source` that says "Not captured from a real timer".

A derived stream only proves that our code reads what rm read. If the real devices send something rm didn't expect, these files won't show it. Real captures are on the [to do on real hardware](../../../../conversion/00-master-plan.md#8-to-do-on-real-hardware) list.

## Files

| Device | Scenario | What happens |
|---|---|---|
| `jacircuits-chrono` | `ten-runs` | Ten cars one at a time, each finish followed by its display time frame |
| | `two-cars-on-course` | Two cars on course with one split each, then a single car |
| | `two-splits` | A split tripped with no car, then two splits per car, one missed |
| | `reset-start-and-finish` | A false start reset with `S`, a false finish reset with the `000000` time frame |
| | `clock-wraparound` | The 6-digit clock wraps while a car is on course |
| | `three-cars-on-course` | Three cars on course at once with interleaved splits; one is a DNF that still crosses the finish |
| | `dnf-leaves-course` | A car drives off course without crossing the finish: every later finish pairs with the wrong start until someone takes it off course |
| | `disconnect-and-replug` | Byte 248 while a car is on course; its finish then has no start |
| | `noise-and-malformed` | Port noise, a frame split over three reads, short frame, unknown flag, split with no splits configured, non-digit stamp |
| `jacircuits-normal` | `times-and-resets` | Finished times only, reset finish, unplugged mid-frame, a short frame |
| `tlink-direct` | `ten-runs-and-battery` | Ten cars, battery levels (reported only when they change), an integrity frame |
| | `three-cars-on-course` | Three cars on course at once; one is a DNF that still crosses the finish |
| | `errors-and-duplicates` | Error then resent start, a duplicate start, an error from the finish sensor while a car is on course, an all-zero start, an error from another sensor |
| | `clock-wraparound` | The 9-digit clock wraps while a car is on course |

## How they're made

[`scenarios.js`](scenarios.js) lists each scenario: what the device sends and when (`steps`), and what should come out (`truth`, written by hand from the step times). [`scripts/derive-hardware-fixtures.js`](../../../../scripts/derive-hardware-fixtures.js) turns them into the files:

```sh
node scripts/derive-hardware-fixtures.js
```

`server/test/scripts/derive-hardware-fixtures.test.js` fails if the files are out of date with `scenarios.js`. The script only touches `derived-*` files, so real captures in the same folders are safe.

### `.truth.json`
`events` lists what the timer reports, in order: `start`, `finish` (`rawMs`, `splits` with `null` for a missed split), `split` (`index` 1 or 2, `ms`), `resetStart`, `resetFinish`, `disconnected`, `battery` (`levels` per sensor A–G and Z), and `warning` with a `code`: `malformed_frame`, `unknown_frame`, `finish_without_start`, `split_without_car`, `split_not_configured`, `device_error` (with `sensor` and `deviceCode`), `start_ignored_after_error`, `duplicate_start`, `invalid_start`.

## DNFs
A DNF (missed gate) that still crosses the finish is timed like any car; the Time Keeper marks the penalty, so the timer data looks normal. The hard case is a car that leaves the course **without** crossing the finish: the timer keeps its start, so the next finish is paired with it and every later time is off by one car. `dnf-leaves-course` records what the timer reports when nobody acts. The fix is **Left course** on the Time Keeper (DNF for that car, and its start comes off course in the timing service and the timer); see `server/test/hardware/manager.test.js`.

## Assumptions
What rm's code doesn't settle, and what a real capture should confirm or correct:

1. **Clock stamps count milliseconds.** rm divides the difference by 1000 to get seconds. JaCircuits wraps at 1,000,000 (6 digits), TLink at 10^9 (9 digits).
2. **JaCircuits Chrono sends a time frame (`128`, digits reversed) after each finish**, for its display. rm's comment lists it, and rm ignores it except for `000000` (reset finish). The fixtures put it 5 ms after the finish frame.
3. **The reset start frame (`S`) carries the current clock reading.** rm ignores its digits.
4. **Frames end with CR LF for JaCircuits and CR alone for TLink.** rm's TLink parser would drop every frame if an LF followed the CR.
5. **A TLink error frame is the sensor letter, `E`, the code, and seven zeros** (`AE30000000`), from rm's comment on the error codes.
6. **TLink battery frames are `ZB` and one digit per sensor A–G and Z; integrity frames are `ZW` and eight characters** that may include `:` (rm's comment). Integrity is ignored, as in rm.
7. **After a sensor A error, TLink sends the last start again**, which is why rm ignores the next start. The fixtures resend it with the same stamp.
8. **Only JaCircuits Chrono sends splits** (`C`, `D`). rm's TLink code never reads split sensors.

## Where the new timer differs from rm
These are in [`rm-findings.md` §2](../../../../conversion/rm-findings.md) too.

- An error frame from the TLink finish sensor (`BE2…`) is a warning. rm treated it as a finish, took the oldest car off course and computed a time from the letters.
- Errors from sensors C–G are warnings. rm dropped them silently.
- A JaCircuits frame whose stamp isn't six digits is a `malformed_frame` warning. rm parsed it into a nonsense time.
- TLink elapsed time wraps at 10^9 (the stamp's width). rm wrapped at 10^(digits of the start stamp without leading zeros).
- Everything rm only wrote to its console (finish with no car, duplicate start, short frames) is a warning the Hardware page can show.
