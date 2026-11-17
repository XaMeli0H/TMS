# Deploying TMS

Everything a deployer must set, and why. This file has no secrets: every value marked `<…>` comes from the hosting dashboard or a password manager, never from this repository.

The local stack is configured by `supabase/config.toml` and `.env.local`. **Neither reaches a cloud project by itself.** A hosted Supabase project starts with its own defaults, and several of them would break the design of the sign-in and invite flow. Go through every section below for each new environment.

## 1. Before the first deploy

1. Create the Supabase project (Postgres 17, as in `supabase/config.toml`).
2. Apply the migrations in `supabase/migrations/` in order, as the project's migration role (`postgres`). Some of them stop on purpose when the role is wrong:
   - `0001c` needs to read and update `auth.users` (the invite flow decides from Auth's own data).
   - `0009` needs the `supabase_vault` extension and read access to `vault.secrets` (the provider token is stored in Vault).
   - `0005` installs `btree_gist` (equipment periods must not overlap).
   - `0026` reads `auth.users` (a room invitation is bound to the account at its address) and stops when RLS on it would hide users from the migration role.
3. Apply the Auth settings of section 2 **before** anyone signs in.
4. Set the environment variables of section 3 on the app's host.
5. Create the first platform administrator (section 6), sign in and create the first room under Platform › Rooms.
6. Check the sync schedule (section 4) once a room uses a telematics provider: run `supabase/cloud/schedule-sync.sql` against the project.

## 2. Supabase Auth settings

Set in the Supabase dashboard (Authentication › Sign In / Providers, Email, Rate limits, Attack protection, Multi-factor). `supabase config push` can also apply them, but only from a config file written for that project: **do not push `supabase/config.toml` as it is**, its site URL and redirect URLs are `http://localhost:3200`.

These values are part of the design, not tuning. The reason for each is given so that nobody "fixes" one later.

| Setting | Value | Why |
| --- | --- | --- |
| Allow new users to sign up | Off | Accounts are created only by the server through an invite of a new address. Self sign-up would let anyone create an account. An address that already has an account is never re-created or reset by a room's invite: it gets a room invitation that the person accepts while signed in with their own password (migration 0026; section 3b). |
| Anonymous sign-ins | Off | No anonymous sessions exist in this app. |
| Email provider | On | Password sign-in uses it. (With the provider off, password sign-in fails.) |
| Confirm email | On | An address must be confirmed before password sign-in. |
| Secure email change (double confirmation) | On | Auth sends no email, and whoever holds a one-time link is signed in as that account; this stops a signed-in session from moving the account to another address without both mailboxes. |
| Secure password change | On | Changing a password needs a recent sign-in (24 hours). Auth sends no email, so no reauthentication code can be delivered: Settings › Profile tells an older session to sign out and in again before changing the password. |
| Minimum password length | 10 | The app's own rule; both must agree. |
| Email OTP length | 10 (the maximum) | The server mints a one-time code and verifies it at once; nobody types it. The default of 6 digits could be guessed through the public Auth endpoint. |
| Email OTP expiry | 20 seconds | Two Auth requests (mint, verify), each capped by Auth's 10-second request limit. The default of one hour would leave a guessable code alive for an hour. |
| Phone provider | Off | No phone sign-in. |
| Phone (SMS) confirmations | On | A signed-in user must not give themselves a confirmed phone, which would be a second sign-in route. |
| MFA enrolment (TOTP and phone) | Off | Not built yet. When it is built, it needs its own qa case. |
| Manual identity linking | Off | No second sign-in route may be attached to an account. |
| Auth request time limit | 10 seconds or less (the default) | The invite link's two steps are 20 seconds apart: twice this limit. If the limit is ever raised, raise `LINK_DELTA_S` in `src/lib/team/link-timing.ts` to twice the new limit (the database functions take it as an argument). |
| Site URL and redirect URLs | The app's public address only | Links are built from `NEXT_PUBLIC_SITE_URL` (section 3); nothing else may be a redirect target. |
| CAPTCHA or attack protection | On, before the app is reachable from the internet | The Auth endpoint is public with the publishable key, so the app's own sign-in limiter protects only the app's form, not Auth itself. |
| SMTP | Leave unset, on purpose | Auth sends no email at all: email changes never complete, which is the intended direction, and Auth's own templates are never used. Invite, room invitation, reset and "Forgot password" links are the app's own; the app emails them itself through Resend when `RESEND_API_KEY` and `EMAIL_FROM` are set (section 3b), and then never shows them to a room admin. Auth's own recovery endpoint is not used: with no SMTP it sends nothing. |

A one-line check after applying them: sign out, open the Auth settings endpoint of the project (`GET https://<project>.supabase.co/auth/v1/settings` with the publishable key as `apikey`) and confirm `disable_signup` is `true` and the phone provider is off.

## 3. Environment variables of the app

Set on the app's host (for example the Vercel project's Environment Variables, Production and Preview separately). `.env.example` lists the names with empty values.

