# Phase 12 — Event-day standby and USB live backup

**Goal:** if the timing laptop crashes or a Pi's SD card corrupts in the middle of an event, the club switches to another laptop or Pi and keeps running, with no lost runs and no technical knowledge needed. Two tiers, built on one change log:

1. **USB live backup.** Every change is written, as it happens, to a copy of the database on a USB stick (or small USB SSD) plugged into the timing computer. If the computer dies, the stick goes into any other computer with AXti.me installed and it picks up where the dead one stopped.
2. **Warm standby.** A second laptop or Pi on the same network keeps a live copy of the database over the LAN. If the main computer dies, someone presses **Take over** on the spare and tablets follow it.

**Restores must be easy in both cases** (Chris, 2026-12-10). Each restore path is one screen with one main button, shows how fresh the copy is before you press it, and ends on the screen the operator needs next (the Time Keeper for today's event).

**Outcome you can demo:** time an event from the demo timer on a Pi with a USB stick in it and a laptop as standby. Pull the Pi's power mid-run. On the laptop, press **Take over**: the Time Keeper and phones carry on within a minute, and every finish that was on screen before the cut is still there. Then, separately: pull the power again, put the stick into a third, freshly installed computer, and choose **Restore from this USB backup** in the setup wizard: the event continues from the stick.

**Depends on:** Phase 8 (backup and restore, services, mDNS, `axtime doctor`). Touches Phase 5 (hardware settings, on-course list) and Phase 10 (sync epoch and sender on takeover). Not needed for 3.0.0; it can ship in a 3.x release. **rm reference:** none. rm had no standby or live copy; its backup was a manual zip (`lib/backupRestore.js`).

**Not in this phase:** an online backup strategy beyond what Phase 10 already does (cloud backups on live.axti.me, results sync). Chris wants a fuller online plan later. The change log built here is the natural feed for it (ship the same changes to the cloud as to a standby), so nothing here should block that.

---

## Design

### The scenarios, and what the club does in each
| What happened | What they have | What they do | Data lost |
|---|---|---|---|
| Laptop or Pi dies (crash, power, SD card) | A standby running and **In sync** | Press **Take over** on the standby, move the timer cable | Nothing that reached the standby (normally everything; see "How far behind") |
| Laptop or Pi dies | A USB stick in it, no standby | Plug the stick into any computer with AXti.me, choose **Restore from this USB backup** | Nothing that was on screen (the stick is written on every commit) |
| Main computer is failing but still running (SD errors, battery, overheating) | A spare computer | Start AXti.me on the spare, **Join as standby** with the pairing code, wait for **In sync**, then **Hand over** on the main computer | Nothing: a planned hand-over stops writes, waits for the standby to confirm, then switches |
| Both died | Last night's backup, or a cloud backup | Restore from file or from the cloud (Phase 8, P10.6) | Everything since that backup |

The tiers stack: a primary can write to its own stick **and** stream to a standby, and the standby can have its own stick.

### One change log
Both tiers need the same thing: an ordered, numbered list of every change to the database, so a copy can be brought up to date by "give me every change after #N".

**Mechanism: SQLite's session extension, through `node:sqlite`** (`database.createSession()`, `session.changeset()`, `database.applyChangeset()`; in Node since 22.12, so in our Node 24+ floor). A session records every row that changes in a transaction, including rows changed by triggers and foreign key cascades, as a compact binary changeset. It is a built-in, needs no dependency, and catches every writer without each repo having to remember (the same reason Phase 10 used triggers for the outbox).

- `db.transaction(fn)` (`server/src/db/sqlite.js`) attaches a session at `BEGIN IMMEDIATE`, runs `fn`, takes the changeset, closes the session, and, when the changeset isn't empty, inserts it into `replica_log` **in the same transaction** before `COMMIT`. So a change and its log entry commit or roll back together, and a crash can never leave a change the log doesn't have.
- A write outside `db.transaction` (a single `stmt.run()` in autocommit) would escape the log. The wrapper therefore runs any `run()` at depth 0 inside a one-statement transaction of its own. A test (below) proves no write escapes.
- `replica_log (seq INTEGER PRIMARY KEY, term INTEGER, at INTEGER, hash BLOB, changeset BLOB)`. `seq` is the change number. `hash` chains each entry to the one before (SHA-256 of the previous hash and this changeset), so a copy can tell "I'm behind" (easy: ask for more) from "I went a different way" (after a split; see Rejoin).
- **Schema changes are not changesets.** Sessions don't record DDL. A copy must be on the same schema version as the primary: a migration on the primary starts a new log line (copies take a fresh snapshot), and pairing refuses two different versions.
- **Every table needs a primary key**, because sessions silently skip tables without one. Today only `data_rev_seq` (migration 007) has none; a new migration rebuilds it with one. A test fails if any table lacks a primary key, so a future migration can't quietly break copies.
- **Triggers on the copy.** Applying a changeset fires the copy's triggers (checked on Node 22: an `AFTER INSERT` trigger ran again on the copy and the apply hit a conflict), but the changeset already holds what those triggers did on the primary. So a copy (standby database or USB database) keeps its triggers **disarmed**: their SQL is stored in a `replica_triggers` table and the triggers dropped. Promoting a copy (takeover, or a restore from the stick) re-arms them in one transaction. Phase 8's restore and `axtime doctor` learn about disarmed triggers.
- **What stays local to one computer.** The config file, `install.id`, `secret.key` and the data folder's `backups/`, `logs/` and `captures/` are files, not rows, and don't travel (pairing hands `secret.key` over once, below). In the database, the hardware settings (`settings` key for the timer port) become per computer, keyed by install id, because `COM3` on a laptop is `/dev/ttyUSB0` on a Pi. Everything else replicates, sessions included, which is what lets a tablet stay signed in after a takeover.
- **Uploads** (club logos, course maps) are files: the log notes a new or removed upload by name, and copies fetch or delete the file. They are small and rare.
- **Size and pruning.** Each finish rescores the event, so a finish's changeset is mostly participant rank columns: a few kB to tens of kB. A long event day is tens of MB of log. Entries are kept until every known copy has them **and** they are older than 24 hours; a copy further behind than the log reaches takes a fresh snapshot instead.
- **Cost.** The timing bench (`scripts/bench-timing.js`) must show no meaningful change to a finish on a Pi 4 (budget: under 2 ms added per write at p95).

### Copies: snapshot, catch up, follow
One module (`server/src/replica/`) brings any copy, a standby's database or a stick's, up to date:
1. **Snapshot** when the copy is new, from another install, on another schema version, or further behind than the log reaches: `node:sqlite`'s online `backup()` into a temporary file (racing doesn't stop), triggers disarmed, `replica_meta` written (source install, term, last seq, last hash, schema version, time, club names, today's event), then renamed into place.
2. **Catch up:** apply every log entry after the copy's `seq`, checking each one follows (`seq + 1`, hash chains).
3. **Follow:** apply new entries as they commit.

A copy is **In sync** when its `seq` equals the primary's latest. Applying a changeset should never conflict on a copy that nothing else writes to; a conflict means the copy is damaged, so it stops and takes a fresh snapshot rather than guess.

### Tier 1: USB live backup
- **Choosing a stick.** Settings → **USB live backup** lists removable drives that are mounted (Linux `/media/*/*`, `/run/media/*/*`, `/mnt/*`; macOS `/Volumes/*`; Windows drive letters other than the system drive). **Use this drive** makes an `AXtime Backup` folder on it with `axtime-live.db`, `uploads/`, `manifest.json` and a `README.txt` ("This is a live copy of AXti.me data for <club>. To restore, plug it into a computer with AXti.me and follow the screen."). Next time, a stick with that folder is picked up by itself. Off until a drive is chosen.
- **Writing.** A **worker thread** with its own `node:sqlite` connection does the snapshot and applies each log entry with `synchronous = FULL` and the rollback journal (not WAL, so the stick holds one file plus a short-lived journal). A worker, because a slow or failing stick can block a write for hundreds of milliseconds and must never stall timing. When writes come faster than the stick takes them, the worker applies the waiting entries in one transaction.
- **Loud warnings.** If the stick disappears, fills up, errors, or falls more than 10 seconds behind, a red bar appears on every operator screen (Time Keeper, Car Queuer, registration, event home) through the `admin` stream: "USB backup stopped at 10:42: the drive was removed. Plug it back in, or choose another drive." It stays until fixed or dismissed for the event by an admin. The event home's **Backups** card shows "USB backup: up to date (SanDisk, 14 MB)". `axtime doctor` reports it. When the stick comes back, it catches up by itself (or snapshots, if the log no longer reaches).
- **Safe removal.** **Stop and remove safely** finishes the waiting writes, closes the file and says when to pull it. A stick pulled without it is still fine to restore from (the journal rolls back a half-written transaction), but it may be a few changes behind.
- **Pi without a desktop.** Raspberry Pi OS Lite doesn't mount USB drives by itself, and the desktop mounts them for the logged-in user, not the `axtime` service user. `axtime install-service` on Linux adds a udev rule that mounts a drive labelled `AXTIME` at `/media/axtime-backup` owned by `axtime`. Checked on a real Pi in the chunk.
- **Which stick.** Guidance in the docs: a name-brand USB 3 stick from a known shop, or better a small USB SSD (cheap sticks fake their size and wear out); formatted **exFAT** and labelled `AXTIME`, so any Windows or Mac laptop can read it at restore time; one stick per timing computer, kept in it all season; replace yearly.

### Restoring from a USB stick
- **On a fresh install:** the setup wizard's first screen looks for an `AXtime Backup` folder on mounted drives. If it finds one: "Found an AXti.me USB backup: Example Club, today's event *Round 5*, 214 runs, last change at 10:42:13. **Restore from this USB backup** / Start fresh instead". One press: it copies the database off the stick (never runs from the stick), re-arms the triggers, runs migrations if this install is newer (refuses an older one, as Phase 8 does), copies uploads, and opens the Time Keeper for today's event. The stick then carries on as this computer's USB backup with no new setup.
- **On an install that already has data:** the Backups page gets **Restore from USB backup**, and plugging in a stick whose data is newer than this computer's (same club, later `seq` on the same log line) shows a banner offering it. It goes through Phase 8's restore, so a `before-restore` backup is kept and the confirmation is the same (typed RESTORE), except that the wizard on a fresh install needs no typing because there's nothing to lose.
- **From the command line:** `axtime restore /media/axtime-backup/AXtime\ Backup` (the folder or the `.db` both work), for support calls.
- **What the screen checks before you press:** which clubs and event it holds, when it was last written, and whether it's older than this computer's data (then it warns, not refuses).
- Live sync (Phase 10) treats it as any restore: new sync epoch, published events go whole.

### Tier 2: warm standby
**Roles.** Each computer has a role, kept in the data folder (`node.json`, not the database): **Single** (default, today's behaviour), **Primary** or **Standby**, plus the peer's address and keys and the current **term** (a counter that goes up at each takeover).

**Pairing.** On the main computer: Settings → **Standby computer** → **Add a standby** shows a 6-digit code (10 minutes). On the spare, with AXti.me installed: the setup wizard's first screen has **Join as a standby for another computer** (also in Settings on an install that is still Single and empty, or after confirming its data will be replaced). Enter the main computer's address (found by mDNS or typed) and the code. The two exchange a long random **peer key** used for every request between them and to encrypt the replication stream (AES-256-GCM, `node:crypto`), because the stream carries members' contact details and password hashes over the event Wi-Fi. Pairing also hands over `secret.key`, so the MotorsportReg password still opens after a takeover. It refuses different AXti.me versions with a clear message ("Update the spare to 3.2.1 first").

**Sync.** The standby pulls; the primary never needs the standby's address to be stable.
- `GET /api/v1/replica/snapshot` (peer key) streams a fresh snapshot.
- `GET /api/v1/replica/changes?after=N` streams log entries after N, then keeps the response open and sends new ones as they commit (newline-delimited, encrypted per entry), with a heartbeat every 2 s. When it drops (Wi-Fi blip, reboot), the standby asks again from its last `seq`. Plain HTTP and `fetch`, no new dependency.
- The standby acknowledges its `seq` on each heartbeat, so the primary shows "Standby: in sync" or "Standby: 3 changes behind" or "Standby: not connected since 10:41" on the event home and the Time Keeper's status line.

**How far behind.** Replication is asynchronous: a finish commits on the primary and reaches the standby a fraction of a second later on a LAN. A crash in that fraction loses that change on the standby (a USB stick on the primary still has it). Open decision 1 asks whether timing writes should wait for the standby.

**A standby is read-only.** Its server answers every write route with `503 { code: 'standby' }`, runs no hardware manager, sync sender, live-link poller, daily backup or MSR job, and serves one screen: "Standby for *Pi-Timing* (192.168.8.20). In sync, 0.2 s behind. Last change 10:42:13: run 214 finished." with **Take over**. Public results pages work on it (read-only), which is handy as a second results server. It needs no session row to show this, so it writes nothing.

**Take over** (manual only, never automatic, so two computers never both think they are in charge):
- Enabled only when the standby is **In sync** with the last entry it received, and the primary has been silent for 10 s (or the operator says it's off).
- One screen with a checklist and one button: "1. Tell the starter to hold cars. 2. Make sure the old computer is off or unplugged. 3. Move the timer cable to this computer." Then **Take over**, with an admin's password (or a role allowed by open decision 2).
- It raises the term, re-arms the triggers, switches to Primary, starts the hardware manager with this computer's own timer settings (asks for the port the first time), starts the sync sender, advertises the shared mDNS name, and opens the Time Keeper with a notice about the timer gap (below).

**Hand over** (planned, from the primary): stops accepting writes, waits until the standby confirms the last `seq`, and tells the standby to take over; the old primary becomes the standby. No gap in data at all.

**Rejoin, never fight.** Each computer knows its peer. A computer that starts as Primary asks its peer for its term before it accepts writes; if the peer's term is higher, it becomes a standby instead. A primary that hears from a peer with a higher term at any time stops writing at once. On becoming a standby again, if it holds changes the new primary never got (made after the last `seq` the standby had, which can happen if both were running during a network split), it first saves a backup (`before-rejoin`) and says so: "This computer had 2 changes the new main computer never received (runs at 10:42 and 10:43). They are kept in backup X." Then it takes a fresh snapshot. If the peer can't be reached at start, it runs as Primary with a warning ("Standby not connected"), which is also the normal case when the spare is switched off.

### Tablets and phones follow the new primary
Phones and tablets loaded the app from the old primary's address; after a takeover they must reach the new one, ideally without signing in again.
- **The name moves.** Only the primary answers the shared mDNS name (`axtime.local`, from P8.4); a standby advertises `axtime-standby.local`. Devices that opened `http://axtime.local:5181` reconnect to the same name, so the browser keeps its cookie and service worker, and nothing changes for them.
- **Devices on a numbered address** (QR codes, typed IPs): the app learns both computers' addresses from `GET /api/v1/lan` (now with `peers`). When its socket drops and stays down, it checks the peer; only when the peer says it is Primary (a higher term), it moves there: `http://<new>/<same page>?handoff=<token>`. The handoff token is a short-lived token the old primary issued for the device's session (sessions replicate, so the new primary knows it), which sets the session cookie on the new address. Public pages (results, announcer, TV) just move. A device never moves only because the primary is unreachable: the peer has to confirm it took over.
- **Printed QR codes** point at one address. The docs suggest a DHCP reservation for both computers and printing the mDNS name; open decision 4 covers moving the address itself.

### The timer during a switch
- **The cable moves by hand** (serial is one cable to one computer). While it's off, nothing is timed; the starter holds cars (normal autocross practice for a timing fault).
- **Cars already on course.** In normal mode the timer sends finished times, and the queue is in the database, so a finish that arrives after the switch still goes to the right car. In chrono mode the on-course start stamps live in the timer state machine in memory; they're also in `timer_events` (replicated). On takeover, the new primary offers to rebuild the on-course list from the starts recorded since the last clear, so a car that started before the switch can still finish.
- **Cars that finished during the gap** have their time on the timer console. The Time Keeper notice lists the cars that were on course or queued first at the moment of the switch, with **Enter time** for each (the Phase 4B manual entry).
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
**Tests:** every table has a primary key; a write outside a transaction is logged; a rollback logs nothing; nested savepoints log once; **no write escapes:** run the demo club, a golden event and an 8-hour replay (P5.8) through the API, apply the log to the starting snapshot, and compare every table row by row with the live database; the timing bench on a Pi shows the cost.

### P12.2 — Copies: snapshot, catch up, follow
`server/src/replica/`: snapshot with disarmed triggers and `replica_meta`, apply with continuity checks, re-arm. Restore (Phase 8) and `doctor` understand disarmed triggers.
**Tests:** a copy followed through the same workloads equals the primary; a gap or broken hash is refused and leads to a snapshot; re-armed triggers behave (a new run after re-arm bumps `data_rev` and fills `sync_outbox`); a schema change forces a snapshot.

### P12.3 — USB live backup (server)
Drive listing per OS, the `AXtime Backup` folder, the worker thread writer, status and warnings on the `admin` stream, safe removal, catch-up after re-insert, uploads, `doctor` line, the Linux udev mount rule in `install-service`. API under `/api/v1/usb-backup` (`backups.manage` to choose or stop a drive; the warning reaches every operator).
**Tests:** a fake drive folder; removal mid-write (folder vanishes, `EIO`, `ENOSPC`, a worker that hangs) raises the warning within 3 s and never delays a finish; re-insert catches up; a stick from another install is not overwritten without asking.

### P12.4 — USB live backup (screens)
Settings card (choose drive, status, safe removal), the red operator bar, the event home Backups line, docs page section.
**Tests:** Playwright with a fake drive: choose it, see "up to date", remove it, see the bar on the Time Keeper.

### P12.5 — Restore from USB
Setup wizard detection and one-press restore; Backups page **Restore from USB backup**; the "newer data on this stick" banner; `axtime restore <folder>`; the stick carries on as this computer's backup; the timer-gap notice.
**Tests:** restore on a fresh data folder ends on the Time Keeper with every run; a newer-schema stick is refused, an older one migrated; an older-than-local stick warns; a stick pulled mid-write still restores; e2e for the wizard path.

### P12.6 — Pairing and roles
`node.json`, roles, pairing code, peer key, version check, `secret.key` hand-over, unpairing. Wizard **Join as a standby**; Settings **Standby computer**.
**Tests:** wrong or expired code, mismatched version, unpair on either side, a third computer can't pair to a paired primary without unpairing first.

### P12.7 — Replication stream and the read-only standby
Snapshot and changes endpoints (encrypted, peer key), follower with reconnect, acknowledgements and lag, standby mode (writes 503, background jobs off), standby screen, primary's status line.
**Tests:** two servers in one test on random ports: register, time and score an event on the primary, the standby matches row by row; cut the stream at random points (chunk boundaries, mid-entry) and the standby recovers with no duplicate or missing entry; a wrong key is refused; a standby write route answers 503.

### P12.8 — Take over, hand over, rejoin
Term, fencing, the takeover checklist screen and permission, planned hand-over, rejoin with the `before-rejoin` backup, per-computer timer settings on takeover, sync sender on the new primary.
**Tests:** takeover disabled until in sync; old primary started after a takeover becomes standby; split (both running, stream cut, both write) ends with the old primary's extra changes in a backup and both computers equal; hand-over loses nothing under a stream of finishes; live sync carries on from the new primary against `fakeLive` with no lost change.

### P12.9 — Tablets follow
mDNS name only on the primary, `peers` in `/api/v1/lan`, the web app's failover check and move, handoff tokens, PIN cards and QR with both addresses if decided.
**Tests:** e2e with two servers: a Time Keeper page and a public results page on the primary's numbered address move to the new primary after a takeover and stay signed in; they don't move while the peer is still a standby.

### P12.10 — Timer gap
Rebuild the chrono on-course list from replicated `timer_events` on takeover or USB restore; the Time Keeper notice with **Enter time** per car.
**Tests:** a replay stopped mid-run, taken over, finishes the car that started before the switch; the notice lists the right cars.

### P12.11 — Docs and a drill
`docs/event-day-backup.md` (which tier to use, setting each up, the three restore paths, which stick to buy), a one-page printable "If the timing computer dies" card for the timing box, the Pi hardening section, `troubleshooting.md` entries. A drill at a test day: pull power on the primary mid-heat, take over, then restore from the stick on a third computer; note the times.

Order: P12.1 → P12.2 → (P12.3 → P12.4 → P12.5) and (P12.6 → P12.7 → P12.8 → P12.9) → P12.10 → P12.11. The USB tier is shorter and useful alone, so it can ship first.

---

## Done when
- [ ] Applying the change log reproduces the database exactly for the demo club, the golden events and an 8-hour replay.
- [ ] Pulling a Pi's power mid-event and restoring its USB stick on another computer loses no finish that was on screen.
- [ ] A standby takes over in under a minute after a crash, tablets follow, and the old primary rejoins as standby.
- [ ] Neither tier measurably slows a finish on a Pi 4 (timing bench).
- [ ] The drill above has been run at a test day.

## Open questions
1. **Should timing writes wait for the standby?** Recommendation: no. Replication is asynchronous (well under a second on a LAN), and a stick on the primary covers the gap. Waiting would make every finish depend on the Wi-Fi to the spare.
2. **Who may press Take over?** Recommendation: anyone with `timing.manage` (Time Keeper, event admin, club admin) plus their password, since the install owner is often not at the event. Today `backups.manage` is owner-only.
3. **Restore from a stick on an install that already has data:** typed RESTORE like Phase 8 (recommended), or a simpler confirmation because it's event day?
4. **Moving the address itself.** Recommendation: not now. The mDNS name and the app's own move cover it. On a Pi, the new primary could also take the old one's numbered address (an extra IP on its network card), but that needs root and network know-how; possible later as an opt-in.
5. **Build order:** USB first (recommended: smaller, and the common failure, a dead SD card, needs only it), or both together.
