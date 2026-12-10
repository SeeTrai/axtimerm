# Upgrading to a new release

This guide takes AXti.me RM 3 from one release to the next, on Windows, a Mac, a Raspberry Pi or a Linux PC, whether you start it by hand or installed it to start with the computer (`axtime install-service`). Coming from RM 2.x instead? See [Moving from RM 2.x](#moving-from-rm-2x).

- [Before you start](#before-you-start)
- [The easy way: from Server settings](#the-easy-way-from-server-settings)
- [What happens when the new version starts](#what-happens-when-the-new-version-starts)
- [Raspberry Pi and Linux](#raspberry-pi-and-linux)
- [Windows](#windows)
- [Mac](#mac)
- [Check it](#check-it)
- [Going back to the old version](#going-back-to-the-old-version)
- [Optional: try the new version first](#optional-try-the-new-version-first)
- [Moving from RM 2.x](#moving-from-rm-2x)
- [Troubleshooting](#troubleshooting)

## Before you start
- **Never upgrade on race day**, or the night before. Upgrade early in the week after an event, so there is time to try it, and to go back if something is wrong.
- **Read the release notes** on the [Releases page](https://github.com/AXtime/axtime-rm/releases) for every version between yours and the new one. They say what changed and anything to do before or after.
- **You can skip versions.** Going from 3.0.0 straight to 3.2.0 is fine: the new version brings the database up to date in one go.
- **Upgrade every computer the club uses at events** (the timing laptop, the Pi, a spare), together. A backup or a USB live backup made by a newer version can't be opened by an older one.
- **Copy a backup off the computer first.** Sign in as the install owner, open **Backups**, choose **Make a backup now**, then **Download**, and keep the file on another computer or a USB stick. AXti.me also makes one by itself during the upgrade (see below), but that one stays on the same computer.
- **Find your current version** on the **About** page (linked from the club list and the club home), or with `axtime --version`.

What you need to know about the computer: how AXti.me runs on it now. If it starts by itself with the computer, it was installed as a service (`install-service`); otherwise you start it by hand (double-click, or `./axtime` in a terminal).

Your data is never in the program's folder. It stays where it is, so replacing the program never touches it:

| | Started by hand | Installed as a service |
|---|---|---|
| Windows | `%LOCALAPPDATA%\AXtime` | `C:\ProgramData\AXtime` |
| Mac | `~/Library/Application Support/AXtime` | the same |
| Raspberry Pi, Linux | `~/.local/share/axtime` | `/var/lib/axtime` |

## The easy way: from Server settings
AXti.me can find and download the new version for you. Signed in as the install owner or a club admin, open **Server settings** (on the club list, or at the bottom of the club home):

1. Press **Check for updates**. It needs the internet; at an event without it, it just says so. Tick **Include test versions** to see pre-releases too (it is ticked when you already run one).
2. Read the notes of every version since yours, shown under **What's new**.
3. Press **Download**. The file for this computer goes into the data folder's `updates` folder and is checked against the release's `SHA256SUMS` (step 4 below is done for you). Only the latest download is kept; **Delete the download** removes it.
4. Follow the **Next steps on this computer** the page then shows: they are the steps below for your computer and the way AXti.me runs on it, with the downloaded file's place filled in. You still type them at the computer (or over SSH): AXti.me never installs itself.

The steps below do the same by hand.

## What happens when the new version starts
The first time the new version starts on your data, it:

1. **makes a "Before an upgrade" backup** of everything, if the database needs upgrading. It is in the data folder's `backups` folder, named `axtime-<date>-<time>-before-upgrade.axtbak`, and is listed on the **Backups** page. It is what [going back](#going-back-to-the-old-version) uses.
2. **upgrades the database** (adds what the new version needs), one step at a time. If a step fails, that step is undone and AXti.me doesn't start: the log says why. Ask for help, or [go back](#going-back-to-the-old-version) with the "Before an upgrade" backup.
3. **starts as usual.** Users and passwords stay. Phones and screens that were open reconnect; reload a page if it looks odd.

What carries over by itself:
- **Every club, member, season, event, result, course map and setting.** Backups made by the old version can still be restored; they are upgraded as they are restored.
- **The live.axti.me connection.** A club's key is kept in the database, so results keep going online with nothing to pair again.
- **The USB live backup.** The drive stays chosen. After an upgrade the drive takes a fresh copy, which can take a minute; the **Backups** page shows it, and the red bar only shows if it fails.
- **Timer settings** (interface and port), which belong to this computer.

## Raspberry Pi and Linux
Type these in a terminal (on a Pi, the SSH window). They match the [Raspberry Pi quick start](raspberry-pi.md#quick-start); `linux-arm64` is the Pi download, use `linux-x64` on a Linux PC.

**1. Make a backup and copy it off** ([Before you start](#before-you-start)).

**2. Go to the downloads folder and say which version to download.** Use the number at the top of the [Releases page](https://github.com/AXtime/axtime-rm/releases), without the `v`.
```bash
mkdir -p ~/axtime
cd ~/axtime
VERSION=3.0.1
TARGET=linux-arm64
```
`VERSION` and `TARGET` last until you close the terminal. On a Linux PC, `TARGET=linux-x64`.

**3. Download it and its checksum list.**
```bash
rm -f SHA256SUMS
curl -fLO https://github.com/AXtime/axtime-rm/releases/download/v$VERSION/axtime-$VERSION-$TARGET.tar.gz
curl -fLO https://github.com/AXtime/axtime-rm/releases/download/v$VERSION/SHA256SUMS
```

**4. Check the download.**
```bash
sha256sum --check --ignore-missing SHA256SUMS
```
Every line must end in `OK`. If one says `FAILED`, delete that file and download it again.

**5. Unpack it and go into its folder.** Each version gets its own folder, so the old one stays for going back.
```bash
tar -xzf axtime-$VERSION-$TARGET.tar.gz
cd axtime-$VERSION-$TARGET
```

**6. Put the new version in place.**

- **Installed as a service** (the Pi guide's way): install it over the old one.
  ```bash
  sudo ./axtime install-service
  ```
  This stops the running AXti.me, copies the new program to `/usr/local/bin/axtime` and starts it. It ends with `AXti.me is installed and running.`
- **Started by hand:** stop the old one (Ctrl+C in its window), then start the new one from this folder:
  ```bash
  ./axtime
  ```

**7. [Check it](#check-it).**

## Windows
**1. Make a backup and copy it off** ([Before you start](#before-you-start)).

**2. Download** `axtime-<version>-win-x64.zip` and `SHA256SUMS` from the [Releases page](https://github.com/AXtime/axtime-rm/releases) into your Downloads folder.

**3. Check the download.** Open **Command Prompt** (Start menu, type `cmd`) and type, with your version number in place of `3.0.1`:
```bat
cd %USERPROFILE%\Downloads
certutil -hashfile axtime-3.0.1-win-x64.zip SHA256
findstr win-x64 SHA256SUMS
```
The long number on the second line of `certutil`'s answer must match the one `findstr` prints. If not, delete the zip and download it again.

**4. Unzip it**, in the same Command Prompt:
```bat
tar -xf axtime-3.0.1-win-x64.zip
```
You get a folder `axtime-3.0.1-win-x64` in Downloads, beside the old version's folder. (Windows 10 and 11 have `tar`. **Extract All…** in File Explorer works too, but puts the folder inside another folder of the same name.)

**5. Put the new version in place.**

- **Installed as a service:** open Command Prompt with **Run as administrator** (right-click it in the Start menu), then:
  ```bat
  cd %USERPROFILE%\Downloads\axtime-3.0.1-win-x64
  axtime.exe install-service
  ```
  This stops the running AXti.me, copies the new program to `C:\Program Files\AXtime\axtime.exe` and starts it.
- **Started by hand:** close the old AXti.me window, then double-click `axtime.exe` in the new folder. Windows treats it as a new program, so it may say again that it "protected your PC" (choose **More info**, then **Run anyway**) and ask about the firewall (allow **private networks**).

**6. [Check it](#check-it).**

## Mac
Type these in **Terminal**. Downloading with `curl` avoids the "can't check the developer" prompt that a browser download gets.

**1. Make a backup and copy it off** ([Before you start](#before-you-start)).

**2. Go to the downloads folder and say which version to download.**
```bash
mkdir -p ~/axtime
cd ~/axtime
VERSION=3.0.1
TARGET=darwin-$(uname -m | sed s/x86_64/x64/)
```
`TARGET` becomes `darwin-arm64` on Apple silicon and `darwin-x64` on an Intel Mac.

**3. Download it and its checksum list.**
```bash
rm -f SHA256SUMS
curl -fLO https://github.com/AXtime/axtime-rm/releases/download/v$VERSION/axtime-$VERSION-$TARGET.zip
curl -fLO https://github.com/AXtime/axtime-rm/releases/download/v$VERSION/SHA256SUMS
```

**4. Check the download.**
```bash
grep $TARGET SHA256SUMS | shasum -a 256 -c
```
It must end in `OK`. If it says `FAILED`, delete the zip and download it again.

**5. Unzip it and go into its folder.**
```bash
unzip -q axtime-$VERSION-$TARGET.zip
cd axtime-$VERSION-$TARGET
```

**6. Put the new version in place.**

- **Installed as a service** (it starts when you sign in): install it over the old one, without `sudo`.
  ```bash
  ./axtime install-service
  ```
  This stops the running AXti.me, copies the new program to `~/Applications/AXtime/axtime` and starts it.
- **Started by hand:** stop the old one (Ctrl+C in its Terminal window), then:
  ```bash
  ./axtime
  ```

Downloaded it with a browser instead? Run `xattr -d com.apple.quarantine axtime` in the new folder before step 6.

**7. [Check it](#check-it).**

## Check it
1. Open AXti.me in a browser as usual. The **About** page shows the new version.
2. Run the health report. It should end with `No problems` (a `WARN` line says what to look at, a `FAIL` line needs fixing).

   | Computer | Command |
   |---|---|
   | Pi, Linux service | `sudo -u axtime axtime doctor --service` |
   | Windows service (Command Prompt as administrator) | `"C:\Program Files\AXtime\axtime.exe" doctor --service` |
   | Mac service | `~/Applications/AXtime/axtime doctor` |
   | Started by hand | `./axtime doctor` (`axtime.exe doctor` on Windows) in the new folder, while AXti.me runs |

3. Open a club and an event or two: the results and standings look as before.
4. If you use the **USB live backup**, the **Backups** page shows the drive up to date again after a minute.
5. If the club is on **live.axti.me**, publish or change something small and see it arrive.
6. Make a test run with the demo timer or the manual timer on a practice event, and with the real timer if you can.

When you're happy, you can delete the old version's download and folder.

## Going back to the old version
If the new version misbehaves, go back to the old program and restore the "Before an upgrade" backup. **The restore brings back the data as it was just before the upgrade, so anything entered since is lost**: go back soon after upgrading, or not at all. Users and passwords come back as they were too, and a club connected to live.axti.me after the upgrade needs connecting again.

The old version can't open the upgraded database (it says the database "is at schema version N, but this version of AXti.me RM only knows up to M"), which is why the restore is needed. Restoring needs AXti.me stopped.

First find the backup: on the **Backups** page it is the newest **Before an upgrade**; as a file it is the newest `…-before-upgrade.axtbak` in the data folder's `backups` folder ([where the data is](#before-you-start)).

**Raspberry Pi and Linux, as a service.** In the old version's folder (for example `cd ~/axtime/axtime-3.0.0-linux-arm64`):
```bash
sudo ./axtime install-service
sudo systemctl stop axtime
sudo ls /var/lib/axtime/backups
sudo -u axtime axtime restore /var/lib/axtime/backups/<the before-upgrade file> --service
sudo systemctl start axtime
```
The first line puts the old program back (it fails to start until the restore; that's expected).

**Windows, as a service.** In Command Prompt as administrator, in the old version's folder:
```bat
axtime.exe install-service
schtasks /Change /TN "AXti.me RM" /DISABLE
schtasks /End /TN "AXti.me RM"
dir C:\ProgramData\AXtime\backups
"C:\Program Files\AXtime\axtime.exe" restore "C:\ProgramData\AXtime\backups\<the before-upgrade file>" --service
schtasks /Change /TN "AXti.me RM" /ENABLE
schtasks /Run /TN "AXti.me RM"
```
The task is turned off while restoring because it otherwise starts AXti.me again within a minute.

**Mac, as a service.** In Terminal, in the old version's folder:
```bash
./axtime install-service
launchctl bootout gui/$(id -u)/me.axti.rm
ls ~/Library/Application\ Support/AXtime/backups
~/Applications/AXtime/axtime restore ~/Library/Application\ Support/AXtime/backups/<the before-upgrade file>
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/me.axti.rm.plist
```

**Started by hand (any computer).** Stop the new version, then in the old version's folder:
```bash
./axtime restore <the before-upgrade file>
./axtime
```
(`axtime.exe` on Windows; the backup is in the data folder's `backups` folder.)

Each restore first keeps what was there as a "Before a restore" backup, so going back can itself be undone by restoring that one with the new version.

**The USB live backup** takes a fresh copy for the old version by itself. Until it has, the copy on the drive is the new version's and only the new version can restore it.

## Optional: try the new version first
You can run the new version beside the old one on a copy of your data, without touching the real thing. Good for a big upgrade, or to check results before switching.

1. Download and unpack the new version (steps 1 to 5 above), and download a backup from the **Backups** page.
2. In the new version's folder, say that the trial uses port 5182 (the real one keeps 5181) and has live.axti.me turned off, so it never sends results online:
   ```bash
   export AXTIME_PORT=5182 AXTIME_LIVE_ENABLED=0
   ```
   On Windows, in Command Prompt: `set AXTIME_PORT=5182` and then `set AXTIME_LIVE_ENABLED=0`.
3. Restore the backup into a separate trial folder (the new version upgrades it as it restores), then start it there:
   ```bash
   ./axtime restore <the backup file> --data-dir ~/axtime-try
   ./axtime --data-dir ~/axtime-try
   ```
   On Windows: `axtime.exe restore <the backup file> --data-dir %USERPROFILE%\axtime-try`, then `axtime.exe --data-dir %USERPROFILE%\axtime-try`.
4. Open `http://localhost:5182` on that computer (from another one, its address with `:5182`) and sign in with an account from the backup. The trial doesn't use the timer or the USB drive (those belong to the real install).
5. Ctrl+C to stop it, and delete the `axtime-try` folder when done: it holds members' details.

## Moving from RM 2.x
RM 3 is a new program, not an upgrade of RM 2, so the steps above don't apply. Install RM 3 ([quick start](quick-start.md)), then bring each club's history over from an RM 2 backup with **Import from RM 2**, which also checks every result against RM 2's. See [Moving from RM 2.x](moving-from-rm2.md). Keep RM 2 and its backup until you have run an event with RM 3.

## Troubleshooting
Start with the health report ([Check it](#check-it)). More in [Troubleshooting](troubleshooting.md).

| Problem | What to do |
|---|---|
| `curl: (22) ... 404` | The version number doesn't exist. Copy it from the Releases page, without the `v`. |
| `FAILED` when checking the download | It is incomplete or damaged. Delete it and download it again. |
| `axtime --version` still prints the old version | `install-service` was run from the old folder, or not at all. `cd` into the new version's folder and run it again. |
| "Run it with sudo" / "Run as administrator" | `install-service` needs `sudo` on Linux and an administrator Command Prompt on Windows (and no `sudo` on a Mac). |
| The new version doesn't start, and the log says a migration failed | Ask for help with the `doctor` report and the log (`logs/axtime.log` in the data folder; on a Pi `journalctl -u axtime -n 50`). To run the event meanwhile, [go back](#going-back-to-the-old-version). |
| The old version won't start: "schema version … newer" | The new version already upgraded the data. Restore the "Before an upgrade" backup ([Going back](#going-back-to-the-old-version)). |
| Restore says "AXti.me is running" | Stop it first (the commands under [Going back](#going-back-to-the-old-version)). |
| Restore says the backup is "from a newer version" | Use the newer program to restore it, or pick a backup made before the upgrade. |
| Phones show an old screen | Reload the page. |
| Started by hand, and the data looks empty | The new copy was started with another data folder (for example `--data-dir`). Start it the same way as the old one. |
