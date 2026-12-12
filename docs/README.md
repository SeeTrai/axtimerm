# AXti.me RM docs

Guides for running AXti.me RM at your events. They're published at **[docs.axti.me](https://docs.axti.me)**, with search, and they read the same here on GitHub.

## Get started
- [Quick start](quick-start.md): download, start it, and open it on phones.
- [Raspberry Pi](raspberry-pi.md): every command from an empty Pi to AXti.me RM starting at boot.
- [Event-day network](event-network.md): the Wi-Fi the timing computer and phones need.
- [Timing hardware](timing-hardware.md): which timers work and how to connect them.
- [The demo club](demo.md): a made-up club with a live event, to click through every screen.

## Running events
- [Features by screen](features.md): what each event-day role sees and does.
- [Results exports](exports.md): CSV and HTML files of an event's results.
- [Multi-day events](multi-day-events.md): one competition over two or more days, with combined results.
- [Backup and restore](backup-restore.md)
- [Troubleshooting](troubleshooting.md)

## New releases
- [Upgrading to a new release](upgrading.md)
- [Moving from RM 2.x](moving-from-rm2.md)

## Testing a machine
- [Benchmarks and hardware checks](benchmarks.md)
- [Race-day load test](load-test.md)

## For app developers
- [Connecting an app](app-api.md): finding RM on the Wi-Fi, the first call and status updates.

## Changing these docs
Each page on the site has a **Suggest a change to this page** link that opens the file here. Edit it and open a pull request. To preview the site on your computer:

```bash
npm ci --prefix docs
npm run docs:dev
```
