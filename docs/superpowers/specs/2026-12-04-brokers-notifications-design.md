# Brokers and notifications (design, group 6)

Date: 2026-12-04. Requests: `docs/requests/2026-11-30-colleague-13-points.md`, sections 9, 11 and the missing part of 10.
Owner decisions: 431 (in the app and push to the phone), 432 (late risk from the truck's position, otherwise from time and status), 433 (a notifications table), 434 (notices caused by an action are sent at once from that action; time-based notices come from a sweep every minute).
Status: approved (decision 435, 2026-12-04). "My call" marks a choice the owner has not made.

## Why

- A dispatcher learns that a load is running late when the broker calls.
- Accounting opens loads one by one to see that papers are in (the menu number on Papers complete is a stand-in).
- Problem brokers are known only by memory; there is no rating, credit state or average rate.

## Goals

1. Broker card: credit and factoring approval, credit limit, internal rating, average rate, load history numbers.
2. A warning on the load form when a risky broker is picked.
3. Notifications in the app (bell with a count, a "Needs attention" page) and Web Push to the phone and the desktop.
4. Kinds: upcoming appointment, late risk, missing rate confirmation, missing POD, all papers in, pending charges, driver available, expiring files and permits.

Not goals: email or SMS; push for drivers (they have no accounts); a factoring system connection; a rating by several people; mentions in comments.
It has failed if: a person gets a notification about a room or a load they may not see; the same event pushes twice; push is the only place a notice exists (it must also be in the app).

## Approaches

1. **Chosen (433, 434): a `notifications` table, written at once by the action that causes a notice, and by a sweep every minute for time-based notices.** One source for the bell, the page and push; read state and history; a dedupe key stops repeats. The owner asked for notices to come at once: an action-caused notice arrives in seconds, a time-based one within a minute.
2. Computed on open, with a push-only log. Less schema, but no read state or history, and the rules live in two places.
3. Everything from the sweep (first draft: every 5 minutes). One place for the rules, but an action-caused notice waits for the next run; refused by 434.
4. Database triggers. Instant writes, but a trigger cannot send push, and time-based kinds still need the sweep.

## A. Brokers (point 9)

Migration adds to `customers` (my call on names):
- `credit_status text not null default 'unknown'` — `unknown | approved | pending | declined`; label "Credit".
- `factoring_status text not null default 'unknown'` — same values; label "Factoring approval" (the factor agreed to buy this broker's invoices).
- `credit_limit_cents bigint` — null means not set.
- `rating smallint` — 1 to 5, null means not rated.

Average rate and history are read, not stored: a function `customer_stats(p_org, p_customer)` over delivered, not cancelled loads of the last 90 days and of all time: load count, gross (`rate_cents` plus approved charges, as reports count it), loaded miles, all-mile RPM, average days to pay (from invoice to payment, where both dates exist), open (unpaid) amount. It is a card-only read and is not added to the customer list.
The list gets two columns from stored data only: Rating and Credit (my call).

Warning on the load form (my call): after picking a customer, a line under the field when the customer is "Do not use", credit or factoring is "Declined", the rating is 1, or the open amount is over the credit limit. It warns and does not block (company answers 2026-11-16: block only where the rules say block). The "Do not use" block that `0027` already enforces stays as it is.

## B. Notifications (point 11 and the missing part of 10)

### Table

`notifications`: the usual columns (`id`, `organization_id`, `created_at`, `updated_at`, RLS, `prevent_org_change()`), plus `user_id` (the member it is for), `kind`, `entity_type`, `entity_id`, `title`, `body`, `href`, `dedupe_key`, `due_at` (the moment it is about, for sorting), `read_at`, `pushed_at`, `resolved_at`, `archived_at`.
Unique `(organization_id, user_id, dedupe_key)`. A member reads only their own rows; nobody writes from the client except marking read.
`push_subscriptions`: `user_id`, `endpoint`, `p256dh`, `auth`, `user_agent`, `last_ok_at`, `failed_count`, `archived_at`; owned by the user (personal setting, `requireSession()`, no audit, like the theme). An endpoint answering 404 or 410 is archived.
`notification_settings`: per user, a list of kinds turned off and a push on/off switch. Personal, no audit.

### At once, from the action (434)

The server action that causes an action-caused notice calls `notifyNow(...)` (`src/lib/notifications/`) after its own success and audit: it writes the rows (upsert by `dedupe_key`) and sends the push before the action returns. A failure there is logged by code only and never fails or undoes the action; the sweep's next run finds the same condition and repairs it (the dedupe key stops a second push).

### Sweep, every minute (434)

`POST /api/notifications/sweep` with `Authorization: Bearer <CRON_SECRET>` (same guard as `/api/telematics/sync`, `src/lib/telematics/cron-auth.ts`). Scheduled by `pg_cron` every minute from `supabase/cloud/schedule-notifications.sql`, like `schedule-sync.sql`; documented in `docs/deployment.md`. Every minute is the shortest a schedule can run without a paid plan.
For every room: run the time-based rules and re-check the action-caused ones, upsert by `dedupe_key`, mark `resolved_at` on notices whose condition is gone (they leave the bell), then send push for rows not yet pushed. A room is claimed for one run at a time, like the telematics sweep.

### Rules and who gets them

The pure rules live in `src/lib/notifications/rules.ts` with tests; times use the stop's place time zone. Recipients are members with the module right; "the load's dispatcher" is the load's dispatcher member, and when there is none, every member with `dispatch` edit (my call).

| Kind | When | Sent | To |
| --- | --- | --- | --- |
| Appointment soon | Pickup or delivery window opens in 2 hours or less and the stop has no arrival | Sweep | Load's dispatcher |
| Late risk | See below | Sweep | Load's dispatcher |
| Rate confirmation missing | Load is booked or later and has no rate confirmation document 1 hour after booking | Sweep | Load's dispatcher |
| POD missing | Delivered 24 hours ago and no POD | Sweep | Members with `accounting` |
| All papers in | The load enters Papers complete (the document upload or status change that completes it) | At once | Members with `accounting` |
| Pending charge added | A pending charge is added to a load | At once | Load's dispatcher and members with `accounting` |
| Pending charge waiting | A pending charge is still undecided 24 hours later | Sweep | Load's dispatcher and members with `accounting` |
| Driver available | The driver's next available time is in 2 hours or less and nothing is queued after the current load | Sweep | Driver's dispatcher |
| File expiring | A company file or a permit document with `expires_on` in 30 days or less (again at 7 days and on the day) | Sweep | Members with the folder's module (safety for safety folders) |

The hours and days above are my calls; each is a constant in `rules.ts`, not a setting.

### Late risk (decision 432)

For a stop of an active load that has no arrival yet and whose window closes within the next 12 hours:
- With a fresh truck position (from the telematics positions, 15 minutes old or less) and road ETA on (`roadEtaEnabled()`): ETA = now + Apple road time from the position to the stop. Late risk when ETA is after the window close minus 30 minutes. Apple is asked at most once per stop per 10 minutes (434) (cache by load stop), and not at all when the straight-line distance alone already makes it late or plainly on time (my call, to save calls).
- Without a fresh position or with ETA off: the time rule. Late risk when the window opened and the stop has no arrival, or when 2 hours before a pickup the load is not yet Dispatched.
The notice says which way it was found ("ETA 3:40 PM by road", "no truck position").
The ETA call reuses `src/lib/maps` and its limits (`src/lib/maps/limits.ts`); Apple refusals fall back to the time rule.

### Push

Web Push with VAPID through the `web-push` package (new runtime dependency: it signs and encrypts push messages to the standard; writing that by hand is a security risk).
- A service worker `public/sw.js`: shows the notice, opens `href` on a click. Registered only after the user turns push on.
- Profile › Notifications: turn push on for this device, a test push, the list of kinds with switches.
- Env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a `mailto:` of the company). Unset: push is off and the page says so; the app part works.
- iPhone: push works only for the app added to the home screen (iOS 16.4+); the profile page says so.
- A push holds the title and a short body only, never money amounts or personal data beyond a load number and a city (my call: a phone lock screen is public).

### Screens

- A bell in the top bar with the unread count (only unresolved, unarchived rows of the active room).
- `/notifications` ("Needs attention"): tabs Open and All; each row with its kind, title, time, link and "Mark read"; "Mark all read". Paged, newest due first.
- Every link checks the right again when opened (the page guard), so an old notice never opens a page the member may no longer see.

## Rights and rules

Reading notices: only one's own, and only in the active room (explicit `organization_id` filter). The sweep uses the admin client from `src/lib/notifications/` — this folder is added to the list in `AGENTS.md` where `createAdminClient()` may be imported (my call; the sweep has no session).
The broker fields are edited with the `customers` edit right and written to the audit log.

## Calls after the builder check (all my calls)

1. **A condition that clears and comes back.** The dedupe key names the thing, not the moment: `late:<stop id>`, `papers:<load id>`, `charge_wait:<charge id>`, `expiry:<item>:<30|7|0>`. Each key is pushed at most once. When the condition comes back, the row's `resolved_at` is cleared and it is unread again, so it is back in the bell, but no second push. A late risk that clears and returns therefore stays silent on the phone (the bell shows it).
2. **The recipient changes.** The bell and the page read only rows whose kind the member may still see: the read query joins the member's current rights (the kind's module at "view") and the load's current dispatcher for dispatcher kinds. On each run the sweep archives rows of members who left the room or lost the right, and moves dispatcher rows to the new dispatcher. "Members with `accounting`" means the view right.
3. **Expiry dates covered.** Company files (`expires_on`), safety compliance items (`compliance_items.expires_on`: permits, insurance, registrations) and the driver's CDL and medical card (`cdl_expires_on`, `medical_card_expires_on`). Load documents of kind permit get a nullable `expires_on` in this migration and a date field on upload and edit for that kind only (trip permits are what the colleague asked about). Safety kinds go to members with `safety`; company files to members with the folder's module.
4. **Two rooms.** Rows are written for every room the member belongs to. The bell and the page show the active room only. A link in a push goes to `/notifications/<id>`: it checks the member still belongs to that room and has the right, makes that room active (the same action as the room switcher) and redirects to the notice's page.
5. **"All papers in".** It follows the same definition as the Papers complete tab and its menu number (`ready_to_bill` and `papersMissing`, where a pending document counts). `notifyNow` is called by every path that can complete the papers: the dispatcher's upload, the driver's upload through the public link (the route handler calls it after the upload is stored) and the document review. A rejected document that drops the load out of the tab resolves the notice.
6. **The rate confirmation clock** starts at the load's first "booked" entry in its status history, or at `created_at` when there is none. Cancelled and TONU loads are left out, as are delivered loads.
7. **A quiet start.** On the first sweep for a room (no earlier sweep recorded), every condition already true is written as a row with `pushed_at` set and no push sent: it is in the bell, not on the phone. From then on, new conditions push. No backfill step is needed in the release notes.
8. **Broker fields apply to every customer.** A shipper that pays us directly carries the same credit risk; there is no customer type column to split on.

## Left to the builder

Names of functions and files beyond those above, the exact text of notices, the look of the bell, the index set, how the room claim is stored.
