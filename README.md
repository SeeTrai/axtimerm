# AXti.me RM

[![codecov](https://codecov.io/gh/AXtime/axtime-rm/graph/badge.svg)](https://codecov.io/gh/AXtime/axtime-rm) [![CodeQL](https://github.com/AXtime/axtime-rm/actions/workflows/codeql.yml/badge.svg)](https://github.com/AXtime/axtime-rm/actions/workflows/codeql.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/AXtime/axtime-rm/badge)](https://scorecard.dev/viewer/?uri=github.com/AXtime/axtime-rm) <sub>Unit tests plus the Playwright tests in Chromium, which count the Vue screens.</sub>

**Open-source registration, timing and results for autocross events.** Runs on a laptop or a Raspberry Pi at the event, needs no internet, and lets every phone on the event Wi-Fi follow live results.

> **Status: being rebuilt.** AXti.me RM 2.x (2014–2017) is being rewritten from scratch on a modern stack as **RM 3**. There is no runnable code in this repository yet. The full plan is in [`/conversion`](conversion/README.md). Contributions are welcome, starting with Phase 0.

---

## What it does (RM 3 goals)
- **Registration and check-in:** members, classes and PAX indexes, seasons, event registration (manual or CSV import), driver check-in, tech inspection, worker stations.
- **Timing:** run queue, cone counting from phones, manual timing, and timing hardware over serial (JaCircuits Normal, JaCircuits Chrono, RA TLink Direct).
- **Live results:** class, PAX and overall results, top times of the day, an announcer view and a big-screen timer display, all updating live on any phone or TV on the local network.
- **Season championship:** class and PAX points with drops.
- **Exports:** CSV, printable results, and a self-contained HTML results page.
- **Runs anywhere:** Windows, macOS, Linux and Raspberry Pi, as a single download with no database to install.
- **Works offline:** nothing at the event needs the internet. Online results (a new live.axti.me) are an optional add-on.

The full feature list, screen by screen for each event-day role, is in [docs/features.md](docs/features.md).

## Tech stack
Node.js (LTS) · Express 5 · SQLite (built-in `node:sqlite`) · socket.io 4 · Vue 3 + Vite · `node:test` and Playwright · Biome. See the [master plan](conversion/00-master-plan.md) for the reasons behind each choice.

## Project layout
```
conversion/   the rebuild plan: master plan, conventions, data model, phase plans
server/       Node app (arrives in Phase 0)
web/          Vue app (arrives in Phase 0)
.github/      issue and PR templates, CI workflows
```

## Using it
Download the program for Windows, Mac or Raspberry Pi from [Releases](https://github.com/AXtime/axtime-rm/releases) and follow the [quick start](docs/quick-start.md). All the guides, with search, are at **[docs.axti.me](https://docs.axti.me)**. More guides: [event-day network](docs/event-network.md), [timing hardware](docs/timing-hardware.md), [backup and restore](docs/backup-restore.md), [upgrading to a new release](docs/upgrading.md), [moving from RM 2.x](docs/moving-from-rm2.md), [Raspberry Pi](docs/raspberry-pi.md), [troubleshooting](docs/troubleshooting.md). Measuring a machine for event day: [benchmarks and hardware checks](docs/benchmarks.md).

**Just looking?** After setup, add the [demo club](docs/demo.md): a made-up club beside your own with members, a season of results and a live event that a demo timer runs by itself, so you can click through every screen. It's removed in one click.

## Developing
```bash
git clone https://github.com/AXtime/axtime-rm.git
cd axtime-rm
npm ci
npm run dev        # server + web app with hot reload
npm run check      # lint, type check, tests
npm run demo       # after the setup wizard: add the demo club (npm run demo -- remove)
```
Requires the Node.js version in `.node-version`.

## Contributing
Read [CONTRIBUTING.md](CONTRIBUTING.md) first. In short: pick an open chunk from the current phase in [`/conversion`](conversion/README.md), follow [conventions.md](conversion/conventions.md), and open a pull request. Using an AI coding assistant? Point it at [AGENTS.md](AGENTS.md).

Please follow our [Code of Conduct](CODE_OF_CONDUCT.md). Security issues: see [SECURITY.md](SECURITY.md). Questions and help: see [SUPPORT.md](SUPPORT.md).

## History
AXti.me RM was created by Chris ([@SeeTrai](https://github.com/SeeTrai)) and used by autocross clubs from 2014. The 2.x code lives at [SeeTrai/rm](https://github.com/SeeTrai/rm) and is retired; it is used only as a reference for the rebuild.

## License
AXti.me RM is free software, licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You can use, study, share and modify it. If you distribute a modified version, or let people use a modified version over a network (for example a hosted results site), you must offer them its source under the same license. The app links to its source on its About page.
