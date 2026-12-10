# Phase 12 — Event-day standby and USB live backup

**Goal:** if the timing laptop crashes or a Pi's SD card corrupts in the middle of an event, the club switches to another laptop or Pi and keeps running, with no lost runs and no technical knowledge needed. Two tiers, built on one change log:

1. **USB live backup.** Every change is written, as it happens, to a copy of the database on a USB stick (or small USB SSD) plugged into the timing computer. If the computer dies, the stick goes into any other computer with AXti.me installed and it picks up where the dead one stopped.
2. **Warm standby.** A second laptop or Pi on the same network keeps a live copy of the database over the LAN. If the main computer dies, someone presses **Take over** on the spare and tablets follow it.

**Decided (Chris, 2026-12-10):** the **USB stick is the baseline** every club should use, for peace of mind; the **warm standby is the ideal, for bigger clubs**. Either way a catastrophic failure stops the event for a few minutes (the timer cable has to move), and that is acceptable: restarting fairly easily, with a rerun owed to the couple of drivers caught in it, is far better than standard practice today. Losing the last few milliseconds of changes is acceptable too.

**Restores must be easy in both cases** (Chris, 2026-12-10). Each restore path is one screen with one main button, shows how fresh the copy is before you press it, and ends on the screen the operator needs next (the Time Keeper for today's event).

**Outcome you can demo:** time an event from the demo timer on a Pi with a USB stick in it and a laptop as standby. Pull the Pi's power mid-run. On the laptop, press **Take over**: the Time Keeper and phones carry on within a minute with every finish the laptop had received (normally all of them), and a notice lists any car to check against the timer console. Then, separately: pull the power again, put the stick into a third, freshly installed computer, and choose **Restore from this USB backup** in the setup wizard: the event continues from the stick.

**Depends on:** Phase 8 (backup and restore, services, mDNS, `axtime doctor`). Touches Phase 5 (hardware settings, on-course list) and Phase 10 (sync epoch and sender on takeover). Not needed for 3.0.0; it can ship in a 3.x release. **rm reference:** none. rm had no standby or live copy; its backup was a manual zip (`lib/backupRestore.js`).

**Not in this phase:** an online backup strategy beyond what Phase 10 already does (cloud backups on live.axti.me, results sync). Chris wants a fuller online plan later. The change log built here is the natural feed for it (ship the same changes to the cloud as to a standby), so nothing here should block that.

---

## Design

### The scenarios, and what the club does in each
| What happened | What they have | What they do | Data lost |
|---|---|---|---|
| Laptop or Pi dies (crash, power, SD card) | A standby running and **In sync** | Press **Take over** on the standby, move the timer cable | Nothing that reached the standby: normally all but the last fraction of a second, which the timer-gap notice lists (see "How far behind") |
| Laptop or Pi dies | A USB stick in it, no standby | Plug the stick into any computer with AXti.me, choose **Restore from this USB backup** | Normally nothing: the stick trails the main database by milliseconds; at most the last moment before the cut, which the timer-gap notice lists |
| Main computer is failing but still running (SD errors, battery, overheating) | A spare computer | Start AXti.me on the spare, **Join as standby** with the pairing code, wait for **In sync**, then **Hand over** on the main computer | Nothing: a planned hand-over stops writes, waits for the standby to confirm, then switches |
| Both died | Last night's backup, or a cloud backup | Restore from file or from the cloud (Phase 8, P10.6) | Everything since that backup |

The tiers stack: a primary can write to its own stick **and** stream to a standby, and the standby can have its own stick.

### One change log
Both tiers need the same thing: an ordered, numbered list of every change to the database, so a copy can be brought up to date by "give me every change after #N".

**Mechanism: SQLite's session extension, through `node:sqlite`** (`database.createSession()`, `session.changeset()`, `database.applyChangeset()`; in Node since 22.12, so in our Node 24+ floor). A session records every row that changes in a transaction, including rows changed by triggers and foreign key cascades, as a compact binary changeset. It is a built-in, needs no dependency, and catches every writer without each repo having to remember (the same reason Phase 10 used triggers for the outbox).

- `db.transaction(fn)` (`server/src/db/sqlite.js`) attaches a session at `BEGIN IMMEDIATE`, runs `fn`, takes the changeset, closes the session, and, when the changeset isn't empty, inserts it into `replica_log` **in the same transaction** before `COMMIT`. So a change and its log entry commit or roll back together, and a crash can never leave a change the log doesn't have.
- A write outside `db.transaction` (a single `stmt.run()` in autocommit) would escape the log. The wrapper therefore runs a data write (`INSERT`, `UPDATE`, `DELETE`, `REPLACE`) at depth 0 inside a one-statement transaction of its own. Statements SQLite refuses inside a transaction stay as they are: `VACUUM INTO` (Phase 8's `snapshotDatabase` in `db/backup.js`), `VACUUM` and `PRAGMA`; they change no rows a copy needs. A test (below) proves no write escapes, and Phase 8's backup tests keep proving a backup can still be made.
- `replica_log (seq INTEGER PRIMARY KEY, term INTEGER, at INTEGER, hash BLOB, changeset BLOB)`. `seq` is the change number. `hash` chains each entry to the one before (SHA-256 of the previous hash and this changeset), so a copy can tell "I'm behind" (easy: ask for more) from "I went a different way" (after a split; see Rejoin).
- **Schema changes are not changesets.** Sessions don't record DDL. A copy must be on the same schema version as the primary: a migration on the primary starts a new log line (copies take a fresh snapshot), and pairing refuses two different versions.
- **Every table needs a primary key**, because sessions silently skip tables without one. Today only `data_rev_seq` (migration 007) has none; a new migration rebuilds it with one. A test fails if any of our tables lacks a primary key, so a future migration can't quietly break copies.
- **`sqlite_sequence` doesn't travel either.** SQLite's own table (skipped by the test above) holds the `AUTOINCREMENT` counters, including the one `syncRepo.nextChangeId()` advances for whole-event sends without adding an outbox row. A copy that missed those advances could hand out live-sync change ids the live server has already seen. So each log entry also carries the `sqlite_sequence` rows (a handful) as they stand at commit, and copies write them back; and, as a second guard, promoting a copy renews the sync epoch and sends published events whole, exactly as a restore does today (P10.3).
- **Triggers on the copy.** Applying a changeset fires the copy's triggers (checked on Node 22: an `AFTER INSERT` trigger ran again on the copy and the apply hit a conflict), but the changeset already holds what those triggers did on the primary. So a copy (standby database or USB database) keeps its triggers **disarmed**: their SQL is stored in a `replica_triggers` table and the triggers dropped. Promoting a copy (takeover, or a restore from the stick) re-arms them in one transaction. Phase 8's restore and `axtime doctor` learn about disarmed triggers.
- **What stays local to one computer.** The config file, `install.id`, `secret.key` and the data folder's `backups/`, `logs/` and `captures/` are files, not rows, and don't travel (pairing hands `secret.key` over once, below). In the database, the hardware settings (`settings` key for the timer port) become per computer, keyed by install id, because `COM3` on a laptop is `/dev/ttyUSB0` on a Pi. Everything else replicates, sessions included, which is what lets a tablet stay signed in after a takeover.
- **Uploads** (club logos, course maps) are files: the log notes a new or removed upload by name, and copies fetch or delete the file. They are small and rare.
- **Size and pruning.** Each finish rescores the event, so a finish's changeset is mostly participant rank columns: a few kB to tens of kB. A long event day is tens of MB of log. An entry can go once every known copy has it and it is older than 24 hours, and it goes regardless after 7 days or once the log passes 256 MB (both settings), so an unplugged stick or a spare left switched off can never fill the timing computer's disk. A copy further behind than the log reaches takes a fresh snapshot when it comes back.
- **Cost.** The timing bench (`scripts/bench-timing.js`) must show no meaningful change to a finish on a Pi 4 (budget: under 2 ms added per write at p95).

### Copies: snapshot, catch up, follow
One module (`server/src/replica/`) brings any copy, a standby's database or a stick's, up to date:
1. **Snapshot** when the copy is new, from another install, on another schema version, or further behind than the log reaches: `node:sqlite`'s online `backup()` into a temporary file (racing doesn't stop), triggers disarmed, `replica_meta` written (source install, term, last seq, last hash, schema version, time, club names, today's event), then renamed into place.
2. **Catch up:** apply every log entry after the copy's `seq`, checking each one follows (`seq + 1`, hash chains).
3. **Follow:** apply new entries as they commit.

A copy is **In sync** when its `seq` equals the primary's latest. Applying a changeset should never conflict on a copy that nothing else writes to; a conflict means the copy is damaged, so it stops and takes a fresh snapshot rather than guess.

### Tier 1: USB live backup
- **Choosing a stick.** Settings → **USB live backup** lists removable drives that are mounted (Linux `/media/axtime-backup` (the Pi service mount below), `/media/*/*`, `/run/media/*/*`, `/mnt/*`; macOS `/Volumes/*`; Windows drive letters other than the system drive). **Use this drive** makes an `AXtime Backup` folder on it with `axtime-live.db`, `uploads/`, `manifest.json` and a `README.txt` ("This is a live copy of AXti.me data for <club>. To restore, plug it into a computer with AXti.me and follow the screen."). Next time, a stick with that folder is picked up by itself. Off until a drive is chosen.
- **Writing.** A **worker thread** with its own `node:sqlite` connection does the snapshot and applies each log entry with `synchronous = FULL` and the rollback journal (not WAL, so the stick holds one file plus a short-lived journal). A worker, because a slow or failing stick can block a write for hundreds of milliseconds and must never stall timing. When writes come faster than the stick takes them, the worker applies the waiting entries in one transaction.
- **Nothing waits for the stick** (Chris, 2026-12-10). The primary's commit, scoring, broadcasts and API answers never wait for it, so a slow or bad stick can't delay any screen or calculation. This is log shipping at the database level: the main thread only hands the new `replica_log` entry's number to the worker (a message, microseconds), and the worker reads the entries from `replica_log` and applies them on its own thread. If the stick falls behind, nothing piles up in memory: the entries wait in `replica_log` on the main disk, and the worker catches up from there. **Why not `ATTACH` the stick and write to it in the same transaction:** that would make every commit wait for the stick's flush, exactly the blocking we don't want, and a pulled stick would fail the main write. **Why not ship SQLite's WAL file itself** (what Litestream does): it means taking over checkpointing and copying raw pages, which is fragile to build ourselves, and Litestream is a separate Go program we'd have to bundle; changesets are SQLite's own built-in way to ship committed changes.
- **What a power cut can cost.** The stick trails the main database by however long the worker takes to apply an entry, normally a few milliseconds on a decent stick (measured on a Pi in P12.3). A cut in that moment can leave the last entry or two off the stick. The restore's timer-gap notice lists the cars queued or on course at the end of the stick's data, to check against the timer console.
- **Loud warnings.** If the stick disappears, fills up, errors, or falls more than 10 seconds behind, a red bar appears on every operator screen (Time Keeper, Car Queuer, registration, event home) through the `admin` stream: "USB backup stopped at 10:42: the drive was removed. Plug it back in, or choose another drive." It stays until fixed or dismissed for the event by an admin. The event home's **Backups** card shows "USB backup: up to date (SanDisk, 14 MB)". `axtime doctor` reports it. When the stick comes back, it catches up by itself (or snapshots, if the log no longer reaches).
- **Safe removal.** **Stop and remove safely** finishes the waiting writes, closes the file and says when to pull it. A stick pulled without it is still fine to restore from (the journal rolls back a half-written transaction), but it may be a few changes behind.
- **Pi without a desktop.** Raspberry Pi OS Lite doesn't mount USB drives by itself, and the desktop mounts them for the logged-in user, not the `axtime` service user. `axtime install-service` on Linux adds a udev rule that mounts a drive labelled `AXTIME` at `/media/axtime-backup` owned by `axtime`. Checked on a real Pi in the chunk.
- **Which stick.** Guidance in the docs: a name-brand USB 3 stick from a known shop, or better a small USB SSD (cheap sticks fake their size and wear out); formatted **exFAT** and labelled `AXTIME`, so any Windows or Mac laptop can read it at restore time; one stick per timing computer, kept in it all season; replace yearly.

### Restoring from a USB stick
- **Copy, then open.** Every restore from a stick first copies `axtime-live.db` **and its `axtime-live.db-journal`, if there is one,** into a staging folder under the same names, and opens it there, so SQLite rolls back a transaction the power cut left half written before anything reads it. Never open the stick's file in place (and never read-only, which can't roll a journal back). This applies to the wizard, the Backups page and the CLI alike, whether given the folder or the `.db`.
- **On a fresh install:** the setup wizard's first screen looks for an `AXtime Backup` folder on mounted drives. If it finds one: "Found an AXti.me USB backup: Example Club, today's event *Round 5*, 214 runs, last change at 10:42:13. **Restore from this USB backup** / Start fresh instead". One press: it copies the database off the stick (never runs from the stick), re-arms the triggers, runs migrations if this install is newer (refuses an older one, as Phase 8 does), copies uploads, and opens the Time Keeper for today's event. The stick then carries on as this computer's USB backup with no new setup.
- **On an install that already has data:** the Backups page gets **Restore from USB backup**, and plugging in a stick whose data is newer than this computer's (same club, later `seq` on the same log line) shows a banner offering it. It goes through Phase 8's restore, so a `before-restore` backup is kept and the confirmation is the same (typed RESTORE), except that the wizard on a fresh install needs no typing because there's nothing to lose.
- **From the command line:** `axtime restore /media/axtime-backup/AXtime\ Backup` (the folder or the `.db` both work), for support calls.
- **What the screen checks before you press:** which clubs and event it holds, when it was last written, and whether it's older than this computer's data (then it warns, not refuses).
- Live sync (Phase 10) treats it as any restore: new sync epoch, published events go whole.

### Tier 2: warm standby
**Roles.** Each computer has a role, kept in the data folder (`node.json`, not the database): **Single** (default, today's behaviour), **Primary** or **Standby**, plus the peer's address and keys and the current **term** (a counter that goes up at each takeover).

**Pairing.** On the main computer: Settings → **Standby computer** → **Add a standby** shows a 6-digit code (10 minutes). On the spare, with AXti.me installed: the setup wizard's first screen has **Join as a standby for another computer** (also in Settings on an install that is still Single and empty, or after confirming its data will be replaced). Enter the main computer's address (found by mDNS or typed) and the code. The connection is plain HTTP on the event Wi-Fi and the stream carries members' contact details and password hashes, so no secret ever crosses it in the clear:
- **Key agreement:** the two computers run an X25519 key exchange (`node:crypto`). The spare first sends a hash of its public key (a commitment), then the keys are swapped, so a computer in the middle can't pick its key to match the code. Both screens then show the same 6-digit check number, worked out from both keys and the code, and the person pairing confirms they match (Bluetooth's numeric comparison). Both sides derive two keys from the shared secret with HKDF: one to encrypt, one to sign requests.
- **Requests** carry an HMAC of method, path, time and a one-time nonce with the signing key, never the key itself; replays and clock skew over 2 minutes are refused.
- **Everything** after pairing, the snapshot, the change stream, upload files and the hand-over of `secret.key` (so the MotorsportReg password still opens after a takeover), is encrypted with AES-256-GCM in chunks under the encryption key.
- If anything fails to check, pairing starts again with a new code.  It refuses different AXti.me versions with a clear message ("Update the spare to 3.2.1 first").

**Sync.** The standby pulls; the primary never needs the standby's address to be stable.
- `GET /api/v1/replica/snapshot` (peer key) streams a fresh snapshot.
- `GET /api/v1/replica/changes?after=N` streams log entries after N, then keeps the response open and sends new ones as they commit (newline-delimited, encrypted per entry), with a heartbeat every 2 s. When it drops (Wi-Fi blip, reboot), the standby asks again from its last `seq`. Plain HTTP and `fetch`, no new dependency.
- The standby acknowledges its `seq` on each heartbeat, so the primary shows "Standby: in sync" or "Standby: 3 changes behind" or "Standby: not connected since 10:41" on the event home and the Time Keeper's status line.

**How far behind.** Replication to the standby is asynchronous: a finish commits on the primary and reaches the standby a fraction of a second later on a LAN. A crash in that fraction loses that change on the standby; the stick on the primary most likely has it, and the takeover's timer-gap notice lists the cars to check against the timer console. So the promise is: **each copy holds everything that reached it**: on a stick that is normally all but the last few milliseconds, on a standby all but the last fraction of a second, and the timer-gap notice covers the rest.

**A standby is read-only.** Its server answers every write route with `503 { code: 'standby' }`, runs no hardware manager, sync sender, live-link poller, daily backup or MSR job, and serves one screen: "Standby for *Pi-Timing* (192.168.8.20). In sync, 0.2 s behind. Last change 10:42:13: run 214 finished." with **Take over**. Public results pages work on it (read-only), which is handy as a second results server. It needs no session row to show this, so it writes nothing.

Refusing write routes isn't enough on its own: today `loadSession` (`app.js`) touches a session on any request and deletes an expired one (`auth/sessions.js`), which on a standby would change rows the next changeset expects. So on a standby, sessions are only read (no touch, no clean-up; an expired one is just treated as absent), and the database wrapper refuses any write except the replica apply itself, so a missed case fails loudly in tests instead of quietly diverging.

**Take over** (manual only, never automatic, so two computers never both think they are in charge):
- Enabled only when the standby is **In sync** with the last entry it received, and the primary has been silent for 10 s (or the operator says it's off).
- One screen with a checklist and one button: "1. Tell the starter to hold cars. 2. Make sure the old computer is off or unplugged. 3. Move the timer cable to this computer." Then **Take over**, signed in with `timing.manage` (Time Keeper, event admin, club admin) and their password typed again.
- It raises the term, re-arms the triggers, switches to Primary, starts the hardware manager with this computer's own timer settings (asks for the port the first time), starts the sync sender, advertises the shared mDNS name, and opens the Time Keeper with a notice about the timer gap (below).

**Hand over** (planned, from the primary): stops accepting writes, waits until the standby confirms the last `seq`, and tells the standby to take over; the old primary becomes the standby. No gap in data at all.

**Rejoin, never fight.** Each computer knows its peer. A computer that starts as Primary asks its peer for its term before it accepts writes; if the peer's term is higher, it becomes a standby instead. A primary that hears from a peer with a higher term at any time stops writing at once. On becoming a standby again, if it holds changes the new primary never got (made after the last `seq` the standby had, which can happen if both were running during a network split), it first saves a backup (`before-rejoin`) and says so: "This computer had 2 changes the new main computer never received (runs at 10:42 and 10:43). They are kept in backup X." Then it takes a fresh snapshot. If the peer can't be reached at start, it runs as Primary with a warning ("Standby not connected"), which is also the normal case when the spare is switched off.

### Tablets and phones follow the new primary
Phones and tablets loaded the app from the old primary's address; after a takeover they must reach the new one, ideally without signing in again.
- **The name moves.** Only the primary answers the shared mDNS name (`axtime.local`, from P8.4); a standby advertises `axtime-standby.local`. Devices that opened `http://axtime.local:5181` reconnect to the same name, so the browser keeps its cookie and service worker, and nothing changes for them.
- **Devices on a numbered address** (QR codes, typed IPs): the app learns both computers' addresses from `GET /api/v1/lan` (now with `peers`). When its socket drops and stays down, it checks the peer; only when the peer says it is Primary (a higher term), it moves there: `http://<new>/<same page>?handoff=<token>`. The handoff token is a short-lived token the old primary issued for the device's session (sessions replicate, so the new primary knows it), which sets the session cookie on the new address. Public pages (results, announcer, TV) just move. A device never moves only because the primary is unreachable: the peer has to confirm it took over.
- **Printed QR codes** point at one address. The docs suggest a DHCP reservation for both computers and printing the mDNS name; moving the address itself is not planned for now (open question 4).

### The timer during a switch
- **The cable moves by hand** (serial is one cable to one computer). While it's off, nothing is timed; the starter holds cars (normal autocross practice for a timing fault).
- **Cars already on course.** In normal mode the timer sends finished times, and the queue is in the database, so a finish that arrives after the switch still goes to the right car. In chrono mode the on-course start stamps live in the timer state machine in memory; they're also in `timer_events` (replicated). Split times are not stored yet: `hardware/manager.js` only logs a split, and splits reach the database with the finish. So P12.10 also writes each split to `timer_events` (`kind = 'split'`, already allowed) as it arrives. On takeover, the new primary offers to rebuild the on-course list, starts and the splits each car has passed, from what was recorded since the last clear, so a car that started before the switch can still finish with its splits.
- **Cars that finished during the gap** have their time on the timer console. The Time Keeper notice lists the cars that were on course or queued first at the moment of the switch, with **Enter time** (the Phase 4B manual entry) or **Give a rerun** for each. A rerun is the expected outcome for a car caught in a failure, and it doesn't use up the driver's run.
- Same for a USB restore: the restored computer starts with the notice.

### Pi hardening (docs, plus small checks)
Most SD card failures come from power, not wear. The Pi guide gains a "Make the timing Pi hard to kill" section:
- A proper 5 V supply (27 W for a Pi 5, 15 W for a Pi 4) or a power bank with pass-through; a small UPS HAT for clubs that want it. `axtime doctor` and a red operator bar report under-voltage (`vcgencmd get_throttled` or `/sys/devices/platform/soc/soc:firmware/get_throttled`).
- Boot from a USB SSD instead of the SD card where possible; otherwise a high-endurance SD card.
- Logs to RAM (`Storage=volatile` for journald), no swap file, `fsck.repair=yes`.
- The existing read-only overlay option, with data on the SSD.
- A spare SD card or Pi already installed, **paired as standby**, and the timing box's USB stick.
- An admin **Shut down this computer** button is a follow-up (it needs a sudoers or polkit rule), not part of this phase.

---

## Chunks

### P12.1 — Change log
`db.transaction` records a changeset into `replica_log` (migration `013_replica_log.sql`) in the same transaction; autocommit `run()` wrapped; `data_rev_seq` rebuilt with a primary key; hash chain; pruning; per-computer hardware settings key (with a migration of the existing value to this install's key).
**Tests:** every table of ours has a primary key (SQLite's own `sqlite_*` tables excepted); `sqlite_sequence` values travel with each entry, and a copy promoted after `nextChangeId()` hands out a higher id; a write outside a transaction is logged; a rollback logs nothing; nested savepoints log once; **no write escapes:** run the demo club, a golden event and an 8-hour replay (P5.8) through the API, apply the log to the starting snapshot, and compare every table row by row with the live database; a log that passes its age or size limit is pruned even while a copy is away, and that copy snapshots when it returns; `VACUUM INTO` backups still work; the timing bench on a Pi shows the cost.

*As built:* migration `013_replica_log.sql`; `db/sqlite.js` gains `setChangeRecorder` (a session per outer transaction, the changeset handed over before COMMIT; `INSERT`/`UPDATE`/`DELETE`/`REPLACE` statements run at depth 0 go through a one-statement transaction while recording is on); `db/changeLog.js` (`startChangeLog`, started by `migrate()` once the table exists and stopped while migrations run; `changeLogOf(db)`, `prune`, `onAppend`); `db/repos/replicaLog.js`; `machineSettingsRepo` for the timer settings. Found while building:
- A transaction whose changeset is empty can still move a counter (`syncRepo.nextChangeId` changes only `sqlite_sequence`), so an entry is also written when the counters changed.
- **Copies must apply with foreign keys off as well as triggers dropped:** a cascade on the copy removes child rows before the changeset's own removals of them arrive, which then find nothing (seen when removing the demo club). P12.2 does both; `server/test/helpers/replica.js` shows how.
- Pruning removes rows with recording paused, so it isn't itself logged.
- Cost: the timing bench (Xeon, 300 drivers, 3,000 runs) went from a median of 2.4 ms to 3.0 ms per finish (p95 3.5 to 3.8 ms). A Pi measurement is still to do.

### P12.2 — Copies: snapshot, catch up, follow
`server/src/replica/`: snapshot with disarmed triggers and `replica_meta`, apply with continuity checks, re-arm. Restore (Phase 8) and `doctor` understand disarmed triggers.
**Tests:** a copy followed through the same workloads equals the primary; a gap or broken hash is refused and leads to a snapshot; re-armed triggers behave (a new run after re-arm bumps `data_rev` and fills `sync_outbox`); a schema change forces a snapshot.

*As built:* `db/replicaCopy.js` (`makeCopy`, `openCopy` → `apply`, `readCopyMeta`, `promoteCopy`, `CopyNeedsSnapshot` with a reason: `schema`, `gap`, `diverged`, `conflict`, `missing`) and `db/repos/replicaCopy.js` for the copy's own tables. `openDatabase(file, { copy: true })` opens a copy in rollback-journal mode with foreign keys off. The snapshot is `VACUUM INTO` from any connection, a read-only one included, so P12.3's worker can make it off the main thread; the copy keeps none of the original's log, only where it ends. A batch is applied in one transaction (all or none) and entries the copy already has are skipped. A copy is checked read-only before it is opened as one, because opening the live database that way would take it out of WAL. Restore and `doctor` learning about copies moves to P12.5, where a copy first reaches them.

### P12.3 — USB live backup (server)
Drive listing per OS, the `AXtime Backup` folder, the worker thread writer, status and warnings on the `admin` stream, safe removal, catch-up after re-insert, uploads, `doctor` line, the Linux udev mount rule in `install-service`. API under `/api/v1/usb-backup` (`backups.manage` to choose or stop a drive; the warning reaches every operator).
**Tests:** a fake drive folder; removal mid-write (folder vanishes, `EIO`, `ENOSPC`, a worker that hangs) raises the warning within 3 s and never delays a finish; re-insert catches up; a finish is broadcast as fast with a stuck stick as with none; a stick from another install is not overwritten without asking.

*As built:* `usb/drives.js` (listing, `AXTIME_USB_ROOTS` for tests and the smoke test), `usb/writer.js` (the writer), `usb/writerProcess.js` (starts it), `services/usbBackup.js` (status, warnings, choose, remove safely, turn off, restart of a writer that stops answering), `api/usbBackup.js`, a `doctor` line, and the udev rule in `axtime install-service` (`/etc/udev/rules.d/99-axtime-usb.rules`, removed by uninstall). The chosen drive is a per-computer setting (`usbBackup` in `MACHINE_SETTING_KEYS`), and the change log keeps what the stick hasn't copied yet (`keepFromSeq`) when it is pruned. Differences from the plan:
- **A helper process, not a worker thread.** The single executable's virtual file system isn't mounted in worker threads (Node 26.14: `Cannot find module '/dev/null/vfs/…/writerWorker.js'`), so the writer runs as the same program with a hidden `usb-writer` command, talking over IPC. A process is also the safer place for a write stuck on a dead stick: the server can kill it and start another. It costs a second Node process: about 75 MB resident on Linux x64 (part of it the executable's pages, shared with the server), only while a stick is in use. `scripts/smoke-sea.js` now chooses a pretend stick and waits for the copy, so every platform's executable proves the helper starts.
- **Nothing on the server's thread touches the drive synchronously** (Copilot on #141): the drive is looked for with async `fs` calls, a look that gets no answer within 5 s counts as a stuck drive, and the drive list is async too. Linux and macOS only list folders that are mount points (on another device than their parent), so an empty `/mnt/usb` is never taken for a stick. The writer applies the log 200 entries per step and says when it is busy, so a long catch-up isn't taken for a hung drive (the red bar still comes on after 10 s behind). **Stop and remove safely** only says "removed safely" when the writer confirms that everything reached the drive. Course maps in subfolders of `uploads/` are mirrored too. A copy ahead of the database (an older backup restored on this computer) is made again.
- **Warnings by polling, not the `admin` stream.** There is no `admin` socket stream yet, so screens read `GET /usb-backup` (P12.4 polls it every few seconds; it is a cheap in-memory answer). A stream can replace it later without changing the API.
- **Tested here:** a fake drive folder that follows every write, pulled and plugged back in (catch-up), safe removal, a copy from another install kept until **replace**, a writer that stops answering (reported and replaced), falling behind, turned off. Not yet: `EIO` and `ENOSPC` from a real stick, the stick's lag and the udev rule on a real Pi (Pi checks, with P12.11's drill). The idle memory of the executable is about 133 MB on Linux x64 with or without this chunk (above ADR 001's 120 MB; main measures the same, so it predates Phase 12).

### P12.4 — USB live backup (screens)
Settings card (choose drive, status, safe removal), the red operator bar, the event home Backups line, docs page section.
**Tests:** Playwright with a fake drive: choose it, see "up to date", remove it, see the bar on the Time Keeper.

*As built:* `UsbBackupCard` on the **Backups** page (where the owner-only `backups.manage` already lives, rather than club Settings: the drive belongs to the computer, not a club), `UsbBackupBar` in the operator and admin layouts, `UsbBackupLine` on the event home, all fed by one store (`stores/usbBackup.js`) that polls `GET /usb-backup` every 5 s while one is on screen and signed in. The status gained `bytes` (the copy's size). The bar can't be dismissed for the event: **Turn off** is the way to silence it, so nobody hides a real warning by accident. The Playwright spec (`usb-backup.spec.js`) runs in its own project after the others, since the bar shows on every screen while it runs; it pulls the drive by renaming its folder.

### P12.5 — Restore from USB
Setup wizard detection and one-press restore; Backups page **Restore from USB backup**; the "newer data on this stick" banner; `axtime restore <folder>`; the stick carries on as this computer's backup; the timer-gap notice.
**Tests:** restore on a fresh data folder ends on the Time Keeper with every run; a newer-schema stick is refused, an older one migrated; an older-than-local stick warns; a stick pulled mid-write (database plus hot journal) restores to the last whole transaction, from the folder and from a `.db` path; e2e for the wizard path.

*As built:* `backups.restoreUsb(location)` in `services/backup.js`, which shares the checks, the before-restore backup, the swap and the rollback with the file restore (`restoreFrom`). The copy and its rollback journal are copied off the drive first, then rolled back (`recoverHotJournal`) and promoted (`promoteCopy`), so the drive is only read. `usb/drives.js` finds the backup from the drive, its folder or the `.db` (`findUsbBackup`), and every listed drive says whose backup it holds and when it was last written (`backup`). API: `POST /usb-backup/restore {drive}` (`backups.manage`, a listed drive with a backup, not the one in use) and, while there are no users, `GET /setup/usb-backups` and `POST /setup/usb-restore`; both then choose the drive again with **replace**, so it carries on with a fresh copy. The USB writer pauses during any restore and starts again on what is there after. The setup restore checks again, once other requests are done and just before the swap, that nobody finished setup meanwhile. Differences from the plan:
- **The wizard ends on sign in, not the Time Keeper.** The restored data has its own accounts, so whoever restored it signs in as one of them first.
- **No "newer stick" banner or "older stick" warning yet.** Each drive shows which computer wrote its backup and when. A trustworthy older/newer verdict needs more than file times and the local log's last entry (Copilot on #143): a stick pulled mid-write has file times newer than its committed data, and sign-ins change the local data without changing any results. Reading the copy's committed position means opening the database on the drive, which must not happen on the server's thread. Revisit with P12.10, which compares positions anyway. The restore keeps a before-restore backup, so going back is undoable.
- **The timer-gap notice moves to P12.10**, which builds it for both tiers.
- **Tested here:** restore from the folder, the drive and the `.db`; a stick pulled mid-write (hot journal) rolled back with the stick unchanged; not a backup, a live database and a newer schema refused; the API (owner only, listed drive, in-use drive refused, the setup routes only once); the CLI; e2e restore on the Backups page. An older-schema stick isn't tested: every stick is made by a version with the change log (migration 013), the newest migration, so there is no older one yet; the shared restore path already migrates older backups.

### P12.6 — Pairing and roles
`node.json`, roles, pairing code, peer key, version check, `secret.key` hand-over, unpairing. Wizard **Join as a standby**; Settings **Standby computer**.
**Tests:** wrong or expired code, mismatched check number, a commitment that doesn't match the key sent, a replayed or unsigned request, mismatched version, unpair on either side, a third computer can't pair to a paired primary without unpairing first.

### P12.7 — Replication stream and the read-only standby
Snapshot and changes endpoints (encrypted, peer key), follower with reconnect, acknowledgements and lag, standby mode (writes 503, background jobs off), standby screen, primary's status line.
**Tests:** two servers in one test on random ports: register, time and score an event on the primary, the standby matches row by row; cut the stream at random points (chunk boundaries, mid-entry) and the standby recovers with no duplicate or missing entry; a wrong key is refused; a standby write route answers 503; every GET route on the standby, signed in with an active and with an expired replicated cookie, leaves its database byte for byte unchanged.

### P12.8 — Take over, hand over, rejoin
Term, fencing, the takeover checklist screen and permission, planned hand-over, rejoin with the `before-rejoin` backup, per-computer timer settings on takeover, sync sender on the new primary.
**Tests:** takeover disabled until in sync; old primary started after a takeover becomes standby; split (both running, stream cut, both write) ends with the old primary's extra changes in a backup and both computers equal; hand-over loses nothing under a stream of finishes; live sync carries on from the new primary against `fakeLive` with no lost change.

### P12.9 — Tablets follow
mDNS name only on the primary, `peers` in `/api/v1/lan`, the web app's failover check and move, handoff tokens, PIN cards and QR with both addresses if decided.
**Tests:** e2e with two servers: a Time Keeper page and a public results page on the primary's numbered address move to the new primary after a takeover and stay signed in; they don't move while the peer is still a standby.

### P12.10 — Timer gap
Rebuild the chrono on-course list from replicated `timer_events` on takeover or USB restore; the Time Keeper notice with **Enter time** per car.
**Tests:** a replay stopped mid-run, taken over, finishes the car that started before the switch; one stopped between a split and the finish keeps the split; the notice lists the right cars.

### P12.11 — Docs and a drill
`docs/event-day-backup.md` (which tier to use, setting each up, the three restore paths, which stick to buy), a one-page printable "If the timing computer dies" card for the timing box, the Pi hardening section, `troubleshooting.md` entries. A drill at a test day: pull power on the primary mid-heat, take over, then restore from the stick on a third computer; note the times.

Order: P12.1 → P12.2 → (P12.3 → P12.4 → P12.5) and (P12.6 → P12.7 → P12.8 → P12.9) → P12.10 → P12.11. The USB tier is shorter and useful alone, so it can ship first.

---

## Done when
- [ ] Applying the change log reproduces the database exactly for the demo club, the golden events and an 8-hour replay.
- [ ] Pulling a Pi's power mid-event and restoring its USB stick on another computer loses at most the last few milliseconds of changes, and the timer-gap notice lists every car they could affect.
- [ ] A stuck or failing stick never delays a finish on screen (timing bench with a stick that hangs).
- [ ] A standby that was in sync loses at most the changes of the last second before the cut, and the timer-gap notice lists every car they could affect.
- [ ] A standby takes over in under a minute after a crash, tablets follow, and the old primary rejoins as standby.
- [ ] Neither tier measurably slows a finish on a Pi 4 (timing bench).
- [ ] The drill above has been run at a test day.

## Open questions
1. ~~Should timing writes wait for a copy?~~ *Answered: no (Chris, 2026-12-10). Nothing in the primary's flow waits for the stick or the standby; both copies are shipped in the background.*
2. ~~Who may press Take over?~~ *Answered (Chris, 2026-12-10): anyone with `timing.manage` (Time Keeper, event admin, club admin), with their password typed again, since the install owner is often not at the event.*
3. ~~Restore from a stick on an install that already has data~~ *Answered (Chris, 2026-12-10): typed RESTORE, as in Phase 8. A fresh install needs no typing.*
4. ~~Moving the address itself~~ *Answered (Chris, 2026-12-10): not now.* The mDNS name and the app's own move cover it. On a Pi, the new primary could also take the old one's numbered address (an extra IP on its network card), but that needs root and network know-how; possible later as an opt-in.
5. ~~Build order~~ *Answered: USB first (Chris, 2026-12-10: the stick is the baseline for every club, the standby is for bigger clubs).*
