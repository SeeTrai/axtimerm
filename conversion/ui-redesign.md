# UI redesign

Chris asked for a redesign of the web app on 2026-12-08: the look was plain, and most screens stopped at a tablet's width on a laptop. This work sits beside the phase plan, not in it. It changes how screens look and are laid out, never scoring, the API or permissions.

- **Plan:** the redesign plan (a Claude Doc shared by Chris) lists every screen, who uses it, on which devices, and the order of work.
- **Mockups:** the "AXti.me RM UI redesign" design canvas. A screen is designed there and approved by Chris before it is built.

## Rules every redesigned screen follows
1. **Use the whole window.** No layout caps the page width. A screen sets its own columns; prose and settings forms keep a readable measure (`.readable`, `.form`).
2. **Three sizes, by window width:** phone under 640 px, compact 640 to 1199 px (half a laptop, a tablet, an iPad in landscape), wide from 1200 px. A laptop split between the Time Keeper and the Cone Counter is two compact windows.
3. **Race-day consoles fit without scrolling.** On the Time Keeper and the Cone Counter the page never scrolls; lists inside panels do, with the row that matters now pinned at the top.
4. **The event bar** (`EventBar.vue`) sits on every console screen: the event and a tab for each race-day screen the login may open (`eventNav` in `navigation.js`). Club admin pages get the club menu as a strip of tabs (`ClubNav.vue`).
5. **Themes follow each person's choice.** No screen forces dark or light. Every screen works in Light, Dark, Sunlight and High contrast, using the tokens only.
6. **Dialogs are centered** on the screen, horizontally and vertically (`AppDialog.vue`).
7. **Keyboard first on laptops, touch first on tablets and phones.** Time Keeper shortcuts are configurable, with left-hand and right-hand presets, and saved per computer.

## Steps
| # | Step | Status |
|---|---|---|
| 1 | Foundations: tokens, console and club shells, no width caps, sizes, centered dialogs | Done |
| 2 | Time Keeper | Done |
| 3 | Cone Counter | Done |
| 4 | Club home (race-day launchpad) | Done |
| 5 | Car Queuer | Done |
| 6 | Tech, driver check-in, worker check-in: desk header with progress, filter chips, wide card grid | Done |
| 7 | Registration: register panel beside the list on a laptop, fits the window, filter chips | Done |
| 8 | Results: phone top-times strip, laptop side column, sticky tabs, every run inline on wide lists | Done |
| 9 | Event home and setup: summary card with counters, screen tiles in groups, side column; setup cards | Done |
| 10 | Other timing screens: Manual Timer fills the window, Raw times and All runs with headers that stay in view | Done |
| 11 | Club admin: members list fits a phone with a sticky search and header, member and club settings as cards, season settings in columns with standings beside them | Done |
| 12 | Sign-in and help: log in, worker login, setup and change password as one centred card (`AuthCard`); club chooser cards with their address; roles explained as cards with the task names pinned in the table | Done |
| 13 | Announcer and On course: the announcer fits the window from a tablet up (finishes and the course column scroll on their own, top times across the top, a strip on phones); On course puts the start line and recent finishes beside the cars in bigger type on a laptop or TV | Done |
| 14 | Leaderboard and season standings: each class a card, the cards in columns on wide screens; course map and print pages unchanged | Done |
| 15 | Event admin tools: Worker PINs form beside the cards, audit log card with its header in view, Printables options beside the preview | Done |
| 16 | Imports: one file card with a button and a drop area (`FileDrop`) for member, registration and RM 2 imports; the file and MotorsportReg side by side on a laptop | Done |
| 17 | New event and new club: settings card with run groups beside it (like event setup), club form in a card | Done |
| 18 | A run's page: the result in big type with raw, cones, PAX and class place under it; details card beside it | Done |
| 19 | One-line page header (← event / title) on pages reached from an event or list; Announcer last finish card and driver dialog as tiles | Done |
| 20 | Timing hardware and raw times for timing volunteers: hardware status in plain words with setup steps, course fixes that say when to use them, settings beside on a laptop (a Recordings card ready for the capture kit, P5.9); raw times with car and driver, search, Show chips and sortable columns | In review |
