# Moving from RM 2.x

AXti.me RM 3 can import everything a club kept in RM 2.x (2.1 to 2.3.7): the club, its users,
members with their cars and contact details, seasons with classes, PAX indexes and points tables,
and every event with its entries, runs and timer times.

- **Events of past seasons keep the results RM 2 stored**: times, places and points. They were
  published and settled long ago, so RM 3 doesn't score them again.
- **Events of this year's season are scored again** with RM 3's engine, and a report lists any
  result that came out different, with the reason.

## 1. Get an RM 2 backup
On the RM 2 computer, open the club's **Backup** page and make a backup (label it, for example,
`before RM 3`). RM 2 saves it as `axtime-backup_<label>_<date>.zip` in the `_backups` folder next
to the RM folder. Copy that zip to the RM 3 computer.

A backup you unzipped earlier works too: zip the folder that holds `events.json`, `runs.json`
and the other `.json` files (or, from the command line, give the folder itself). A backup
downloaded from RM 2's cloud backup is the same kind of zip.

## 2. Import it
Sign in to RM 3 as the install owner and open **Import from RM 2** (on the club list, or at the
bottom of a club's home page). Choose the zip. Nothing is imported yet: the page shows

- what is in the backup (members, events and runs per club, and the dates they cover),
- **Read this first**: what RM 3 skipped or wants you to check, such as runs whose driver was
  deleted, damaged lines in a file, or members that share a name. If it says **Events are
  missing**, the backup is damaged: use another backup from about the same time if you have one,
- where each club goes: **A new club**, into one of your clubs, or not at all,
- how many events are from past seasons and keep their results,
- if some of this year's events were scored in RM 2 with another cone penalty than their setting (RM 2 didn't
  rescore after the setting changed), which penalty to use. Keeping the one RM 2 scored with keeps
  the results as they were published.

Choose **Import**. RM 3 makes a backup of this computer first (kind "Before an RM 2 import" on
the Backups page), imports each club in one step (all or nothing), and scores this
year's events again. A two-season club
with 18,000 runs takes about a second on a laptop.

Importing the same backup again (for example a newer one from the same RM 2) updates what the
first import wrote instead of adding copies. Entries and runs added in RM 3 since then are kept.

### Results of past seasons
"Past" means a season before the year on the RM 3 computer's clock when you import. The results
of those events are settled: changing a run, changing a driver's class, removing a driver,
making the event live or recalculating it is refused, and
**Recalculate** on the season skips them. Season standings are added up from the points RM 2 stored
on each event, with your season's rules for drops and minimums.

To correct an old event, open its **Event setup**, untick **Keep the results as they were
published** and save. The next change or recalculation then scores the whole event with RM 3's
rules, which can move other places and points too. Importing the backup again brings RM 2's results
back, unless you added runs to the event in RM 3.

An old event with runs but no stored results at all is scored by RM 3.

### From the command line
With AXti.me stopped:

```
axtime import-rm <backup.zip or folder> --dry-run       # show what is in it, import nothing
axtime import-rm <backup.zip or folder>                 # import every club as a new club
axtime import-rm <backup.zip> --club <short name>       # into an existing club (one-club backups)
axtime import-rm <backup.zip> --cone-penalty setting    # use each event's cone penalty setting
```

Add `--data-dir <folder>` if AXti.me keeps its data somewhere other than the default.

## 3. Check the results report
After the import the page lists, for each club, what was imported, how many events kept RM 2's
results, how many of the events scored again match RM 2 exactly, and why the others differ. **Full report** downloads the details as a web page and as a
spreadsheet; both are also saved in the `imports` folder of the data folder. Common reasons:

| Reason | What happened |
|---|---|
| PAX time 1 ms apart | RM 2 worked PAX times out in seconds with fractions and cut them down. RM 3 uses exact milliseconds. |
| Raw time had fractions of a millisecond | RM 3 rounds times to the millisecond. |
| Cone penalty | The event's setting differs from the penalty RM 2 scored it with (only if you chose the setting). |
| RM 2 ignored the limit on runs | The stored best time came from a run past the event's run limit. |
| No counted run left | Every run of the driver is a DNF, off course or rerun. RM 2 kept their old place. |
| RM 2 didn't rescore | A run was changed or deleted in RM 2 without the event being rescored. |
| Follows another driver's result | Places and points moved because someone else's result changed. |

Season standings are compared with the copy RM 2 saved on the season's last points event. RM 2 only
updated it when someone worked the standings out again, so it is often out of date. Compare with the
standings the club published if a difference matters. Common reasons:

| Reason | What happened |
|---|---|
| Only the place differs | The driver's points match. Other drivers' entries differ, which moved the place. |
| Member no longer in the backup | RM 2's copy still names a member who was deleted or merged into another. |
| Doesn't match RM 2's own event points | RM 2 saved its copy before those results changed. |
| Not compared | RM 2's copy counts events that are missing from the backup, so the season is incomplete in RM 3. |

## 4. After the import
1. **Passwords.** RM 3 stores passwords so that nobody can read them, so none come over. Give each
   imported user a temporary password with **Reset password** on the club's **Users** page (or
   `axtime reset-password <user> --club <short name>`); they choose their own at the next sign-in.
   RM 2 users with no role become club admins, as RM 2 treated them.
2. **Event-day PINs** for the Time Keeper and other roles are not imported either: set new ones on
   the event when you next need them.
3. **Delete the old RM 2 backups** once you are happy with the import. They hold every member's
   contact details and the users' passwords and PINs in a form anyone can read.

## What is not imported
- Passwords, PINs, the club's guest password and MotorsportReg logins (see above).
- Event workers' RM 2 accounts (one per event and role); RM 3 uses PINs instead.
- RM 2's season standings snapshots (RM 3 works the standings out from the events).
- Seasons that added up several runs per driver (RM 2's sum methods) are scored on best time,
  which RM 3 has for now; the import says when this applies.
