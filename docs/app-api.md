# Connecting an app to AXti.me RM

How the AXti.me iPhone and iPad app, or any other client on the event Wi-Fi, finds AXti.me RM and learns what it can do. It covers discovery, the first call after connecting, and the status updates that follow. Everything here is public on the local network: it holds nothing that isn't on the event home page or the results.

## Finding RM on the Wi-Fi
RM advertises a Bonjour (DNS-SD) service while it listens on every network address:

| Field | Value |
|---|---|
| Service type | `_axtime._tcp` |
| Instance name | `AXtime RM on <computer name>` |
| Host and port | `axtime.local` and the port RM listens on (5181 unless changed) |
| TXT record | `v=<RM version>`, `api=/api/v1` |

An app that can't browse Bonjour, or a network that blocks multicast, can still connect by address: the QR code on the event home page, `http://axtime.local:5181`, or the computer's IP address with port 5181.

## The first call: `GET /api/v1/connect`
Public, never cached. It answers which RM this is, what it supports, and the live event:

```json
{
  "app": "axtime-rm",
  "version": "3.0.0",
  "api": "/api/v1",
  "capabilities": ["worker-pin-login", "streams:queue", "streams:runs", "streams:results", "cones", "queue", "tech", "live-status", "entry-codes"],
  "liveEvent": {
    "id": 12,
    "name": "Event 3",
    "date": "2027-04-18",
    "club": { "id": 1, "name": "Home Club", "shortName": "home" },
    "sessions": 2,
    "currentSession": 1,
    "currentRunGroup": { "id": 4, "name": "Red", "color": "#d32f2f" },
    "liveSync": { "status": "up_to_date", "liveUrl": "https://live.axti.me/home/event-3" }
  }
}
```

- `capabilities` only grows: a name is added when an app-visible feature lands and is never renamed or removed. Hide a feature when its name is missing, since that RM is older.
- `liveEvent` is `null` when no event is live.
- `liveSync.status` says whether the event's results go to live.axti.me: `off` (not published, or live.axti.me is turned off on this computer), `paused`, `no_key` (the club isn't connected to live.axti.me yet), `waiting` (changes are queued and going out), `up_to_date`, `offline` (no internet) or `error` (live.axti.me refused them). `liveUrl` is the event's live.axti.me page once it's published, otherwise `null`.

An app following a driver can use `liveSync` to pick where notifications come from: live.axti.me while the event is `up_to_date` or `waiting`, and RM's own `runs` stream otherwise.

## Realtime
Connect with socket.io 4 to the same address. Connections that send an `Origin` header must come from RM's own pages, so a native app sends none.

- `system:hello` arrives on connect: `{ version, serverTime, connect }`, where `connect` is the same object as `GET /api/v1/connect`.
- `system:status` arrives whenever that object changes (an event goes live, the run group changes, or the live sync status changes), with the new object. RM checks for changes every few seconds.
- Streams (`queue`, `runs`, `results` and more) are joined with `stream:join` and resynced by `seq`, as described in [conventions §6](../conversion/conventions.md).

## Signing in as a volunteer
- `GET /api/v1/events/<id>/worker-roles` lists the roles that have a working PIN for the event.
- `POST /api/v1/events/<id>/worker-login` with `{ "role": "cone_counter", "pin": "123456" }` (the PIN is always 6 digits) returns the session as an `axt_sid` cookie, which ends 12 hours after sign-in (24 for `time_keeper`) or when the PIN expires, whichever is sooner. `GET /api/v1/auth/me` then includes `sessionEndsInMs`, the time left.
- Every change goes through the HTTP API with `Content-Type: application/json`. Sockets only push from RM to the app.
- Cones: `PUT /api/v1/runs/<id>/cones` with `{ "delta": 1 }` or `{ "delta": -1 }` for a tap, `{ "station": 3, "cones": 2 }` for a station's count, or `{ "penalty": "dnf" }` (`""`, `dnf`, `off`, `rerun`) to set only the penalty without touching any station's cones.

## Entry codes (scanning a car label)
Every entry (a driver registered for an event) has a code, printed as a QR code on its car label and shown when the entry is edited in Registration. An app's camera, or a USB or Bluetooth scanner, reads it to queue that exact driver or open their check-in. The capability is `entry-codes`.

- **Format:** `AXT-<event id>-<entry id>-<check>`, for example `AXT-12-345-0A7QK` is entry (participant) 345 of event 12. The check is five letters or digits that RM works out from when the entry was made, so a label for a removed entry doesn't find a new entry that got its id. Every entry carries its code as `entryCode`, in the entry list and the registration stream; compare a scan with it rather than building codes yourself. Only capital letters, digits and `-`, so a keyboard-wedge scanner types it and presses Enter. Read it leniently: any case, and `-`, `:`, `_`, `/` or a space between the parts. The code holds no name or contact details.
- **Check the event first:** a code whose event id isn't the event in use is from another event (last week's label). Refuse it without asking RM.
- **Look it up:** `GET /api/v1/events/<id>/entry-code?code=AXT-12-345-0A7QK`, public like the entry list. With a role that sees the full entry list (Registrar, Worker Check-in, Tech Inspector and admins) `entry` is the full entry, as in `GET /events/<id>/participants`; otherwise it's the public one. `queuedRunId` is the driver's run waiting in line or on course, or `null`:

```json
{
  "code": "AXT-12-345-0A7QK",
  "full": false,
  "entry": { "id": 345, "firstName": "Avery", "lastName": "Driver", "carNumber": "12", "className": "SS", "runGroupId": 4, "carMake": "Mazda", "carModel": "MX-5", "carColor": "Blue", "isPlaceholder": false, "entryCode": "AXT-12-345-0A7QK" },
  "queuedRunId": null
}
```

- **Refusals:** `400` (`validation`) when the text isn't an entry code, `409` (`conflict`) when it's another event's, and `404` (`not_found`) when that driver isn't registered for this event (removed since the label was printed, or the check doesn't match). The `message` is ready to show.
- **Then:** queue with `POST /api/v1/events/<id>/queue` and `{ "participantId": 345 }` (Car Queuer), or check in with `POST /api/v1/participants/345/check-in` and `{ "value": true }` (check-in roles), as the web screens do. Don't queue a driver whose `queuedRunId` isn't `null`.
