# Benchmarks and hardware checks

How to measure AXti.me RM on the machine it will run on at an event, usually a Raspberry Pi, and where the numbers go. Each script prints its result and its target. The open checks are listed in the master plan's [to do on real hardware](../conversion/00-master-plan.md#8-to-do-on-real-hardware). Tick a check there once you have recorded its result.

A Pi 4 stands in for a Pi 5 in the speed checks: it is slower, so if it passes on a Pi 4, it passes on a Pi 5.

## Set up (once, on the machine under test)

```sh
git clone https://github.com/AXtime/axtime-rm.git
cd axtime-rm
npm ci
npm run build
```

You need the Node.js version in `.node-version` or newer. Run the scripts from a folder on the disk the real data folder will live on (SD card or SSD): the benches keep their throwaway database in the current folder, because the OS temp folder is often in memory (tmpfs) and would hide the cost of saving to disk.

## Speed benches

| What | Command | Target | Record in |
|---|---|---|---|
| Scoring: rescore after one finish (`rescoreDrivers`) and full rescore (`scoreEvent`), 300 drivers and 3,000 runs | `node scripts/bench-scoring.js [drivers] [runs]` | under 10 ms per finish; under 50 ms for a full rescore | [master plan §8](../conversion/00-master-plan.md#8-to-do-on-real-hardware), Pi table |
| One finish through the whole timing service (transaction, rescore, save, live messages) | `node scripts/bench-timing.js [drivers] [runs]` | median under 50 ms | master plan §8, Pi table; [phase 4B, P4B.2](../conversion/phase-04b-run-queue-timing.md) |
| SQLite: 10,000 inserts in one transaction, select 1,000 rows | `node scripts/bench-sqlite.js` | for reference (no hard target); run it from the data disk | [ADR 001](../conversion/adr/001-packaging.md) "Raspberry Pi 4" |
| Password hashing (scrypt): the cost of each login | `node scripts/bench-scrypt.js` | login under 250 ms | [phase 1, P1.1](../conversion/phase-01-auth-clubs.md) "As built" |

The scoring and timing benches build the same event from a fixed seed on every machine, so numbers from different machines compare directly. If `bench-timing.js` misses its target, profile it with `node --cpu-prof scripts/bench-timing.js` and open the `.cpuprofile` in Chrome DevTools.

## Race-day load test

Finishes, cone calls, the worker screens and 50 phones on the live results (150 as a stress run), measured from a laptop over the event router's Wi-Fi. The full guide is in [load-test.md](load-test.md). In short:

1. On the Pi: `node scripts/bench-load-server.js`. It prints a command for the laptop.
2. On the laptop, from a clone with `npm ci` done: `ulimit -n 4096`, then the printed `node scripts/bench-load.js --bench "http://<pi>:5191/?key=…"`.
3. Run it again with `--spectators 150` for the stress run, and once with the server started as `node scripts/bench-load-server.js --synchronous normal` to see what the SD card's flush costs.
4. Once more with `--via timer` on the client: starts and finishes then come from a simulated timer through the hardware manager, as with a USB timer on race day.
5. To run everything on the Pi alone, which is harsher: `node scripts/bench-load.js`.

While it runs, the bench server's output has links to the bench event's results, announcer, on course and worker screens (with the PIN) to watch in your own browser.

Targets (also in the guide):
- finish → phone standings p50 / p95 / p99 under 100 / 250 / 500 ms (over Wi-Fi)
- HTTP p95 under 200 ms
- server CPU under 50% of one core
- peak RSS under 400 MB
- no dropped, missed or failed updates

Record the results in the master plan §8 Pi table.

## The packaged executable: size, cold start, memory

Use the same single file people download.

1. Get the build for the machine:
   - After a release, download it from [Releases](https://github.com/AXtime/axtime-rm/releases).
   - Before a release, open the latest **Executables** workflow run on `main` in GitHub Actions and download the artifact, e.g. `axtime-linux-arm64`. You need to be signed in to GitHub, and artifacts expire after 14 days.
   - Unzip it.
2. From the repository folder:
   ```sh
   node scripts/smoke-sea.js ~/Downloads/axtime-<version>-linux-arm64
   ```
   It prints the executable size, "cold start to first health answer" and "idle RSS". Targets: cold start under 2 s, idle RSS under 120 MB. Over either, revisit the packaging decision in ADR 001.
3. Memory with 30 phones connected: the release executable has no client mode, but the spike executable from the latest **Spike SEA** workflow run (artifact `axtimerm-spike-linux-arm64`) does:
   ```sh
   chmod +x axtimerm-spike-linux-arm64
   ./axtimerm-spike-linux-arm64                                   # note the "ready … ms" and "rss" lines
   ./axtimerm-spike-linux-arm64 clients http://localhost:3000 30  # in a second terminal; check rss again
   ```
   Target: under 200 MB.

Record the results in [ADR 001](../conversion/adr/001-packaging.md) under "Still to check on real hardware".

## Service and phone checks

Run these with the executable from the section above.

1. **The service survives a reboot.**
   - Install it: `sudo ./axtime-<version>-linux-arm64 install-service` on a Pi or Linux. On Windows use `axtime.exe install-service` from an administrator prompt; on a Mac, `./axtime install-service`.
   - Reboot, then open AXti.me from a phone without logging in to the machine.
   - Record it in [ADR 004](../conversion/adr/004-windows-service.md). If Windows doesn't come back, switch to WinSW (the ADR 004 fallback).
2. **`axtime.local` works.**
   - On an iPhone, an Android phone and a Windows laptop on the same network, open `http://axtime.local:5181`. Repeat with the server on a Pi, a Mac and Windows.
   - Record it in [phase 8, P8.4](../conversion/phase-08-packaging-backup.md). If it fails with Windows servers, the plan is to turn mDNS off there by default.

## Checks that need a timer

Reading a real USB timer, capturing its bytes for the test fixtures, and the cross-platform hardware check are covered in [timing hardware](timing-hardware.md) and [phase 5](../conversion/phase-05-hardware.md) (P5.1 captures with `scripts/capture-serial.js`, P5.7 validation, ADR 002 and ADR 003).

## Sending results

If you'd rather not edit the plan yourself, paste each command's output into an issue or a pull request. Note the machine, the OS, the storage (SD card or SSD), and the Node version (`node --version`).
