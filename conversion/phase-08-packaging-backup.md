# Phase 8 — Packaging, install, services and backup (3.0.0)

**Goal:** a non-developer downloads one file, runs it on Windows, macOS, Linux or a Raspberry Pi, and reaches it from a phone. Data is easy to back up and restore.

**Outcome you can demo:** on a fresh Pi with Raspberry Pi OS, download `axtime-linux-arm64`, run `./axtime install-service`, reboot, and open `http://axtime.local:5181` from a phone. Back up from the web UI and restore onto a Windows laptop.

**Depends on:** Phases 0 (ADRs 001–002), 5 and 6. **rm reference:** `setup.js` and `SETUP.bat` (node-windows service), `lib/backupRestore.js`, `lib/upgrade.js` (auto-upgrade, dropped), `gulpfile.js` and `gulp.config.js` (old release packaging), views `backup`, `restore*`.

---

## Design

### Build outputs (per release)
| Target | Artifact | Notes |
|---|---|---|
| Windows x64 | `axtime-<ver>-win-x64.zip` (`axtime.exe` + `serialport` binding if ADR 002 needs it) | Signed if a certificate is available |
| macOS arm64 / x64 | `axtime-<ver>-macos-arm64.zip`, `-macos-x64.zip` | Signed and notarized if an Apple Developer ID is available; otherwise documented Gatekeeper steps |
| Linux x64 | `axtime-<ver>-linux-x64.tar.gz` | |
| Linux arm64 (Pi 4/5) | `axtime-<ver>-linux-arm64.tar.gz` | Tested on Raspberry Pi OS (64-bit) |
| Any | `axtime-<ver>-source.tar.gz` | For `npm start` users |

Built by `scripts/build-sea.js` (grown from `scripts/spike/build-sea.js`, see [ADR 001](adr/001-packaging.md)): stage `server/src`, `web/dist` and the target's production `node_modules` → ZIP → `node --build-sea` with `useVfs` and `vfsArchive` → strip (Linux) or ad-hoc/Developer ID sign (macOS). No esbuild step: the executable runs the same files as `npm start`. `serialport` loads from inside the executable ([ADR 002](adr/002-serialport-in-sea.md)), so the Windows zip needs no separate binding file. Built natively on each platform in a GitHub Actions release workflow (cross-building native bindings is fragile). Checksums (`SHA256SUMS`) published with each release.

### Command-line interface
`axtime` with subcommands (a small argument parser, no dependency):
- `axtime` / `axtime start`: run the server.
- `axtime install-service` / `uninstall-service`: Windows service, systemd unit, or launchd agent.
- `axtime backup [--out file]`, `axtime restore <file>`.
- `axtime reset-password <username>`: recovery when the admin forgets their password (needs local access to the machine).
- `axtime demo`: seed demo data (Phase 6).
- `axtime --version`, `axtime doctor` (checks port availability, data dir permissions, serial access, and prints LAN URLs).

### Data location
| OS | Default data dir |
|---|---|
| Windows | `%ProgramData%\AXtime` when run as a service, else `%LOCALAPPDATA%\AXtime` |
| macOS | `~/Library/Application Support/AXtime` |
| Linux / Pi | `/var/lib/axtime` as a service, else `~/.local/share/axtime` |
Override with `--data-dir` or `AXTIME_DATA_DIR`. Holds `axtime.db`, `axtime.config.json`, `uploads/`, `logs/`, `captures/`, `backups/`.

### Backup format (`.axtbak`)
A zip containing `manifest.json` (app version, schema version, created at, club list, file checksums), `axtime.db` (a consistent snapshot made with `VACUUM INTO`, safe while the app is running), and `uploads/`. Restore checks the manifest, refuses newer schema versions, runs migrations on older ones, and keeps the previous database as `axtime.db.before-restore-<timestamp>`.

---

## Chunks

### P8.1 — Single-executable build
Implement `scripts/build-sea.js` per ADR 001/002. Assets served from SEA (`sea.getAsset`) when packaged, from disk in dev, behind one `assets.js` interface. Version and commit embedded at build time.
**Tests:** smoke test in CI on each platform: start the built executable, hit `/api/v1/health`, load the home page, stop.

