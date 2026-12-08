# Phase 1 — First-run setup, login, users, roles and clubs

**Goal:** a fresh install can be set up, people can log in with the right permissions, and the app has a real shell (navigation, layouts) that later phases fill in.

**Outcome you can demo:** start a fresh install → setup wizard creates the club and the admin → log in → add a Time Keeper user → log in as them in another browser and see only what a Time Keeper may see.

**Depends on:** Phase 0. **rm reference:** `server.js` (everyauth setup, lines ~60–110), `routes/routes.js` (`authorize()` line 28, `/initialsetup` line 314, users lines 706–890, settings lines 889–975, change password line 235), `models/user.js`, `models/club.js`, `models/config.js` (roles), views `initialsetup`, `clubsetup*`, `clubchooser`, `login*`, `users`, `user`, `settings`, `admin_changepassword`, `help-roles`.

---

## Design

### Roles and permissions
rm checked role names inline (`authorize(['Club Admin','Event Admin','Time Keeper'])`, about 60 call sites). We replace that with **permissions**, so screens and routes ask "may this person do X?" and the role-to-permission table lives in one file (`server/src/auth/permissions.js`, also imported by the web app to hide controls).

| Permission | Club Admin | Event Admin | Time Keeper | Registrar | Car Queuer | Cone Counter | Tech Inspector | Worker Check-in |
|---|---|---|---|---|---|---|---|---|
| `club.manage` (settings, users, seasons, classes, backup) | ✓ | | | | | | | |
| `members.manage` | ✓ | ✓ | | ✓ | | | | |
| `events.manage` (create, edit, delete, go live) | ✓ | ✓ | | | | | | |
| `registration.manage` | ✓ | ✓ | ✓ | ✓ | | | | |
| `checkin.drivers` | ✓ | ✓ | ✓ | ✓ | | | | ✓ |
| `checkin.workers` | ✓ | ✓ | ✓ | ✓ | | | | ✓ |
| `tech.inspect` | ✓ | ✓ | ✓ | | | | ✓ | |
| `queue.manage` (add, reorder, remove) | ✓ | ✓ | ✓ | | ✓ | | | |
| `timing.manage` (times, swaps, resets, hardware) | ✓ | ✓ | ✓ | | | | | |
| `cones.enter` | ✓ | ✓ | ✓ | | | ✓ | | |
| `results.publish` (post results, exports) | ✓ | ✓ | ✓ | | | | | |
| `audit.view` | ✓ | ✓ | | | | | | |

This matches rm's `authorize()` lists (39 routes Club Admin only, 8 Club+Event Admin, and so on). Public pages (live results, timer display, announcer, leaderboards) need no permission.

There's also a **system owner** (a user with `club_id = NULL`, created by the setup wizard) who can create clubs and manage everything. In a single-club install, the first Club Admin is also the owner.

### Password hashing
- `crypto.scrypt` with N=2^15, r=8, p=1, 16-byte salt, 64-byte key. Stored as `scrypt$32768$8$1$<salt b64>$<hash b64>`. On the Pi this takes about 100 ms (measure in P1.1 and tune N so login stays under 250 ms).
- Verify with `crypto.timingSafeEqual`.
- Parameters are inside the stored string, so they can be raised later. Rehash on login when parameters are below current.

### Sessions
- Random 32-byte id in an `HttpOnly`, `SameSite=Lax` cookie named `axt_sid` (`Secure` is not set, because the app is plain HTTP on a LAN). Stored in the `sessions` table.
- Lifetime: 14 days sliding for users, and until the event's day ends for event worker sessions (Phase 3).
- `last_seen_at` is updated at most once a minute per session to keep writes low.
- Expired sessions are purged hourly.
- CSRF: `SameSite=Lax` plus requiring `Content-Type: application/json` on every write blocks cross-site form posts. File uploads (multipart) additionally require an `X-AXT-CSRF` header equal to a per-session token returned by `/auth/me`.

### Login throttling
In-memory counter per (IP, username): after 5 failures, 30 s lockout, doubling to a 15-minute cap. Reset on success. (No dependency.)

