# Raspberry Pi guide

A Raspberry Pi makes a small, cheap timing box that runs all day on a power bank.

## Hardware
| | Recommended |
|---|---|
| Board | **Raspberry Pi 5, 4 GB** (a Pi 4 with 2 GB or more works; it is what AXti.me was measured on) |
| Power | The official 27 W USB-C supply, or a USB-C PD power bank that can give 5 V / 5 A (Pi 5) |
| Storage | A **USB SSD**, or a **high-endurance** microSD card (32 GB+). Ordinary cards wear out under a database writing every finish. |
| Case | One with a fan or heatsink for hot days |
| Timer | A USB-serial cable for the timer |

## Install
1. Flash **Raspberry Pi OS Lite (64-bit)** with Raspberry Pi Imager. In its settings, set a hostname, a user and password, and turn on SSH.
2. Copy the release to the Pi from a laptop (the Pi needs no internet):
   ```bash
   scp axtime-<version>-linux-arm64.tar.gz <user>@<pi-name>.local:
   ```
3. On the Pi:
   ```bash
   tar -xzf axtime-<version>-linux-arm64.tar.gz
   cd axtime-<version>-linux-arm64
   sudo ./axtime install-service
   ```
   This creates an `axtime` user (in `dialout` for the timer), copies the program to `/usr/local/bin/axtime`, keeps the data in `/var/lib/axtime` and starts it at every boot.
4. From a laptop on the same network open `http://<pi-name>.local:5181` (or `http://axtime.local:5181`) and run the setup wizard.

Check it any time with `axtime doctor --service`. See the [event-day network](event-network.md) guide for the router.

## Upgrade
Copy the new release over, then run `sudo ./axtime install-service` from its folder. It stops the old one, replaces the program and starts the new one; the database is backed up before it is upgraded.

## Optional: a read-only system
`raspi-config` → Performance → Overlay file system makes the SD card read-only, so pulling the power can never damage the system. **Everything written is then lost at reboot, including AXti.me's data**, so only do this with the data on a separate drive: put it on a USB SSD mounted at `/var/lib/axtime` before turning the overlay on.

## Tips
- Keep a spare SD card with the same setup in the timing box.
- Download a backup to a laptop or USB stick after each event ([Backup and restore](backup-restore.md)).