*As built:*
- `scripts/build-sea.js [--target <os>-<cpu>] [--node <binary>] [--out dir]` writes `dist/release/axtime-<version>-<target>[.exe]` and a `.sha256` beside it. The target defaults to the machine running it. The entry is `scripts/sea-entry.js`, which calls the same `main()` as `npm start`.
- **No `assets.js`:** ADR 001's virtual file system serves `web/dist` and the migrations through plain `node:fs`, so `npm start` and the executable share every code path.
- **Version and commit:** the version comes from the staged `package.json`, and the commit and target from a staged `build-info.json`. They are shown in `/api/v1/health` (`build`, `null` from source) and in the startup log line.
- **Linux:** a copy of Node is stripped **before** the app goes in (117 MB instead of 149 MB). Stripping the finished executable drops the app's section, and it crashes (found while building this chunk).
- **macOS:** the executable is signed ad hoc, or with `AXTIME_CODESIGN_IDENTITY` when a Developer ID exists (open question 1).
- **Dependencies:** `npm ci` from a lockfile cut out of the repository's `package-lock.json` (`scripts/lib/stage-lock.js`, with the root's `overrides`), so the executable holds exactly the tree CI tested and license-checked, and the same commit always builds the same files. They install with `--ignore-scripts`, so nothing compiles for the build machine instead of the target. serialport ships prebuilt bindings (ADR 002).
- **Smoke test:** `scripts/smoke-sea.js` starts the executable on a fresh data folder. It checks health (version, commit, migrated db), `index.html` and a hashed script, runs the setup wizard and lists serial ports through the API (serialport loaded from inside the executable, ADR 002), checks it is still running, then stops it with SIGTERM and expects exit 0 (any exit within 10 s on Windows, which has no SIGTERM). It prints cold start and idle RSS. On linux-x64 (Xeon, December 2026) it measured 608 ms cold start and 119 MB idle RSS, still inside ADR 001's budget but at its edge.
- **Workflow:** `.github/workflows/sea.yml` ("Executables") builds and smoke tests linux-x64, linux-arm64, win-x64 and darwin-arm64 natively. It runs on pushes to main, on PRs touching packaging files, and by hand, and keeps the executables as artifacts for 14 days. macOS x64 joins in the release workflow (P8.6).
- The P0.7 spike (`scripts/spike/`, `spike-sea.yml`) stays until P8.2's `axtime doctor` covers its `ports`, `open` and `bench` commands, because the real-hardware checks in ADR 001 and 002 use them.

### P8.2 — CLI, data dir and doctor
`server/src/cli.js` with the subcommands above (except service install). Data dir resolution per OS. `doctor` output designed for support ("paste this when asking for help").

**As built:**
- `axtime [start] | doctor | reset-password <user> [--club <short> | --owner] | demo | --version | --help`, options `--data-dir <path>` and `--service`. Bad or extra arguments exit 2 with the help text. `doctor` only reads: it loads the config without creating it and opens the database read-only. The executable's entry (`scripts/sea-entry.js`) runs `runCli`; from source it is `node server/src/cli.js <command>`.
- Data folder: `--data-dir` > `AXTIME_DATA_DIR` > per-OS default (`server/src/dataDir.js`). A source checkout keeps `./data` so developers see no change. The executable uses `%LOCALAPPDATA%\AXtime` (Windows), `~/Library/Application Support/AXtime` (macOS) or `$XDG_DATA_HOME/axtime` (Linux, default `~/.local/share/axtime`); with `--service` it uses `%ProgramData%\AXtime` or `/var/lib/axtime`, ready for P8.3.
- `doctor` is read-only: it never migrates or creates the database. It reports version and build, Node and OS, config, data folder (writable?), schema (and "upgrades to N at the next start"), size, whether setup is done, whether the port is free or held by AXti.me or something else, the LAN addresses phones should use, serial ports, and on Linux whether the user is in `dialout`. It exits 1 when a check fails.
- `reset-password` sets a temporary password that must be changed at next sign-in, signs the user out everywhere and writes an audit entry. `demo` moved from `scripts/demo.js` (which now calls it).
- The P0.7 spike stays: `doctor` covers `ports`, but not the spike's `open` and `bench` hardware checks.

