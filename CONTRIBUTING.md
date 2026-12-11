# Contributing to AXti.me RM

Thanks for helping. AXti.me RM is volunteer-built software for volunteer-run motorsport events, so every contribution (code, testing at events, hardware captures, docs, bug reports) makes a difference.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help
- **Code:** pick a chunk from the current phase (see below).
- **Event testing:** run a beta at your club's event and report what happened.
- **Hardware captures:** if you own JaCircuits or RA TLink timing gear, recorded serial data is extremely valuable (see [Phase 5](conversion/phase-05-hardware.md), chunk P5.1).
- **Sample files:** anonymized AXware exports, registration CSVs, or rm 2.x backups help us test importers. Never post files containing real people's personal data publicly; ask a maintainer for a private way to share.
- **Docs and translations:** user guides, setup guides for event-day networks, screenshots.
- **Bug reports and ideas:** use the issue templates.

## How the work is organized
The rebuild is planned in [`/conversion`](conversion/README.md):
1. Each **phase** has a plan file (`conversion/phase-*.md`).
2. Each phase is split into **chunks** (for example `P4A.3`). A chunk is roughly one pull request.
3. Each chunk has a GitHub issue in the phase's milestone. Issues labelled `good first issue` are well-contained.

**Before starting a chunk:** comment on its issue so others know, and read the phase plan plus [conventions.md](conversion/conventions.md). If you want to do something not in the plan, open an issue (or a discussion) first. A short conversation saves a rejected PR.

## Development setup
Requirements: Node.js (version in `.node-version`; use [fnm](https://github.com/Schniz/fnm), nvm or Volta), Git. No database to install.

```bash
git clone https://github.com/AXtime/axtime-rm.git
cd axtime-rm
npm ci
npm run dev      # server on :5181 and the Vite dev server with hot reload
```

Useful scripts:
| Command | What it does |
|---|---|
| `npm run dev` | Server + web app in watch mode |
| `npm test` | All `node:test` tests |
| `npm run test:coverage` | The same tests with coverage, written to `coverage/lcov.info` (CI sends it to Codecov) |
| `npm run test:e2e` | Playwright tests (builds the app first); with `AXTIME_E2E_COVERAGE=1` they also write the web app's coverage to `coverage/e2e/lcov.info` |
| `npm run lint` / `npm run format` | Biome |
| `npm run typecheck` | `tsc --noEmit` over JSDoc types |
| `npm run check` | lint, SPDX headers, typecheck, tests and dependency licenses (what CI runs) |
| `npm run build` | Production build of the web app |

No timing hardware? Use **replay mode** with the recorded captures in `server/test/fixtures/hardware/` (Phase 5), or the manual timer page.

## Making a change
1. Fork the repo (or create a branch if you have write access): `feat/<chunk-id>-short-name`, `fix/<issue>-short-name`, or `docs/<topic>`.
2. Write tests with your change. Scoring, parsers and queue logic need thorough tests (see conventions §8).
3. Run `npm run check` locally.
4. Commit with clear messages. We use [Conventional Commits](https://www.conventionalcommits.org/) style: `feat(timing): add reset-finish endpoint (P4B.3)`, `fix(scoring): truncate PAX to ms`, `docs: …`, `test: …`, `chore: …`.
5. Open a pull request using the template. Link the issue (`Closes #123`) and include "how to try it" steps and screenshots for UI changes.
6. CI must pass on all platforms. A maintainer reviews; expect questions, and please don't take them personally.

## Ground rules (summary of [conventions.md](conversion/conventions.md))
- **Nothing is copied from the old rm repo.** Read it for behaviour, then write fresh code here.
- **Times are integer milliseconds.** PAX index is an integer in ten-thousandths.
- **SQL only in `server/src/db/repos/`.** Schema changes only as new migration files; never edit a merged migration.
- **Every API write route** has validation and a permission check, with tests for both.
- **State changes go through the HTTP API**; sockets only push updates.
- **No external URLs** in the built web app: it must work with no internet.
- **New runtime dependencies** need a reason in the PR (size, maintenance, native code). Native modules beyond `serialport` need an ADR.
- Keep PRs focused. One chunk per PR is ideal.

## Using AI coding assistants
You're welcome to use them. Point your tool at [AGENTS.md](AGENTS.md), which explains the project's rules in a form agents follow well. You are responsible for every line you submit: review it, run it, and make sure the tests are meaningful. Mention significant AI assistance in the PR description.

## Decisions and design changes
Significant technical decisions are recorded as ADRs in `conversion/adr/`. To propose a change to the plan or conventions, open a PR that edits the relevant file in `/conversion` and explains why. See [GOVERNANCE.md](GOVERNANCE.md) for how decisions are made.

## Licensing of contributions
By contributing, you agree that your contributions are licensed under the project's license, the [GNU AGPL v3.0](LICENSE). New source files should start with the SPDX header `// SPDX-License-Identifier: AGPL-3.0-only`. Only add dependencies whose licenses are AGPL-3.0-compatible (MIT, BSD, ISC, Apache-2.0, MPL-2.0, LGPL, GPL-3.0 and AGPL-3.0 are fine; GPL-2.0-only, SSPL and proprietary licenses are not).

**Sign-off is required.** Every commit must carry a `Signed-off-by: Your Name <email>` line (`git commit -s` adds it), which certifies the [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change or have the right to submit it under the project's license. Pull requests with commits that aren't signed off can't be merged; `git rebase --signoff main` fixes a branch. We don't require a CLA.
