# Phase 5 — Timing hardware

**Goal:** real timing hardware drives the event. All three rm interfaces are supported, each with tests built from timer data (derived from rm's formats until real captures exist, see P5.1), plus a replay mode so anyone can develop and demo without hardware.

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

### serialport packaging
Uses `serialport` v13 (`@serialport/bindings-cpp` prebuilt for win-x64, macOS arm64/x64, linux-x64, linux-arm64). How it ships inside the single executable is decided by the Phase 0 spike (ADR 002). The hardware module is loaded lazily, so the app still runs (manual timing only) if the native binding fails to load, and the Hardware page says why.

### Permissions on Linux and macOS
On a Pi the user running the app must be in the `dialout` group. The Hardware page detects "permission denied" opening a port and shows the exact fix. The Phase 8 service installer adds the group.

---

## Chunks

### P5.1 — Derived timer data (real captures later)
*Changed December 2026:* nobody on the project has a timer or a Pi 5 yet, so instead of recording real streams first, P5.1 builds **derived** fixtures from the device formats rm 2.3.7 expected (`lib/hardwareEvents.js`, summarized in [rm-findings.md](rm-findings.md) §4). Real captures move to the master plan's [to do on real hardware](00-master-plan.md#8-to-do-on-real-hardware) list and are added next to the derived files when someone has the hardware.

- `server/test/fixtures/hardware/scenarios.js` describes each scenario: what the device sends and when, and the expected timer output ("truth") worked out by hand from the step times.
- `scripts/derive-hardware-fixtures.js` writes `server/test/fixtures/hardware/<device>/derived-<scenario>.axtcap` and `.truth.json`. Both are marked `"derived": true` with a `source` saying they weren't captured; a test fails if they drift from `scenarios.js`.
- Scenarios cover what the plan asked captures to cover: ten normal runs, two cars on course, one and two splits, reset start and reset finish, unplugging (byte 248, also mid-frame), clock wraparound, port noise and malformed frames, and for TLink battery levels, error codes and duplicate starts.
- The [fixture README](../server/test/fixtures/hardware/README.md) lists the assumptions rm's code doesn't settle (what a real capture must confirm) and where the new timer deliberately differs from rm.

When real captures arrive, record them with `scripts/capture-serial.js` (built in P5.4 with the recorder), write down what physically happened as a `.truth.json`, and store them without the `derived-` prefix. If one disagrees with a derived fixture, the capture wins: fix the code and the scenario, and drop the assumption.

### P5.2 — Framing and parsers
`framing.js` and the three parsers. **Tests:** each fixture file fed in random chunk sizes (1 byte to whole file) produces the same messages; malformed frames are reported as warnings, never crash; `248` disconnect handling.

*As built:* `framing.js` (`splitFrames(device, state, chunk)`, pure, state is the unfinished frame), `parsers/jacircuitsChrono.js`, `jacircuitsNormal.js`, `tlinkDirect.js` and `parsers/index.js` (`parseFrame`, `decodeChunk` = framing + parsing), with the message types in `parsers/messages.js`. Stamps stay digit strings so the timer knows the clock width. `capture.js` reads `.axtcap` files (needed by the tests now, and by replay in P5.4). Differences from rm (rm-findings §2): a frame with non-digit characters is `malformed`, an error frame from any TLink sensor is `error` (not a start or finish), an LF after a TLink CR is skipped, and more than 32 bytes without a terminator are cut off as `malformed` instead of growing forever; the rest of that line is then dropped up to its terminator (or a JaCircuits 248), so a valid-looking tail of noise can't become a reset or a time. Frames rm dropped silently (wrong length, unknown flag) become `malformed` / `unknown` messages so the timer can warn. The fixture test feeds every capture whole, byte by byte, as recorded and in seeded random chunks, and checks the message kinds against the scenario's steps.

### P5.3 — Timer state machine
`timer.js`. **Tests:** from fixtures and synthetic cases — FIFO pairing with multiple cars on course, splits pairing and the "split tripped with no car on course" warning, wraparound at the clock limit, reset start and reset finish (the last start goes back to the front of the FIFO), TLink error then duplicate start ignored, configuration mismatch (event has 0 splits but split messages arrive → warning, matching rm's message).

*As built:* `timer.js`: `createTimer({ device, splitCount })` and `applyMessage(state, message) → { state, events }`. Events are `start` (with `stamp`), `finish` (`rawMs`, `splits` with `null` for a missed split, plus the start and finish stamps), `split`, `resetStart`, `resetFinish`, `disconnected`, `cleared` (operator `clear`), `battery` (only when levels change) and `warning` (`code`, a `message` for the Hardware page, and `sensor`/`deviceCode` for TLink errors). Reset start and reset finish are always reported, as rm did, so the timing service can act on them after a restart; reset finish reaches back 10 cars. Reset start drops the cancelled car's split times too. Reset finish puts the car's split times back in front; a split it had not reached stays to come, unless a car behind it has passed that split since, in which case a `null` placeholder keeps later splits paired with the right car. A disconnect or `clear` forgets the cars on course but keeps battery levels and the TLink duplicate-start memory (rm's `init()` did the same). The fixture test checks every `.truth.json` event by event; the split warning keeps rm's wording.

### P5.4 — Port manager and replay
`ports.js`, `manager.js`, `replay.js`, `recorder.js`, and `scripts/capture-serial.js` (a standalone recorder for real captures, see P5.1).
- Settings stored in `settings` (`hardware.enabled`, `port`, `interface`, `splitCount` taken from the live event, `recordRaw`).
- Auto-reconnect with backoff when the port disappears, and a status broadcast.
- Replay: choose a capture file, play at 1× / 5× / instant into the live event.
- Rotating raw-capture recording during real events (keeps the last N MB), so a problem at an event can be replayed later.

**Tests:** manager with a fake port (an `EventEmitter` honouring the same interface) — connect, data, unplug, reconnect; replay end to end into the timing service on a temp db, producing finished, scored runs.

*As built:* `ports.js` loads `serialport` 13 on first use (a failed binding becomes an error on the Hardware page, not a crash) and lists ports; on Linux without `udevadm` (containers, minimal images) it lists `/dev/tty{USB,ACM,AMA,S}*` itself, because `serialport` crashes the process there instead of rejecting. `openErrorHelp` turns permission denied (with the `dialout` fix on Linux), busy and not-found errors into plain words. `manager.js` (`createHardwareManager`) reads the `hardware` setting (`{ enabled, port, interface, recordRaw }`; defaults off), takes the split count from the live event when it connects, and routes timer events to the timing service: start → `start`, finish → `finishNext` with `rawMs` (a missed split ends the split list so later splits keep their places), reset start → `timerEvent('reset_start')`, reset finish → `resetFinish`, disconnect and operator reset all → `timerEvent('clear')`. Battery, splits and warnings go to a 50-line log in the status. Reconnects wait 1, 2, 5, 10 then 30 s. `replay.js` plays a capture as a port at 1×, 5× or instantly (source `replay`). `recorder.js` writes `<dataDir>/captures/hw-<time>-<device>.axtcap`, rotating at 5 MB and keeping 4 files. `scripts/capture-serial.js` records a real timer for fixtures. `index.js` starts the manager last and stops it on shutdown. The status reaches the admin stream in P5.5. Changing the live event's split count takes effect on the next connect (P5.5 restarts the manager when settings change). Keeping the timer and the timing service in step: the timer takes a message's new state only when the timing service accepted every event it produced (a refused reset finish, a start with no live event or a failed write leave the timer as it was; an unplug or reset all always clears). When another event goes live, the timer drops its cars on course, so a finish never pairs with another event's start. When the port closes with cars on course, they are cleared in the timing service too, since the new connection starts a fresh timer. Start, stop, replay and reconnects each take a ticket and give up after any await if a newer one began, so a stop right after a start or a replay always wins, and starting with hardware turned off closes the open port. Recordings started in the same second are numbered after the highest one there, pruning orders them by time and number, and never deletes the file being written.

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

*As built:* `api/hardware.js` + `schemas/hardware.js`, page `/c/:club/admin/hardware` (also at `/c/:club/events/:id/hardware`, where the Time Keeper badge links, so a Time Keeper signed in with the event's PIN can open it) (`HardwareView.vue`, helpers in `web/src/hardware.js`, nav item "Hardware"). The timer is one per install and feeds the live event, so `timing.manage` is checked against the live event's club; with no live event only the owner may use the page. Saving settings restarts the manager. Recordings and files to replay live in `<dataDir>/captures/` (plain `.axtcap` names only, no paths); replay needs a live event. **Changed from the plan:** status is polled every 2 s by the page (and every 10 s by the Time Keeper's "Timer: …" badge, shown only on the live event) instead of an `admin` stream: it is one install-wide status for one or two operator screens, and the streams are per event. Every write is audited as `hardware.*`. Restarting, saving settings or starting a replay with cars on course clears them in the timing service too, since the fresh timer can't finish them. The page refreshes the recordings list every 10 s while open, and a failed save keeps the form as typed.

### Left course (added after P5.5)
Chris chose (2026-12-07) a way to fix a car that drives off the course without crossing the finish, which rm couldn't: every later finish took the start before its own. A DNF, in Chris's words. The Time Keeper's queue shows **Left course** on each car that is on course (the first *n* queued cars, *n* = cars on course). `POST /api/v1/runs/:id/left-course` (`timing.manage`, no body) runs the `leftCourse` queue operation: the queued run finishes with a DNF and no time, and its place in the queue is its place on course. In the same transaction the timing service stores a `remove_start` timer event naming that start's timer event id (`timer_events.start_id`, migration 008), so a restart rebuilds the same list; a car that hasn't started is refused (409). After the commit the service tells its `onCourseChange` listeners, and the hardware manager drops the same start (and the splits it reached) from the timer with a `removeStart` message, if the timer had the same number of cars on course; otherwise it leaves the timer alone and logs a warning to use Reset all. The Time Keeper's (and the manual timer's) **Reset start** and **Clear course** reach the timer the same way: before, only the Hardware page's buttons did, and the two lists could drift apart. Changes the timer sent itself (source `hardware` or `replay`) are not echoed back. The Hardware page says where the button is. Reset finish never picks a run that left the course (it skips the runs named by `remove_start` events), so it undoes the last real finish and puts back the matching start.

### P5.6 — Scoreboard display output (optional) — skipped
**Skipped** (Chris, 2026-12-07). Kept here in case a club asks for it later.

`display/ra6x80.js`: send each finish time to an RA6X80 scoreboard on a second serial port (rm's `convertTimeToHexForRA6880Display`: `0x80`, digits reversed, padded, `13 10`). Only if Chris or another club still uses one; needs a capture or the device to verify.

### P5.7 — Cross-platform hardware check
Run the same session (live device + replay) on Windows, macOS and a Pi 5, and record results in `conversion/adr/003-hardware-validation.md`. Include a USB-serial adapter check (FTDI, CH340, Prolific), as those drivers differ by OS.

---

## Done when
- [ ] All three interfaces time real runs on Windows, macOS and a Pi.
- [ ] Parsers and timer state machine have over 95% coverage, driven by the derived fixtures (and real captures once they exist).
- [ ] Replay of a full recorded event produces the same results as the live session did.
- [ ] Unplugging and replugging mid-event recovers without restarting the app.
- [ ] Feature inventory rows for hardware ticked.

## Open questions
1. Which devices does Chris have on hand for captures (and does anyone still use JaCircuits Normal or TLink)? *Answer (Chris, December 2026): none yet and no Pi 5; build from derived data (P5.1) and capture later.*
2. Splits: how many do clubs use in practice (0, 1 or 2)?
3. Is the RA6X80 scoreboard still in use (P5.6)? *Answered: skipped for now (Chris, 2026-12-07).*
4. Any new hardware worth planning an interface for later (for example network-attached timers)?
