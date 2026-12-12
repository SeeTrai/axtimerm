# AXti.me RM features

AXti.me RM runs registration, timing and live results for an autocross (solo) event. It runs on a laptop or Raspberry Pi at the site, needs no internet, and serves every screen to phones, tablets and laptops on the local Wi-Fi.

This page lists what RM does, screen by screen, organized around the people who use it on event day. It describes the feature set of RM 2.3 (the version clubs use today), which is the baseline RM 3 is being rebuilt to match. Where RM 3 deliberately does something differently, the last section says so.

- [How RM is organized](#how-rm-is-organized)
- [Event-day roles at a glance](#event-day-roles-at-a-glance)
- [Event-day screens](#event-day-screens): [Time Keeper](#time-keeper) · [Car Queuer](#car-queuer) · [Cone Counter](#cone-counter) · [Manual Timer](#manual-timer) · [Registration](#registration) · [Driver Check-in](#driver-check-in) · [Tech Inspector](#tech-inspector) · [Worker Check-in](#worker-check-in) · [Announcer](#announcer)
- [Screens for drivers and spectators](#screens-for-drivers-and-spectators)
- [Event administration](#event-administration)
- [Club administration](#club-administration)
- [Timing hardware](#timing-hardware)
- [How results are calculated](#how-results-are-calculated)
- [What changes in RM 3](#what-changes-in-rm-3)

---

## How RM is organized

- **Club.** One install can hold more than one club. Each club has its own members, seasons, events, admin users and leaderboards.
- **Season.** A year of events with its own class list, PAX indexes, points tables and championship rules.
- **Event.** One autocross day. Each event has sessions (heats), run groups, worker stations, a cone penalty and optional run limits.
- **Live event.** The event that the timing hardware and the manual timer feed right now.
- **Race-day screens use the whole window.** An event bar under the header has a tab for each race-day screen your login may open (Time Keeper, Cone Counter, Car Queuer, Manual Timer, Check-in, Workers, Tech, Registration, Results), so one laptop moves between them in a click. Club admin pages show the club menu as tabs under the header. Dialogs open in the middle of the screen.
- **Everything is live.** Every screen updates within a second when anyone changes something: a car added to the queue on one phone appears on the Time Keeper laptop, the announcer screen and every driver's results page at once. If a device loses Wi-Fi it shows a "reconnecting" notice and catches up when it's back.

## Event-day roles at a glance

RM splits the old "one timer does everything" job into roles. Each role logs in on its own device and sees only the screens it needs.

| Role | What they do | Screens they can open |
|---|---|---|
| **Club Admin** | Runs the club's RM: members, seasons, events, users, backups, hardware | Everything |
| **Event Admin** | Sets up and runs one event | Everything for that event |
| **Time Keeper** | Oversees timing: makes sure the right car gets the right time, fixes mistakes | Time Keeper, Cone Counter, Car Queuer, Worker Check-in, Tech Inspector, Registration, Raw Times, Manual Timer, run editing |
| **Car Queuer** | At the start line, enters each car as it lines up | Car Queuer |
| **Cone Counter** | Records cones and penalties as course workers radio them in | Cone Counter |
| **Registrar** | Registers drivers and checks them in | Registration, Driver Check-in, Worker Check-in |
| **Tech Inspector** | Marks cars as passed tech | Tech Inspector |
| **Worker Check-in** | Records who is working which station in each session | Worker Check-in |
| Anyone (no login) | Drivers, spectators, announcer | Event home, Live Results, All Runs, Announcer, Leaderboards, On Course, Chrono display, course map |

Event-day volunteers log in from the event's home page with **Role Login**, choosing their role and the event's password for that role. Club admins log in with a username and password.

---

## Event-day screens

### Time Keeper

The master screen, normally on the timing laptop. A **Help** popup explains the role: make sure the car crossing the finish is the one RM shows, watch that times are arriving from the hardware, keep the queue order sensible, and handle problems.

**Header**
- Event name and date.
- **Battery levels** for each TLink timing sensor (when TLink hardware is connected).
- A warning banner when RM can't reach the online results service (after 5 failures in a row), which can be dismissed.

**Session and run group**
- Shows the current session and current run group (with the run group's color and label).
- **Forgotten run group change (RM 3):** a queued car whose driver is in another run group carries a warning tag with that group's name. When the two cars at the back of the line are from the same other group, a banner asks "Did Blue go out?" with **Switch to Blue** (opens Now running with that group and the next session) and **Not yet** (hidden until another car of that group is queued). A flagged car's menu offers **Move to** the running group (changes the driver's run group) and **Ignore wrong run group** (stops flagging that driver at this event, on this computer).
- **Start Session or Run Group** opens a picker to switch to another session number or run group. New cars added to the queue take the current session.

**Queue and runs, side by side**
- **In Queue:** cars waiting to run, in order, each with run group color, car number, class, driver, car and the driver's run number.
- **Recent Runs:** finished runs, newest first, with time, cones and penalty (DNF, OFF, RERUN). **Show All Runs** loads the full list.
- *RM 3:* cars that have started are marked **on course**, each with a **Left course** button for a car that drives off without crossing the finish: its run gets a DNF and it comes off course (on the timer too), so the next finish goes to the car behind it. rm had no way to do this: every later finish took the wrong start until the course was cleared.
- **Add Driver to Queue:** a number pad (0–9, Del, Clr) and a searchable list of registered drivers (filter by car number, name or class). Each entry shows run group, name, car number, class, car and how many counted runs the driver has so far.

**Finishing and editing a run** (tap a run)
- Edit screen with a number pad to type the raw time.
- **+1 Cone / −1 Cone.**
- Result: **None, DNF, RERUN, OFF** (off course).
- **Finish & Save Run**, **Delete**, **Cancel**.

**Fixing problems** (Run Options on a run)
- **View Driver Info:** the driver's page with all their runs.
- **Edit Run:** change time, cones and result.
- **Permanently Delete Run.**
- **Remove Driver but Keep Times:** an extra car was put in the queue by mistake but the times are right. The run is removed and every later time shifts down to the next car.
- **Swap the car/driver of this run:** the wrong car was queued. Search for the right driver and the run (and its PAX time) moves to them.
- **Someone tripped the finish line:** erase this run's time and send the driver back to the front of the queue. The timer's last start is put back on course.
- **Change this driver's time and move the times up:** the hardware missed a time. Type the correct time for this run; the existing times move up one run.

**Timing hardware menu** (when TLink buttons are enabled)
- **Reset Finish** and **Reset Start** on the timing hardware from the screen.

**RM 3 console layout**
- The whole console fits the window without scrolling: three columns on a laptop (queue, runs, last finish with the course fixes), a compact arrangement for half a laptop split with the Cone Counter or a tablet in either direction (last finish across the top, queue beside runs), and one column on a phone. Only the lists inside scroll.
- **Last finish** card: the newest run large, with **+1 cone**, **−1 cone**, **DNF** and **Rerun** (press again to undo) and **Edit**, without opening a dialog. Every run in the list has its own cone − and + too.
- Every run in the list also has **Rerun** and **DNF** at the right (press again to take it off; the toast has **Undo**). On a phone they're in the run's options instead, to leave room for the driver.
- **Run options** (the ⋯ on a run) show the run first (driver, class, car, raw, cones with their penalty, total) and its result as one-tap buttons (None, DNF, Off course, Rerun), then the fixes in two groups: **Fix the time** (Edit run; Timer missed a time, which moves later times up) and **Wrong car** (Swap driver; Car queued by mistake, which removes the driver and moves later times down). **Delete run** sits apart at the bottom and asks first.
- Cars on course show a running clock. The next car to finish has the **Finish** button; finishing another car out of turn, moving a car up or down and taking it out of the queue are in the car's menu (⋯).
- **Drag and drop**: drag a car by its grip to a new place in the queue, with a mouse, pen or finger.
- **Keyboard shortcuts** on one side of the keyboard, so the hand off the mouse does all of it. **Left hand** (for a mouse on the right): F finish next car, C cone +1, X cone −1, D DNF, R rerun, E edit last run, A add car. **Right hand** (for a mouse on the left): J, M, N, K, U, I, L. **Shortcuts** changes the preset or any single key (it warns when two actions share a key), and the choice is kept on that computer. Shortcuts don't fire while typing in a box, and a strip along the bottom shows the keys in use.

**Other**
- Cone and penalty entries from the Cone Counter appear on the runs instantly.
- New registrations and changes from the registration table appear in the Add Driver list without reloading.
- Every change is recorded in the audit log with the role that made it.

### Car Queuer

A phone screen for the volunteer at the start line. Built for big thumbs and quick entry.

- **Add Driver to Queue** opens a full-screen pad:
  - **Number pad** (0–9, blank, X) to type a car number. As you type, matching drivers appear. When exactly one driver matches, they are added straight away.
  - **Letter pad** (A–Z, `_`, del, clr), switched with the **abc** button, to search by driver name, first name, last name or class (from 2 letters).
  - Results show run group color and label, car number, class, driver name and car. Drivers already in the queue are left out.
  - **Add Unknown / Missing Driver** when nobody matches: queues a placeholder ("UNKNOWN DRIVER") that the Time Keeper fixes later with Swap Driver.
- **Where the car goes:** choose **START LINE – insert here**, **LAST IN LINE – insert here**, or any point between two cars. Arrow keys move the insertion point.
- **The queue** shows each car with run group color, car number, class, driver, car and run number, and **up**, **down** and **remove** buttons (remove asks for confirmation).
- **Out of run group (RM 3):** a car whose driver is in another run group than the one on course is still queued, but its note says so ("Blue group, but Red is running") and its row carries a warning tag, so the Time Keeper can switch the run group or send the driver back.
- **Keyboard support** for a laptop at the start: type numbers, Backspace/Delete to edit, Enter to add, Esc to close, arrow keys to move the insertion point.
- **Scanning (RM 3):** a USB or Bluetooth barcode scanner (one that types like a keyboard) reads the QR code on a car label and queues that exact driver, even when two drivers share a number in different classes. A driver already in line or on course isn't queued twice; a label from another event, or a driver not registered today, is refused with a message (and **Queue unknown car** for the latter). The card flashes green or red, since you're looking at the car.
- **Reconnect** prompt if the phone loses its connection.
- Help text: queue at most 3 cars from the start line, so cars that pull out of line (tires, bathroom, mechanical) don't cause out-of-order runs.
- *RM 3 console layout:* on a phone the pad comes first and the queue under it. From a tablet or half a laptop up the screen fits the window: the pad on the left, the queue on the right scrolling inside its panel. The cars on course (the front of the queue) are highlighted with a running clock, and the next car to start is marked **Next**. Drag a car by its grip to move it (works with a finger); the up and down buttons stay.

### Cone Counter

A phone screen for the person taking cone calls from course workers.

- Shows a box for every car in the queue plus the last 3 finished runs. Boxes stay in place as a car moves from queue to finished, so you don't lose your place.
- Tap a car to open **Enter Cones**:
  - **Station:** `??` (unknown) or the course station number (stations come from the event setup).
  - **Cones hit:** 0–7.
  - **Result:** None, DNF, RERUN or OFF.
  - **Save** (to record cones at several stations, save each station separately).
- Each cone hit is stored with its station, so the announcer and driver pages can show where cones were hit.
- Works alongside the Time Keeper and other cone counters at the same time.
- **RM 3 console layout:** the screen fills the window (a phone, a tablet, or half a laptop beside the Time Keeper) with a grid of car tiles: car number and cones in big type, the driver, and where the car is (finished with its time, on course with a running clock, next, queued). Cars on course have an accent border. Pick **Your station** once in the toolbar and every tap starts there (kept on that device). A **By station / Basic +1** switch changes the counting mode on this screen for this event until the tab closes; the event's setting stays the default.
- A link to the **older cone counter layout**: queue and recent-runs lists side by side, with the same station / cones / result dialog. It also has a basic mode with a +1 button per run and no stations, which RM 2.3 no longer offers when creating an event (new events always use stations and penalties).

### Manual Timer

A software stopwatch for clubs without timing hardware, for testing, and for demos. Times go to the live event exactly like hardware times. *RM 3:* on a tablet or laptop the screen fits the window: Start and Finish fill the left side, and the cars on course, the fixes and what this device sent sit on the right.

- Big **Start** and **Finish** buttons, and **Split**. Times are taken the moment the button goes down. A car started on this device is timed on this device's clock, so Wi-Fi delays don't get into its time.
- **Reset Finish** and **Reset Start** (same meaning as the hardware buttons), and **Clear All** for every car on course. Reset finish and clear all ask first.
- A running timer for every car on course, with the car it belongs to, including cars started on another device.
- Shows the next car to start, and warns when no car is queued (a finish is then kept as a raw time only).
- A log of everything this device sent and what the server answered, such as which car a finish went to.
- **Finish only**, for a phone at the finish line while starts come from another phone or the timer.

### Registration

For the registration table (Registrar, Event Admin, Club Admin, Time Keeper).

**Finding and adding drivers**
- **Lookup:** search the club's member directory and register a member in one tap.
- **New:** register a new driver: first and last name, member number, email, car number, car (pick one of the member's saved cars, or enter year, make, model, color), PAX class, class, run group, worker role ("No role, just having fun" or one of the event's roles), **Paid**, **Check in**, **Rookie**.
- **Apply to existing runs:** when you change a driver's class after they've already run, choose whether their existing runs are rescored in the new class.
- **Save and Print Label** prints a car label straight away.
- **Entry code (RM 3):** every entry has a code like `AXT-12-345-0A7QK` (event 12, entry 345, and a check so an old label for a removed entry finds nobody), shown as a QR code when you edit the entry and printed on car labels. The Car Queuer and Driver Check-in scan it. It holds no name or contact details.
- **Delete** a registration (with confirmation). Once the driver has finished runs, only an event manager can remove the entry, after a second confirmation, because their runs go with it.
- Car number check: a number can't be used twice in the event, or twice in the same class if the event uses unique numbers per class.
- When a driver's class is chosen, RM picks the run group already assigned to that class (see [Assign Run Groups by Class](#run-groups-by-class)).

**The participant list**
- How many drivers are paid and checked in, with a progress bar. On a laptop the register panel sits beside the list (with a count per run group) and the page fits the window, with only the list scrolling under a header row that stays in view; on a tablet the panel is one row above the list.
- **Sort by** car number, name, run group or class.
- **Filters:** checked in / not checked in, paid / not paid, teched / not teched (chips with a count each), and each run group. They combine with the search box; **Clear filters** resets them.
- Type-ahead search box.
- **Import** registrations from a file or MotorsportReg (see [Registration import](#registration-import)).
- **Assign Run Groups by Class** (admins).

### Driver Check-in

For checking drivers in as they arrive (Registrar, Event Admin, Club Admin).

- Searchable list of all registered drivers with name, car, class and car number. Checked-in drivers are highlighted with a check mark.
- Tap a driver to open **Check-in**, where you can also fix anything that changed since registration:
  - New car number.
  - New car (year, make, model, color).
  - PAX class and class.
  - Run group.
  - Worker role, and the worker station they're assigned to (shows who is already assigned to each station).
- **Save & Check-in**, or **Save & Print Label**.
- **Scanning (RM 3):** scan the QR code on a car label with a USB or Bluetooth scanner, without tapping the search box first, to open that driver's check-in sheet.

### Tech Inspector

- A checklist of every registered car: car number, driver and car.
- Tick a car to mark it as passed tech; untick to undo. Saves immediately.

### Worker Check-in

Records who worked where, per session.

- Choose the **run group** and **session** you're checking in for.
- The event's **worker stations** are listed (for example Gate Keeper, Starter, Course #1–#12), each showing who is already checked in there, by session.
- Tap a station to pick a driver from a searchable list, which also shows who is currently checked in.
- Tap an existing check-in to delete it (with confirmation).

### Announcer

A laptop screen for the PA announcer. Public, no login needed.

- **Top Times of the Day** strip.
- **Up next:** the cars in the queue, in order.
- **Next to Finish:** the car about to finish, with their current overall, class and PAX rank and gaps, their previous runs, and their class standings.
- **Just Finished:** the last finished run with driver, car number, car, class, time, cones (by station), penalty, raw and indexed totals, and the class standings after that run, including gap to first and to the driver ahead.
- **Class list** down the side: tap a class to see its full standings.
- Tap any driver for their details and runs.
- *RM 3:* the "just finished" block is a feed of the last 30 finishes, each with the class place after the run and how it moved (▲1), time cut from the driver's best and the gap to the class leader. **Next to finish** is the oldest car on course. A driver's details and the class standings show each member's season place as of this event.
- *RM 3 last finish:* the newest finish has its own card at the top of the finishes, marked in the accent colour: the driver, the time, what the run did (class place and move, time off their best, gap to the leader, overall and PAX place), then their best and places now, each of their runs (run number, time, class place after it, the latest one highlighted) and their season place. The earlier finishes list under it. Tapping a driver opens the same details in a dialog.
- *RM 3 layout:* from a tablet up, the screen fits the window. The top times run across the top, and the finishes (left) and the course column (right: next to finish, on course now, up next and class standings, each in a card) scroll on their own, so a new finish never pushes the cars on course out of view. On a phone the course comes first. Below a wide laptop the top times are one strip to swipe.

---

## Screens for drivers and spectators

All of these are open to anyone on the Wi-Fi, no login needed. They update live.

### Event home

- Club, location, date, whether the event counts for points, number of sessions, run groups, number of drivers and runs.
- Current session and run group while the event is live.
- **Course map** (image, or a PDF download). *RM 3:* opens in a viewer page; an image zooms in steps (and pinches on phones), a PDF shows inline with a link to open it on its own.
- Links to every screen the visitor is allowed to use: roles (after login), administration (for admins) and all results screens. *RM 3:* a summary card on top (date, place, Live, now running with the session and run group switch for the Time Keeper, and registered, checked in, teched and paid with a bar each), then the screens as tiles in three groups (**Event roles**, **Results**, **Administration**); on a laptop the worker login, All runs, course map, demo timer and phone code sit in a column beside them. **Event setup** puts the settings in one card with run groups and the course map beside it on a laptop.
- **Role Login** for event-day volunteers.
- *RM 3:* **Open this event on a phone**: a QR code with the laptop's network address (opened on the laptop itself, it swaps `localhost` for the Wi-Fi address), plus `http://axtime.local:5181` for phones that support it.

### Live Results

- Three views: **Raw Time** (overall), **Class** and **PAX**.
- In Class view, a class picker (**Choose a Different Class**).
- Each driver row: rank (overall, PAX or class), car number, class, name, best time with cones and penalties, gaps, and a **Details** toggle showing DNFs, reruns and cones.
- Filter box (car number or name), and **Car Search**.
- **Top Times of the Day:** Overall, PAX, Men's, Women's, FUN class, Cone Killer (most cones), Lost (most DNFs) and most Reruns.
- Shows run count and last update time. Updates automatically.
- Tap a driver to see all their runs, grouped by session.
- After the event, the same page shows final results.
- *RM 3:* tabs **Class** (default), **PAX**, **Overall** and **Run group**; one search box; tap a driver to open their runs (each links to its run page). Star your car to keep it at the top and highlighted on this phone. No login needed. On a phone the top times are one strip to swipe, so the results start on the first screen; the tabs, search and classes stay at the top while you scroll. On a laptop or TV the top times sit in a column beside the results and each row shows every run, best one underlined.

### All Runs

- Every finished run in the event, newest first and live, with driver, class, raw time, cones or penalty, total and PAX time. Anyone can open it.
- Filter by driver name, car number, class or run group.
- Each run opens its own page: driver, car, run group, raw time, splits, cones by station, result, total and PAX time, and the driver's class, PAX and overall place after that run. Time Keepers get a link to the Time Keeper console, where runs are fixed.

### Driver page

- One driver's event: total runs, overall/class/PAX rank, and every run with session, run group, time, cones by station and splits. Best run, DNFs and reruns are marked.
- *RM 3:* a driver opens in place on the results page. Club members also see their season place as of this event, for example "Season: P2 in SS (19 pts) · P5 PAX (40 pts)".

### On Course Live

- **On Course:** cars currently on course with a running clock, split times and cones as they're called in.
- **Most Recent Finishes:** time, splits, cones and penalty for the last few runs.
- **At the Start Line:** the next cars in the queue.
- *RM 3:* at `/c/:club/events/:id/on-course`. Running clocks count from the server's start time, so every phone shows the same clock. Split times arrive with the finish (the timers send them then), so they show under Most Recent Finishes, not on the running car.
- *RM 3 layout:* At the Start Line comes before Most Recent Finishes. On a laptop or TV the cars on course take the left, and the start line and the finishes sit beside them in larger type. On a phone or tablet they follow the cars.

### Chrono display

- A big-screen layout for a TV or projector: up to four timer boxes showing cars on course with a running time, split, cones and penalty, plus a list of recent runs.
- A second layout (timer display) with a **Change Theme** button (dark or light).
- *RM 3:* two screens. **Chrono** (`/chrono`) has the four timer boxes and a runs table with splits and totals. **Timer display** (`/timer-display`) shows the last finish in huge type (car, driver, time, total with cones, class place) with who is on course and up next, sized for a 1080p TV, with a Full screen button; light or dark comes from the theme menu every screen has.

### Event leaderboard

- Class standings and PAX standings for the season, as of this event: rank, previous rank, total points and total with drops.
- Switch between the season's events to see standings as of any event.
- **Print or Export** each board as printer-friendly HTML, CSV or tab-separated text.
- *RM 3:* `/c/:club/events/:id/leaderboard` (the **Leaderboard** card on the club and event home pages) opens the season standings (below) as of this event, as rm's did, so this event's points join them as times come in. **Only this event's points** there opens **Event points** (`/c/:club/events/:id/points`): the class and PAX points this event earns, live, with a note when the event doesn't count for points, and a link back to the standings.
- *RM 3 layout:* each class is a card, and the cards flow into columns, so a laptop or TV shows several classes at once. A phone shows one column.
- *RM 3 (new):* on the class view of the standings and of Event points, **class pills** at the top show one class (the address keeps it, `?class=SS`, so a TV can stay on one class; **All** shows every class). Anyone can **star** a class with the star on its card, no login needed: starred classes come first in the pills and the cards, in the order they were starred. Stars are kept on that device only, per club, and both pages share them.

### Multi-day events

- *RM 3 (new):* a competition over two or more days, where each driver's best from every day is added up. **Add next day** on the event page makes the next day with the same setup and carries the entries over (paid and tech carry; check-in starts again). Event setup's **Multi-day event** card links days made separately, unlinks a day, and sets **Season points** (once from the combined results, or each day) and **Drivers missing a day**.
- Registration on day 2 shows each entry's day-1 entry, links new entries automatically (same member, else same name and number), and warns when a class change moves the driver to another class group (no combined class place).
- The results page of day 2 and later has **Combined**, **Combined PAX** and **Combined class** tabs with one column per day (it opens on **Combined** once there are combined times); combined CSV downloads are on Print and export. See the guide: [Multi-day events](multi-day-events.md).

---

## Event administration

For Event Admins and Club Admins.

### Creating and editing an event

Fields:
- Date, event number, location.
- **Sessions** (how many heats).
- **Cone penalty** in seconds (defaults from the season).
- **Max runs to count** per driver (0 = no limit).
- **Timer splits** (0–3).
- **Counts toward season points.**
- **Unique car number per class.**
- **Online live results** (send results to the AXti.me online service).
- **Run groups:** choose which of Red, Blue, Green, Yellow, Orange, Purple and Cyan the event uses, each with an optional one-letter label shown on screens and labels.
- **Worker roles:** turn on the roles the event uses and set a password for each.
- **Worker stations:** pick from Gate Keeper, Time Keeper, Cone Counter, Car Queuer, Announcer, Course Setup, Starter, Timing Slips, Grid or Paddock, Other, and Course #1–#12.
- **Delete event** (with confirmation).

### Course map

Upload a JPG, PNG or PDF. It appears on the event home page for everyone.

### Run groups by class

- Pick a run group, then click each class that runs in it (shift-click to select a range). Every class must be assigned.
- **Apply to existing?** Yes overwrites the run group of everyone already registered; No only affects new registrations and check-ins.

### Raw Times

- Every time and button press received from the timer, the manual timer or the Time Keeper, newest first, with the time of day, where it came from, and a link to the run it was given to. Finish times with no run (none was queued, or the run was deleted since) are marked and counted, which helps when sorting out a missed or extra time.
- *RM 3:* each finish shows the car number, driver and class of its run. A search box finds a car number, a driver, a time ("58.7", "1:02") or a run ("run 12"); **Show** chips narrow the list to finishes, finishes with no run, starts, splits or course fixes (resets, left course, clear), with a count on each; a **From** filter appears when times came from more than one source. Any column (received, car, time, run) sorts by pressing its header, newest first by default. A warning above the list says how many finishes have no run, with a button to show just those.

### Recalculate Event

- Rescores every run and ranking in the event from scratch.
- *RM 3:* refused on an event whose results are settled (past seasons [imported from RM 2](moving-from-rm2.md#results-of-past-seasons)) until they are reopened in Event setup.

### Audit Report

- Every change made to the event (queue additions, deletions, finishes, edits, cones, swaps, registration and settings changes), newest first, with the time, who made it and the details. For Event and Club Admins.
- A printable run report lists every finished run with car number, class, time and penalty or cones.

### Results output

- **Print Results:** a printer-friendly page with Class, Overall and PAX tables. Class results show position, driver, car, best time, gap to first, gap to the driver ahead and every raw time. Includes driver and run counts.
- **Export CSV:** one row per driver with first name, last name, member number, car number, car, class, best time, best indexed time, class rank, PAX rank, overall rank, rookie, and one column per run. A second option puts each run's penalty in its own column.
- **Post Results** to the AXti.me online results site.
- *RM 3:* **Print and export** on the event page prints the results (TTOD, class results with every run, PAX, overall) and, for organizers, downloads the results CSV (overall, class or PAX order, with or without a separate penalty column), an all-runs CSV for checking the scoring, and a self-contained HTML results page to email or post on the club website in place of Post Results. Columns are in [exports.md](exports.md).
- **Sync with RM Live** to send the event to the online live results service.
- *RM 3:* the event page's **Live results online** card publishes the event to live.axti.me (once the club key is saved in club settings), then sends each change by itself within seconds, and catches up after the internet drops. It shows how it is going (up to date, changes waiting, offline, or what the live server refused), links to the event's online page, and has **Send everything again** and **Pause**. Only what a results sheet shows goes out, never contact details, notes or payments.
- **Print a car label** for any driver. *RM 3:* labels carry the entry's QR code for scanners (choose **Text only** under Scanning to leave it off).

---

## Club administration

For Club Admins.

### First-time setup

- Club name, abbreviation, whether car numbers are unique per class, admin password, and an optional cloud key for the online services.
- *RM 3:* nobody copies the key any more. **Club settings**, **Live results online** has **Connect to live.axti.me**: RM shows a pairing code with a **Continue on live.axti.me** button and a QR code (to finish on a phone). Someone signs up or logs in on live, creates the club (filled in from RM) or picks one where they're an Admin, and approves; RM's server collects the key by itself, even if the page was closed. With no internet, **I have a code from live** takes a connect code made on the club's admin page on live.axti.me, and RM uses it as soon as it can reach live. Once connected, the card names the club on live and this computer, with **Check the connection** and **Disconnect** (this computer only; the club's other computers stay connected). Pasting a key by hand stays under **Advanced**. The setup wizard ends with the same offer (**Not now** skips it), the club home shows a slim **Put your results online** banner to club admins until the club is connected or someone presses **Don't ask again** (never for the demo club), and an event's live card links to club settings while the club isn't connected. A club imported from RM 2.3 sends its old cloud key along, so approving the pairing on live also claims its old cloud backups. `liveEnabled: false` in the settings file hides all of it and sends nothing.

### Club home

- Events grouped as **Future**, **Today** and **Past**, by season, with location, date, number of drivers and runs.
- Shortcuts to everything below, plus **Create Event**.
- A notice when a new RM version is available.
- *RM 3 (race-day launchpad):* the page leads with one event: the live one, else today's, else the next, else the last one held. Its card shows the date, place and (while live) the session and run group on course, with **Live results**, **On course** and **Event setup**, and the number registered, checked in, teched and the runs so far. Below it, **Race-day screens** offers every screen your login may open (Time Keeper, Cone Counter, Car Queuer, Manual Timer, Check-in, Workers, Tech, Registration) plus the public ones (Results, Announcer, On course, Leaderboard); visitors see only the public ones, as **Follow the event**. Beside it on a laptop (first on a phone): **My drivers** (cars starred on the results page), **Top times**, **PAX leaders** and the season's **PAX standings** top five. The events list shows date, name and a results link for each, coming up and past. A code to open the results on a phone shows on laptops and tablets.

### Members

- **Member directory** with count, search, **New Member**, **Export** (CSV) and **Import**.
- **Member record:** first and last name, member number, current email, MotorsportReg ID, dedicated car number, dedicated class and PAX class, club region, mail and email newsletter preferences.
- Lists on the member record: other email addresses, phone numbers, addresses, sponsors, cars (year, make, model, color), and every event they've entered (with links).
  - *RM 3:* the event history lists the newest event first, each with the class and car number, best time, class place ("2 of 12"), points and number of runs and cones, and links to that event's results.
- **Delete member.**
- **Clean up / Merge:** combine duplicate member records into one. The kept record takes over all event history from the ones removed.
- **Import members** from a CSV file (with a list of supported column names), or from MotorsportReg.
  - *RM 3:* with MotorsportReg on in club settings, **Import members** has **From MotorsportReg**: the club's MSR members go into the same preview and import as a file. Members are matched by MotorsportReg ID first (in a file too, when it has that column), then member number, then name.

### Seasons and classes

- **New season**, **Copy existing season** into a new year, and a list of seasons to edit.
- **Season settings:** year, events to qualify, max indexed (PAX) events, max class events (best N count; the rest are drops), cone penalty, season ties (RM 2 rule: shared place, fewer events first in class; or most wins, then most 2nds, and so on).
- **Class points method:** points table by position, or class best time ÷ driver's best time × 1000.
- **Minimum participation points** for class and PAX.
- **PAX classes (rollups):** group small classes so they compete together on indexed time. Each can be ladies-only.
- **Classes:** name, PAX index, description, category, ladies-only, stock. Add, remove, import from AXware's `class.def` file, or fill from a built-in standard set (SCCA 2012 or 2013, with or without ladies classes, or PCA GGR 2013). Class changes apply going forward, not to past events.
- **Class points** and **index points** tables: points by finishing position.

### Season leaderboards

- Pick an event to see the class championship and PAX standings as of that event.
- **Recalc Leaderboards** rebuilds a season's standings from all its events. *RM 3:* events with settled results keep them.
- Drops: only each driver's best N events count.
- *RM 3:* public at `/c/:club/seasons/:year/standings`, linked from the club home page. **Class** (grouped by class) and **PAX** tabs, plus **Ladies** and **Rookies** when anyone ran in a ladies class or as a rookie (new in RM 3: each event is placed among the ladies, or the rookies, on PAX time, with points from the PAX points table); each driver's place and how it moved since the event before (▲2, ▼1, new), total with drops, events attended and every event's points, dropped ones struck through. Drivers short of the events to qualify are marked and ranked after the rest. **As of** picks any event of the season. On a phone the event columns scroll sideways with the driver column fixed. **Print** prints the board shown; **CSV** downloads it (see [exports](exports.md)). Standings are worked out from the events' results each time, so a corrected run shows at once; **Recalculate standings** on the admin season page applies changed points tables or settings to past events.
- *RM 3 layout:* each class is a card. On a wide screen two classes sit side by side, and "not yet qualified" shows under the driver's name. Printing keeps one class after another.

### Admin users

- List, add and edit club admin users (first name, last name, email, username, password).
- Change the admin password.

### Importing data

- Past events from a CSV file (full name, car number, class, car) or an AXware `.rgg` file.
- Members from MotorsportReg or a text file.
- Class definitions from AXware.

### Registration import

- From a **CSV or tab-separated file** (for example a MotorsportReg export), with a list of the column headers RM understands.
- Directly from **MotorsportReg** with the club's MSR login and organization ID: pick the event and import.
  - *RM 3:* the club's MSR login goes in **Club settings**, **MotorsportReg** (off until a club admin turns it on; **Check the login** signs in and reads the club's MSR calendar; **Turn off** forgets the login). The password is stored encrypted and never shown again. On **Import registrations**, the **From MotorsportReg** card lists the club's MSR events (upcoming first); **Get entries** brings the chosen event's registrations into the same preview and import as a file, leaving out cancelled or waitlisted ones. MSR class names are matched to the season's classes like a file's (exact name, or the PAX class glued on, such as XSTR); a class the season doesn't have is skipped with the reason. **For now the integration is turned off**: the MotorsportReg card and the From MotorsportReg cards (registrations and members) show greyed out with a note until it has been checked against MotorsportReg's current API; import a CSV exported from MotorsportReg instead.
- A confirmation step lists every driver to be imported (car number, car, class, paid), new classes found, and any errors, before anything is saved.

### Backup and restore

- **Backup** all data to a file on the computer, with a label. Recommended after every event.
- **Cloud backup** to AXti.me servers with the club's key.
- **Restore** from a local backup or from a cloud backup.
- *RM 3:* the **Backups** page (install owner only, since a backup holds every club's data): **Make a backup now**, a list of backups with **Download**, and **Restore** from the list or from a `.axtbak` file, after typing RESTORE. AXti.me also makes one each day, before every upgrade and before every restore, keeping the last 14 of those. A restore keeps what was there as a backup first, and upgrades a backup from an older version. The same from the command line: `axtime backup [--out file]`, `axtime restore <file>`. No labels: backups are named by date and kind.
- *RM 3 (cloud backups):* with the club key saved, the Backups page's **Cloud backups on live.axti.me** sends a backup up (with an optional label), lists the club's cloud backups, downloads one, restores one after typing RESTORE (checked against its size and fingerprint first, so a cut-off download changes nothing) and deletes one. Old RM 2.3 cloud backups moved to the new site show too; download one and bring it in on **Import from RM 2**. A backup holds every club on the computer, so cloud backups only go up from a computer that holds just that club (the demo club aside).
- *RM 3 (USB live backup, phase 12):* the Backups page's **USB live backup** lists the drives plugged in; **Use this drive** keeps a live copy of all data on it (an `AXtime Backup` folder), a moment behind, written by a separate helper so a slow stick never delays timing. **Stop and remove safely** and **Turn off**; a drive with another computer's backup asks before **Replace the backup on it**. A pulled, full or failing drive, or one falling behind, puts a red bar on every operator and admin screen (with a link to Backups for the install owner); the event home shows a **USB backup** line to signed-in people. The drive is remembered per computer and catches up when plugged back in. **Restore** next to a drive with a backup (typed RESTORE; each drive says which computer wrote it and when) puts its data on this computer, and the setup page of a new install offers **Found a USB backup → Restore it** before **Start fresh instead**; the drive then carries on as this computer's live backup. `axtime restore` takes the drive, its folder or the `.db` too.

### Demo club

- *RM 3:* a made-up **demo club** beside your own, to try every screen, train volunteers or take screenshots: about 150 members, a season of seven finished events with standings, and today's event part way through with cars queued, workers at stations, a login per role and a PIN per event-day role. A banner on every demo page says it's made up. The **demo timer** runs today's event by itself (queue, starts, finishes, cones, next heat) at 1×, 2× or 5×, while people work the screens alongside. The install owner adds and removes it in one click from the **Demo club** page (also offered at the end of setup), or with `axtime demo` / `axtime demo remove`. Removing it never touches other clubs. See [the demo club](demo.md). (rm had an online demo banner and a virtual timer on its demo site.)

### System configuration

- Database name and web port.
- Timing hardware (see below).
- Cloud key for the online services.
- **System upgrade:** download and install a newer RM version, keeping a backup and the old version.
- *RM 3:* the **Server settings** page (install owner and club admins; linked from the club list and the club home) shows where the data lives (the data folder), the version, the computer and whether AXti.me runs as a service. **Check for updates** asks GitHub for the latest release (tick **Include test versions** for pre-releases), and shows the notes of every version since yours. **Download** puts this computer's file in the data folder's `updates` folder and checks it against the release's checksum list; the page then lists the steps for this computer (Windows, Mac, Pi or Linux; service or by hand) from the [upgrading guide](upgrading.md). It never installs anything by itself, warns never to upgrade on race day (and names any event on today), and with no internet just says so. `"updatesEnabled": false` in the config file (or `AXTIME_UPDATES_ENABLED=0`) hides the check.

### Help

- **Roles:** what each event-day role does.
- **FAQs / How-tos / Getting started.**

---

## Timing hardware

RM reads timing equipment over a serial (COM/USB) port.

| Interface | What it sends |
|---|---|
| **JaCircuits Normal** | Finished times only. Each time goes to the next car in the queue. |
| **JaCircuits Chrono** | Start, finish, up to 2 splits, and the timer's own reset buttons. RM tracks every car on course. |
| **TLink Direct (Chrono)** | Start and finish from Race America TLink sensors, with battery levels and error reporting. |

- **Timing Hardware page:** turn hardware on or off, choose the interface and serial port (detected ports are listed), and reconnect. *RM 3:* the number of splits comes from the live event; the page shows the connection state in plain words (for example the fix for "permission denied" on a Pi), the last 50 things the timer sent, and reconnects by itself after the cable is unplugged. The state sits at the top with what it means, the live event, the timer, the port and the cars on course; until the timer is connected, numbered steps (make the event live, choose the interface, choose the port, switch on and connect) tick off as each is done. Each course fix (reset start, reset finish, clear all) says when to use it. On a laptop the connection settings, batteries and recordings sit beside the status.
- *RM 3:* **recordings and replay.** What the timer sends is kept in the data folder (the newest few files), and any recording can be replayed into the live event at real speed, 5× or all at once, for demos or to look into a problem.
- **Reset start / reset finish** and **clear all on course** (TLink has no buttons of its own). *RM 3:* on the Hardware page; the Time Keeper shows the timer's status.
- **Battery levels** for TLink sensors (*RM 3:* on the Hardware page).
- **Scoreboard output:** send finish times to a Race America RA6X80 display. *RM 3:* **Scoreboard** on the Hardware page; the times go down the timer's own cable, as in rm, so the board hangs off the AC4 or TLink Direct.
- A finish time always goes to the first car still waiting in the queue. With chrono hardware, starts form a list of cars on course, and each finish pairs with the oldest start.

---

## How results are calculated

- **Total time** = raw time + cones × the event's cone penalty.
- **PAX time** = total time × the class's PAX index.
- A run **counts** toward a driver's best time if it has a time, isn't a DNF, off course or rerun, and is within the event's max runs per driver.
- **DNF and off course** use up a run. **Reruns** don't: the driver's run number doesn't go up.
- **Overall ranking:** by best total time. Gap to first and to the driver ahead are shown.
- **PAX ranking:** by best PAX time. FUN classes are left out.
- **Class ranking:** within the class, or within the PAX class (rollup) on PAX time if the class belongs to one.
- **Points:** from the season's points tables by position (class and PAX), or by best-time percentage for class points, with minimum participation points.
- **After every run** RM records the driver's overall, class and PAX rank and how it changed, which the announcer screen uses.
- **Season standings:** points from each counting event, keeping each driver's best N events (drops).

---

## What changes in RM 3

RM 3 is a rebuild of RM on current technology. It aims to keep every feature above, with these deliberate changes:

- **Timing fixes.** Times are stored as exact milliseconds, so the same run always gives the same result. RM 2.3 could show a total a thousandth off, or a wrong total after a cone change in basic mode, until the event was recalculated.
- **Going live is a switch.** You choose which event the timer feeds, instead of RM guessing from today's date (which failed with two clubs on one day).
- **Role PINs.** Event-day roles log in with a PIN per role (stored securely, with an expiry, and printable as QR cards) instead of a stored password. Scanning a card logs the phone in. A new PIN logs out whoever used the old one.
- **Worker stations per club.** The station list is set once in club settings instead of for each event, and the driver check-in sheet can put a driver on a station (shown as assigned until they report at worker check-in).
- **Passwords are stored as one-way hashes.** After moving from RM 2.3, users set a new password.
- **No automatic upgrades.** RM 3 tells you when a new version is out; you install it yourself.
- **Moving from RM 2.3.** The install owner imports an RM 2.x backup (clubs, users, members, seasons, events, runs) on the **Import from RM 2** page or with `axtime import-rm`, sees what is in it first, and gets a report of every result RM 3 scores differently and why. See [Moving from RM 2.x](moving-from-rm2.md).
- **Cloud backup is back, data only.** Backups are local files (with automatic daily backups), which you can copy anywhere, and a club with its key saved can also keep them on live.axti.me and restore one inside RM. No program files go up or come down.
- **Results keep working on weak Wi-Fi.** A results page that's open keeps the last results it saw when the event Wi-Fi drops, and catches up when it's back. Installing RM as an app and reopening it with no Wi-Fi need a secure address (https, or the server's own computer); phones on the event Wi-Fi reach RM over plain http, where browsers don't allow either, so they get the first part only.
- **Online results are opt-in per event.** With the club key saved, an event someone publishes streams its results to the new live.axti.me, and keeps working when the internet comes and goes; nothing is sent otherwise. RM 3 can also export a single self-contained HTML results page to email or put on your website.
- **Themes for outdoor use.** Every screen can switch between themes, including a high-contrast one for phones, tablets and laptops in direct sun. The switch is one tap away on every screen and each device remembers its choice. (RM 2.3 only had a dark/light switch on the timer display.)
- **Run groups by class.** Each class has its own run group picker, with a shortcut to set a whole PAX class at once and live counts per group (with the counts after moving), instead of click and shift-click. Classes can be left without a group. "Save and move drivers" only moves drivers in classes that have a group; others keep the group they were given by hand (RM 2.3 cleared it).
- **Check-in and tech on a phone.** Driver check-in has a one-tap **Paid** button next to **Check in**, filters for drivers not checked in or unpaid, and the member's saved cars to pick from. Tech inspection searches by car number and can keep a short note per car (for example "loose battery"). Both open with a count of how many are done and a progress bar, and filter chips (To do, Checked in or Passed, Unpaid, All) narrow the list. Both update live on every phone.
- **Debug timer removed.** Hardware is tested with recorded timing files instead.