### P8.3 — Service installers
- **Windows:** register a service. Options to settle in this chunk: the built-in `sc.exe create` with a small service wrapper, or bundle WinSW (a single small exe, MIT). `node-windows` (what rm used) is not suited to a SEA. Record the choice in ADR 004.
- **Linux/Pi:** write `/etc/systemd/system/axtime.service` (User=`axtime`, created with `dialout` group for serial access, `Restart=on-failure`, data in `/var/lib/axtime`), enable and start.
- **macOS:** a `launchd` agent in `~/Library/LaunchAgents` (or a daemon with `sudo`).
- Uninstall reverses each step and never deletes data.

**As built** ([ADR 004](adr/004-windows-service.md)):
- **Windows** is a Task Scheduler task, not a service: a plain Node program can't answer the Service Control Manager, and a scheduled task needs no wrapper to ship. It runs as SYSTEM at boot with no time limit, on battery too, and adds a firewall rule for phones. A second trigger fires every minute and is ignored while AXti.me runs, so it comes back within a minute after a crash (Task Scheduler's "restart on failure" didn't, in CI).
- The executable is copied to a fixed place (`/usr/local/bin/axtime`, `%ProgramFiles%\AXtime\axtime.exe`, `~/Applications/AXtime/axtime`) so the download can be moved or deleted. A source checkout is run where it is (Node plus `server/src/cli.js`).
- Linux needs sudo, Windows an administrator; macOS refuses sudo, since the agent belongs to the signed-in user (data in its usual `~/Library/Application Support/AXtime`).
- Each install is a list of steps planned by pure functions from a probe of the machine (`server/src/cli/service.js`), so unit tests check the plans; `scripts/smoke-service.js` installs, kills and uninstalls the real executable on every CI runner.
- Uninstall keeps the data folder and, on Linux, the `axtime` user.

### P8.4 — LAN discovery
Optional mDNS advertisement so phones can use `http://axtime.local:<port>`. Use a small pure-JS mDNS responder (for example `multicast-dns`), off by default if it causes trouble on Windows. Event home page shows a QR code of the best LAN URL for phones (local QR generation, as in P3.7).

**As built:**
- `server/src/mdns.js` answers A queries for `<mdnsName>.local` with `multicast-dns` 7.2.5 (MIT, pure JS, about 100 kB with `dns-packet` and `thunky`), loaded only at start so a failure just logs a warning. It runs one responder per network address (rescanned every 30 s), and only the responder on the asking phone's network answers, so the reply leaves through that network. `mdnsUrl` is published (API, QR card, startup log) only while a responder is active. A page opened by its `.local` name still puts an IP address in its QR code, for Android phones that can't look the name up. On by default (`"mdnsName": "axtime"` in `axtime.config.json`; `""` turns it off, another name allows two servers on one network); only when listening on every address, and only from `axtime start` / `npm start`, never in tests. Windows trouble has not shown up yet, so it is on everywhere; the real-hardware list checks it.
- `server/src/lan.js` orders the network addresses best first: `192.168.*`, `10.*`, `172.16–31.*`, others, link-local last, and adapters of Docker, VPNs and virtual machines after real ones. QR codes and PIN cards use the first.
- `GET /api/v1/lan` (public, no-store): `{ urls, mdnsUrl }`. Only local-network addresses, which anyone on the network can see anyway.
- `PhoneQrCard` on the event home page: a QR code of the event page. Opened on the laptop itself (`localhost`) it uses the best network address. Shows `axtime.local` as a second, typed option: some Android phones don't resolve `.local`, so the QR code always uses the IP address.
- `axtime doctor` shows the network name line.

