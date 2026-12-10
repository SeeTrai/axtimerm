# Troubleshooting

## Start with `axtime doctor`
```bash
axtime doctor            # add --service for an installed service's data
```
It prints a report to paste when asking for help: version, data folder, database, whether the port is free, the addresses phones should use, serial ports and, on Linux, the `dialout` group. It changes nothing.

## Common problems
| Problem | What to do |
|---|---|
| "Port 5181 is in use" | AXti.me is already running (maybe as a service: open the address it shows), or another program uses the port. Set another `"port"` in `axtime.config.json`. |
| Phones can't open the page | Same Wi-Fi as the computer? Router "client isolation" off? On Windows, allow AXti.me through the firewall for private networks (`install-service` adds the rule itself). Try the `192.168…` address rather than `axtime.local`. |
| `axtime.local` doesn't open on a phone | Some Android phones don't support it. Use the QR code or the number. |
| Forgot the password | On the AXti.me computer: `axtime reset-password <username>` (add `--club <short name>` if two clubs have that user). It prints a temporary password. |
| Serial port "permission denied" | See [Timing hardware](timing-hardware.md#raspberry-pi-and-linux-permission). |
| "The database is at schema version N, but this version only knows up to M" | It was opened by a newer AXti.me. Use that version, or restore a backup made by this one. |
| The Mac or Windows won't open the program | See [Quick start, step 2](quick-start.md#2-start-it). |

## Logs
`logs/axtime.log` in the data folder (the last few files are kept). Set `"logLevel": "debug"` in `axtime.config.json` for more detail, and back to `"info"` after.

## Asking for help
Open an issue at https://github.com/AXtime/axtime-rm/issues with the `axtime doctor` report and what you did. Don't attach backups or logs with members' details.
