# Phase 5 — Timing hardware

**Goal:** real timing hardware drives the event. All three rm interfaces are supported, each with tests built from real captured data, plus a replay mode so anyone can develop and demo without hardware.

**Outcome you can demo:** plug a JaCircuits Chrono timer into a Pi → pick the port and interface on the Hardware page → trip start and finish → the queued car finishes on every phone. Then unplug everything and replay a recorded event file through the same path.

**Depends on:** Phase 4B. **rm reference:** `lib/hardwareEvents.js` (protocol comments l.20–40, `calcTime`/`calcTime2` l.42–55, `handleJaChrono`, `handleJaNormal` l.482, `handleTlinkDirect`, `tLinkErrorCheck`, framing parsers l.522–640, port handling l.680–790, RA6X80 display output l.95–125), `lib/hardware.js.deprecated`, `lib/hardwareEvents_old.js`, `/admin/hardware` route, `/api/hardware/*` routes, `public/scripts/hardware.js`, `models/config.js` (`interfaceTypes`). Protocol summary: [rm-findings.md](rm-findings.md) §4.

---

## Design

```
server/src/hardware/
  ports.js           list ports (SerialPort.list), open with retry/backoff, close
  framing.js         byte stream → frames (LF-terminated 9-byte for JaCircuits, CR-terminated for TLink)
  parsers/
    jacircuitsNormal.js
    jacircuitsChrono.js
    tlinkDirect.js
  timer.js           frames → timing events; owns start FIFO, splits, last finish
  replay.js          recorded file → virtual port (same interface as a real port)
  recorder.js        raw bytes → capture file (rotating) for diagnostics and fixtures
  display/ra6x80.js  optional scoreboard output
  manager.js         wires port + parser + timer to services/timing.js and chrono.js
```