### P8.5 — Backup and restore
- `services/backup.js`: create and restore `.axtbak` as designed above.
- API: `POST /api/v1/backups` (`club.manage`, creates and returns a download), `GET /api/v1/backups` (list in data dir), `POST /api/v1/backups/restore` (multipart, owner only, puts the app into maintenance mode, then restarts its db connection).
- Scheduled automatic backup: daily and before every migration, keeping the last 14.
- UI: Backup page (create, download, list, restore with a typed confirmation).
**Tests:** backup while writes are happening produces a valid db; restore round trip; refuses a newer schema.

**As built:**
- `services/backup.js` with `db/backup.js` (SQLite: `VACUUM INTO` snapshot, read-only check, and the swap). New dependency `fflate` 0.8.4 (MIT, pure JS) for the zip: Node 24 has no zip reader. Files are **stored, not compressed**: compressing a big database would hold up a running event for seconds on a Pi.
- **Restore swaps the database in place** with SQLite's online backup into the server's own file, in one step, so every route, stream and the timing service keep their connection (prepared statements re-prepare themselves). Before the swap it checks the file strictly (a valibot manifest schema, every zip entry listed and checksummed, safe paths, unpacked size at most twice the file plus 16 MB), unpacks the uploads to the side, waits for requests that change data and are already running (new ones get a 503; health still answers), and stops the timer hardware. Then it upgrades an older backup and swaps `uploads/`; if either fails, the previous database and uploads go back. Afterwards it drops the timing service's and the timer's memory, moves every stream's `seq` on and closes socket transports, so screens reconnect by themselves and get fresh snapshots, and starts the hardware again with the restored settings.
- **What was there is kept as a `before-restore` backup** (restorable from the list) rather than `axtime.db.before-restore-<timestamp>`, so undo is the same button.
- **Owner only** (`backups.manage`, a new owner-only permission) instead of `club.manage`: a backup holds every club's members, so a club admin of one club must not download another's. rm let club admins back up because it had one club per install in practice.
- Automatic backups: `daily` (a minute after start, then hourly checks; when the newest backup is a day old), `before-upgrade` (at start when migrations are pending), `before-restore`. The 14 newest automatic ones are kept; manual ones are never deleted.
- `axtime backup [--out file]` works while the server runs. `axtime restore <file>` refuses while AXti.me answers on its port.
- e2e stops at a refused file (a real restore would swap the database under the specs running alongside); the round trip, a backup during an open write transaction, newer schema, damaged checksum and `../` paths are server tests.

### P8.6 — Release workflow and docs
- `.github/workflows/release.yml`: on a `v*` tag, build every target natively, run the smoke test on each, attach artifacts and checksums to a GitHub Release with notes from `CHANGELOG.md`.
- User docs in `docs/` (or a docs site later): Quick start (Windows, Mac, Pi), "Setting up an event day network" (laptop or Pi + travel router, phones join Wi-Fi, nothing needs internet), Timing hardware setup, Backup and restore, Troubleshooting.
- Pi guide: recommended hardware (Pi 5 4 GB, good power supply, SSD or high-endurance SD card), OS image, install steps, optional read-only root tips.

**As built:**
- `.github/workflows/release.yml`, on a `v*` tag (or by hand for an existing tag):
  - `scripts/release-notes.js` fails unless the tag matches `package.json` and `CHANGELOG.md` has a `## [<version>]` section, which becomes the notes.
  - Each target (linux-x64, linux-arm64, win-x64, darwin-arm64, darwin-x64 on `macos-15-intel`) runs `npm run check`, builds, runs both smoke tests (program and service) and packs with `scripts/package-release.js`.
  - The publish job adds the source archive (`git archive`) and `SHA256SUMS`, and creates the release (a pre-release for tags with `-`).
- **Archives:** `axtime-<version>-<target>/` holds `axtime[.exe]`, `LICENSE.txt` and `START-HERE.txt`, as a `.zip` (Windows, macOS; made with the system bsdtar) or `.tar.gz` (Linux). The Executables workflow also packs on every run, including darwin-x64, so packing is tried before the first tag.
- **Signing:** a `AXTIME_CODESIGN_IDENTITY` secret is passed through for macOS when a Developer ID exists (open question 1); until then the docs explain the Gatekeeper and SmartScreen steps.
- **Docs:** `docs/quick-start.md`, `event-network.md`, `timing-hardware.md`, `backup-restore.md`, `troubleshooting.md` and `raspberry-pi.md`, linked from the README.

