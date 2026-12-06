## What and why
<!-- What does this PR do, and why? Link the chunk issue. -->
Closes #

**Chunk:** <!-- e.g. P4B.3, or "n/a" -->

## How to try it
<!-- Steps a reviewer can follow. Screenshots or a short clip for UI changes. -->

## Checklist
- [ ] Tests added or updated, and `npm run check` passes locally
- [ ] API write routes have validation **and** permission checks, with tests for both
- [ ] Schema changes are new migration files (no edits to merged migrations)
- [ ] Times are integer ms; no SQL outside `server/src/db/repos/`
- [ ] Works offline (no external URLs or requests)
- [ ] UI checked at phone width (if applicable)
- [ ] `conversion/feature-inventory.md` updated (if an rm feature was ported or dropped)
- [ ] Docs / plan / CHANGELOG updated (if behaviour or decisions changed)
- [ ] No secrets or real personal data in code, fixtures or screenshots

## AI assistance
<!-- Optional: tools used and for what. You're responsible for all submitted code. -->

## Notes for reviewers
<!-- Anything tricky, follow-ups, or decisions you'd like checked. -->