| Variable | Value | Why |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project>.supabase.co` | The project the app talks to. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key | Browser and server user clients. Public by design; row-level security protects the data. |
| `SUPABASE_SERVICE_ROLE_KEY` | The project's service key | Server only: invites, the platform area, the telematics token and the sync. Never in a `NEXT_PUBLIC_` variable, never in the browser, never in a log. |
| `NEXT_PUBLIC_SITE_URL` | The app's public address, `https://…`, no trailing slash | Every invite and reset link is built from it. A wrong value hands people links that do not work, or that point elsewhere. |
| `CRON_SECRET` | A long random string (32 bytes or more) | The only key of the sync route (section 4). Unset or blank: the route answers 503 and syncs nothing. |
| `APPLE_MAPS_TEAM_ID` | The 10-character Team ID of the Apple Developer membership | Issuer of the Apple Maps token (section 3a). Empty: the live map uses MapLibre. |
| `APPLE_MAPS_KEY_ID` | The 10-character ID of the MapKit JS private key | The token's `kid` (section 3a). |
| `APPLE_MAPS_PRIVATE_KEY` | The `.p8` file's PEM text; real newlines or `\n` escapes, in double quotes | Server only: signs the Apple Maps token. Never in a `NEXT_PUBLIC_` variable, never in the browser, never in a log. Unset, blank or unreadable: the live map uses MapLibre. |
| `TMS_ROAD_ETA` | `apple` (default) or `off` | `apple`: when Apple Maps is configured, arrival estimates use Apple's road miles (section 3a). `off`, or any other value: the straight line × 1.2, and nothing is sent to Apple for estimates. |
| `TMS_GEOCODER` | `none` (default) or `census` | `census` sends a typed address to the US Census Bureau geocoder when a user presses "Find coordinates" on a place. `none` sends nothing anywhere. |
| `RESEND_API_KEY` | A Resend API key with sending access only | Server only: emails the app's own invite and reset links (section 3b). Never in a `NEXT_PUBLIC_` variable, never in the browser, never in a log. Unset or blank: no email is sent, and the admin passes the link on by hand. |
| `EMAIL_FROM` | The sender, for example `TMS <noreply@your-domain>` | The From address of those emails. Its domain must be verified in Resend (section 3b). Unset or blank: no email is sent. |

Keep the env files out of git: `.gitignore` ignores every `.env*` file except `.env.example`.

### 3a. Apple Maps on the live map

The live map (`/live`) is drawn with Apple Maps (MapKit JS) when `APPLE_MAPS_TEAM_ID`, `APPLE_MAPS_KEY_ID` and `APPLE_MAPS_PRIVATE_KEY` are all set and the key reads as a P-256 private key; otherwise with the MapLibre map on OpenFreeMap tiles, exactly as before.

