# Multi-day events

Some clubs run one competition over two days (or more): a "doubleheader" weekend where each driver's best time on Saturday is added to their best time on Sunday, and the **combined** times decide the results. RM keeps each day as a normal event, with its own course, queue, check-in and results, and links the days so it can add them up.

## Setting it up

**Add the next day.** On day 1's event page, press **Add next day**. RM makes the next day with the same setup: location, cone penalty, run limit, splits, run groups and which classes run in which group. It is dated the day after (you can change the date). The dialog also asks for the **Name of the whole event**, which starts as day 1's name: change it to the weekend's name, for example "Spring Doubleheader", and the new day is named after it ("Spring Doubleheader Day 2"). Leave **Carry over this day's entries** ticked to copy every entry to the new day:

- Name, car, number, class, member, run group and worker job come along.
- **Paid** and **tech** carry over.
- **Check-in** starts again, because drivers check in each morning.

Add day 3 the same way, from day 2.

**Days made separately** (or imported from RM 2.x) can be linked afterwards. Open the later day's **Event setup**. On the **Multi-day event** card, pick the earlier event under **Next day after** and press **Link as next day**. Both events must be in the same season, and the earlier one must have the earlier date. The earlier event must be a single day or the last day of its multi-day event, and the later one must not be a day of another multi-day event yet.

**Unlink a day** from the same card. Its own results stay as they are, and the combined results leave it out.

## Registration on day 2

Each entry shows the same driver's entry on the day before, for example "Day 1: #17 · SS · 46.123".

- **Carry over from day 1** (at the top of registration) copies any day-1 entries that aren't on this day yet.
- **New entries are linked automatically.** This happens whether you add them by hand or import them. RM looks for the same member first. Without a member, it looks for the same first name, last name and car number. If more than one entry could match, RM leaves the new entry unlinked rather than guess.
- **To fix a link,** open the entry's edit dialog and choose under "Same driver at …". Choose "Not at …" for someone who didn't run the day before.
- **A class change shows a warning** when it moves the driver to another class group (the PAX class when the class has one, otherwise the class itself). For example, a car that ran SS on day 1 and STR on day 2 is marked **Class changed**. It still counts on the combined overall and PAX results, but it gets no combined class place. A change between two classes that share a PAX class competes together as before, so it shows no warning.

## Combined results

The results page of day 2 (and later) has **Combined**, **Combined PAX** and **Combined class** tabs beside the day's own tabs. It opens on **Combined** once anyone has a combined time; before that (a fresh day 2) it opens on the day's own results. Each row shows the driver's best from every day, the combined time and the gap. Earlier days link to the combined results.

- **Combined time** is the sum of each day's best time, cones included.
- **Combined PAX:** when a driver's PAX index is the same every day, it is applied once to the combined time. When it isn't (a class change), each day's PAX time is added up.
- **Ties** go to the driver with the better single-day best, then their next-best day, and so on.
- **A driver missing a day** shows "—" for that day. Event setup's **Drivers missing a day** decides what happens to them:
  - **Listed without a place** (the default).
  - **Placed after drivers with every day.** They are ordered by how many days they have, then by time.

  Drivers who ran day 1 and didn't come back are on the combined results too.

The combined results update by themselves. A cone added on day 1 moves day 2's combined board straight away.

**Print and export** on day 2 has **Combined results CSV** downloads with one column per day ([Results exports](exports.md)).

## Season points

**Season points** on the Multi-day event card decides how the weekend counts:

- **Once, from the combined results** (the default). The whole event is one points event in the season standings, named after it. Points come from the combined class and PAX places. Only the last day's own **Counts for season points** setting matters.
- **Each day on its own.** Every day is its own points event, as if the days weren't linked. The combined results are then for show, for example for weekend trophies.

## Live results

When the days are published to live.axti.me, RM also sends the links between the days and the combined results. The live site shows them once it supports multi-day events.
