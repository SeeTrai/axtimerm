# Raspberry Pi guide

A Raspberry Pi makes a small, cheap timing box that runs all day on a power bank. This guide assumes you have already flashed the SD card, the Pi has started, and you are signed in to it over SSH from a laptop. Every command below is typed on the Pi, in that SSH window, unless it says "on your laptop".

- [What you need](#what-you-need)
- [Quick start](#quick-start)
- [Starting, stopping and logs](#starting-stopping-and-logs)
- [Finding it on the network](#finding-it-on-the-network)
- [Wi-Fi at the event](#wi-fi-at-the-event)
- [The clock](#the-clock)
- [Connecting the timer](#connecting-the-timer)
- [AXti.me commands on a Pi](#axtime-commands-on-a-pi)
- [Backups](#backups)
- [Updating to a new release](#updating-to-a-new-release)
- [Shutting down safely](#shutting-down-safely)
- [Troubleshooting](#troubleshooting)
- [Removing AXti.me](#removing-axtime)
- [Optional: a read-only system](#optional-a-read-only-system)

## What you need
| | Recommended |
|---|---|
| Board | **Raspberry Pi 5, 4 GB** (a Pi 4 with 2 GB or more works; it is what AXti.me was measured on) |
| System | **Raspberry Pi OS Lite (64-bit)**, flashed with Raspberry Pi Imager with SSH turned on |
| Power | The official 27 W USB-C supply, or a USB-C PD power bank that can give 5 V / 5 A (Pi 5) |
| Storage | A **USB SSD**, or a **high-endurance** microSD card (32 GB+). Ordinary cards wear out under a database writing every finish. |
| Case | One with a fan or heatsink for hot days |
| Timer | A USB-serial cable for the timer |

The Pi needs the internet once, to download AXti.me. At the event it needs none. (No internet on the Pi at all? See [installing without internet on the Pi](#installing-without-internet-on-the-pi).)

## Quick start
Copy each command into the SSH window and press Enter. Wait for one to finish (you get the `$` prompt back) before typing the next.

**1. Check that the Pi runs the 64-bit system.**
```bash
dpkg --print-architecture
```
It must print `arm64`. If it prints `armhf`, the card has the 32-bit Raspberry Pi OS: flash it again with **Raspberry Pi OS Lite (64-bit)**.

**2. Make a folder for the downloads and go into it.**
```bash
mkdir -p ~/axtime
cd ~/axtime
```
`~` is your home folder (for example `/home/pi`). This folder only holds the downloads; step 8 copies the program to where it runs from.

**3. Say which version to download.** The newest is at the top of the [Releases page](https://github.com/SeeTrai/axtimerm/releases); use its number without the `v`.
```bash
VERSION=3.0.0-alpha.1
```
This sets `VERSION` for the commands below, in this SSH window only. If you sign out and back in before step 6, type it again.

**4. Download AXti.me and its checksum list.**
```bash
curl -fLO https://github.com/SeeTrai/axtimerm/releases/download/v$VERSION/axtime-$VERSION-linux-arm64.tar.gz
curl -fLO https://github.com/SeeTrai/axtimerm/releases/download/v$VERSION/SHA256SUMS
```
The first is about 45 MB. `curl: (22) ... 404` means the version number in step 3 is wrong.

**5. Check the download.**
```bash
sha256sum --check --ignore-missing SHA256SUMS
```
It must print `axtime-<version>-linux-arm64.tar.gz: OK`. If it says `FAILED`, delete the file (`rm axtime-*.tar.gz`) and go back to step 4.

**6. Unpack it and go into its folder.**
```bash
tar -xzf axtime-$VERSION-linux-arm64.tar.gz
cd axtime-$VERSION-linux-arm64
```
The folder holds `axtime` (the whole program, one file), `LICENSE.txt` and `START-HERE.txt`.

**7. Run it once to try it.**
```bash
./axtime
```
Among its first lines it prints the addresses it answers on, for example:
```
Open AXti.me RM at:
  http://localhost:5181
  http://192.168.8.20:5181
  http://axtime.local:5181 (on phones and computers that support it)
```
Open the `192.168…` address in a browser on your laptop: you should see the setup wizard. Don't fill it in yet. Press **Ctrl+C** in the SSH window to stop AXti.me.

**8. Install it as a service, so it starts by itself every time the Pi starts.**
```bash
sudo ./axtime install-service
```
`sudo` asks for your Pi password (nothing shows as you type it). This:
- creates an `axtime` user that is allowed to use the timer's serial port (the `dialout` group),
- copies the program to `/usr/local/bin/axtime`, so `axtime` works from any folder,
- keeps the data in `/var/lib/axtime` (only the `axtime` user can open it, because it holds members' details),
- starts AXti.me now, at every start of the Pi, and again if it ever stops by itself.

It ends with `AXti.me is installed and running.`

**9. Do the setup.** On your laptop, open `http://axtime.local:5181` (or the `192.168…` address from step 7). The setup wizard asks for your club's name and the owner's username and password. Write the password down. To look around first, choose **Try the demo club** on the last screen ([the demo club](demo.md)).

Do the setup after step 8, not in step 7: the service keeps its data in `/var/lib/axtime`, and a copy started by hand with `./axtime` keeps its own in `~/.local/share/axtime`, so a setup done in step 7 would not be in the service.

**10. Check it.**
```bash
sudo -u axtime axtime doctor --service
```
It should end with `No problems found.` (a `WARN` line says what to look at; a `FAIL` line needs fixing). Paste this report when asking for help.

That's it. From now on, plugging in the Pi starts AXti.me; give it about a minute after power on.

> **Rather start it by hand each time?** Skip step 8 and run `./axtime` from the folder in step 6 whenever you need it. AXti.me stops when you press Ctrl+C or close the SSH window, and its data is in `~/.local/share/axtime`. For the timer's serial port, run `sudo usermod -aG dialout $USER` once, then sign out and back in.

### Installing without internet on the Pi
Download `axtime-<version>-linux-arm64.tar.gz` and `SHA256SUMS` from the [Releases page](https://github.com/SeeTrai/axtimerm/releases) on your laptop, then copy them to the Pi. On your laptop, in the folder you downloaded them to:
```bash
scp axtime-*-linux-arm64.tar.gz SHA256SUMS <user>@<pi-name>.local:
```
`<user>` and `<pi-name>` are the username and hostname you chose in Raspberry Pi Imager. The files land in your home folder on the Pi: run `mkdir -p ~/axtime && mv ~/axtime-*.tar.gz ~/SHA256SUMS ~/axtime/ && cd ~/axtime`, then continue at quick start step 3 (skip step 4).

## Starting, stopping and logs
AXti.me runs as a systemd service called `axtime`.

| To | Run |
|---|---|
| See whether it is running | `systemctl status axtime` (press `q` to leave) |
| Stop it | `sudo systemctl stop axtime` |
| Start it | `sudo systemctl start axtime` |
| Restart it (after changing settings) | `sudo systemctl restart axtime` |
| Stop it starting at boot (but keep it installed) | `sudo systemctl disable axtime` (`enable` to undo) |
| Watch what it is doing right now | `journalctl -u axtime -f` (Ctrl+C to stop watching) |
| Read the log file | `sudo tail -n 100 /var/lib/axtime/logs/axtime.log` |
| Which version is installed | `axtime --version` |

## Finding it on the network
Phones and laptops on the same network can open AXti.me at any of these:

- **`http://axtime.local:5181`**: AXti.me announces this name itself. It works on iPhones, Macs, Windows laptops and many Android phones.
- **`http://<pi-name>.local:5181`**: the Pi's own hostname (the one you set in Raspberry Pi Imager; `hostname` prints it) also works on those devices.
- **`http://<address>:5181`**: works on everything. `hostname -I` prints the Pi's address (the first number, like `192.168.8.20`).
- **The QR code** on each event's page and on worker PIN cards holds the address. It works on every phone.

The address can change from one event to the next. To keep it the same, so printed signs and QR codes keep working, give the Pi a **fixed address** in the router's settings: look for "DHCP reservation" or "static lease" and pick the Pi in the list. See [Event-day network](event-network.md) for more about the router.

Two AXti.me computers on one network both answer to `axtime.local`. Give one another name:
```bash
sudo nano /var/lib/axtime/axtime.config.json
```
Change the line `"mdnsName": "axtime",` to `"mdnsName": "axtime2",` (keep the comma), save with **Ctrl+O**, Enter, leave with **Ctrl+X**, then `sudo systemctl restart axtime`. It answers at `http://axtime2.local:5181`. The same file holds `"port"` if 5181 must change.

## Wi-Fi at the event
AXti.me needs a network that the Pi and the phones share. It doesn't need the internet.

**Best: a travel router, with the Pi on a cable.** Any small Wi-Fi router makes the network. Plug the Pi into one of its LAN ports with an Ethernet cable: nothing to set up on the Pi, and the Pi's own Wi-Fi isn't involved. The router handles many more phones than the Pi could. See [Event-day network](event-network.md) for router settings (client isolation off, enough clients).

**Or: the Pi joins the router's Wi-Fi.** If the router is the one you used when flashing the card, the Pi already joins it. To add another Wi-Fi network:
```bash
sudo nmcli device wifi connect "Event WiFi" password "the-password"
```
The Pi remembers it and joins it by itself at the next event. `nmcli connection show` lists the networks it knows.

**Small events only: the Pi makes its own Wi-Fi (hotspot).** With no router at all, the Pi's built-in Wi-Fi can be the network. It is fine for a test day or a handful of workers' phones, but it is not built for a crowd of spectators: use a router for a full event. Do this with the Pi on an Ethernet cable (or a keyboard and screen), because the Pi leaves your current Wi-Fi, and your SSH window over Wi-Fi with it:
```bash
sudo nmcli device wifi hotspot ifname wlan0 con-name AXtime ssid "AXtime" password "choose-8-or-more"
sudo nmcli connection modify AXtime connection.autoconnect yes connection.autoconnect-priority 100
```
Phones join the `AXtime` Wi-Fi and open `http://10.42.0.1:5181` (the Pi's address on its own hotspot). To go back to joining other networks: `sudo nmcli connection delete AXtime`.

## The clock
A Pi has no clock that keeps time while it is off (a Pi 5 has one, but only with its optional battery). With the internet it sets the time by itself; at a field with no internet it starts with the time it last saw, which can be days behind. AXti.me uses the clock for the time of day on runs, logs and backup names, and to know which event is today.

Check it with `date`. If it is wrong, set it (24-hour time):
```bash
sudo date -s "2026-06-14 07:45"
```
Then `sudo systemctl restart axtime`. Run times themselves come from the timer, so a wrong clock never changes a result.

## Connecting the timer
1. Plug the timer's USB-serial cable into the Pi (before or after AXti.me starts; it finds cables plugged in later).
2. Check that the Pi sees it:
   ```bash
   ls /dev/serial/by-id/
   ```
   You should see a name such as `usb-FTDI_FT232R_USB_UART_...`. Its port is usually `/dev/ttyUSB0` (some cables are `/dev/ttyACM0`). `sudo -u axtime axtime doctor --service` lists the ports too.
3. In AXti.me, make the event **live**, open **Timing hardware**, choose the **interface** and the **port**, and switch **Use timing hardware** on. See [Timing hardware](timing-hardware.md).

The service's `axtime` user is already allowed to use serial ports. "Permission denied" usually means another program has the port open, or AXti.me was started by hand by a user not in `dialout` (see the note under quick start step 10).

## AXti.me commands on a Pi
The service's data folder belongs to the `axtime` user, so run AXti.me's commands as that user, with `--service` to use the service's data:
```bash
sudo -u axtime axtime <command> --service
```

| To | Run |
|---|---|
| Print a health report | `sudo -u axtime axtime doctor --service` |
| Reset a forgotten password | `sudo -u axtime axtime reset-password <username> --service` (prints a temporary password) |
| Make a backup now | `sudo -u axtime axtime backup --service` |
| See every command | `axtime --help` |

Run them with `sudo -u axtime`, not plain `sudo`: files that root makes in the data folder would belong to root, and the service could no longer change them.

## Backups
AXti.me makes a backup by itself once a day while it runs, before upgrading its database to a new version, and before every restore. They are kept in `/var/lib/axtime/backups`. A backup stays on the Pi's SD card until you copy it off, and SD cards fail, so copy one off after every event:

**From a browser (easiest).** Sign in as the install owner, open **Backups**, choose **Make a backup now**, then **Download**. See [Backup and restore](backup-restore.md).

**To your laptop over SSH.** On the Pi, copy the backups to your home folder:
```bash
sudo cp -r /var/lib/axtime/backups ~/axtime-backups
sudo chown -R $USER: ~/axtime-backups
```
then on your laptop:
```bash
scp -r <user>@<pi-name>.local:axtime-backups .
```
Delete the copy on the Pi afterwards (`rm -r ~/axtime-backups`): it holds members' details.

**To a USB stick in the Pi.** Plug it in, then:
```bash
lsblk                          # find the stick, for example sda with a partition sda1
sudo mount /dev/sda1 /mnt
sudo sh -c 'cp /var/lib/axtime/backups/*.axtbak /mnt/'
sudo umount /mnt               # wait for it to finish before pulling the stick
```

To restore one, use the **Backups** page (**Restore from a file…**).

## Updating to a new release
1. Copy a backup off the Pi ([Backups](#backups)), in case you want to go back.
2. Repeat quick start steps 2 to 6 with the new version number in step 3. Each version unpacks into its own folder, so the old one stays.
3. From the new version's folder, install it over the old one:
   ```bash
   sudo ./axtime install-service
   ```
   This stops the running AXti.me, replaces `/usr/local/bin/axtime` and starts the new one. Your data stays in `/var/lib/axtime`; if the new version upgrades the database, it makes a "before upgrade" backup first.
4. Check: `axtime --version` prints the new version.

To go back, run `sudo ./axtime install-service` from the old version's folder. If the new version had already upgraded the database, the old one won't start (`journalctl -u axtime -n 20` says the database is at a newer schema version). Restore the "before upgrade" backup with the old version:
```bash
sudo systemctl stop axtime
sudo ls /var/lib/axtime/backups          # the newest file ending in -before-upgrade.axtbak
sudo -u axtime axtime restore /var/lib/axtime/backups/<that file> --service
sudo systemctl start axtime
```
This brings back the data as it was just before the update, so anything recorded since is gone: go back soon after updating, or not at all.

When you no longer need old downloads: `rm -r ~/axtime/axtime-<old version>-linux-arm64 ~/axtime/axtime-<old version>-linux-arm64.tar.gz`.

## Shutting down safely
Pulling the power while the Pi is running can damage the SD card. Shut it down first:
```bash
sudo poweroff
```
Wait until the green light has stopped flashing (about 10 seconds), then unplug it. (On a Pi 5 a short press of its power button does the same.) To restart instead: `sudo reboot`.

AXti.me saves every finish to disk as it happens, so even a power cut loses nothing that was on screen; shutting down protects the SD card's system files.

## Troubleshooting
Start with the health report: `sudo -u axtime axtime doctor --service`. More in [Troubleshooting](troubleshooting.md).

| Problem | What to do |
|---|---|
| `cannot execute binary file: Exec format error` | The Pi runs the 32-bit system, or this is the `linux-x64` download. Check quick start step 1, and download the `linux-arm64` file. |
| `curl: (22) The requested URL returned error: 404` | The version in quick start step 3 doesn't exist. Copy it from the Releases page, without the `v`. |
| `sha256sum: ... FAILED` | The download is incomplete or damaged. Delete it and download it again. |
| The browser can't open the page | `systemctl status axtime` must say `active (running)`. Is your laptop or phone on the same network as the Pi? Try the address from `hostname -I` instead of `axtime.local`. Router "client isolation" (often on "guest" Wi-Fi) must be off. |
| `axtime.local` doesn't open | Some Android phones don't support `.local` names. Use the QR code or the number. |
| "Port 5181 is in use" when running `./axtime` | The service is already running: just open the address. Or stop it first (`sudo systemctl stop axtime`). |
| The service keeps stopping | `journalctl -u axtime -n 50` shows why. |
| Serial port "permission denied" | Another program has the port open, or AXti.me was started by hand by a user not in `dialout` ([Connecting the timer](#connecting-the-timer)). |
| Random freezes, restarts, or a lightning bolt on a screen | The power supply is too weak. `vcgencmd get_throttled` should print `throttled=0x0`; anything else means use a stronger supply or power bank. |
| Times of day, or "today's event", are wrong | Set the clock ([The clock](#the-clock)). |
| Forgot the owner's password | `sudo -u axtime axtime reset-password <username> --service` |

## Removing AXti.me
```bash
sudo axtime uninstall-service
```
This stops it, stops it starting at boot and removes `/usr/local/bin/axtime`. **Your data stays** in `/var/lib/axtime`, so installing again later brings everything back. To delete the data too (every club, member and result, with no undo), copy a backup off first, then `sudo rm -r /var/lib/axtime` and `sudo userdel axtime`.

## Optional: a read-only system
`sudo raspi-config` → Performance → Overlay file system makes the SD card read-only, so pulling the power can never damage the system. **Everything written is then lost at reboot, including AXti.me's data**, so only do this with the data on a separate drive: put it on a USB SSD mounted at `/var/lib/axtime` before turning the overlay on.

## Tips
- Keep a spare SD card with the same setup in the timing box.
- Copy a backup off the Pi after each event ([Backups](#backups)).
- Label the Pi with its hostname and fixed address.