- **Where the key comes from:** Apple Developer › Certificates, Identifiers & Profiles. Create a Maps ID under Identifiers, then a key under Keys with "MapKit JS" enabled for that Maps ID, and download the `.p8` file (it can be downloaded once). The key's 10-character ID is `APPLE_MAPS_KEY_ID`; the membership's Team ID is `APPLE_MAPS_TEAM_ID`.
- **The token:** the browser asks `GET /api/maps/token` (signed-in users only, `no-store`) for an ES256 JWT that lives 30 minutes and is bound to the origin of `NEXT_PUBLIC_SITE_URL`. A wrong `NEXT_PUBLIC_SITE_URL` makes Apple refuse the token. The route answers 404 when Apple Maps is not configured. The key never leaves the server.
- **Quota:** the membership's free daily allowance is 250,000 map views and 25,000 service calls, shared by every app of the membership. Past it, Apple refuses new map loads for the day.
- **Fallback:** if the variables are missing, Apple's script does not load (blocked, offline), the token or authorization is refused, the quota is spent, or nothing is ready within 10 seconds, the page shows the MapLibre map instead (which has its own schematic fallback) for the rest of the page view.
- **Road miles for arrival estimates:** with the same three variables (no site address needed) and `TMS_ROAD_ETA` not `off`, the server also calls Apple's Maps Server API: it signs a server token (scope `server_api`, no origin), trades it at `https://maps-api.apple.com/v1/token` for an access token (kept in memory until a minute before it expires) and asks `GET /v1/etas` with `transportType=Automobile` (car roads; truck routing is not used) for the miles from each truck to its load's current stop, up to 10 stops per call. Only that host is ever called. The estimates on `/live`, the load card and the loads grid then use those miles; driving time is still miles at 55 mph plus hours-of-service breaks.
- **What leaves the server for estimates:** the truck's position rounded to 2 decimals (about 1 km) and the stop's coordinates rounded to 4 decimals. No names, load numbers, ids or addresses.
- **Fallback for estimates:** a pair without a usable answer keeps the straight line × 1.2, exactly as without Apple: Apple not configured or `TMS_ROAD_ETA=off` (no call at all), an HTTP error, a call slower than 2 seconds, the whole lookup past 2.5 seconds, an unreadable answer, or miles below 0.9× or above 6× the straight line. A failure is remembered for 2 minutes; a 429 stops all calls for its `Retry-After` time (5 minutes when absent). The server logs at most one line a minute, with a status and a count only.
- **Quota for estimates (the same 25,000 daily service calls MapKit JS uses):** calls happen only while someone has `/live`, the loads grid or a load card open. Answers are cached per stop for 10 minutes together with the truck position they were measured from; a truck within 15 miles of that position reuses the answer, scaled by the ratio of straight-line distances (within a mile of the stop it is not scaled and serves only a truck within a mile of the original position). Up to 4 answers are kept per stop, 2,000 in all. At most 40 uncached pairs are looked up per screen render; one call answers one truck. At 55 mph a truck covers 15 miles in about 16 minutes, so the 10-minute cache life decides: at most 6 calls an hour per truck and stop. Arithmetic for 50 active loads with `/live` open 24 hours (it refreshes every minute): at most 50 × 144 = 7,200 calls a day, plus about 50 token exchanges (one per access token, which lives 30 minutes). A failure is remembered for 2 minutes for the same stop within 15 miles. As a backstop each server process stops at 20,000 Apple calls per UTC day and uses the straight line for the rest of that day. The cache, the cap and that count live in one process's memory: several server instances each keep their own. Set `TMS_ROAD_ETA=off` when another app of the membership needs those service calls.
- **Locally:** `npm run env:local` copies the values from `.env.apple` and `.env.apple.p8` in the repository root when both exist (both are git-ignored), and otherwise keeps the `APPLE_MAPS_*` lines already in `.env.local`. The tests and the e2e servers run without these variables, so they always use MapLibre.

### 3b. Email of invite and reset links

