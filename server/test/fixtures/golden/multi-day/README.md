# Multi-day golden pair

`rm-real-01-02.json` treats [`rm-real-01`](../rm-real-01.json) as day 1 and [`rm-real-02`](../rm-real-02.json) as day 2 of one multi-day event (phase 14, chunk P14.3), for `server/test/domain/scoring/combined-golden.test.js`.

- **Pairing:** the fixtures are anonymized per event, so no driver can be followed from one to the other. Each class group's entries are paired in id order (the first SS entry on day 1 with the first SS entry on day 2, and so on); the rest are on one day only. A pair is not the same real driver, but every time is a real one, and the pairing gives a real-sized field with drivers missing a day and classes whose PAX index changed between the two events (so both combined PAX rules are used).
- **Day bests** are the `bestMs` and `bestPaxMs` rm stored for each event.
- **Ids** are `d1:` or `d2:` plus the fixture id: `d2:` is the day-2 entry (with its day-1 partner, if any), `d1:` a day-1 driver with no day-2 entry.
- **Expected values** (combined times and the three combined places, missing-day rule `unranked`) were worked out by a separate one-off script, not by the engine, using the rules in `conversion/phase-14-multi-day-events.md`: sum of day bests; PAX index applied once when it is the same both days, else the sum of day PAX times; ties broken by the better single-day best, then car number. The top three were checked by hand.