### URLs
Club pages live under `/c/:clubShort/...` in the SPA, and the API under `/api/v1/clubs/:clubId/...`. If the install has exactly one club, `/` redirects straight to it (rm's `clubchooser` page only shows with 2+ clubs).

---

## Chunks

### P1.1 — Auth core (server)
**Tasks**
- Migration `002_clubs_users.sql` (clubs, users, sessions; see [data-model.md](data-model.md)).
- `server/src/auth/password.js`: `hashPassword`, `verifyPassword`, `needsRehash`.
- `server/src/auth/sessions.js`: create, load (with sliding expiry), destroy, purge.
- `server/src/auth/permissions.js`: `ROLES`, `PERMISSIONS`, `can(sessionOrUser, permission, { clubId, eventId })`. Club-scoped: a user only has permissions in their own club. Event-scoped sessions only within their event.
- Middleware: `loadSession` (cookie → `req.auth`), `requireAuth`, `requirePermission(perm)` (resolves `clubId`/`eventId` from route params).
- Repos: `clubs.js`, `users.js`.
- Throttle module.

*As built:* roles are stored as keys (`owner`, `club_admin`, `event_admin`, `time_keeper`, `registrar`, `car_queuer`, `cone_counter`, `tech_inspector`, `worker_checkin`) with display names in `ROLES`. A `clubs.create` permission exists for the owner only. Session ids in the database are SHA-256 hashes of the cookie token. Auth middleware lives in `server/src/auth/middleware.js` and puts `req.auth` behind `authOf(req)`. scrypt verify takes about 83 ms on a cloud x64 core and 213 ms on a 2018 Raspberry Pi 4 Model B (Chris, 8 December 2026, Node 26.14.0; `node scripts/bench-scrypt.js`), inside the 250 ms login budget, so N stays at 2^15. It runs through the async `crypto.scrypt` on libuv's thread pool, so a login (or a worker PIN sign-in) doesn't block the event loop or delay timing while it hashes.

**Tests:** hash/verify round trip and wrong password; rehash detection; session expiry and sliding; permission matrix table-driven test covering every role × permission; club and event scoping; throttling lockout and reset.

### P1.2 — Setup wizard and auth API
**API**
| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/setup/status` | public | `{ needsSetup: boolean }` (true when there are no users) |
| POST | `/api/v1/setup` | public, only while `needsSetup` | `{ club: { name, shortName }, admin: { username, password, displayName, email? } }` creates the club, owner and session in one transaction |
| POST | `/api/v1/auth/login` | public | `{ username, password, clubShort? }` → sets cookie, returns `me` |
| POST | `/api/v1/auth/logout` | any session | |
| GET | `/api/v1/auth/me` | any | `{ user, role, clubId, eventId, permissions[], csrfToken }` or `{ user: null }` |
| POST | `/api/v1/auth/password` | logged in | `{ currentPassword, newPassword }` (minimum length 10, no other rules) |

**UI**
- `/setup` wizard (three steps: club name and short name → admin account → done, with the LAN URLs shown and a "print this" card).
- `/login` page. After login, go to the page that sent you there, or the club home.
- Router guard: if `needsSetup`, everything redirects to `/setup`. Routes declare `meta.permission`, and the guard sends you to login or shows "not allowed".
- `useAuth()` Pinia store holding `me`, with `can(permission)` for templates.
- Change-password page.

**Tests:** API tests for each route including setup-twice rejection; Playwright: fresh install → setup → logout → login.

*As built:* every non-GET request under `/api` must send `Content-Type: application/json` or gets 415; together with the `SameSite=Lax` cookie this is the CSRF defence, and `csrfToken` (derived from the session) is returned for later use in forms that can't send JSON. Login without `clubShort` tries the owner first, then a single matching user; if the username exists in more than one club it answers 400 with `fields.clubShort` and the login page asks for the club. Wrong username and wrong password give the same 401 and take the same time (a dummy hash is verified for unknown users). Changing the password signs out the user's other sessions. The Pinia store is `useAuthStore()` in `web/src/stores/auth.js` (the plan called it `useAuth()`). Playwright has a `setup` project that runs the wizard once; the device projects depend on it.

### P1.3 — User management
**API**
| Method | Route | Permission |
|---|---|---|
| GET | `/api/v1/clubs/:clubId/users` | `club.manage` |
| POST | `/api/v1/clubs/:clubId/users` | `club.manage` |
| PATCH | `/api/v1/users/:id` | `club.manage` (role, display name, disabled) |
| POST | `/api/v1/users/:id/reset-password` | `club.manage` (sets a temporary password and `must_change_password`) |
| DELETE | `/api/v1/users/:id` | `club.manage` (can't delete yourself or the last Club Admin) |

**UI:** Users list with role badges, add and edit dialog, a "reset password" action that shows the temporary password once, and the "Roles explained" help page (port of rm's `help-roles.jade` content).

**Tests:** last-admin protection; a non-admin gets 403 on every route; a disabled user can't log in and existing sessions are revoked.

*As built:* `POST /clubs/:clubId/users` takes an optional `password`; without one the server generates a temporary password (`xxxx-xxxx-xxxx`, no look-alike characters), returns it once as `temporaryPassword` and sets `must_change_password`. `reset-password` does the same. The last-admin rule counts **enabled** Club Admins in the club and also blocks demoting or disabling the last one. Admins can't change their own role, disable, reset or delete themselves (409). A role change, disable, reset or delete ends that user's sessions, because sessions keep the role they were created with. The owner account (no club) can't be changed through these routes. `GET /api/v1/clubs` (the public club list from P1.4) was pulled forward so the Users page can turn `/c/:clubShort` into a club id. Until P1.5's navigation, admins reach the page from a Users link in the header.

### P1.4 — Clubs and club settings
**API:** `GET /api/v1/clubs` (public list of name and short name, for the chooser), `POST /api/v1/clubs` (owner only), `GET/PATCH /api/v1/clubs/:clubId` (`club.manage`).

**Settings in scope now:** name, short name, default cone penalty, unique number per class. (MotorsportReg credentials, live-results key and similar arrive in their own phases. rm's AXR fields and cloud key are dropped.)

**UI:** club chooser (only shown with 2+ clubs), club settings page, club home page placeholder with navigation to the sections later phases add (Members, Seasons, Events).

*As built:* the cone penalty is typed in seconds on the settings form and sent as integer `defaultConePenaltyMs` (0–10 000). A taken short name is a 409 with `fields.shortName`. `GET /clubs/:clubId` returns the whole club including `settings` (empty for now); when later phases put secrets there (MotorsportReg credentials, live-sync key) that response must leave them out. The server status page moved from `/` to `/about`, since `/` is now the chooser or a redirect. Playwright runs the club settings and second-club tests in a `clubs` project after the device projects, because a second club changes what `/` does.

### P1.5 — App shell and navigation
**Tasks**
- Final versions of the three layouts: top bar with club name, connection badge, user menu; side or bottom navigation (bottom tab bar on phones for operator screens).
- Toast notifications and a confirm-dialog component (used everywhere later).
- Empty states and a standard page header component.
- Light/dark theme toggle stored in `localStorage`.
- 404 and "not allowed" pages.

**Acceptance:** looks right at 375 px (phone), 768 px (tablet) and desktop; keyboard navigable.

*As built:* the club navigation is defined once in `web/src/navigation.js` (label, path, icon, permission); later phases add their sections there. `ClubNav` renders it as a sidebar from 64rem up, and below that as a scrolling tab strip (admin layout) or a fixed bottom tab bar (operator layout). The header shows the club from the URL, else the user's club, else the only club. Theme choice lives in `web/src/theme.js` (`localStorage` key `axt-theme`). Toasts (`useToastsStore`) and the confirm dialog (`useConfirmStore().ask()` returns a promise) are mounted once in `App.vue`. Playwright checks that the main pages don't scroll sideways at 375, 768 and 1280 px, the skip link, the theme toggle and the confirm/toast flow.

---

## Done when
- [x] Fresh install → setup → users → role-limited logins all work, covered by Playwright.
- [x] Every API route in this phase has permission-denied tests.
- [x] Feature inventory rows for setup, login, users, settings and club chooser ticked.

## Open questions
1. Keep multiple clubs per install visible in the UI from day one, or hide the chooser until a second club is created? **Recommendation: hide until a second club exists.**
2. Do any clubs need an "Announcer" login, or is the public announcer page enough? (rm had no announcer role.)
