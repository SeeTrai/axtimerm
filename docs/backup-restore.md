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
