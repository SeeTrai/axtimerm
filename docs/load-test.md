# Race-day load test

How well does the server keep up with a busy event day: cars finishing, cone calls, the Time Keeper, Cone Counter and Car Queuer screens, and a crowd of participants watching results on their phones? The load test answers that with two scripts:

- `scripts/bench-load-server.js` runs on the machine under test (the Pi). It makes a throwaway event in a temporary data folder (never your real data), fills it with 300 drivers and 3,000 runs through the timing service, and starts the real AXti.me RM server on port 5190. Beside it, on port 5191, a small control service gives the client the event and a worker PIN and reports the server's CPU, memory and event loop delay. It needs the key printed at start-up.
- `scripts/bench-load.js` is the client. It logs in the worker screens with the PIN, connects the phones, and plays the day: the Car Queuer keeps three cars queued, the Time Keeper starts a car and sends a finish every few seconds (or a simulated timer does, with `--via timer`), a Cone Counter calls cones on some of those runs, and every phone holds the live runs and results, opens results pages over HTTP now and then, and drops off the Wi-Fi and comes back.

Latency is measured on the client's own clock, from sending a finish or cone call to each simulated phone receiving the update, so the two machines' clocks don't need to agree.

## On one machine

```sh
node scripts/bench-load.js
```

With no `--bench` it starts the bench server itself, in its own process, on 127.0.0.1. On a Pi this measures the server and the client together on the same four cores, so it's a harsher test than a real event.

## From a laptop against a Pi on a router

This is the real thing: the phones' traffic crosses real Wi-Fi.

