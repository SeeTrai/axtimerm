# Phase 11 — MotorsportReg integration (optional)

**Goal:** clubs that use MotorsportReg (MSR) for online registration can pull an event's entries and their member list into RM instead of exporting CSVs by hand. Off by default and only used when the machine is online.

**Outcome you can demo:** in club settings, enter MSR API credentials → on an event, click "Import from MotorsportReg" → pick the MSR event → preview → registrations appear, matched to existing members.

**Depends on:** Phase 3 (registration import pipeline). **rm reference:** `lib/msr.js` (endpoints under `https://api.motorsportreg.com/rest/`: `calendars/organization/<orgId>.json`, `events/<id>/attendees.json`, `events/<id>/assignments.json`, `members`; basic auth with an organization header; XML parsing for some responses), routes `/club/:clubname/msrimport`, `/event/:id/importmsr`, `/api/event/:id/msrevents`, `/api/event/:id/importmsr`, `/api/event/:id/importmsr2`, `/api/club/:clubname/importmsr`, views `club_msrimport`, `event_importmsr`, scripts `clubimportmsr.js`, `regimportmsr.js`, `models/club.js` (`msrUsername`, `msrPassword`, `msrOrganizationId`), `models/member.js` (`msrId`).

**Before starting:** check MSR's current API documentation and terms. The endpoints above are from 2015–2017 and may have changed (open question 1).

**Checked 2026-12-09** ([api.motorsportreg.com](https://api.motorsportreg.com/), [developer guidelines](https://support.motorsportreg.com/article/448-developer-guidelines)): the endpoints above still exist under `https://api.motorsportreg.com/rest/`, with JSON via `Accept: application/vnd.pukkasoft+json` (XML is the default) and `X-Organization-Id` for organization data. MSR now wants third-party apps to use three-legged OAuth 1.0a with a consumer key it approves; an admin username and password (basic auth) is documented for in-house scripts. An open-source app can't ship an OAuth consumer secret, so OAuth would have to go through a server AXti.me runs (live.axti.me). P11.1 therefore signs in the way rm did, with each club's own MSR admin login, behind the integration interface so OAuth can be added once MSR approves an AXti.me key (decision pending with Chris).

---

## Design
- Lives in `server/src/integrations/msr/` behind a small integration interface (`listEvents`, `fetchEntries`, `fetchMembers`), so other registration services could be added the same way later.
- Uses Node's built-in `fetch`. No SDK.
- Credentials stored in the club's settings, encrypted at rest with a key kept in the data dir (`secret.key`, created on first run with restrictive file permissions). This is the one place reversible encryption is appropriate, because the app has to send the password to MSR. Uses AES-256-GCM via `node:crypto`.
- MSR entries are converted to the same row format as the CSV import (P3.4), so validation, member matching, preview and apply are reused entirely. Members are matched by `msr_id` first.
- Network errors and offline state are handled with clear messages. Nothing else in the app waits on MSR.
- **Paused (Chris, 2026-12-09):** until the integration is checked against a real MSR account and MSR's current API, it is off behind the `msrEnabled` config flag (`AXTIME_MSR_ENABLED`, default false). `api/msr.js` answers 503 on every MSR path (`/clubs/:clubId/msr…` and `/events/:eventId/msr…`, so P11.2 and P11.3 routes are covered too) except `GET /clubs/:clubId/msr`, which adds `enabled` so the UI greys out the MSR controls with a note. Tests and e2e turn the flag on. Turn it on by default once the done-when boxes below that need a real MSR account are ticked.

---

## Chunks

### P11.1 — Client and credentials
Settings UI (enable, username, password, organization id, "test connection"), encrypted storage, and the MSR client with recorded-response tests (fixtures captured from the real API with personal data scrubbed).

*As built:* `server/src/integrations/msr/` (`client.js` fetch client with MSR's errors in plain words, `normalize.js` pure answer → RM shapes, `index.js` the integration: status, save, turn off, `listEvents`), `integrations/secretBox.js` (AES-256-GCM, `secret.key` in the data folder, mode 0600, not in backups), migration 011 `msr_clubs`, API `GET/PUT/DELETE /clubs/:clubId/msr` and `POST /clubs/:clubId/msr/test` (`club.manage`), and the club settings **MotorsportReg** card. MSR's address is `msrUrl` / `AXTIME_MSR_URL` (tests and e2e point it at a local fake). No real MSR answers were available, so `server/test/fixtures/msr/` holds made-up answers in the documented shape; replace them with scrubbed real ones when a club tries it.

### P11.2 — Event registration import
"Import from MotorsportReg" on the registration page: list the organization's upcoming MSR events → pick one → map MSR class names to season classes (remembered per club) → the P3.4 preview/apply flow.

*As built:* `GET /events/:id/msr` (is it on), `GET /events/:id/msr/events` and `POST /events/:id/msr/entries` (`registration.manage`, so event PIN registrars can use it; MSR failures are 502 with MSR's problem in words). `normalize.js` `toMsrEntries` makes one entry per assignment (profile id from `memberuri`, number from `vehicleNumber`, class from `class`), joins attendees for their status and leaves out deleted, cancelled, withdrawn and waitlisted ones. The entries come back as a CSV in the registration import's own headers, so the web page feeds them to the unchanged P3.4 preview and apply (members matched by MSR ID first; new members keep it). *Not built:* a remembered MSR-class → season-class map. Classes match like a file's (exact, or PAX class glued on), and a class the season lacks is skipped with the reason; add the map if clubs' MSR class names turn out not to match their season classes.

### P11.3 — Member sync
Club-level member import from MSR with the P2.6 preview/apply flow, setting `msr_id`.

*As built:* `GET /clubs/:clubId/msr/available` and `POST /clubs/:clubId/msr/members` (`members.manage`, so registrars too). `normalize.js` `toMsrMembers` maps MSR's member fields (as rm read them: `id`, `memberId`, `email`, `phoneNumber`/`mobileNumber`/`workNumber`, `address1`/`address2`, `city`, `region` as the state, `postalCode`, `country`, `regionOfRecord` as RM's club region) to the member import's own headers, so the unchanged P2.6 preview and apply run on them. `planImport` now matches by MSR ID first when the file has that column (a shared ID only counts when the name agrees, else the row is skipped with the reason). MSR may page long member lists; only the first answer is read until a real answer shows how (check with a real club).

---

## Done when
- [ ] A club imports a real MSR event's registrations without CSVs.
- [x] Turning the integration off removes every trace from the UI (club settings keeps only the off card; the registration and member imports show no MSR card; e2e `clubs.spec.js`).

## Open questions
1. Is MSR's REST API still available to clubs on the same terms, and does it need a partner key now?
2. One-way import only (recommended), or also push check-in or results back to MSR?