When both `RESEND_API_KEY` and `EMAIL_FROM` are set, inviting a person, creating a room with an owner, "New invite link", "Reset access", a room invitation of an existing account and the sign-in page's "Forgot password" email the one-time link to the person's address through the Resend HTTP API (`POST https://api.resend.com/emails`; only that host is ever called, with a 5-second limit). The link is the app's own (section 2), made, timed and used as before.

- **Everything goes through the person's email.** With email set up, the admin's browser never receives a link: the dialog says "We emailed the link to <address>." with the link's lifetime (7 days), and the server strips the link from the action's answer. Without the two variables (local development, the e2e suite), the link is shown once to copy, as before.
- **An address that already has an account** (in another company, or in none) is not refused and not reset (migration 0026, owner's decision of 2026-11-17). The inviting admin sees exactly what a new address gets ("<Name> was invited." and "We emailed the link to <address>.", or the link to copy when email is not set up); the row is Invited, under the name the inviter typed, with no last sign-in, and "New invite link", Edit and Deactivate behave as for any invited member. Behind it the person gets "You were invited to join <Room> in TMS" with a one-time link (7 days, once; only its hash is stored). The link needs a session of that very account: signed out, the sign-in page returns to it; signed in as someone else, a refusal that names nobody. The page names the room and the inviter and offers **Join <Room>** and **Decline**. Join adds the membership with the rights granted at the invite and records "Joined the company" in the room's history; the person's password, sessions, profile and other companies do not change, and the company they were in stays the active one (the new one appears in the room switcher). Decline is not shown to the room: the row keeps reading Invited, as an unused link does. Nothing is sent, and the admin is told the same, for a platform administrator's address, a banned account, an address no longer the account's own, an account with 5 open invitations across companies, or a fourth link for one invitation within a day. An account still waiting on its first invite elsewhere is sent the invitation and can accept once it has set its password. The invite form and "New invite link" answer no sooner than 1.5 seconds (Edit, Deactivate and Activate on a team row: 0.6 seconds) for every kind of address, so the time does not tell them apart either. A platform administrator's "Add existing account and reset its password" box is the takeover it always was (password reset, sessions ended, account locked until the new link is used); without the box a platform administrator sends an invitation too and is told so in a note.
- **When sending fails** (Resend refuses, does not answer, or the address cannot be read), the invite or reset still stands, and the dialog says "We could not email the link to <address>. Check the address and send a new link." with **Send again** (a new link, emailed again; the earlier one stops working). Only a platform administrator also gets **Show link**, the last resort: it issues a new link and shows it to them unsent (recorded in the room's history as "Issued a new sign-in link and showed it to a platform administrator", without the link). A room admin never sees a link while email is set up.
- **Forgot password** (`/login/forgot`, linked from the sign-in page). One field; every well-formed address gets the same answer ("If an account with that address exists, we sent a link to set a new password. It works once."), returned before anything is looked up: the limiter, the lookup, issuing and sending run after the response (Next's `after()`), so neither the answer nor its timing says whether the account exists, is limited, or whether sending failed. Limits: 3 requests per address and 10 per client IP per hour, in their own table (migration 0021), apart from sign-in attempts; over a limit nothing is sent. Asking for a link changes nothing on the account: the link (valid for 1 hour) locks the account down only when its holder presses Continue, so nobody can lock a person out by typing their address. Then the page waits about 40 seconds (two 20-second steps, section 2's request limit) and the person sets a new password. Served: an active member of a live room. An account still waiting on its first invite gets that room's invite link again. Not served (same answer, nothing sent): unknown addresses, deactivated or archived-only accounts, and platform administrators (their way back is `scripts/bootstrap-platform-admin.ts --reset-password`, section 6). Each request leaves one server log line with an outcome code (`sent_reset`, `no_account`, `limited_ip`, …), never the address.
- **The sending domain needs Resend's DNS records.** Add the domain of `EMAIL_FROM` in Resend (Domains) and create the SPF, DKIM (and, recommended, DMARC) records it lists at the domain's DNS host; until Resend shows the domain as verified, it refuses to send, every dialog shows the failure, and a platform administrator has to use Show link.
- **`after()` must be able to finish.** On Vercel the work after a "Forgot password" answer runs within the function's time limit (the default is enough: a lookup and one 5-second send at most). A host that freezes the process right after the response would drop it.
- **Logs** carry the HTTP status, an error name or an outcome code only: never the key, the recipient, the message or the link.
- **Locally and in the tests** the variables are unset, so nothing is emailed, the dialogs show the link as before (a room invitation's link too, with the same shape as any other; one the server decided not to send is shown as a look-alike link that opens nothing), and `/login/forgot` says that an administrator resets access. Whoever holds a shown link and opens it does learn which kind it is (a set-password page, or a sign-in for an invitation): with email unset, the inviter is trusted to pass links on. With email set up a room admin never holds one.

## 4. The telematics scheduler

The live map's positions and driver hours come from a sweep of every room with an enabled connection: `GET` or `POST /api/telematics/sync` with the header `Authorization: Bearer <CRON_SECRET>`. Both methods run the same guarded handler; the response is `no-store` and names room ids, counts and codes only.

**The repository schedules nothing by itself.** `vercel.json` only places the functions in `iad1` (US East), next to a Supabase project in the US East region. On any other host nothing calls the route either: until the deployer creates a schedule, the live map never updates.

- The sweep is meant to run **once a minute**. Each room is claimed for at most one run per 55 seconds by the database, so a faster schedule only adds refused claims; a slower one makes the map staler.
- **From the database (the way that needs no paid plan):** `supabase/cloud/schedule-sync.sql` turns on `pg_cron` and `pg_net`, stores the app's address and `CRON_SECRET` in Vault and schedules one call a minute. Run it once per environment as `postgres`, and again whenever the address or the secret changes. The secret is read from Vault at run time; the job's text and log do not hold it.
- **Vercel's own cron** is not used: a per-minute schedule needs the Pro plan, and on Hobby a deploy with such an entry is refused. On Pro it may replace the database job: add `"crons": [{ "path": "/api/telematics/sync", "schedule": "* * * * *" }]` to `vercel.json` and unschedule the job.
- **Anywhere else:** any scheduler that can call `https://<app address>/api/telematics/sync` once a minute with `GET` or `POST` and the header `Authorization: Bearer <CRON_SECRET>`.
- **How to tell it works:** in Settings › Telematics, the connection's status line reads "Last sync" with a time that moves on every minute. "Not synced yet" means nothing has called the route since the connection was saved; "No sync for …" means the calls stopped; "Last sync failed: …" means the route ran and the provider answered with an error.
- Check after setup: without the header the route answers 401; with `CRON_SECRET` unset it answers 503.
- The route has `maxDuration = 60` seconds; the host must allow a function to run that long.
- Locally, `npm run telematics:sync` (optionally `-- --watch`) does the same against `localhost:3200`.
- **Adding new vehicles automatically.** A Samsara room with "Add new vehicles automatically" on (Settings › Telematics, off by default) is also checked by this sweep, at most once per 15 minutes per room: the vehicle list the sync has just read (no extra provider call) is planned exactly like the "Add N trucks" button, and each new vehicle becomes an active truck linked to it, with its provider plate. A linked truck whose plate is empty gets the provider's plate; a typed plate is never changed. A vehicle removed in Samsara is never archived or changed here. The 15-minute window is claimed in the database (`claim_telematics_auto_import`), so two overlapping sweeps never both import. A failed check never fails the room's position sync: its code is shown under the switch and it is tried again at the next window. The trucks it adds are audited with no user (`source: "auto_import"`); a check that adds nothing writes no audit row. The cron output adds `autoImport` (counts and a code) for a room whose check ran; `npm run telematics:sync` prints it as `· auto import N added M skipped K plates`. The simulator never imports (its vehicles are the room's own trucks).

## 5. Postgres settings

- **Statement logging (`log_statement`) at `ddl` or `none`.** The token is stored with `set_room_secret(...)`; with `all` or `mod` the token would be written to the database log as a parameter.
- **`pg_graphql` off** (Database › Extensions). It is off locally and on by default in the cloud. It would be a second API over the same grants, which nothing here tests.
- **Objects created from the dashboard.** The baseline migration takes away the default grants of the `postgres` role in `public` from `anon` and `authenticated`. Objects created by another role (for example `supabase_admin` through the dashboard's table editor) keep that role's defaults, which grant to `anon` and `authenticated`. Create tables, views and functions only through migrations, never through the dashboard.
- Point-in-time recovery or daily backups: the app never deletes rows (records are archived), but the database is the only copy of the data.

## 6. The first platform administrator

A new deployment has no users. Create the first platform administrator with the bootstrap script and the project's service key, as described in `supabase/seed/README.md` ("The first platform admin of a deployment"). The script prints the target host and does nothing until that exact host is confirmed with `--confirm-host`.

Never run `npm run seed` against a cloud project: it is for the local stack only and refuses any other target.

## 7. Other things to know at the cloud step

- **The sign-in limiter trusts the first hop of `x-forwarded-for`.** Behind Vercel that header is set by the platform. Behind any other proxy, make sure the proxy overwrites it; otherwise a visitor can choose their own limiter bucket.
- **Response headers** are set in `next.config.ts`: no framing, no MIME sniffing, a referrer policy, and HSTS in production. HSTS is sent with `includeSubDomains`: if any subdomain of the production domain is still served over plain http, remove `includeSubDomains` before the first production deploy (browsers remember it for two years). The invite callback page adds `Referrer-Policy: no-referrer` and `noindex`. The one-time token travels in that page's query string, so a proxy or CDN in front of the app should not log full URLs of `/auth/callback`.
- **The live map loads its tiles from `tiles.openfreemap.org`.** If that host is blocked, the map falls back to a schematic view.
- **Samsara hosts** are fixed to the US, EU and Canada API hosts (`src/lib/telematics/hosts.ts`); the region is chosen per room in Settings › Telematics.

## 8. When a Samsara token arrives

Read-only calls only. Do these against the real account before relying on the live map:

1. **Token scopes:** Read Vehicles, Read Vehicle Statistics, Read ELD Compliance Settings (US). Choose the region (US, EU or Canada) in Settings › Telematics before the first call.
2. **`GET /fleet/vehicles?limit=1`:** 200, `pagination.endCursor`, and `name`, `vin` and `licensePlate` as in the test fixture. Check whether the vehicle names match the TMS unit numbers: matching depends on it.
3. **`GET /fleet/vehicles/stats/feed?types=gps,obdOdometerMeters,gpsOdometerMeters` without `after`:** are the three types accepted together; what is the `gps[]` shape; is `endCursor` ever `""`, especially when `hasNextPage` is false?
4. **The same call with a deliberately bogus `after`:** which status comes back? Any first-page 4xx other than 401, 403 and 429 is recovered by one restart; record which one Samsara uses.
5. **`GET /fleet/hos/clocks?limit=1`:** seen on a real account on 2026-11-15: a valid token without the hours scope gets **401** (not 403) with the message "Token requires ELD Compliance Settings (US) read permissions to call this endpoint". The driver reads that as "not licensed" and keeps syncing positions. Still to check with a token that has the scope: field names as documented, with `currentVehicle.ExternalIds` capitalised, and whether there is a `Date` header (it is used as the capture time).
6. **`GET /fleet/vehicles/stats?types=gps`:** 200 (the capability probe; a 404 falls back to the feed). What does a Safety-only account get, 403 or 200?
7. **The real 429 and its `Retry-After` format.** Under normal polling (one feed call per room per minute) it should never appear. Any `rate_limited` means something polls too often.
8. **Compare with the Samsara dashboard:** a few positions and hours clocks; `locatedAt` is recent, no fixes dropped as `future`, and `rejected.future` stays 0 in the cron output; odometer miles are plausible; drive and shift minutes match.
9. **The sync:** save the token through Settings › Telematics and run `npm run telematics:sync` locally. Expect `ok N positions M clocks`, with `rejected.unmatched` equal to the number of Samsara vehicles that match no truck. Then check that the feed cursor is stored and that a second run inside a minute is `not_claimed`.
10. **A backlog:** after a pause of several hours, the feed may need more pages than one run allows. The cursor should advance on every run until the feed is current.
11. **Production:** set `CRON_SECRET` and create the schedule (section 4); check the route answers 503 while the secret is unset; keep `log_statement` at `ddl` or `none` (section 5).
12. **Adding vehicles automatically:** before switching on "Add new vehicles automatically", press "Add N trucks" once and read the list it offers and the vehicles it leaves out: the switch adds exactly what that button would, every 15 minutes, without asking. Check that `licensePlate` comes as the plate (up to 12 characters; a longer one is left out) and that the vehicle names hold the unit numbers. After the first check, the line under the switch reads "Last check … · N trucks added".
13. **Duplicate VINs:** a vehicle whose VIN appears on several Samsara vehicles is never matched by VIN or unit number and must be linked with a manual vehicle id in Settings › Telematics. If the account has placeholder VINs on many vehicles, raise it: the rule can be relaxed to "treat a duplicated VIN as unknown".

## 9. What is not built

So that nobody expects it in production:

- **Email for one-time links only.** With Resend configured (section 3b), the app emails its own invite, room invitation, reset and "Forgot password" links and never shows them to a room admin; without it, those links are shown once to the admin and passed on by hand, and "Forgot password" only says to ask an administrator. Either way, whoever holds a set-password link is that account until the person sets a password; a room invitation's link does nothing without a session of the invited account.
- **Room invitations: no list of one's own invitations.** A person reaches an invitation only through its link (emailed, or passed on by hand when email is unset); there is no in-app inbox of pending invitations, and an answered or expired one cannot be re-opened by the person (the room's admin sends a new link). A decline is not shown to the room on purpose (section 3b). Supabase Auth itself sends no email (its SMTP stays unset, section 2), so an email change still never completes and there are no Auth emails or templates.
- **Self-service password reset needs email.** "Forgot password" works only with Resend configured, and never for a platform administrator (`scripts/bootstrap-platform-admin.ts --reset-password`, section 6) or an account with no active membership in a live room. Otherwise a forgotten password needs a new link from an administrator ("Reset access" on the team screen). A signed-in user can change their own password in Settings › Profile with the current one; a session older than 24 hours is asked to sign out and in again first (section 2, "Secure password change").
- **No history row for "Forgot password".** The history (audit log) belongs to a room and has an actor; a request has neither, so each one leaves only a server log line with an outcome code.
- **No two-factor sign-in.** MFA enrolment stays off (section 2).
- **Fuel card and toll imports and IFTA** are not built: truck expenses (fuel, tolls) are entered by hand. Load documents (with the driver upload link), accounting (invoices, payments and truck expenses), reports, safety, maintenance, the Planner board and payroll (weekly driver settlements) are.
- **Vehicles removed in Samsara stay** as trucks here: the automatic import only adds trucks and fills empty plates; archiving a truck stays a person's decision.
- **Planner** is read only in this version: drivers are assigned on the load card; no drag and drop, no team hierarchy, no driver time off.
- **Telematics:** Samsara and the built-in simulator only. Against a real Samsara account, the vehicle list and positions have been seen to work (2026-11-15); driver hours have not (section 8, item 5).
- **No SMS.** A driver upload link is copied and sent by hand.
- **QuickBooks Online: no API connection.** Invoices go to QuickBooks as a CSV file (Accounting, Billed or Paid tab, "Export for QuickBooks"; up to 100 invoices per file), which the accountant imports by hand through QuickBooks' Settings › Import data › Invoices. Payments are not sent to or read from QuickBooks. The product/service names of the invoice lines are set in Settings › Accounting.
- **A start-up check of the Auth settings** is not built: apply section 2 by hand and verify with the settings endpoint.
