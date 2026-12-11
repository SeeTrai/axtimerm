# Security policy

## Supported versions
| Version | Supported |
|---|---|
| 3.x (this repository) | Yes, once released |
| 2.x ([SeeTrai/rm](https://github.com/SeeTrai/rm)) | No. Retired; please upgrade when 3.0 is available. |

## Reporting a vulnerability
**Please don't open a public issue for security problems.**

Report privately through GitHub: go to the **Security** tab of this repository and click **Report a vulnerability** (GitHub private vulnerability reporting). Include:
- what the issue is and its impact,
- steps to reproduce or a proof of concept,
- the version or commit you tested.

You should get an acknowledgement within 7 days. We'll keep you updated, agree on a disclosure date with you (normally within 90 days), and credit you in the release notes unless you'd rather stay anonymous.

## Scope and threat model
AXti.me RM runs on a trusted local network at an event (a laptop or Raspberry Pi plus a Wi-Fi router). Spectators' phones on the same network can reach the public pages. Things we especially care about:
- anyone on the event network changing results, times or registrations without the right login or worker PIN,
- leaking members' personal data (contact details) to public pages or exports,
- login, session and PIN handling,
- file uploads (course maps, CSV imports, backups) and the restore process,
- the optional online sync (Phase 10) and stored integration credentials (Phase 11). A club's MotorsportReg password is the one secret RM must be able to read back (to send it to MSR), so it is encrypted with AES-256-GCM using `secret.key` in the data folder (made on first run, readable only by the account RM runs as, and never put in backups). Anyone who can read the whole data folder can still decrypt it.

Out of scope: attacks needing physical access to the server machine, or denial of service by flooding the local Wi-Fi.

Within that, RM limits what one device can ask of the server, so a busy script on a phone can't slow timing down on race day: 1,200 API requests a minute per address for anyone not logged in (`rateLimit` in the config file, `0` turns every limit off), and 30 login or worker PIN tries a minute per address. Logged-in staff and event-day volunteers are never limited, so timing, registration and the queue keep working. Repeated wrong passwords or PINs for one name or role also lock that name out for a while, longer each time.

## For contributors
- Never commit secrets, credentials or real personal data (use anonymized fixtures).
- Follow the auth and validation rules in [conventions.md](conversion/conventions.md).
- Dependency updates arrive through Dependabot; security updates are prioritized.
