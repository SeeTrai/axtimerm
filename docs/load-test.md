# Race-day load test

How well does the server keep up with a busy event day: cars finishing, cone calls, the Time Keeper, Cone Counter and Car Queuer screens, and a crowd of participants watching results on their phones? The load test answers that with two scripts:

- `scripts/bench-load-server.js` runs on the machine under test (the Pi). It makes a throwaway event in a temporary data folder (never your real data), fills it with 300 drivers and 3,000 runs through the timing service, and starts the real AXti.me RM server on port 5190. Beside it, on port 5191, a small control service gives the client the event and a worker PIN and reports the server's CPU, memory and event loop delay. It needs the key printed at start-up.
- `scripts/bench-load.js` is the client. It logs in the worker screens with the PIN, connects the phones, and plays the day: the Car Queuer keeps three cars queued, the Time Keeper sends a finish every few seconds, a Cone Counter calls cones on some of those runs, and every phone holds the live runs and results, opens results pages over HTTP now and then, and drops off the Wi-Fi and comes back.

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
4. Read the report (below). Run the client as many times as you like against the same server: each run adds to the day's board. Stop the server with Ctrl+C; it deletes its data folder.

Things to know:

- All the simulated phones share the laptop's one Wi-Fi radio. That carries the same total traffic as a crowd of phones but not the airtime contention of 150 separate radios, so a real crowd can be a little worse. If the laptop's own event loop gets busy the report says so; use fewer `--spectators` or split them across two laptops (run the client on both at once with half the phones each).
- If the client can't reach the Pi, check that both are on the same network and nothing blocks ports 5190 and 5191.
- `--finish-every 3` (the default) is about five to ten times a real day's pace, to leave a margin. `--finish-every 20` is closer to a real day.

## Options

| Client option | Default | Meaning |
|---|---|---|
| `--bench URL` | none: local mode | the URL `bench-load-server.js` printed |
| `--duration S` | 180 | seconds of play |
| `--finish-every S` | 3 | seconds between finishes |
| `--queue N` | 3 | cars kept queued |
| `--cone-rate R` | 0.3 | share of runs that get a cone call after the finish |
| `--time-keepers N` / `--cone-counters N` / `--car-queuers N` | 2 / 2 / 1 | worker screens; the first Time Keeper sends the finishes |
| `--spectators N` | 150 | phones on the results pages |
| `--view-every S` | 20 | average seconds between one phone's page views |
| `--reconnect-every S` | 300 | average seconds between one phone's Wi-Fi drop-outs (0 = never) |
| `--late-ms MS` | 1000 | an update slower than this counts as late |
| `--json` | off | also print the whole report as JSON |
| `--drivers N` / `--runs N` | 300 / 3000 | local mode only; for a remote server pass them to `bench-load-server.js` |

## The report and its targets

The client prints update latency (p50, p95, p99, max) for each measure, HTTP response times per route, stream join times (including snapshots after a Wi-Fi drop-out), the server's CPU, memory and event loop delay, then checks these targets and exits with 1 when one is missed:

| Check | Target | Why |
|---|---|---|
| Finish → phone standings, p50 / p95 / p99 | 50 / 150 / 300 ms | The server's own share of a finish is budgeted at 50 ms (`bench-timing.js`); this adds HTTP and the fan-out to every socket. People notice a delay past about a third of a second. |
| HTTP p95, all routes | 200 ms | Results pages must stay quick while timing runs. |
| Server CPU, average | 50% of one core | Leaves room for busier moments and for the Time Keeper's browser if it runs on the same Pi. |
| Server RSS, peak | 400 MB | Well clear of a 2 GB Pi 4. |
| Server event loop delay, worst p99 over one second | 100 ms | A blocked loop delays everyone's updates. |
| Dropped updates (gaps in a stream's `seq`) | 0 | A gap forces a resync. |
| Missed updates (never arrived in 10 s) | 0 | Phones that lost the connection during an update are excused: they get it in the snapshot when they come back. |
| Late updates (over `--late-ms`) | 0.1% | |
| Failed requests | 0 | |

Reference, both halves on one 4-core 2.3 GHz Xeon (cloud, Node 22), 300 drivers, 3,000 runs, 200 phones, a finish every 2 s for 90 s: finish → phone standings p50 15 ms, p95 23 ms, p99 118 ms; finish → phone run list p50 9 ms; HTTP p95 7 ms; server CPU 8% average, RSS 207 MB, event loop p99 25 ms; no dropped, missed or late updates. Pi results go in the master plan's [to do on real hardware](../conversion/00-master-plan.md#8-to-do-on-real-hardware). The other benches and hardware checks are in [benchmarks.md](benchmarks.md).
