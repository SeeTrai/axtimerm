# ADR 001: Packaging as a Node single executable with a virtual file system

**Status:** Accepted (December 2026), with one check still to do on a real Raspberry Pi 5 (below).
**Chunk:** P0.7. **Affects:** Phase 8.

## Context
The master plan wants one downloadable file per platform (win-x64, macOS, linux-x64, linux-arm64 for the Pi), with `npm start` still supported. Open questions from phase-00: can a Node single executable application (SEA) serve the Vue app, open SQLite through `node:sqlite`, and stay inside the Pi performance budget (cold start under 2 s, idle RSS under 120 MB, under 200 MB with 30 phones)?

The original idea (phase-08) was to bundle the server into one file with esbuild and add `web/dist` as SEA assets read through `sea.getAsset()`. That would need code paths that differ between `npm start` and the executable.

## What we tried
Node 26.14.0 (current LTS) has `node --build-sea` with `"useVfs": true`, `"mainFormat": "module"` and a `"vfsArchive"` ZIP. The executable mounts the ZIP as a read-only virtual file system, and ordinary `node:fs` reads, `import` and `require` work inside it.

`scripts/spike/build-sea.js` stages the repository layout (`server/src`, `web/dist`, production `node_modules` for the target OS and CPU), zips it, and runs `node --build-sea` with a small entry (`scripts/spike/sea-main.js`). **No app code changed**: migrations, the built web app and `import.meta.url`-relative paths resolve inside the VFS. The data folder stays on the real disk (`./data` by default, as with `npm start`).

`.github/workflows/spike-sea.yml` builds natively on each GitHub runner and runs `scripts/spike/smoke.js`: start the server, time the first `/api/v1/health` answer, fetch `index.html` and a hashed asset, connect 30 socket.io clients, run the SQLite bench and list serial ports.

## Results (GitHub-hosted runners, Node 26.14.0, December 2026)
| | linux-x64 | linux-arm64 | win-x64 | darwin-arm64 |
|---|---|---|---|---|
| Executable size | 149.4 MB (122 MB stripped) | 149.6 MB | 98.9 MB | 142.4 MB |
| Zipped artifact | 53 MB | 53 MB | 43 MB | 49 MB |
| Cold start → first health answer | 404 ms | 406 ms | 506 ms | 347 ms |
| Idle RSS | 113 MB | 109 MB | 89 MB | 120 MB |
| RSS, 30 sockets + 100 requests | 114 MB | 110 MB | 82 MB | 122 MB |
| SQLite: 10k inserts in one transaction | 11.5 ms | 11.7 ms | 11.5 ms | 11.4 ms |
| SQLite: select 1000 rows | 0.85 ms | 1.05 ms | 0.96 ms | 0.98 ms |
| Serves web app, health, sockets | yes | yes | yes | yes (ad-hoc signed) |

For comparison, the same server under plain `node server/src/index.js` on linux-x64 idles at about 88 MB, so the executable costs roughly 20 MB more resident memory.

`node:sqlite` works unchanged inside the executable (WAL files are created next to the database on the real disk).

## Decision
1. Release artifacts are Node SEAs built with `node --build-sea`, `useVfs` and a `vfsArchive` holding the normal repository layout. **No esbuild bundling step**; `npm start` and the executable run the same files.
2. Each platform is built natively on its own GitHub runner (as the spike workflow does), from the exact Node version in `.node-version`.
3. Linux executables are stripped (`strip`) before packaging; this saved 27 MB with no change in behaviour. *P8.1:* strip the Node binary **before** `--build-sea`: stripping the finished executable removes the section holding the app, and it then crashes at start.
4. macOS executables need at least an ad-hoc signature (`codesign --sign -`); Developer ID signing and notarization stay a Phase 8 decision.
5. The source archive plus `npm start` remains a supported way to run, and is the fallback if a platform's SEA misbehaves.

## Consequences
- Phase 8's `scripts/build-sea.js` grows out of `scripts/spike/build-sea.js` (add stripping, checksums, the CLI entry), and the release workflow out of `spike-sea.yml`.
- Phase 8 still has to choose the default data folder per OS (the spike used `./data`).
- **Memory is close to budget.** Idle RSS on linux-arm64 runners is about 110 MB against a 120 MB budget, and macOS is at 120 MB. Phase 8 should measure whether bundling the server code (less VFS module loading) or `--max-semi-space-size` lowers it, and Phase 6 must watch RSS as features land. 30 sockets add only about 1 MB, so the 200 MB event budget looks safe.
- `useVfs` is new in Node 26. If it changes in a later Node line, the fallback is the documented `sea.getAsset()` approach or the source archive.

## Raspberry Pi 4 (Chris, 8 December 2026)
A 2018 Raspberry Pi 4 Model B (Cortex-A72, 2 GB) on a plain SD card, Node 26.14.0, `node scripts/bench-sqlite.js`:

| | Pi 4 |
|---|---|
| SQLite: 10k inserts in one transaction | 96.0 ms |
| SQLite: select 1000 rows | 6.12 ms |
| Single-row write transaction | 4.317 ms |

The database sat on the SD card. A first run kept it in the OS temp folder, which on current Raspberry Pi OS is in memory (tmpfs): that gave 77.6 ms and 6.11 ms for the first two rows and only 0.065 ms per write, because the flush each commit makes (`synchronous = FULL`) cost nothing. The script now keeps its database in the current folder.

Reads are about 6–7 times slower than the cloud runners, as expected. Each durable commit costs about 4 ms on an SD card, almost all of it the flush. That is fine for an event: `bench-timing.js` (on the SD card, with the real flush) puts a whole finish at 21 ms.

## Still to check on real hardware
Chris, on a Raspberry Pi 5 with Raspberry Pi OS 64-bit, download the `axtimerm-spike-linux-arm64` artifact from the latest **Spike SEA** workflow run, then:
```sh
chmod +x axtimerm-spike-linux-arm64
./axtimerm-spike-linux-arm64 bench
./axtimerm-spike-linux-arm64            # note the "ready … ms" and "rss" lines; open http://<pi-ip>:3000 on a phone
./axtimerm-spike-linux-arm64 clients http://localhost:3000 30   # in a second terminal; check rss again
```
Record the numbers here. If cold start is over 2 s or idle RSS over 120 MB on the Pi, revisit decision 1.
