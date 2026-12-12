# Quick start

AXti.me RM is one program. It runs on a Windows or Mac laptop or a Raspberry Pi at the event, and phones open it over the event Wi-Fi. It never needs the internet.

## 1. Download
From the [Releases page](https://github.com/AXtime/axtime-rm/releases), download the file for your computer:

| Computer | File |
|---|---|
| Windows 10 or 11 (64-bit) | `axtime-<version>-win-x64.zip` |
| Mac with Apple silicon (M1 and later) | `axtime-<version>-darwin-arm64.zip` |
| Mac with an Intel processor | `axtime-<version>-darwin-x64.zip` |
| Raspberry Pi 4 or 5 (64-bit Raspberry Pi OS) | `axtime-<version>-linux-arm64.tar.gz` |
| Linux PC | `axtime-<version>-linux-x64.tar.gz` |

To check the download, compare its SHA-256 with the line in `SHA256SUMS` on the same page (`certutil -hashfile <file> SHA256` on Windows, `shasum -a 256 <file>` on a Mac, `sha256sum <file>` on Linux).

Unzip it. The folder holds `axtime` (`axtime.exe` on Windows), the license and `START-HERE.txt`.

## 2. Start it

**Windows:** double-click `axtime.exe`. Windows may say it "protected your PC": choose **More info**, then **Run anyway** (the program is not code-signed yet). When Windows Firewall asks, allow **private networks** so phones can connect.

**Mac:** in Terminal, `cd` to the folder and run `./axtime`. If macOS says it can't check the developer, open **System Settings → Privacy & Security** and choose **Open Anyway**, or run `xattr -d com.apple.quarantine axtime` once. This is needed only the first time: the Mac build is not signed with a paid Apple Developer ID, only ad hoc. Building from source ([CONTRIBUTING.md](../CONTRIBUTING.md)) avoids the prompt, since macOS only checks downloaded files.

**Raspberry Pi:** follow the [Raspberry Pi quick start](raspberry-pi.md#quick-start), every command from making a folder to starting at boot.

**Linux PC:**
```bash
tar -xzf axtime-<version>-linux-x64.tar.gz
cd axtime-<version>-linux-x64
./axtime
```

It prints the addresses it answers on, for example:
```
Open AXti.me RM at:
  http://localhost:5181
  http://192.168.8.20:5181
  http://axtime.local:5181 (on phones and computers that support it)
```

## 3. Set it up
Open `http://localhost:5181` on the same computer. The first time, a setup wizard asks for your club's name and the owner's username and password. Write the password down: `axtime reset-password <username>` is the only way back in without it.

To look around before your first event, choose **Try the demo club** on the last setup screen: a made-up club with a season of results and a live event you can run with the demo timer. It sits beside your club and is removed in one click. See [the demo club](demo.md).

## 4. Phones
Phones join the same Wi-Fi as the laptop or Pi (see [Event-day network](event-network.md)), then open the address with the `192.168…` number, or scan the QR code on the event's page. Most iPhones, Macs and Windows laptops also open `http://axtime.local:5181`.

## 5. Start it with the computer (optional)
So nobody has to start AXti.me at the event:

| Computer | Command |
|---|---|
| Raspberry Pi / Linux | `sudo ./axtime install-service` |
| Mac | `./axtime install-service` (starts when you sign in) |
| Windows | `axtime.exe install-service` in a Command Prompt opened with **Run as administrator** |

It copies the program to a fixed place and starts it now, at every start and after a crash. `uninstall-service` undoes it and leaves your data alone. As a service, the data lives in `/var/lib/axtime` (Pi, Linux) or `C:\ProgramData\AXtime` (Windows); on a Mac in `~/Library/Application Support/AXtime`.

## Where things are
| | |
|---|---|
| Data (database, settings, course maps, logs, backups) | Windows `%LOCALAPPDATA%\AXtime`, Mac `~/Library/Application Support/AXtime`, Linux `~/.local/share/axtime` (or the service folders above). `--data-dir <folder>` picks another. |
| Settings file | `axtime.config.json` in the data folder: `port`, `host`, `logLevel`, `mdnsName`, and `liveUrl` (the live results server, `https://live.axti.me` unless set; also `AXTIME_LIVE_URL`), `liveEnabled` (`false` hides every live.axti.me prompt and card and sends nothing, for a computer that should stay fully offline; also `AXTIME_LIVE_ENABLED=0`), `msrEnabled` (MotorsportReg import, off until it is checked against MSR's current API; also `AXTIME_MSR_ENABLED=1`), `rateLimit` (API requests a minute from one phone or computer that isn't logged in, 300 unless set; raise it if many phones reach RM through one router that shares a single address, `0` turns every limit off; also `AXTIME_RATE_LIMIT`), `sessionRateLimit` (API requests a minute for one logged-in volunteer, 600 unless set; also `AXTIME_SESSION_RATE_LIMIT`), and `socketsPerAddress` (live connections open at once from one address, 20 unless set, roughly one per browser tab; raise it with `rateLimit` for a shared router; also `AXTIME_SOCKETS_PER_ADDRESS`) |
| Health check | `axtime doctor` ([Troubleshooting](troubleshooting.md)) |
| Backups | [Backup and restore](backup-restore.md) |
| A new release | [Upgrading](upgrading.md) |
| Coming from RM 2.x | [Moving from RM 2.x](moving-from-rm2.md) |
| Timers | [Timing hardware](timing-hardware.md) |
| Raspberry Pi | [Raspberry Pi guide](raspberry-pi.md) |
