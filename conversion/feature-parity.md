# Feature parity checklist (rm 2.3 → RM 3)

Every user-visible feature of rm 2.3.7, screen by screen, mapped to the RM 3 chunk that rebuilds it. The user-facing description of the same features is [docs/features.md](../docs/features.md); keep the two in step.

[feature-inventory.md](feature-inventory.md) tracks rm's **routes**. This file tracks **behaviours inside each screen**, which is what volunteers notice. When a chunk merges, update the Status column here and tick the matching routes there.

**Status values**
- **Merged**: on `main`.
- **PR #n**: built, waiting for review.
- **Planned**: the chunk's plan covers it.
- **Partial**: the chunk covers part of it; the note says what's missing. Decide while building that chunk.
- **Gap**: no chunk covers it yet. Needs a decision (see [Gaps to decide](#gaps-to-decide)).
- **Changed**: kept, but deliberately different from rm (the note says how).
- **Dropped**: intentionally not rebuilt.

Status as of 2026-12-06: Phase 0 merged; Phase 1 (#9–#13), Phase 2 (#18–#22) and P3.1 (#23) in review.

---

## Roles and access
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| R-01 | Roles: Club Admin, Event Admin, Time Keeper, Cone Counter, Car Queuer, Tech Inspector, Registrar, Worker Check-in | `models/config.js` | P1.1 | PR #9 |
| R-02 | Each role sees only its screens (menu and route checks) | `menupanel-event.jade`, `authorize()` in `routes.js` | P1.1 permissions, P1.5 shell | PR #9, #13 |
| R-03 | Club admin login (username + password) | `login.jade` | P1.2 | PR #10 |
| R-04 | Event role login (role + per-event password) from the event home | `login.jade`, `/event/login/:id` | P3.7 | Done, changed: per-role PIN, hashed, with expiry and QR card |
| R-05 | Roles help page | `help-roles.jade` | P1.3 | PR #11 |
| R-06 | FAQs / getting started page | `getting_started.jade` | P8.6 docs | Done: `docs/quick-start.md` and the other guides in `docs/`, linked from the README |
| R-07 | Event-day screens live-update and show a reconnect notice | `lib/sockets.js`, page scripts | P0.5 badge, per-screen chunks | Merged (badge); rest Planned |

## Time Keeper (`timekeeper.jade`, `queue.js`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| TK-01 | Queue and recent runs side by side | P4B.5 | Done (stacked on a phone) |
| TK-02 | "Show all runs" | P4B.5 | Done |
| TK-03 | Current session and run group shown, with run group color and label | P4B.5 | Done |
| TK-04 | Switch session / run group | P3.1 API, P4B.5 UI | Done (Change dialog on the console) |
| TK-05 | Add driver to queue: number pad + searchable list (number, name, class) with counted-run count | P4B.5 | Done (search box rather than a pad on the laptop screen; the Car Queuer has the pad) |
| TK-06 | Edit run: type time on pad, +1/−1 cone, result None/DNF/RERUN/OFF, finish & save, delete | P4B.3, P4B.5 | Done (edit dialog; Finish on a queued car finishes it out of turn) |
| TK-07 | View driver info from a run | P4B.5, P6.2 | Partial: every run has its own page (driver, splits, cones by station), opened from All runs, Raw times and Results; the Time Keeper console itself has no link to it yet |
| TK-08 | Delete run (permanent) | P4B.3, P4B.5 | Done |
| TK-09 | Remove driver but keep times (shift times down) | P4B.1, P4B.3, P4B.5 | Done |
| TK-10 | Swap the car/driver of a run (recomputes PAX for the new class) | P4B.1, P4B.3, P4B.5 | Done |
| TK-11 | Someone tripped the finish: erase time, back to front of queue, restore last start | P4B.1, P4B.3, P4B.5 | Done (Reset finish on the console; it always undoes the latest finish) |
| TK-12 | Change this driver's time and move times up | P4B.1, P4B.3, P4B.5 | Done |
| TK-13 | TLink menu: reset finish, reset start | P5.5, P4B.5 | Done: Reset finish / Reset start / Clear course buttons on the console (P4B.5) also reset the hardware timer's state (P5.5; TLink has no buttons of its own) |
| TK-14 | TLink battery levels in the header | P5.5 | Done: battery levels on the Hardware page; the Time Keeper's timer badge names the weakest sensor when one is low (3 bars or fewer) |
| TK-15 | Banner after 5 failed uploads to RM Live, dismissable | P10.3 | Partial: the event home's live sync card shows the upload status and the last error; nothing on the Time Keeper console yet |
| TK-16 | Cone and penalty updates from Cone Counter appear instantly | P4B.2, P4B.5 | Done (`runs` stream) |
| TK-17 | New registrations appear in the add-driver list live | P3.3 `reg` stream, P4B.5 | Done |
| TK-18 | Every change audited with role | P4B.2 | Done: every timing operation writes an audit entry with its actor, the user or `worker:<role>` for a PIN login |
| TK-19 | Keyboard shortcuts | P4B.5 | Changed: in the edit dialog, c / C cone ±1, d DNF, o off, r rerun, n none, Enter saves; rm had none on this screen |
| TK-20 | A car on course drives off without finishing | P5 (after P5.5) | New: **Left course** on each car on course gives it a DNF and takes its start off course in the timing service and the timer (rm had none; Chris chose this 2026-12-07) |

## Car Queuer (`carqueuer3.jade`, `carqueuer3.js`; older `carqueuer`, `carqueuer2`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| CQ-01 | Big number pad; matches as you type | P4B.4 | Done |
| CQ-02 | Auto-add when exactly one driver matches the number | P4B.4 | Done (only when no other waiting car's number starts with it, so 1 doesn't block 12; Undo in the toast) |
| CQ-03 | Letter pad to search by name, first, last or class (2+ letters) | P4B.4 | Done |
| CQ-04 | Drivers already queued are hidden from results | P4B.4 | Done (placeholders too) |
| CQ-05 | Result cards show run group color/label, number, class, name, car | P4B.4 | Done (public entry list now includes the car) |
| CQ-06 | Add unknown / missing driver (placeholder fixed later by swap) | P4B.1, P4B.4 | Done (swap is on the Time Keeper screen, P4B.5) |
| CQ-07 | Choose insertion point: start line, last in line, or between cars | P4B.3 (`afterRunId`), P4B.4 | Done (the next car typed goes behind the one just added) |
| CQ-08 | Queue rows with up, down, remove (remove confirms), driver run number | P4B.4 | Done (buttons, as in rm; no drag or swipe) |
| CQ-09 | Hardware keyboard: digits, Backspace/Delete, Enter, Esc, arrow keys move insertion point | P4B.4 | Done (Esc clears what was typed) |
| CQ-10 | Reconnect prompt | P0.5, P4B.4 | Done (banner while reconnecting; the queue resyncs on reconnect) |
| CQ-11 | Help text (queue at most 3 cars) | P4B.4 | Done |
| CQ-12 | Three layouts (`carqueuer1/2/3`) | P4B.4 | Changed: one screen (P4B open question 1) |
| CQ-13 | Scan the entry code on a car label (USB or Bluetooth scanner) | Issue #157 | New in RM 3: the scan queues that exact driver; already queued, another event's code or an unknown driver get a clear toast |

## Cone Counter (`conecounter2.jade`, `conecounter2.js`; older `conecounter`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| CC-01 | Boxes for queued cars + last 3 finished, fixed in place | P4B.6 | Done (run order, so a box keeps its place when its car finishes) |
| CC-02 | Enter cones: station (`??` or course number), cones 0–7, result None/DNF/RERUN/OFF | P4B.3, P4B.6 | Done (stations ?? and 1–12) |
| CC-03 | Several stations per run (save each separately) | P4B.2 `run_cone_hits`, P4B.6 | Done (each box lists its calls by station) |
| CC-04 | Several cone counters at once | P4B.6 | Done (live `queue` and `runs` streams) |
| CC-05 | Basic mode (+1 per run, no stations) | P4B.6 | Done (event setting `coneCounterMode`: big −1 / +1 per box) |
| CC-06 | Old layout reachable by link | P4B.6 | Changed: one screen |

## Manual Timer (`manualtimer.jade`, `manualtimer.js`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| MT-01 | Start / Finish posting to the live event | P4B.7 | Done |
| MT-02 | Split button | P4B.7 | Done |
| MT-03 | Reset finish / reset start buttons | P4B.7 | Done |
| MT-04 | Clear all; running timers for every car on course | P4B.7 | Done |
| MT-05 | Warn when no car is queued; show server acks | P4B.7 | Done |

## Registration (`eventregistration.jade`, `eventregistration.js`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| RG-01 | Lookup member and register | P3.3 | Done (find a member, then register with their dedicated number, class and saved cars) |
| RG-02 | New driver form: first/last, member #, email, car # , saved car or year/make/model/color, PAX class, class, run group | P3.3 | Partial: the form has everything but member number and email (kept on the member page; "Also add to the club’s members" makes the member from the form), and registering a member fills in their first saved car with no picker for the others (Driver check-in has the picker) |
| RG-03 | Paid and Check in flags on the form | P3.3 | Done: Paid on the form and on each row; check-in happens at Driver check-in (shown on each row) |
| RG-04 | Rookie flag | P3.3 | Done |
| RG-05 | Worker role on the form ("No role, just having fun" or an event role) | P3.3, P3.7 | Done |
| RG-06 | Apply class change to existing runs | P3.3 + P4B rescore | Changed: always rescored once Phase 4 exists |
| RG-07 | Save and print label | P3.8 | Done ("Register & print label" / "Save & print label" on the registration form) |
| RG-08 | Delete registration (confirm) | P3.3 | Done: confirm first; once the driver has finished runs the server refuses (409) unless `?force=1` from an event manager, who gets a second confirm naming the runs |
| RG-09 | Car number unique per event, or per class when set | P3.3 | Done |
| RG-10 | Run group auto-picked from class assignment | P3.3, P3.5 | Done |
| RG-11 | Sort by car #, name, run group | P3.3 | Done: sort by car number, name, run group (event order) or class (`sortEntries`) |
| RG-12 | Filters: checked in/not, paid/not, teched/not, each run group, clear | P3.3 | Done: status chips (unpaid/paid, not checked in/checked in, not teched/teched) combine with the run group and the search box; Clear filters resets them |
| RG-13 | Type-ahead search and count | P3.3 | Done |
| RG-14 | Live updates to other registration devices | P3.3 | Done |

## Registration import (`csvimport.jade`, `event_registrationimport.jade`, `event_importmsr.jade`, `event_registration_import_confirm.jade`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| RI-01 | CSV or TSV upload with documented column headers | P3.4 | Done (CSV, TSV or semicolons, headers matched by name with a mapping step) |
| RI-02 | Confirmation list: drivers, new classes, errors, before saving | P3.4 | Done (preview → apply) |
| RI-03 | Import directly from MotorsportReg (login, pick event) | P11.2 | Done (login saved in club settings, P11.1) |

## Driver Check-in (`drivercheckin.jade`, `drivercheckin.js`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| DC-01 | Searchable list, checked-in drivers marked | P3.6 | Done (search by number first, then name; filters for not checked in and unpaid) |
| DC-02 | Check in with one tap | P3.6 | Done (plus one-tap paid) |
| DC-03 | Change car number, car, PAX class, class, run group at check-in | P3.6 | Done (pick a saved car or type one; the PAX class comes with the class) |
| DC-04 | Assign worker role and station at check-in, seeing who's already on each station | P3.6, P3.7 | Done (station and work session on the check-in sheet, with who is on each station; saved as "assigned") |
| DC-05 | Save & print label | P3.6, P3.8 | Done ("Check in & print label" on the check-in sheet) |
| DC-06 | Scan the entry code on a car label | Issue #157 | New in RM 3: a scan, from anywhere on the page, opens that driver's check-in sheet |

## Tech Inspector (`techinspector.jade`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| TI-01 | Checklist of all cars, tick = passed tech, saves at once | P3.6 | Done (plus search and optional note) |

## Worker Check-in (`workercheckin.jade`, `workercheckin.js`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| WC-01 | Pick run group and session | P3.7 | Done (starts at what is on course now) |
| WC-02 | Station list with current check-ins per session | P3.7 | Done (live; assigned vs here) |
| WC-03 | Tap station → pick driver from searchable list | P3.7 | Done |
| WC-04 | Delete a check-in (confirm) | P3.7 | Done |
| WC-05 | Station list per event, chosen from the standard list | P3.2, P3.7 | Done, changed: one list per club in club settings (standard list until set) |

## Announcer (`announcer.jade`, `announcer.js`, `/api/announcer/:runid`)
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| AN-01 | TTOD strip | P6.3 | Done |
| AN-02 | Up next (queue) | P6.3 | Done: on course now and the next 5 |
| AN-03 | Next to finish: current overall/class/PAX rank and gaps, previous runs, class standings | P6.3 | Done: oldest car on course with best, places and runs so far |
| AN-04 | Just finished: time, cones by station, penalty, raw and indexed totals, class standings with gaps | P6.3 | Changed: a feed of the last 30 finishes with time, cones, penalty, class place and move, time off best, gap to class leader, overall and PAX place; cones by station are on the run page |
| AN-05 | Class list sidebar → class standings popup | P6.3 | Done |
| AN-06 | Tap driver → details and runs | P6.3 | Done (season stats in Phase 7) |
| AN-07 | Rank change after each run | P4A.4, P6.3 | Done |

## Public results screens
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| PR-01 | Event home: details, current session/run group, course map, role links | `event_home.jade` | P3.2 | Done (summary card, now running, role tiles, course map) |
| PR-02 | Live results: Raw / Class / PAX views, class picker | `liveresults.jade` | P6.2 | Done: Class, PAX, Overall and Run group tabs, class picker |
| PR-03 | Result row: ranks, number, class, name, best with cones/penalty, gaps; details toggle (DNFs, reruns, cones) | `liveresults.js` | P6.1, P6.2 | Done: the row opens to every run with cones and penalty marks, best marked |
| PR-04 | Filter box and car search | `liveresults.jade` | P6.2 | Done: one search box (car, name or class) |
| PR-05 | TTOD: overall, PAX, men's, women's, FUN, cone killer, most DNFs, most reruns | `liveresults.js`, `engine.js` | P4A.4, P6.2 | Done |
| PR-06 | TTOD "Stock" | `liveresults.js` | — | Dropped: rm shows the slot but never computes it |
| PR-07 | Run count and last-updated time | `liveresults.jade` | P6.2 | Done |
| PR-08 | Driver detail: runs by session, splits, cones by station, best/DNF/rerun marked | `participant.jade`, `liveresults.js` | P6.2 | Partial: runs in the opened row, each linking to its run page (splits, cones by station); a driver page is P6.3 |
| PR-09 | All runs list (public) | `runs.jade` | P4B.8 | Done |
| PR-10 | On course: running clock, splits, cones; recent finishes; at the start line | `event_oncourse.jade` | P6.4 | Done (P6.4; splits show with the finish) |
| PR-11 | Chrono display: 4 timer boxes + recent runs | `event_chrono.jade` | P6.4 | Done (P6.4) |
| PR-12 | Timer display with dark/light theme | `event_timerdisplay.jade` | P6.4 + app-wide themes (UI-01) | Done (P6.4, theme from the shared menu) |
| PR-13 | Event leaderboard: class and PAX standings as of event, prev rank, total, with drops; switch events | `event_leaderboard.jade` | P6.5, P7.3 | Done: the event's Leaderboard opens the season standings as of the event (as rm did), which show prior rank, totals with drops and any event of the season (P7.3); the points this event alone earns are on Event points (P6.5, was "Event leaderboard"). Class pills and per-device starred classes added |
| PR-14 | Leaderboard export: HTML, CSV, TSV | `/event/leaderboard/:id/export/:board/:type` | P7.3 | Changed: CSV download and a printable page; no TSV or HTML file (CSV opens in any spreadsheet) |
| PR-15 | Course map viewer | `event_home.jade` | P6.5 | Done (P6.5: image with zoom, PDF inline with an open link) |
| PR-16 | "My driver" star, PWA, offline cache | — | P6.1, P6.7 | Done (star P6.1; manifest, service worker, last results kept on the device and Install button P6.7) |

## App-wide
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| UI-01 | Switchable themes on every screen (light, dark, high-contrast for direct sun), one tap away, remembered per device | `event_timerdisplay.jade` (timer display only) | Design tokens (P0.4) + theme switcher in the shell | Done: Match device, Light, Dark, Sunlight (high contrast for outdoors) and High contrast dark, from the shared menu on every screen, kept per device |

## Event administration
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| EA-01 | Event fields: date, number, location, sessions, cone penalty, max runs, splits (0–3), counts for points, unique # per class | `newevent.jade`, `editevent.jade` | P3.1, P3.2 | PR #23 (API); UI Planned |
| EA-02 | "Online live results" flag | `newevent.jade` | P10 | Done: publishing an event to live.axti.me from the event home (P10.3), off by default |
| EA-03 | Run groups on/off with one-letter label | `editevent.jade` | P3.1, P3.2 | PR #23 (API); UI Planned (adds rename/recolor) |
| EA-04 | Worker roles on/off with password | `newevent.jade` | P3.7 | Done, changed: Worker PINs page from the event home |
| EA-05 | Worker stations selection | `newevent.jade` | P3.2, P3.7 | Partial: worker stations are set per club (club settings) and used by every event; no per-event selection |
| EA-06 | Delete event with confirmation | `deleteevent_confirm.jade` | P3.1 | PR #23 |
| EA-07 | Course map upload (JPG/PNG/PDF) | `coursemap_upload.jade` | P3.1 | PR #23 (API); UI Planned |
| EA-08 | Assign run groups by class, shift-select, apply to existing yes/no | `event_rungroupbyclass.jade` | P3.5 | Done (picker per class plus "whole PAX class"; Save vs Save and move drivers) |
| EA-09 | Raw times list linked to runs | `eventtimes.jade` | P4B.8 | Done |
| EA-10 | Run detail: change driver, change time/cones, delete | `run.jade`, `runs.jade` | P4B.8 | Changed: run detail is read-only and links to the Time Keeper console, which has every fix (P4B.5) |
| EA-11 | Recalculate event | `/api/event/:eid/recalcEvent` | P4B.3 | Done (`POST /events/:id/recalc`, Recalculate on the Time Keeper) |
| EA-12 | Audit log and printable audit report | `audit.jade`, `audit_report.jade` | P4B.8 | Done |
| EA-13 | Print results: Class (with all raw times, diff, diff prev), Overall, PAX | `/api/event/:eid/reports/full` | P6.6 | Done (P6.6, with TTOD) |
| EA-14 | CSV export: name, member #, car #, car, class, best, best indexed, class/PAX/overall rank, rookie, one column per run; optional separate penalty column | `/api/event/export/:id` | P6.6 | Done (P6.6; empty cells instead of `-`) |
| EA-15 | Post results to AXti.me cloud | `event_postresults.jade` | P6.6 HTML export, then P10 | Changed |
| EA-16 | Sync with RM Live | `/api/event/:eid/rmlive/sync` | P10.3 | Done (Live results online card on the event home: publish, pause, send everything again, status and link) |
| EA-17 | Print car label | `print_participant_label.jade` | P3.8 | Done (one label per page, or a 30-up sheet) |
| EA-18 | Live event chosen by today's date | `engine.setLiveEvent` | P3.1 | Changed: explicit Go Live switch |
| EA-19 | Event home counters (drivers, runs) | `event_home.jade` | P3.2 | Partial: registered, checked in, teched and paid on the event home summary; no run count there yet |

## Club administration
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| CA-01 | First-time setup: club name, abbreviation, unique # per class, admin password | `clubsetup.jade` | P1.2 | PR #10 |
| CA-02 | Cloud key in setup / settings | `clubsetup.jade`, `settings.jade` | P10.3 | Done (club settings, Live results online card: save, check, remove; never shown again) |
| CA-03 | Several clubs per install, club chooser | `clubchooser.jade` | P1.4 | PR #12 |
| CA-04 | Club home: future / today / past events by season with counts | `club_home.jade` | P1.4, P3.2 | PR #12 (shell); events Planned |
| CA-05 | New version notice | `club_home.jade` | P8 | Changed: notify only |
| CA-06 | Admin users: list, add, edit, change password | `users.jade`, `user.jade`, `admin_changepassword.jade` | P1.3 | PR #11 |
| CA-07 | Member directory with search, new, export CSV | `members.jade` | P2.4, P2.5 | PR #20, #21 |
| CA-08 | Member fields: name, member #, email, MSR ID, dedicated #, dedicated class/PAX class, region | `member.jade` | P2.4, P2.5 | PR #20, #21 |
| CA-09 | Member newsletter flags (mail, email) | `member.jade` | P2.4 | Partial: P2 open question 3; check PR #20 |
| CA-10 | Member extra emails, phones, addresses, sponsors | `member.jade` | P2.4 (`contact_json`) | PR #20 |
| CA-11 | Member cars | `member.jade` | P2.4 (`member_cars`) | PR #20 |
| CA-12 | Member event history | `member.jade` | P2.5, P7.3 | Done: member page lists each event entered, newest first, with class and car, best time, class place of class size, points and runs (`GET /members/:id/events`) |
| CA-13 | Delete member | `member.jade` | P2.4 | PR #20 |
| CA-14 | Merge duplicate members | `member_merge.jade` | P2.4, P2.5 | PR #20, #21 |
| CA-15 | Member import from CSV | `memberimport.jade` | P2.6 | PR #22 |
| CA-16 | Member import from MotorsportReg | `club_msrimport.jade` | P11.3 | Done (matched by MSR ID first) |
| CA-17 | Seasons: new, copy, list, edit | `club_manageseasons.jade`, `club_newseason.jade`, `club_seasoncopy.jade`, `club_season.jade` | P2.1, P2.2 | PR #18, #19 |
| CA-18 | Season rules: events to qualify, max PAX events, max class events, cone penalty, class points method, min points | `club_season.jade` | P2.1, P2.2 | PR #18, #19 |
| CA-19 | PAX classes (rollups) with ladies flag | `club_season.jade` | P2.1, P2.2 | PR #18, #19 |
| CA-20 | Classes: name, index, description, category, ladies, stock | `club_season.jade` | P2.1, P2.2 | PR #18, #19 (adds FUN, include in points) |
| CA-21 | Class presets: SCCA 2012/2013 (± ladies), PCA GGR 2013 | `club_season.jade` | P2.2 | Changed: current SCCA national classes |
| CA-22 | AXware class import (`class.def`) | `classimport_axware.jade` | P2.3 | On hold (Chris, 2026-12-06) |
| CA-23 | Class and index points tables | `club_season.jade` | P2.1, P2.2 | PR #18, #19 |
| CA-24 | Season leaderboards "as of" an event; recalc | `club_leaderboard.jade`, `club_leaderboardrecalc.jade` | P7.2, P7.3 | Done: `/c/:club/seasons/:year/standings` with an "As of" event picker; Recalculate standings on the admin season page |
| CA-25 | Import past event from CSV | `club_importeventcsv.jade` | P9.5 | Planned (only if needed) |
| CA-26 | Import past event from AXware `.rgg` | `club_importaxwareevent.jade` | P9.5 | Planned (only if needed); note it was disabled in rm 2.3.7 |
| CA-27 | Local backup with label, restore from list | `backup.jade`, `restores.jade`, `restore.jade` | P8.5 | Done (Backups page and `axtime backup`/`restore`; adds daily and before-upgrade/restore backups and a typed confirmation, rm restored without confirming; install owner only, since a backup holds every club; no labels, named by date and kind) |
| CA-28 | Cloud backup and restore | `backup.jade`, `restores.jade` | P10.6 | Done (Backups page: send a backup to live.axti.me with a label, list, download, restore with the RESTORE confirmation, delete; RM 2.3 cloud backups download for Import from RM 2; only from a computer holding just that club) |
| CA-29 | System upgrade and database upgrade | `admin/upgrade.jade`, `admin_dbupgrade.jade` | P8.8, P0.3 | Changed (P8.8): **Server settings → Check for updates** finds a newer GitHub release (pre-releases optional), shows the notes of every version since yours, downloads this computer's file into the data folder, checks it against SHA256SUMS and lists this computer's steps; it never installs itself, and warns against race day. The database upgrades itself through migrations |
| CA-30 | System config: database name, HTTP port | `settings.jade` | P8.2, P8.8 | Changed: CLI/config file, data dir; the **Server settings** page shows the data folder, version and how RM runs (owner and club admins) |
| CA-31 | Upload to AutocrossResults.com | `uploadtoaxr.jade` | — | Dropped: "coming soon" page in rm, never built |
| CA-32 | Online demo banner and virtual timer | `club_home.jade` | P6.8 demo, P4B.7 | Done: demo club with a banner on its pages and a demo timer (`docs/demo.md`) |
| CA-33 | Windows service install | `setup.js` | P8.3 | Done (`axtime install-service` / `uninstall-service`, P8.3, ADR 004; also macOS and Linux) |

## Timing hardware
| ID | Feature | rm source | RM 3 | Status |
|---|---|---|---|---|
| HW-01 | JaCircuits Normal | `lib/hardwareEvents.js` | P5.2, P5.3 | Done against derived data (P5.1); real capture pending |
| HW-02 | JaCircuits Chrono (start, finish, 2 splits, reset start, reset-finish zero time, disconnect) | `lib/hardwareEvents.js` | P5.2, P5.3 | Done against derived data (P5.1); real capture pending |
| HW-03 | TLink Direct (start, finish, battery, integrity, error codes, duplicate-start skip) | `lib/hardwareEvents.js` | P5.2, P5.3 | Done against derived data (P5.1); real capture pending |
| HW-04 | Hardware page: enable, interface, COM port list, splits, restart | `system/hardware.jade`, `settings.jade` | P5.5 | Done (adds live log, replay, recordings; splits come from the live event) |
| HW-05 | Reset start, reset finish, full reset | `/api/hardware/reset*` | P5.5 | Done (Hardware page) |
| HW-06 | RA6X80 scoreboard output | `lib/hardwareEvents.js` | P5.6 | Done (Chris asked for it back, 2026-12-10); not yet checked on a real board |
| HW-07 | Debug interface type | `settings.jade` | P5.4 | Done, changed: replay `.axtcap` files |
| HW-08 | Raw hardware log | `_hardwareRawLog.txt` | P5.4 | Done, changed: rotating captures in the data folder |

## Scoring
| ID | Feature | RM 3 | Status |
|---|---|---|---|
| SC-01 | Total = raw + cones × penalty; PAX = total × index | P4A.1 | Done in the engine (integer ms, PAX truncated); used from P4B |
| SC-02 | Counted runs, max runs, DNF/off use a run, reruns don't | P4A.1, P4A.2 | Done in the engine (counted runs, driver run numbers, participant totals); used from P4B |
| SC-03 | Overall, PAX (no FUN), class / PAX-class rankings with gaps | P4A.3 | Done in the engine (ties broken by next-best time, SCCA rule); used from P4B |
| SC-04 | Class points (table or best-time %), PAX points, minimum points | P4A.3 | Done in the engine (points stored × 1000); season totals in P7 |
| SC-05 | Per-run rank snapshot and change | P4A.4 | Done in the engine (`runSnapshot`); saved on runs from P4B |
| SC-06 | Season standings with drops | P7.1 | Done in the domain (`computeStandings`: drops, dense ranks, events to qualify, prior rank); built from the entries' points on request (P7.2), shown at `/c/:club/seasons/:year/standings` and as a season line on driver rows (P7.3); ladies and rookie boards added (P7.4, new in RM 3) |
| SC-07 | Season time calc methods `multiheatsumbest`, `sumallruns` | P4A.6 | Not in rm (options existed, never implemented); only if wanted |
| MD-01 | Multi-day events: link events as days, Add next day (new in RM 3) | P14.1 | Done |
| MD-02 | Entries across days: carry-over, auto-link, link editing, class-change warning (new) | P14.2 | Done |
| MD-03 | Combined results: sum of day bests, combined PAX, ties, missing day, class change (new) | P14.3, P14.4 | Done, kept up to date on every rescore of any day |
| MD-04 | Combined boards on the results page, combined CSV (new) | P14.5 | Done; announcer, event-list grouping, printable page and top-time cards are P14.5b |
| MD-05 | Season points once from combined places, or each day (new) | P14.6 | Done; race-day Leaderboard combined view is P14.5b |
| MD-06 | Multi-day events on live.axti.me (new) | P14.7, rm-live L22 | RM sends it; live shows it from L22 |

---

## Legacy bugs not carried forward

These are rm behaviours that look like features in screenshots but are bugs. RM 3 fixes them; they are **not** parity targets. Details in [rm-findings.md §2](rm-findings.md#2-bugs-and-quirks-not-to-copy).

- **Cone math in basic mode** (`engine.conesBasic`): operator precedence multiplied only the penalty part by 1000, so totals were wrong until a recalc.
- **Inconsistent time rounding**: some paths rounded, some floored, one didn't round, so a run's total could differ by 0.001 s depending on which path last touched it. RM 3 stores integer milliseconds.
- **Incremental vs full recalculation disagreed** (`finishRun`): RM 3 always rescores from the runs.
- **Live event by date**: broke with two clubs on one day.
- **Car Queuer duplicate check** (`carqueuer3.js` `matchNum`/`matchTerm`): compared a run id with a participant id, so drivers already in the queue could still show up in some searches.
- **Restore without confirmation**: tapping a backup restored it immediately.
- **Plain-text role passwords and reversible user passwords.**

## Gaps to decide

rm features with no chunk, or only part of one. Each needs a yes/no from Chris; when decided, add it to the phase plan or mark it Dropped above.

1. **Leaderboard TSV export** (PR-14). P7.3 shipped CSV and print only; drop TSV unless Chris wants it (CSV opens in Excel).

Decided on 2026-12-06 (Chris: "yes, those should be features"), now in the phase plans: Car Queuer auto-add, name search, insertion point and keyboard (P4B.4); Driver Check-in edits with worker role and station (P3.6); worker role and rookie flag on the registration form (P3.3); Manual Timer split and resets (P4B.7); rookie and per-run columns in the CSV export (P6.6); app-wide switchable themes for outdoor use (UI-01, which covers the timer display toggle).