### Layers
1. **Framing** (pure): bytes in, frames out. Keeps a partial buffer between chunks (serial data arrives in arbitrary pieces). `248` (device disconnected) is a frame of its own for JaCircuits.
2. **Parsers** (pure): frame in, *device message* out, for example `{ kind: 'start', stamp: '123456' }`, `{ kind: 'time', ms: 45123 }`, `{ kind: 'battery', levels: {...} }`, `{ kind: 'error', code: 2 }`.
3. **Timer** (pure state machine, `(state, message, now) → { state, events[] }`): turns device messages into *timing events* — `start`, `finish { rawMs, splits }`, `split { index, ms }`, `resetStart`, `resetFinish`, `disconnected`, `battery`, `warning`. Owns the start FIFO (cars on course), split pairing by position, clock wraparound (`calcTime` for 6-digit JaCircuits stamps, `calcTime2` for TLink's 9 digits), TLink duplicate-start and post-error start suppression.
4. **Manager** (I/O): opens the configured port, feeds bytes through 1–3, sends timing events to `services/timing.js` (`finishNext`, `resetFinish`, `resetStart`) and `services/chrono.js`, records raw bytes, reconnects on unplug, and reports status on the `admin` stream.

Because layers 1–3 are pure, almost all hardware behaviour is tested with captured bytes and no device.

### Capture file format (`.axtcap`)
JSON Lines, one line per chunk received: `{"t": <ms since capture start>, "b": "<base64 bytes>"}`, with a first header line `{"device": "jacircuits-chrono", "baud": 9600, "splits": 1, "capturedAt": "...", "notes": "..."}`. Easy to diff, edit and replay at real speed or instantly.

### Test plan
Timing input decides results, and rm had no tests for it. Every layer gets the tests below. "Fixtures" means the real captures from P5.1 plus the synthetic streams described here. Until Chris records real captures, the synthetic streams are the only check, and they only prove we match our reading of rm.

**Synthetic stream generator** (`server/test/helpers/hardwareStream.js`). It builds the exact bytes a device would send from a script of physical events (`start`, `split 1`, `finish`, `reset finish`, `unplug`, `error 3`, …) with chosen clock stamps, and returns the bytes and the expected device messages and timing events. Each test then states its scenario in a few lines instead of hand-written byte arrays. The generator is checked against the real captures once they exist: the same scenario must produce byte-identical output.

**1. Framing (`framing.js`)**
- Chunking: every fixture, fed in every split point for short ones and in 1,000 random chunkings (1 byte up to the whole file) for long ones, yields the same frames. Uses a seeded random generator so a failure is reproducible from the printed seed.
- Partial frames: a frame cut at every byte position, with the rest arriving later, or never (port closed). A trailing partial frame is reported once at close, not as a frame.
- Terminators: `13 10`, `13` alone (TLink), `10` alone, `10 13`, and a stray `13` or `10` between frames.
- `248` disconnect: alone, mid-frame (the partial frame is dropped with a warning), repeated, and followed by normal frames once the timer is back.
- Noise: random bytes before, between and inside frames; long runs of `0x00` and `0xFF` (what a floating line or a wrong baud rate produces); a byte stream with no terminator for a long time. The buffer is capped (for example 256 bytes): past the cap it drops data with one warning instead of growing forever.
- Wrong baud or framing: the bytes a 9600-baud stream turns into when read at 4800, 19200 and 115200 baud (generated, and captured once in P5.1 if Chris can). These must give warnings and no timing events, never a fake start or finish.
- Fuzzing: `node:test` property tests that feed seeded random byte arrays (and random mutations of real fixtures: flipped bits, dropped bytes, duplicated bytes) and assert only invariants: never throws, every frame is well formed or reported, memory stays bounded. Runs a fixed number of cases in `npm test` and many more in a nightly CI job.

**2. Parsers (one per device)**
- Every message type in rm-findings §4, valid and invalid: wrong length, non-digit in the stamp, unknown leading byte, a JaCircuits code arriving on the TLink parser and the other way round, all-zero time (reset finish), TLink `E1`–`E5`, battery and integrity messages with each sensor value.
- JaCircuits Normal's reversed digit order, tested with asymmetric values (`000123` vs `321000`) so a reversal bug can't pass.
- Table-driven: one row per byte sequence and the exact expected message or warning.

**3. Timer state machine (`timer.js`)**
- Clock wraparound at exactly the limit, one below and one above, for 6 digits (JaCircuits) and 9 digits (TLink); a finish stamp equal to the start stamp; a run that would be longer than a full clock cycle (warning, not a negative or tiny time).
- Ordering: 1 to 5 cars on course; finishes paired with the oldest start; splits paired by position; a split or finish with no car on course (warning, matching rm's message); a start, then an unplug, then a finish.
- Resets: reset start and reset finish at every point of a multi-car sequence; reset finish when nothing has finished; repeated resets.
- TLink errors: an error then the duplicate start (ignored); an error with no following start; two errors in a row; a real new start with the same stamp as the previous one long after (must decide and document whether rm's "same stamp = duplicate" rule applies).
- Configuration mismatch: split messages when the event has 0 splits; 2 splits configured but the device sends 1.
- Model check: a small reference model (a plain list of cars on course) runs alongside the timer on thousands of seeded random event scripts, and both must agree on every finish time and warning.
- Long streams: a generated event-day stream (for example 1,500 runs over 8 hours, with wraparounds, resets, errors and unplugs) runs through framing, parser and timer in under a second, with flat memory use, and gives the expected finish times.

**4. Full-event replay against known results**
- The anonymized golden events from the 2015 backup (`server/test/fixtures/golden/rm-real-*`) have each run's raw time. The generator turns each event into a timer byte stream (starts and finishes spaced like a real event, with several cars on course). Replay feeds it through the whole path (manager → timing service → scoring) on a temp database. Every run must finish with the same raw time, and the event must score to the same results as the golden file.
- The same for each real P5.1 capture: its "truth" notes become the expected finish times.
- The backup has finish times only, not serial bytes, so this tests the path from bytes to results, not rm's exact byte format. Real captures cover that.

**5. Manager and ports**
- A fake port (`EventEmitter` with the serialport interface): open fails, open succeeds after retries, data, `error`, `close` mid-frame, unplug and replug (the partial frame is discarded and the timer state is kept), the port disappearing from the list, two quick reconnects.
- Recorder: rotating capture files stay under their size limit, and a recorded session replays to the same events.

Coverage target: over 95% of lines and branches in `framing.js`, `parsers/` and `timer.js` (`node --test --experimental-test-coverage`), checked in CI for those files.

### serialport packaging
Uses `serialport` v13 (`@serialport/bindings-cpp` prebuilt for win-x64, macOS arm64/x64, linux-x64, linux-arm64). How it ships inside the single executable is decided by the Phase 0 spike (ADR 002). The hardware module is loaded lazily, so the app still runs (manual timing only) if the native binding fails to load, and the Hardware page says why.

### Permissions on Linux and macOS
On a Pi the user running the app must be in the `dialout` group. The Hardware page detects "permission denied" opening a port and shows the exact fix. The Phase 8 service installer adds the group.

---

## Chunks

### P5.1 — Capture real data (Chris + hardware)
Before writing parsers, record real streams from each device with a tiny standalone script (`scripts/capture-serial.js`, which uses serialport and writes `.axtcap`). For each device, capture:
- a normal sequence of 10+ runs (with splits for Chrono, if Chris's setup uses them),
- two cars on course at once,
- the timer's reset-finish and reset-start buttons,
- unplugging and replugging the sensor or the cable,
- for TLink: battery messages, an error code followed by a duplicate start.
- if possible, the same stream read at the wrong baud rate, and a few minutes of an idle connected timer (to see any keep-alive or noise).
Write down what physically happened next to each capture (the "truth"), since that becomes the test expectation. Store in `server/test/fixtures/hardware/<device>/`.

### P5.2 — Framing and parsers
`framing.js`, the three parsers and the synthetic stream generator. **Tests:** sections 1 and 2 of the test plan above (chunking, partial frames, terminators, `248`, noise, wrong baud, fuzzing, every message type).

### P5.3 — Timer state machine
`timer.js`. **Tests:** from fixtures and synthetic cases — FIFO pairing with multiple cars on course, splits pairing and the "split tripped with no car on course" warning, wraparound at the clock limit, reset start and reset finish (the last start goes back to the front of the FIFO), TLink error then duplicate start ignored, configuration mismatch (event has 0 splits but split messages arrive → warning, matching rm's message). Plus the rest of section 3 of the test plan: the reference model check and the long event-day stream.

### P5.4 — Port manager and replay
`ports.js`, `manager.js`, `replay.js`, `recorder.js`.
- Settings stored in `settings` (`hardware.enabled`, `port`, `interface`, `splitCount` taken from the live event, `recordRaw`).
- Auto-reconnect with backoff when the port disappears, and a status broadcast.
- Replay: choose a capture file, play at 1× / 5× / instant into the live event.
- Rotating raw-capture recording during real events (keeps the last N MB), so a problem at an event can be replayed later.

**Tests:** manager with a fake port (an `EventEmitter` honouring the same interface) — connect, data, unplug, reconnect; replay end to end into the timing service on a temp db, producing finished, scored runs. Sections 4 and 5 of the test plan: the golden events replayed as byte streams must score to the same results.

### P5.5 — Hardware page and API
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/hardware` | `timing.manage` (status, settings, detected ports) |
| PUT | `/api/v1/hardware` | `timing.manage` (settings) |
| POST | `/api/v1/hardware/start`, `/stop`, `/restart` | `timing.manage` |
| POST | `/api/v1/hardware/reset-start`, `/reset-finish`, `/reset-all` | `timing.manage` |
| GET | `/api/v1/hardware/battery` | `timing.manage` (TLink) |
| POST | `/api/v1/hardware/replay` | `timing.manage` (`{ file, speed }`) |
| GET | `/api/v1/hardware/captures`, `/captures/:name` | `timing.manage` (download recordings) |

**UI:** Hardware page with port picker (refresh list), interface picker (JaCircuits Normal, JaCircuits Chrono, TLink Direct), connect/disconnect, a live log of the last 50 messages, battery levels for TLink sensors, reset buttons, replay controls, and clear error help (permission denied, port busy, binding not loaded).
The Time Keeper console (P4B.5) gains a small hardware status indicator.

### P5.6 — Scoreboard display output (optional)
`display/ra6x80.js`: send each finish time to an RA6X80 scoreboard on a second serial port (rm's `convertTimeToHexForRA6880Display`: `0x80`, digits reversed, padded, `13 10`). Only if Chris or another club still uses one; needs a capture or the device to verify.

### P5.7 — Cross-platform hardware check
Run the same session (live device + replay) on Windows, macOS and a Pi 5, and record results in `conversion/adr/003-hardware-validation.md`. Include a USB-serial adapter check (FTDI, CH340, Prolific), as those drivers differ by OS.

---

## Done when
- [ ] All three interfaces time real runs on Windows, macOS and a Pi.
- [ ] Parsers and timer state machine have over 95% coverage, driven by real captures, and every item in the test plan has a test.
- [ ] Fuzz and model-check tests run in `npm test` (fixed cases) and in a nightly CI job (many more cases).
- [ ] The golden events replayed as timer byte streams score to the same results.
- [ ] Replay of a full recorded event produces the same results as the live session did.
- [ ] Unplugging and replugging mid-event recovers without restarting the app.
- [ ] Feature inventory rows for hardware ticked.

## Open questions
1. Which devices does Chris have on hand for captures (and does anyone still use JaCircuits Normal or TLink)?
2. Splits: how many do clubs use in practice (0, 1 or 2)?
3. Is the RA6X80 scoreboard still in use (P5.6)?
4. Any new hardware worth planning an interface for later (for example network-attached timers)?
