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
- No time limit (the default stops a task after 72 hours), keeps running on battery, restarts after a failure (every minute, up to 999 times).
- `axtime.exe` is copied to `%ProgramFiles%\AXtime`, so moving or deleting the download doesn't break it.
- A Windows Firewall rule lets phones in: a task running as SYSTEM never shows the "allow access" prompt.

Linux uses a systemd unit (`/etc/systemd/system/axtime.service`, user `axtime` in `dialout`, `Restart=on-failure`, data in `/var/lib/axtime`, program copied to `/usr/local/bin/axtime`). macOS uses a launchd agent for the signed-in user (`~/Library/LaunchAgents/me.axti.rm.plist`, program in `~/Applications/AXtime`), so it starts at sign-in rather than at boot; a laptop at an event is signed in anyway. A system-wide macOS daemon can come later if someone needs one.

## Consequences
- Nothing new to download, check or license; the same `axtime.exe` is the whole install.
- It isn't listed in `services.msc`; it is in Task Scheduler. `axtime uninstall-service` removes it, and the docs (P8.6) say where to look.
- Stopping it by hand is `schtasks /End /TN "AXti.me RM"` rather than `sc stop`.
- If the restart after a crash proves unreliable, WinSW stays the fallback, behind the same `install-service` command.

## Checked in CI
`scripts/smoke-service.js` runs in the Executables workflow on every target: install, health answers, kill the process and wait for it to come back, uninstall, and check it stopped. On Windows a missing restart is reported but doesn't fail the job until it is understood.

## Still to check on real machines
- The service comes back after a reboot on Windows, a Pi and a Mac (phase 8 "Done when").
- Windows: the task restarts after a crash (CI reports it).