1. Set up the event network as you would on the day: the Pi on the router by Ethernet (or Wi-Fi, if that's how you run it), the laptop on the router's Wi-Fi. Stand the laptop roughly where spectators would be.
2. On the Pi, from a clone of this repository with `npm ci` done, on the disk the real data folder lives on (SD card or SSD):
   ```sh
   node scripts/bench-load-server.js
   ```
   Filling 3,000 runs takes a minute or two on a Pi 4. It then prints the command for the client, for example:
   ```
   node scripts/bench-load.js --bench "http://192.168.1.10:5191/?key=7b-1ewzsJ53b"
   ```
3. On the laptop, also from a clone with `npm ci` done, raise the open-file limit (macOS allows only 256 by default, and every phone is a socket) and run the printed command:
   ```sh
   ulimit -n 4096
   node scripts/bench-load.js --bench "http://192.168.1.10:5191/?key=7b-1ewzsJ53b"
   ```
4. Read the report (below). Run the client as many times as you like against the same server: each run adds to the day's board (it first takes off any cars an earlier run left queued). Stop the server with Ctrl+C; it deletes its data folder.

Two runs worth doing each time:

```sh
# Realistic: 50 phones, about the most a 300-driver club has watching at once (three run groups:
# one driving, one working, one resting).
node scripts/bench-load.js --bench "…"
# Stress: three times that.
node scripts/bench-load.js --bench "…" --spectators 150
```

### Watching it in your own browser

The bench server also prints links to the bench event's pages on the Pi's network address: results, announcer, on course and runs (public), one-click links that log in as the Time Keeper, Cone Counter or Car Queuer (the bench PIN is in the link, as on a PIN card's QR code; one browser holds one role at a time), and an admin login (user `bench` with a random password, made fresh each start) to look round the rest of the app. Open them on a laptop or phone on the same network while the client runs to see the day from the screens' side. For screens that look like race day, run the client at a real pace, for example `--finish-every 20` (three cars on course, about a minute each): laps of 30 s or more are timed by the server from each start, as the timer would, so the on-course clocks and the posted times agree. At the default stress pace a lap would last a few seconds, so the Time Keeper sends plausible 40–55 s times instead and the clocks run short of them. Watch only: the client is queueing cars and sending finishes, and anything you change on these screens changes what it measures. Each open page is one more connection, so a few make no difference to the numbers.

### What it drives, and the timer path

Everything goes through the app's real code: the HTTP API with the same requests the screens send (queueing, `POST /start` and `/finish` as the Time Keeper and Manual Timer send them, cone calls), the timing service, the database and the live streams the pages listen to. What's simulated is the people and devices: the client sends what the screens would send, without opening the screens.

By default (`--via manual`) starts and finishes arrive the way the Time Keeper or Manual Timer sends them. With `--via timer`, they come from a simulated JaCircuits Chrono timer instead: the bench server feeds the timer's bytes (a start or finish frame with the timer's clock reading) through the same hardware path a USB timer takes on race day, framing, parser, timer state machine and hardware manager, into the timing service. The timer pairs each finish with the oldest start and works out the time from its own clock. Run both and compare: the two paths should cost about the same, and the timer path has no HTTP request or login in front of it. The simulated timer is a second hardware manager on a fake port, so the Hardware page and the Time Keeper's timer badge still show the app's own (switched off) timer.

### Is it the SD card?

Every timing change is saved in one transaction, and the app waits for the disk to confirm each save (`synchronous = FULL`), so a power cut can't lose a finish. On a slow SD card that wait can be long, and it holds up the whole server while it lasts. The report's "Server saves" lines show how long saves take and how much of that is waiting for the disk. To see what a lighter flush would change, start the bench server with `--synchronous normal` and compare. This is an experiment only: the app keeps `FULL` unless that decision is revisited.

Things to know:

- All the simulated phones share the laptop's one Wi-Fi radio. That carries the same total traffic as a crowd of phones but not the airtime contention of 150 separate radios, so a real crowd can be a little worse. If the laptop's own event loop gets busy the report says so; use fewer `--spectators` or split them across two laptops (run the client on both at once with half the phones each).
- If the client can't reach the Pi, check that both are on the same network and nothing blocks ports 5190 and 5191.
- `--finish-every 3` (the default) is about five to ten times a real day's pace, to leave a margin. `--finish-every 20` is closer to a real day.
- Laptop Wi-Fi power saving can add latency spikes of its own. Keep the laptop on mains power.

## Options

| Client option | Default | Meaning |
|---|---|---|
| `--bench URL` | none: local mode | the URL `bench-load-server.js` printed |
| `--duration S` | 180 | seconds of play |
| `--finish-every S` | 3 | seconds between finishes |
| `--queue N` | 3 | cars kept queued at the start line |
| `--on-course N` | 3 | cars on course at once; the Time Keeper starts each one and the oldest finishes on every beat |
| `--cone-rate R` | 0.3 | share of runs that get a cone call after the finish |
| `--time-keepers N` / `--cone-counters N` / `--car-queuers N` | 2 / 2 / 1 | worker screens; the first Time Keeper sends the finishes |
| `--spectators N` | 50 | phones on the results pages (150 for a stress run) |
| `--view-every S` | 20 | average seconds between one phone's page views |
| `--reconnect-every S` | 300 | average seconds between one phone's Wi-Fi drop-outs (0 = never) |
| `--late-ms MS` | 1000 | an update slower than this counts as late |
| `--via manual\|timer` | manual | starts and finishes from the Time Keeper / Manual Timer requests, or from a simulated serial timer through the hardware manager |
| `--json` | off | also print the whole report as JSON |
| `--drivers N` / `--runs N` | 300 / 3000 | local mode only; for a remote server pass them to `bench-load-server.js` |

## The report and its targets

The client prints update latency (p50, p95, p99, max) for each measure, HTTP response times per route, stream join times (including snapshots after a Wi-Fi drop-out), how long the server's saves take and how much of that is waiting for the disk, the server's CPU, memory and event loop delay, and the five finishes slowest to reach the phones' standings. One or two finishes far behind the rest point at the server (a stall, a slow flush); all of them a bit slow points at the network. Then it checks these targets and exits with 1 when one is missed:

| Check | Target | Why |
|---|---|---|
| Finish → phone standings, p50 / p95 / p99 | 100 / 250 / 500 ms | The server's own share of a finish is budgeted at 50 ms on a Pi (`bench-timing.js`); this adds HTTP, the send to every socket and a Wi-Fi hop each way. Standings that change within a quarter of a second feel instant; the p99 catches stalls that leave phones behind the announcer. (Until December 2026 these were 50 / 150 / 300 ms, set before any Wi-Fi measurement.) |
| HTTP p95, all routes | 200 ms | Results pages must stay quick while timing runs. |
| Server CPU, average | 50% of one core | Leaves room for busier moments and for the Time Keeper's browser if it runs on the same Pi. |
| Server RSS, peak | 400 MB | Well clear of a 2 GB Pi 4. |
| Server event loop delay, worst p99 over one second | 100 ms | A blocked loop delays everyone's updates. |
| Dropped updates (gaps in a stream's `seq`) | 0 | A gap forces a resync. |
| Missed updates (never arrived in 10 s) | 0 | Phones that lost the connection during an update are excused: they get it in the snapshot when they come back. |
| Standings without the finished driver | 0 | The standings message sent with a finish must include that driver. |
| Late updates (over `--late-ms`) | 0.1% | |
| Failed requests and skipped finishes | 0 | A skipped finish means the server got less load than asked for. |

Reference, both halves on one 4-core 2.3 GHz Xeon (cloud, Node 22), 300 drivers, 3,000 runs, 200 phones, a finish every 2 s for 90 s: finish → phone standings p50 15 ms, p95 23 ms, p99 118 ms; finish → phone run list p50 9 ms; HTTP p95 7 ms; server CPU 8% average, RSS 207 MB, event loop p99 25 ms; no dropped, missed or late updates. Pi 4 results are in the master plan's [to do on real hardware](../conversion/00-master-plan.md#8-to-do-on-real-hardware). The other benches and hardware checks are in [benchmarks.md](benchmarks.md).
