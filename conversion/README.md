# /conversion — AXti.me RM 3 implementation plans

This folder holds the plan for rebuilding AXti.me RM on a modern stack. Start with the master plan, then read the shared docs, then work phase by phase.

The old app ([SeeTrai/rm](https://github.com/SeeTrai/rm), v2.3.7) is **reference only**. Nothing is copied from it. Every feature is rebuilt here, one working slice at a time.

## Read first
| Doc | What it is |
|---|---|
| [00-master-plan.md](00-master-plan.md) | Requirements, decisions, architecture, phase overview |
| [conventions.md](conventions.md) | Code layout, API and socket conventions, testing, definition of done, PR checklist |
| [data-model.md](data-model.md) | The SQLite schema, built up migration by migration |
| [rm-findings.md](rm-findings.md) | What we learned reading rm: behaviours to keep, bugs not to copy, features that were never finished |
| [feature-inventory.md](feature-inventory.md) | Every rm route mapped to the phase that replaces it (or marked dropped) |
| [feature-parity.md](feature-parity.md) | Every rm feature, screen by screen, mapped to the chunk that rebuilds it, with status and the gaps still to decide |
| [ui-redesign.md](ui-redesign.md) | The UI redesign beside the phases: rules every redesigned screen follows, and its steps |
| [adr/](adr/README.md) | Architecture decision records (packaging, serialport, …) |
| [../AGENTS.md](../AGENTS.md) | Rules and context for AI coding agents (and a good summary for humans) |

## Phase plans
Each phase is broken into **chunks**. A chunk is about one pull request (a few days of work at most), and it leaves `main` working. Chunk IDs (for example `P4A.3`) are meant to become GitHub issues.

| Phase | Plan | Outcome |
|---|---|---|
| 0 | [phase-00-foundations.md](phase-00-foundations.md) | Skeleton app, database, CI, packaging spike |
| 1 | [phase-01-auth-clubs.md](phase-01-auth-clubs.md) | First-run setup, login, users and roles, clubs |
| 2 | [phase-02-members-classes-seasons.md](phase-02-members-classes-seasons.md) | Members, classes and PAX, seasons |
| 3 | [phase-03-events-registration.md](phase-03-events-registration.md) | Events, registration, check-in, tech, workers |
| 4A | [phase-04a-scoring-engine.md](phase-04a-scoring-engine.md) | Pure scoring and rankings engine with golden tests |
| 4B | [phase-04b-run-queue-timing.md](phase-04b-run-queue-timing.md) | Run queue, manual timing, cones, live updates |
| 5 | [phase-05-hardware.md](phase-05-hardware.md) | JaCircuits Normal and Chrono, TLink Direct, replay |
| 6 | [phase-06-results-displays.md](phase-06-results-displays.md) | Live results, announcer, timer display, exports (**3.0.0-beta**) |
| 7 | [phase-07-season-championship.md](phase-07-season-championship.md) | Season points and leaderboards |
| 8 | [phase-08-packaging-backup.md](phase-08-packaging-backup.md) | Single executables, services, backup and restore (**3.0.0**) |
| 9 | [phase-09-rm-import.md](phase-09-rm-import.md) | Import RM 2.3.7 backups |
| 10 | [phase-10-live-server.md](phase-10-live-server.md) | New live.axti.me online results |
| 11 | [phase-11-motorsportreg.md](phase-11-motorsportreg.md) | Optional MotorsportReg integration |
| 12 | [phase-12-standby-usb-backup.md](phase-12-standby-usb-backup.md) | Event-day USB live backup and warm standby, with easy restores |
| 14 | [phase-14-multi-day-events.md](phase-14-multi-day-events.md) | Multi-day events: each driver's best per day added up into a combined result |

## Dependency order
```
P0 ─► P1 ─► P2 ─► P3 ─► P4A ─► P4B ─► P5 ─► P6 ─► P8 (3.0.0)
                          │             └──► P7
                          └─ P4A can start right after P0 (pure code, no DB needed)
P8 ─► P9, P10 ─► P11
P8 ─► P12
P6, P7, P10 ─► P14
```
P4A (the pure scoring engine) has no dependency on the database or UI, so it can be built in parallel with Phases 1 to 3.

## How to use a phase plan
1. Create a GitHub milestone for the phase and one issue per chunk, copying the chunk's tasks and acceptance criteria.
2. Work chunks in order unless the plan says they can run in parallel.
3. Every chunk PR meets the definition of done in [conventions.md](conventions.md).
4. When a phase finishes, tick its rows in [feature-inventory.md](feature-inventory.md) and update their status in [feature-parity.md](feature-parity.md).
