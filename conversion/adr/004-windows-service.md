# ADR 004: Starting AXti.me with the computer (Windows: a scheduled task)

**Status:** Accepted (December 2026), with checks on real machines still to do (below).
**Chunk:** P8.3. **Affects:** Phase 8 (install, docs).

## Context
`axtime install-service` must start AXti.me when the computer starts, and again after a crash, on Windows, Linux (Pi) and macOS. Linux and macOS have one obvious way each (a systemd unit, a launchd agent). On Windows the plan named two options: `sc.exe create` with a small service wrapper, or bundling WinSW. rm used `node-windows`, which is not suited to a single executable.

A Windows service must answer the Service Control Manager. The single executable is plain Node and doesn't, so `sc.exe create` on its own gets it killed about 30 seconds after it starts. That leaves a wrapper:

| Option | What it costs |
|---|---|
| WinSW (MIT) | A second executable (v2 needs .NET Framework; v3, self-contained, is still a pre-release) that the build downloads, checks and ships, or that `axtime.exe` carries and writes to disk at install time. Another program to keep up to date. |
| Our own wrapper | Native code or another runtime: not worth it. |
| **Task Scheduler** (built in) | A task that runs `axtime.exe start --service` as SYSTEM at boot. Nothing to ship. |

## Decision
On Windows, `install-service` registers a **Task Scheduler task** ("AXti.me RM") instead of a Windows service:
- Runs as SYSTEM at boot, before anyone signs in; data in `%ProgramData%\AXtime`.
- No time limit (the default stops a task after 72 hours) and keeps running on battery.
- **Restart after a crash:** Task Scheduler's "restart on failure" setting did not restart a killed `axtime.exe` in CI (only a task that fails to start counts). So the task also has a trigger that fires every minute; with "do not start a new instance" it does nothing while AXti.me runs, and starts it again within a minute after a crash. systemd and launchd restart within about 5 and 10 seconds.
- `axtime.exe` is copied to `%ProgramFiles%\AXtime`, so moving or deleting the download doesn't break it.
- A Windows Firewall rule lets phones in: a task running as SYSTEM never shows the "allow access" prompt.

Linux uses a systemd unit (`/etc/systemd/system/axtime.service`, user `axtime` in `dialout`, `Restart=on-failure`, data in `/var/lib/axtime`, program copied to `/usr/local/bin/axtime`). macOS uses a launchd agent for the signed-in user (`~/Library/LaunchAgents/me.axti.rm.plist`, program in `~/Applications/AXtime`), so it starts at sign-in rather than at boot; a laptop at an event is signed in anyway. A system-wide macOS daemon can come later if someone needs one.

## Consequences
- Nothing new to download, check or license; the same `axtime.exe` is the whole install.
- It isn't listed in `services.msc`; it is in Task Scheduler. `axtime uninstall-service` removes it, and the docs (P8.6) say where to look.
- Stopping it by hand is `schtasks /Change /TN "AXti.me RM" /DISABLE`, then `schtasks /End /TN "AXti.me RM"` rather than `sc stop`: ending it alone lets the minute trigger start it again. Install and uninstall disable the task before ending it for the same reason.
- `uninstall-service` run from the installed `axtime.exe` can't delete that file while it runs, so a detached helper deletes it a few seconds after the command exits.
- A crash on Windows costs up to a minute before AXti.me is back, against seconds on Linux and macOS. If that proves too slow at events, WinSW stays the fallback, behind the same `install-service` command.

## Checked in CI
`scripts/smoke-service.js` runs in the Executables workflow on every target: install, health answers, kill the process and wait for it to come back, uninstall, and check it stopped. First run (December 2026): answered after 0.55 s (Linux x64 and arm64), 1.1 s (macOS) and 1.6 s (Windows); came back after a kill in 5.5–6 s (Linux) and 9 s (macOS); Windows did not come back with "restart on failure" alone, which led to the every-minute trigger; with it, Windows came back 36 s after the kill. The smoke test waits for a server that started after the kill (from its uptime), since the trigger can restart it before a poll sees the outage.

## Still to check on real machines
- The service comes back after a reboot on Windows, a Pi and a Mac (phase 8 "Done when").
