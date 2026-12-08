# Field test checklist (RM 3 beta)

How to run the first real events on RM 3 with RM 2.3 as the standby (phase 6, P6.8). The goal is to learn what breaks on a real day without risking the club's results. Tag `3.0.0-beta.1` after an event where RM 3 ran the whole day and its results matched what the club published.

## Equipment

- [ ] The RM 3 machine (laptop, or Pi with a screen) with `npm run build` done and the club, season, classes and event set up the night before.
- [ ] A second laptop with **RM 2.3** set up for the same event (classes, drivers), as the standby.
- [ ] The Wi-Fi router the club uses, its power, and a printed sheet with the network name and the RM address (Event home shows it, with a QR code on the worker PIN sheet).
- [ ] The timer, its serial/USB cable, and a spare cable. Check the port and interface on the **Hardware** page before cars run (Timer status: connected).
- [ ] Power for everything for the whole day (inverter or battery packs), including the router.
- [ ] Worker PIN sheet printed (Worker PINs page), car labels if the club uses them.
- [ ] Paper timing sheets and pens: the fallback that never fails.

## Before the first car

- [ ] On the Hardware page, turn on **Record raw timer data**. The recording is the most useful thing to bring back (`<data folder>/captures`).
- [ ] Go Live on the event. Start a test car (or trip the beams by hand) and check the time reaches the Time Keeper, the results page on a phone and the announcer.
- [ ] Open the results page on two or three phones on the event Wi-Fi, reload once so they keep working offline.
- [ ] Note the time on the RM 3 machine against a phone's clock (log lines are in the machine's time).

## During the event

- [ ] Keep RM 2.3 ready, not fed: the timer can only talk to one machine. If RM 3 stops timing, move the timer cable to the RM 2.3 laptop and carry on there. Write down the run number and time of the switch.
- [ ] Write down anything odd as it happens, with the time and the run number: a wrong car getting a time, a screen that froze, a phone that didn't update, anything a worker found confusing.
- [ ] If a time is wrong, fix it on the Time Keeper as usual and note it; the audit log keeps the details.
- [ ] Every hour or so, check the Time Keeper's timer badge is still "connected" and the results page's "updated" time is current.

## Fallback plan

| What happens | Do this |
|---|---|
| RM 3 server crashes | Restart it (`npm start`). Every finish it acknowledged is saved (the database flushes each commit). Check the last few runs on the Time Keeper. |
| Timer stops reaching RM 3 | Hardware page: check status, unplug and replug, Reset all. Meanwhile use the Manual Timer or write times on paper and enter them in the Time Keeper. |
| RM 3 can't be fixed quickly | Move the timer to the RM 2.3 laptop, enter the runs so far from RM 3's run list or the paper sheets, and finish the day on RM 2.3. |
| Wi-Fi down | The RM 3 machine keeps timing on its own; phones show their last results and catch up when it's back. |

## After the event

- [ ] Export the results (Print and export: results CSV, all runs CSV, HTML) and compare with what the club publishes, class by class.
- [ ] Copy the whole data folder (`axtime.db`, `captures/`, `logs/`) to a safe place. The captures become test fixtures (`server/test/fixtures/hardware/`, without the `derived-` prefix) once checked for personal data: they hold only timer bytes.
- [ ] File an issue for each thing written down, with the time, run number and log lines around it.
- [ ] Note on this page what went well and what didn't, and what to change before the next event.

## What to measure

- Finish → phone results delay (look at a phone next to the timer display a few times).
- The machine's CPU and memory during the busiest heat (`top`, or Task Manager).
- How many phones were on the results page at the peak (the server log notes connections).
- Any repeat of the load test against the real machine and router: see the load test scripts (`scripts/bench-load*.js` and `docs/load-test.md`, PR #65).
