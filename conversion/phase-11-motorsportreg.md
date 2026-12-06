# Phase 11 — MotorsportReg integration (optional)

**Goal:** clubs that use MotorsportReg (MSR) for online registration can pull an event's entries and their member list into RM instead of exporting CSVs by hand. Off by default and only used when the machine is online.

**Outcome you can demo:** in club settings, enter MSR API credentials → on an event, click "Import from MotorsportReg" → pick the MSR event → preview → registrations appear, matched to existing members.

**Depends on:** Phase 3 (registration import pipeline). **rm reference:** `lib/msr.js` (endpoints under `https://api.motorsportreg.com/rest/`: `calendars/organization/<orgId>.json`, `events/<id>/attendees.json`, `events/<id>/assignments.json`, `members`; basic auth with an organization header; XML parsing for some responses), routes `/club/:clubname/msrimport`, `/event/:id/importmsr`, `/api/event/:id/msrevents`, `/api/event/:id/importmsr`, `/api/event/:id/importmsr2`, `/api/club/:clubname/importmsr`, views `club_msrimport`, `event_importmsr`, scripts `clubimportmsr.js`, `regimportmsr.js`, `models/club.js` (`msrUsername`, `msrPassword`, `msrOrganizationId`), `models/member.js` (`msrId`).

**Before starting:** check MSR's current API documentation and terms. The endpoints above are from 2015–2017 and may have changed (open question 1).

---

## Design
- Lives in `server/src/integrations/msr/` behind a small integration interface (`listEvents`, `fetchEntries`, `fetchMembers`), so other registration services could be added the same way later.
- Uses Node's built-in `fetch`. No SDK.
- Credentials stored in the club's settings, encrypted at rest with a key kept in the data dir (`secret.key`, created on first run with restrictive file permissions). This is the one place reversible encryption is appropriate, because the app has to send the password to MSR. Uses AES-256-GCM via `node:crypto`.
- MSR entries are converted to the same row format as the CSV import (P3.4), so validation, member matching, preview and apply are reused entirely. Members are matched by `msr_id` first.
- Network errors and offline state are handled with clear messages. Nothing else in the app waits on MSR.

---

## Chunks

### P11.1 — Client and credentials
Settings UI (enable, username, password, organization id, "test connection"), encrypted storage, and the MSR client with recorded-response tests (fixtures captured from the real API with personal data scrubbed).

### P11.2 — Event registration import
"Import from MotorsportReg" on the registration page: list the organization's upcoming MSR events → pick one → map MSR class names to season classes (remembered per club) → the P3.4 preview/apply flow.

### P11.3 — Member sync
Club-level member import from MSR with the P2.6 preview/apply flow, setting `msr_id`.

---

## Done when
- [ ] A club imports a real MSR event's registrations without CSVs.
- [ ] Turning the integration off removes every trace from the UI.

## Open questions
1. Is MSR's REST API still available to clubs on the same terms, and does it need a partner key now?
2. One-way import only (recommended), or also push check-in or results back to MSR?
