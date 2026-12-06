# Governance

AXti.me RM is a small volunteer project. This page says who decides what, so contributors know what to expect.

## Roles
- **Maintainer / project lead:** Chris ([@SeeTrai](https://github.com/SeeTrai)), the original author. Sets direction, owns releases, and has the final say when consensus isn't reached.
- **Maintainers:** people with merge rights. Added by the project lead after a track record of quality contributions and reviews. Listed in `.github/CODEOWNERS`.
- **Contributors:** anyone who opens issues, discussions or pull requests.

## How decisions are made
- **Day-to-day changes** (a chunk from the plan, bug fixes, docs): one maintainer approval and passing CI.
- **Changes to the plan, conventions or architecture:** a PR editing `/conversion` (or an ADR in `conversion/adr/`), open for at least 3 days for comment, then merged by a maintainer. The project lead can fast-track or veto.
- **Scoring rules** (how times, PAX, ranks and points are calculated) affect real championships, so changes need: a written rationale, updated golden tests, and approval from the project lead.
- **New runtime dependencies** with native code, or anything that requires internet at an event, need an ADR.

## Releases
The project lead (or a maintainer they delegate to) tags releases. Pre-releases (`-alpha`, `-beta`) can go out at any time; a stable release needs at least one real event run on its release candidate.

## Changes to this document
By PR, approved by the project lead.
