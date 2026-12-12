# Phase 3 — Events, registration, check-in, tech and workers

**Goal:** everything that happens before the first car runs: create the event, register drivers, check them in, tech them, assign run groups and worker stations, and let event-day volunteers log in on their phones.

**Outcome you can demo:** create an event → import registrations from CSV → assign run groups by class → on a phone, log in with the Registrar PIN and check drivers in while a second phone techs cars, both updating live.

**Depends on:** Phase 2. **rm reference:** `models/event.js`, `models/participant.js`; `routes/routes.js` `/club/:clubname/newevent`, `/event/edit/:id`, `/event/:id` (event home, line 3928), `/event/registration*`, `/event/drivercheckin`, `/event/techinspector`, `/event/workercheckin`, `/event/coursemap`, `/event/:id/rungroupbyclass`, `/event/:id/importreg`, `/event/printlabel/:pid`, `deleteevent_confirm`; `routes/api.js` `/api/participants/*`, `/api/registration/:eventid`, `/api/drivercheckin`, `/api/techinspector`, `/api/workercheckin/*`, `/api/event/:id/assignrungroups`, `/api/event/:eventId/checkcarnumber`, `/api/event/changesession`; `lib/importer.js` (`importEventRegistration`, `validateRegistrationEntries`, `importRegistrationEntries`, `eventFromCsv`); views `newevent`, `editevent`, `event_home`, `eventregistration`, `event/event_registration*`, `drivercheckin`, `techinspector`, `workercheckin`, `event/rungroups`, `print_participant_label`; scripts `event_registration.js`, `drivercheckin.js`, `techinspector.js`, `workercheckin.js`.

---

## Design notes
- **Event worker PINs** replace rm's plain-text per-event role passwords and event-scoped user accounts. An Event Admin generates a short PIN (6 digits) per role for the event. Workers open the event page on their phone, pick their role, and enter the PIN. That creates a session scoped to that event and role that expires at the end of the event day (configurable). PINs are hashed like passwords and can be regenerated (which signs out that role's sessions). The event home page can show a QR code per role that opens the PIN login with the event and role filled in (QR generated locally with a small library such as `qrcode-generator`, no network).
- **Participant snapshot:** registering copies the driver's name, car and class info (name, PAX class, index, ladies, FUN) into the participant row. Results never depend on later edits to the member or season.
- **Live event:** `events.is_live` is set by an explicit "Go live" button (only one live event per install, enforced by a partial unique index). Hardware and the manual timer attach to the live event. This replaces rm's guess based on today's date.
- **Realtime for registration:** the `reg` stream (`reg:init` snapshot, then `reg:upsert` / `reg:remove`) keeps every check-in and tech screen in sync. This chunk introduces the `seq`/resync mechanism from conventions §6, since it's the first stream with state.

---

## Chunks

### P3.1 — Events data layer and API
**Tasks**
- Migration `004_events_registration.sql`: `events`, `event_run_groups`, `event_class_run_groups`, `event_worker_pins`, `participants`, `worker_checkins`.
- Repos: `events.js`, `runGroups.js`, `participants.js`, `workerCheckins.js`.
- Event defaults come from the season and club (cone penalty, unique number per class), and the default seven run groups from rm.

**API**
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/clubs/:clubId/events?seasonId=` | public |
| POST | `/api/v1/clubs/:clubId/events` | `events.manage` |
| GET | `/api/v1/events/:id` | public (worker PIN hashes never returned) |
| PATCH | `/api/v1/events/:id` | `events.manage` |
| DELETE | `/api/v1/events/:id` | `events.manage`, with `?confirm=<event name>` (rm had a confirm page) |
| PUT | `/api/v1/events/:id/run-groups` | `events.manage` |
| POST | `/api/v1/events/:id/live` / `DELETE …/live` | `events.manage` |
| POST | `/api/v1/events/:id/session` | `timing.manage` (`{ session, runGroupId }`, rm's `changesession`) |
| POST | `/api/v1/events/:id/course-map` | `events.manage` (multipart image or PDF, stored in `<dataDir>/uploads/events/<id>/`) |

**Tests:** create with defaults; one-live-event constraint; delete cascade; course map upload size and type limits.

**As built:**
- **Course map upload** sends the raw file (not multipart, so no upload library) with an `X-AXTime-Upload: 1` header. `requireJsonWrites` lets those through: a custom header needs a CORS preflight just like a JSON body, so CSRF protection is the same. The type comes from the file's first bytes (PNG, JPEG, WebP, PDF; never SVG), the size limit is 10 MB, and the file is stored as `<dataDir>/uploads/events/<id>/course-map.<ext>`. `GET /events/:id/course-map` serves it; `DELETE` removes it, and deleting the event removes its folder. The event shows `hasCourseMap`, never the path.
- **Go live** returns 409 when another event is live. With `{ replace: true }` it takes over, but only when the caller may also manage the other event (so one club can't end another club's live event).
- Changing `sessions` below the running session is refused. Removing the running run group clears `currentRunGroupId`.
- Run group colors are `#rrggbb`; replacing the list keeps the ids of groups sent with an `id`, so drivers stay in them.
- Also done here, from the phase-02 notes: deleting a season with events and deleting a member with event entries return 409, and member merge moves `participants.member_id` to the kept member in the same transaction.
- `worker_checkins` and `event_worker_pins` tables exist, but their repos come with P3.7. `participantsRepo` has only `create` (basic fields), counts and `repointMember` until P3.3.