### P8.7 — Release candidate and 3.0.0
- Needs [P5.8](phase-05-hardware.md#p58--hardware-test-hardening-before-300) (hardware test hardening, issue #72) done first: built in December 2026 (PRs 122–124).
- Run a full event on a Pi with the packaged build.
- Fix blocking issues, then tag `3.0.0`.

### P8.8 — Check for updates (Server settings)
Not in the first plan: Chris asked for it on 2026-12-10, after the first alpha releases and the upgrading guide (P8.6). It answers open question 3 (notify only, never auto-install).

**As built:**
- **Server settings page** (`/server`, permission `server.manage`: the owner and club admins): the data folder, the version, the computer and whether AXti.me runs as a service (`describeInstall` in `services/updates.js`: packaged when `build-info.json` exists; a service when the process is the program `install-service` copied, or has `--service`).
- **Check for updates** (`POST /server/updates/check`): asks `GET /repos/{GITHUB_REPO}/releases?per_page=100` on GitHub's API (one page: a hundred releases back) (config `updatesUrl`, `AXTIME_UPDATES_URL` for tests) only when pressed; 10 s time limit; an answer is reused for 5 minutes (GitHub allows 60 unauthenticated requests an hour). Offline, rate-limited or failed checks answer `{ ok: false, problem }`, never an error. Pre-releases are optional (on by default when this copy is one). The notes of every newer release are shown. `domain/updates/releases.js` compares versions (semver, pre-releases before their release) and picks the archive (`releaseArchiveName`, shared with `scripts/package-release.js`).
- **Download** (`POST /server/updates/download {version}`, a version the check found): only for a packaged copy, into `<data>/updates/` (one download kept; refuses without the size plus 200 MB free). It reads `SHA256SUMS`, streams the archive while hashing it, stops after 30 s without data, and keeps it only if size and SHA-256 match. Progress is polled (`GET /server/updates/download`); `DELETE` cancels or deletes. A verified download survives a restart (`download.json`).
- **Next steps** (`domain/updates/steps.js`): the upgrading guide's steps for Windows, macOS and Linux, as a service or by hand, with the downloaded file's path filled in, and `--data-dir` when this copy runs on another data folder than its usual one (the Linux service's folder is read with `sudo cat … | tar`, so the unpacked folder is yours). A source checkout gets git steps and no download.
- **Race day:** the page always says never to upgrade on race day, and names any event dated today or live.
- **Repository name** in one place, `server/src/project.js` (`GITHUB_REPO`), also used by the About page link, START-HERE.txt and the offline check.
- **Offline rule:** GitHub is asked only on the button; `updatesEnabled: false` (`AXTIME_UPDATES_ENABLED=0`) hides it.

---

## Done when
- [ ] Download → run → phone access works on all five targets, verified by someone other than the developer.
- [ ] Services survive reboot on Windows, Pi and macOS.
- [ ] Backup/restore round trip between OSes.
- [ ] `3.0.0` released with checksums and docs.

## Open questions
1. Code signing: is a Windows certificate and an Apple Developer ID available (about $100–400/year each)? Unsigned builds work but show scary warnings. **Decided (Chris, 2026-12-08): no paid accounts for now.** macOS builds are signed ad hoc (`codesign --sign -`); `AXTIME_CODESIGN_IDENTITY` stays optional and is used only if set, and notarization would be added only then. The quick start and each archive's START-HERE.txt explain the one-time Open Anyway / Run anyway step.
2. Should there be a ready-made Raspberry Pi SD-card image later, or is "Pi OS + install command" enough?
3. Auto-update: rm had one (through live.axti.me). Keep it out of 3.0 and just show "a new version is available" when online? **Recommendation: yes, notify only, never auto-install during an event.** **Built (P8.8, 2026-12-10):** Check for updates on Server settings, when pressed; it downloads and verifies the file and shows the steps, and never installs.
