# Backup and restore

A backup is one `.axtbak` file with every club's events, results, members and course maps.

## Automatic backups
AXti.me makes a backup by itself:
- once a day while it runs,
- before it upgrades the database to a new version,
- before every restore.

The newest 14 of those are kept in the `backups` folder of the data folder. Backups you make yourself are never deleted.

## Make one and keep it safe
Sign in as the install owner and open **Backups** (on the club list or the club page). **Make a backup now**, then **Download** it, and copy it to a USB stick or another computer after each event. From a command line: `axtime backup --out <file>`.

Backups hold members' contact details, so only the install owner can make, download or restore them. Keep the files as private as the computer.

## USB live backup
A backup made once a day can't save the runs of the day it fails. The USB live backup keeps a copy of everything on a USB drive as it happens, a moment behind the computer, so another computer can carry on from the drive.

1. Plug in a good USB stick or a small USB SSD, formatted **exFAT** and named **AXTIME** (any Windows or Mac laptop can then read it).
2. On the **Backups** page, under **USB live backup**, choose **Use this drive** next to it.
3. Leave it plugged in. AXti.me remembers the drive on this computer and carries on whenever it is plugged in.

The drive gets an `AXtime Backup` folder with the copy (`axtime-live.db`), the course maps and a `README.txt`. It holds members' contact details: keep it as safe as the computer.

If the drive is pulled out, fills up, stops working or falls behind, a red bar says so on every race-day screen until it is fixed. Plug it back in and it catches up by itself. Before taking it out, choose **Stop and remove safely** so everything is on it. **Turn off** stops copying and leaves the drive as it is. The event home's **USB backup** line and `axtime doctor` show how it is going.

A drive with another computer's live backup on it is not overwritten until someone chooses **Replace the backup on it**.

On a Raspberry Pi without a desktop, `axtime install-service` sets up the Pi to mount a drive named **AXTIME** for AXti.me by itself.

### Carry on from the drive on another computer
If the computer running the event dies, plug its drive into another computer with AXti.me on it:
- **A new install** (nothing set up yet): the setup page says **Found a USB backup**. Choose **Restore it**, then sign in with an account from the backup. Or choose **Start fresh instead**.
- **A computer already in use**: on the **Backups** page, under **USB live backup**, choose **Restore** next to the drive, then type RESTORE. What is there now is saved as a "Before a restore" backup first. The page says when the drive's backup is older than the data on this computer (restoring it goes back in time), and marks a drive whose backup is newer.
- **From a command line**, with AXti.me stopped: `axtime restore <drive>` (or the `AXtime Backup` folder, or the `axtime-live.db` in it).

The drive is only read: if it was pulled out in the middle of a write, the copy taken off it is rolled back to the last whole change. After a restore from the page or the setup, the drive carries on as this computer's live backup (with a fresh copy). Runs timed in the last moment before the failure may need a rerun; a notice for them comes in a later release.

## Restore
On the **Backups** page, choose **Restore** next to a backup, or **Restore from a file…**, then type RESTORE. AXti.me:
1. checks the file (and refuses one from a newer version of AXti.me),
2. saves what is there now as a "Before a restore" backup, so you can undo,
3. puts the backup's data in place, upgrading it if it came from an older version,
4. reloads every open screen.

Users and passwords come from the backup too, so sign in again with an account that was in it.

From a command line (stop AXti.me first): `axtime restore <file>`.

## Moving to another computer
Make a backup on the old computer, start AXti.me on the new one, finish its setup wizard with any club name and password, then restore the backup there. Backups move between Windows, Mac and Pi.