### P3.2 — Event setup UI and event home
**UI**
- New event / edit event form: name, date, season, event number and counts-for-points, location, sessions, run groups (add, remove, rename, recolor), cone penalty, max runs per driver, number of splits, cone counter mode (basic or advanced), course designer, course map upload.
- **Event home**, the hub (rm's `event_home.jade` sections, rebuilt):
  - *Event roles:* Time Keeper, Cone Counter, Car Queuer, Worker Check-in, Tech Inspector (screens arrive in later phases; links appear when built).
  - *Administration:* Registration, Driver Check-in, Event Setup, Worker PINs, Go Live.
  - *Results:* links to the public screens (Phase 6).
  - Live counters: registered, checked in, teched, paid.
- Club home shows the season's events list, next event first.

**As built:** pages at `/c/:club/events/new`, `/c/:club/events/:id` (event home, public layout; admin parts show by permission) and `/c/:club/events/:id/setup`. The club home lists all the club's events, upcoming first (soonest first, "Next event" marked), then the five latest past events with "Show all". The counters come from `GET /events/:id` (`counts`). The session and run group switcher sits on the event home for `timing.manage`. Go live: when another event is live, the API's 409 carries `canReplace`; the page then asks "Switch the live event?" and retries with `replace: true`. Event-day screens that later chunks build are shown as "Coming in Phase N" cards until then. The file input for the course map is a styled label so it works with the keyboard and on phones.

### P3.3 — Registration
**API**
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/events/:id/participants` | `registration.manage`, or public with reduced fields (name, number, class, run group) |
| POST | `/api/v1/events/:id/participants` | `registration.manage` (from `memberId` with optional car and class override, or a new driver, which can also create the member) |
| PATCH | `/api/v1/participants/:id` | `registration.manage` (class change re-snapshots class info; Phase 4 later recalculates results when runs exist) |
| DELETE | `/api/v1/participants/:id` | `registration.manage` (blocked once the driver has finished runs, unless `?force=1` by `events.manage`) |
| GET | `/api/v1/events/:id/car-number-check?number=&className=&excludeId=` | `registration.manage` |

**Rules:** car number unique within the event, or within class when "unique number per class" is on; class must exist in the event's season; a member can only be registered once per event.

**UI:** registration page: search members as you type, a quick "new driver" form, a table of registered drivers with inline edit (class, number, run group, paid), and filters (unpaid, not checked in, by run group). Works on a tablet at the registration table.
- The form also sets the **rookie** flag (`is_rookie`) and an optional **worker role** for the driver (none, or one of the event's roles); the worker role feeds the worker check-in screen (P3.7). Chris confirmed both as features on 2026-12-06 (parity RG-04, RG-05).

**Realtime:** the `reg` stream as above, with `seq` and resync.

**Tests:** validation rules; realtime: a registration change reaches a second connected client; reconnect with a stale `seq` gets a snapshot.

**As built:** page at `/c/:club/events/:id/registration`. `server/src/realtime/hub.js` lets routes publish after commit; `seq` starts at the server's boot time so a number from before a restart never looks current. Joining a stream reads the session cookie from the socket handshake, so the web app reconnects its socket after login and logout. The `reg` stream needs `registration.manage`, `checkin.drivers` or `tech.inspect`. A member's dedicated number used by someone else is only a warning (the check endpoint lists it); an entry with the number is a 409. Entries also take `isRookie` and a free-text `workerRole` (both approved additions from the parity list). Check-in and tech state are not editable here; P3.6 adds their routes. Deleting is not yet blocked by runs (there are none before Phase 4B; the `?force=1` rule lands with runs).

### P3.4 — Registration import (CSV)
**Tasks**
- Reuse the CSV parser from P2.6. Mapping aliases from rm's `parseCsvData` (name, first/last, car year/make/model/color, number, class, paid, member number, email).
- Validation pass reproduces rm's `validateRegistrationEntries`: unknown classes, duplicate numbers, number conflicts with dedicated member numbers, and matching to existing members (by member number, then name).
- Preview → apply, with options: create missing members (yes/no), update member cars (yes/no).
- `POST /api/v1/events/:id/participants/import?mode=preview|apply` (`registration.manage`).

**Tests:** fixture CSVs (including a real export Chris provides from his registration source).

**As built:** page at `/c/:club/events/:id/registration/import`. The body is JSON (`{ csv, mapping?, createMembers = true, updateMemberCars = true }`), as for member import, to avoid an upload dependency. Matching adds MotorsportReg ID first (rm did the same), and member number no longer also needs the last name to match. A number that is another member's dedicated number is a warning, not a skip, the same as at the registration desk (P3.3); rm refused it. Duplicate numbers in the file skip the later row and keep the first (rm rejected both). Members already registered, or a driver twice in the file, are skipped, so running the same file again is safe. Still waiting for a real export from Chris's registration source to add as a fixture.

### P3.5 — Run groups by class, and run-group tools
**Tasks:** the "assign run groups by class" screen (rm's `event_rungroupbyclass`): a grid of classes × run groups. Applying it updates every participant in those classes. `PUT /api/v1/events/:id/class-run-groups` plus `POST …/apply`. Counts per run group shown live so groups can be balanced.

**As built:** `GET/PUT /api/v1/events/:id/class-run-groups` and `POST …/apply`, all `registration.manage` (rm's roles for the screen). Each class row has a run group picker (one tap on a phone, so rm's shift-click range select isn't needed), plus a "whole PAX class" shortcut. Classes may stay unassigned. Apply takes the assignments in its body and saves and moves in one transaction (so another registrar's save in between can't change what moves). It moves only drivers in assigned classes and leaves the rest alone (rm cleared them; rm-findings §2), then sends one `reg:init` snapshot. Counts come from the live `reg` stream and show the result of moving before saving. Pure logic in `server/src/domain/classes/runGroups.js`.

### P3.6 — Driver check-in and tech inspection
**UI (OperatorLayout, phone-first)**
- Driver check-in: big search box (name or number), one-tap toggle for checked in and paid, with filters for "not yet".
- Tapping a driver opens a check-in sheet to fix what changed since registration: car number (same uniqueness check as P3.3), car (pick a saved car or enter year, make, model, color), class, run group, and worker role and station (showing who is already on each station, from P3.7). "Save & check in" and "Save & print label" (P3.8). Uses `PATCH /api/v1/participants/:id` and the worker check-in API. Chris confirmed this as a feature on 2026-12-06 (parity DC-03, DC-04, DC-05).
- Tech inspection: search by car number, one-tap "teched", with an optional note.
- Both subscribe to `reg` and show changes from other phones within a second.

**API:** `POST /api/v1/participants/:id/check-in`, `…/tech`, `…/paid` (each `{ value: true|false }`), with the matching permissions. Each writes an audit entry.

**As built:** pages at `/c/:club/events/:id/check-in` (`checkin.drivers`) and `/c/:club/events/:id/tech` (`tech.inspect`), both in the operator layout and kept live by the `reg` stream. `check-in` and `paid` need `checkin.drivers`; `tech` needs `tech.inspect` and takes an optional `note` (migration `005_tech_note`, up to 200 characters; left as it was when not sent). `PATCH /participants/:id` is also open to `checkin.drivers`, but without `registration.manage` it only takes the check-in fields (car number, class, car, run group, worker role) and answers 403 for anything else. `GET /participants/:id/cars` lists the member's saved cars for the sheet. Worker station at check-in waits for stations in P3.7, and "Save & print label" for printables in P3.8.

### P3.7 — Worker PINs and worker check-in
**Tasks**
- PIN management on event home (`events.manage`): generate or regenerate a PIN per role, set expiry, show the QR card, print all cards on one page.
- Worker login: `POST /api/v1/events/:id/worker-login` `{ role, pin }`, throttled like normal login.
- Worker check-in screen: stations list (rm's list: Gate Keeper, Time Keeper, Cone Counter, Car Queuer, Announcer, Course Setup, Starter, Timing Slips, Grid or Paddock, Other, Course #1–#12, configurable per club), assign workers per session and run group, mark checked in. `GET/POST/DELETE /api/v1/events/:id/worker-checkins`.

**Tests:** PIN login creates an event-scoped session; that session gets 403 on a different event; regenerating a PIN revokes existing sessions; expiry.

**As built:** PINs are made on a Worker PINs page from the event home (`/c/:club/events/:id/pins`, `events.manage`) for the event-day roles (Time Keeper, Registrar, Car Queuer, Cone Counter, Tech Inspector, Worker Check-in; not the admin roles). A PIN is 6 random digits, stored as a scrypt hash, and shown only in the answer that made it, so the cards (PIN, QR code, address) are printed then; making a new PIN for a role or removing it logs out its sessions. PINs work until the end of the event's day by default, at most 7 days. The QR code (`uqr`, MIT, no dependencies) opens `/c/:club/events/:id/login#role=…&pin=…`; the PIN is after `#`, so it never reaches the server's logs, and the page logs in and clears it from the address bar. On the server's own screen the card uses the first network address instead of localhost. `GET /events/:id/worker-roles` (public) lists roles with a working PIN. Worker login is throttled per IP, event and role like normal login. A PIN login holds only while its PIN row exists for that event and role, and at most 12 hours from sign-in (24 for the Time Keeper; Chris, 2026-12-12), so a sign-in can't be kept for a whole multi-day PIN; `/auth/me` returns `sessionEndsInMs` for a PIN login and race-day screens warn before it ends (30 minutes, Time Keeper 60). Deleting an event ends its PIN logins (event ids can be reused). The Worker PINs page has an optional "works until" time for past events or events more than a week away. Registration's member search goes through `GET /events/:id/member-search` (`registration.manage`, no contact details), so a registrar PIN login can use it. Stations are one list per club (`workerStations` in club settings, the standard rm list until set), not per event. `GET/POST /events/:id/worker-checkins`, `PATCH`/`DELETE /worker-checkins/:id` (`checkin.workers`); one station per driver per session and run group (409 otherwise, as rm). A check-in is "assigned" (from the driver check-in sheet, P3.6's DC-04) or "here" (tapped at worker check-in). Worker check-ins ride the `reg` stream (`reg:worker`, `reg:worker-remove`, and `workers` in `reg:init`) because `seq` is per event: a separate stream would make every `reg` client see gaps and resync.

### P3.8 — Printables
**UI:** print-friendly pages using `@media print` CSS:
- Car labels (name, class, number, club and date), one or many per page, replacing `print_participant_label.jade`.
- Registration sheet and check-in list sorted by name or number.
- Worker assignment sheet per session.
- Worker PIN cards.

**As built:** one page, `/c/:club/events/:id/print` (`checkin.drivers`), linked from the event home and the registration header, with a picker for car labels, registration sheet, check-in list and worker assignments; sort by name or number, all or checked-in drivers only. Labels print one per page (label printers) or 30 to a US Letter sheet (3×10, 2.625×1 in, Avery 5160 size) using a named `@page`. "Register & print label" on the registration form and "Check in & print label" on the check-in sheet open the single label in a new tab, which prints itself. Worker PIN cards were already built into the Worker PINs page in P3.7, because a PIN is only shown once. rm's `/event/printables/:id` turned out to be a CSV export of results, so it moves to Phase 6. Controls, header and navigation are hidden in print.

---

## Done when
- [ ] An event can be fully prepared and checked in from several phones at once, live.
- [ ] PIN logins work and are scoped correctly.
- [ ] Playwright smoke test: create event → register two drivers → check in on a second browser context.
- [ ] Feature inventory rows for event setup, registration, import, check-in, tech, workers and printables ticked.

## Open questions
1. Where do Chris's clubs get registrations today (MotorsportReg CSV export, a spreadsheet, or walk-ups)? That decides which CSV layouts to test first.
2. Should a worker PIN be per role or per person? **Recommendation: per role, as rm did, since it's simpler on event day.**
3. Keep the "paid" flag? Some clubs take payment online beforehand.
