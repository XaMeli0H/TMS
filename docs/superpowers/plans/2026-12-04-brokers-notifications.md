# Brokers and notifications — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group 6 of the colleague's points (9, 11 and the missing part of 10): broker credit, rating and stats with a warning on the load form; notifications in the app and by Web Push, action-caused ones at once and time-based ones from a sweep every minute.

**Architecture:** One migration (0049) carries every schema change. Rules are pure functions in `src/lib/notifications/rules.ts`; two writers share one store function: `notifyNow` called from actions, and the minute sweep `POST /api/notifications/sweep`. Push goes out through `web-push` from the same store step.

**Tech Stack:** Next.js 16, Supabase Postgres + pg_cron, Vitest, Playwright, `web-push` (new runtime dependency: VAPID signing and payload encryption to the Web Push standard).

**Spec:** `docs/superpowers/specs/2026-12-04-brokers-notifications-design.md` (approved, decision 435). Decisions 431–434 are in its header.

## Global Constraints

- No commits. Each task ends with green tests and a line in the report.
- Migration `supabase/migrations/20261204100000_0049_brokers_notifications.sql`; 0001–0048 are not edited. Copied functions and views start from their latest version.
- New tables: `id`, `organization_id`, `created_at`, `updated_at` with `set_updated_at()`, row security, `prevent_org_change()`; clients select only; writes through definer functions or the service role.
- Actions: guard first line, only `ActionError(code)`, `recordAuditEvent` on success. Personal settings (push subscription, kind switches, mark read) use `requireSession()` and no audit.
- Every read filtered by the session room's `organization_id`; forms through `useFormAction`.
- `createAdminClient()` is allowed in the new `src/lib/notifications/` folder: add it to the list in `AGENTS.md`.
- UI text English, sentence case, no "!"; colour tokens only; "today" is `todayIn(tz)`; money in `_cents`, miles in `_mi`.
- Push payload: title and short body only, a load number and a city at most; never amounts or names of people.
- Constants in `rules.ts` (spec values): appointment soon 2 h; rate con missing 1 h after booking; POD missing 24 h after delivery; pending charge waiting 24 h; driver available 2 h; expiry at 30, 7 and 0 days; late risk window 12 h, margin 30 min, fresh position 15 min, Apple ETA at most once per stop per 10 min.
- Database, seed and e2e run only on the owner's machine (`npm run qa` resets the local database).

## Review Focus

1. A member who lost the accounting right, or a load moved to another dispatcher: the old notice is gone from the bell at once (Task 1 `rights at read`, Task 4 `reassigned`).
2. The first sweep of a room with old overdue PODs: rows appear, no push is sent (Task 4 `quiet start`).
3. The same condition found by `notifyNow` and then by the sweep a minute later: one row, one push (Task 4 `one push`).
4. A late risk with Apple refusing or no truck position: the time rule answers and the notice says "no truck position" (Task 3 `eta fallback`).
5. A push endpoint answering 410: the subscription is archived and the run goes on for the other devices (Task 5 `gone endpoint`).

---

### Task 1: Migration 0049 and types

**Files:** Create the migration; modify `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `docs/deployment.md`, `AGENTS.md`; create `supabase/cloud/schedule-notifications.sql`; test `src/lib/audit/mapping.test.ts`.

**Produces (SQL):**
- `customers` plus `credit_status`, `factoring_status` (`text not null default 'unknown'`, check in `unknown, approved, pending, declined`), `credit_limit_cents bigint check (>= 0)`, `rating smallint check (between 1 and 5)`; copy `customer_save` (or whatever function or view writes and lists customers today) to take and return them.
- `customer_stats(p_org uuid, p_customer uuid)` (security invoker, `customers` view right): rows for `'90d'` and `'all'` with `loads int, gross_cents bigint, loaded_mi numeric, all_mi numeric, rpm_all_cents bigint, avg_days_to_pay numeric, open_cents bigint`; delivered, not cancelled loads; gross = `rate_cents` + approved charges, the same sum the reports use.
- `load_documents.expires_on date` (nullable; only for kind `permit`, check); `document_add` and the document update take it.
- `notifications` (spec section B) with unique `(organization_id, user_id, dedupe_key)`; select policy: own rows only.
- `push_subscriptions` (unique `endpoint`), `notification_settings (user_id unique per org, muted_kinds text[] not null default '{}', push_enabled boolean not null default false)`; own rows only.
- `notification_runs (organization_id unique, last_run_at, claimed_until)` and `claim_notification_sweep(p_org) returns boolean` (service role; refuses while `claimed_until > now()`, claim 55 s, like `claim_telematics_sync`). A room with no row has never been swept (quiet start).
- `notification_mark_read(p_ids uuid[])`, `notification_mark_all_read(p_org)` (definer, own rows only).
- View `notification_inbox` (security_barrier): own, unarchived rows whose kind the member may still see now (kind → module at view; dispatcher kinds also need the member to be the load's current dispatcher, or any `dispatch` edit member when the load has none).
- `audit_required_rights`: customer field changes under `customers`.
- `schedule-notifications.sql`: pg_cron job every minute calling `/api/notifications/sweep` with the Vault secret, a copy of `schedule-sync.sql`'s pattern.

- [ ] Failing type and audit mapping tests, then the migration with a self-check that removes its own rows
- [ ] qa-rls cases: `own notices only`, `rights at read`, `other room`, `subscription own only`, `stats needs customers view`, `rating range`, `permit expiry only for permit`
- [ ] `docs/deployment.md`: VAPID env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`), the new schedule file, release order (migration, then app, then the schedule)
- [ ] Static checks; the database run waits for the owner

### Task 2: Brokers on screen

**Files:** Modify `src/lib/customers/model.ts`, `src/lib/customers/form.ts`, `src/lib/customers/list.ts`, `src/lib/actions/customers.ts`, the customer form and detail components under `src/app/(app)/customers/`, the load form's customer field; create `src/lib/customers/risk.ts` with tests.
**Produces:** `CREDIT_STATUSES` (`unknown` "Not checked", `approved` "Approved", `pending` "Pending", `declined` "Declined"), `customerRisk(c: { status, credit_status, factoring_status, rating, credit_limit_cents }, openCents: number | null): string[]` (warning lines, empty when none).
- [ ] Tests first: "Do not use" → `"Marked do not use"`; credit declined → `"Credit declined"`; factoring declined → `"Factoring declined"`; rating 1 → `"Rated 1 of 5"`; open 1 000 01 over a 1 000 00 limit → `"Open $1,000.01 is over the $1,000.00 limit"`; null limit → no limit line
- [ ] Form fields (Credit, Factoring approval, Credit limit, Rating), list columns Rating and Credit, card block "Last 90 days / All time" from `customer_stats`
- [ ] Load form: after a customer is picked, the warning lines under the field (warn, do not block); the load picker returns the four fields and the open amount
- [ ] Green tests

### Task 3: Notification rules

**Files:** Create `src/lib/notifications/{kinds,rules,eta}.ts` with tests.
**Produces:**
- `NOTIFICATION_KINDS`: `appointment_soon, late_risk, rate_con_missing, pod_missing, papers_complete, pending_charge_added, pending_charge_waiting, driver_available, file_expiring`, each with `{ module, label, sent: "now" | "sweep", toDispatcher: boolean }`.
- `type Notice = { kind, entityType, entityId, title, body, href, dedupeKey, dueAt, recipients: { dispatcherOfLoad?: string; module?: ModuleKey } }`.
- `evaluateRoom(snapshot: RoomSnapshot, now: Date): Notice[]` (pure; `RoomSnapshot` is the read model Task 4 fills: active loads with stops, windows, place time zones, documents, booked time, pending charges, drivers' next availability and queue, and expiring items: company files `expires_on`, `compliance_items.expires_on`, drivers' `cdl_expires_on` and `medical_card_expires_on`, permit documents' `expires_on`; safety items go to `safety`, company files to the folder's module).
- `dedupeKey` forms from spec "Calls" 1: `late:<stopId>`, `papers:<loadId>`, `charge_wait:<chargeId>`, `expiry:<itemType>:<itemId>:<30|7|0>` and similar for the rest.
- `lateRisk(stop, position | null, eta: { seconds: number } | null, now): { late: boolean; how: "eta" | "time" ; text: string }`; `needsEtaCall(stop, position, lastCallAt, now): boolean` (fresh position, 10 min since last call, straight line not decisive).
- `bookedAt(load, auditRows)`: first audit event setting status `booked`, else `created_at`.
- [ ] Tests first: window opens in 1 h 59 min → appointment soon, 2 h 01 min → none; ETA 30 min before close → none, 29 min → late; no position → `how: "time"` and text `"no truck position"` (`eta fallback`); cancelled and TONU loads give nothing; a pending document counts toward papers complete; expiry 30 / 7 / 0 days give three keys, 31 days none; times read in the stop's time zone across a DST change
- [ ] Code, green

### Task 4: Store, notifyNow and the sweep

**Files:** Create `src/lib/notifications/{store,snapshot,sweep,notify-now}.ts` with tests, `src/app/api/notifications/sweep/route.ts`; modify `src/lib/auth/public-paths.ts` (the sweep path, exact match), `src/lib/actions/documents.ts`, `src/lib/actions/pending-charges.ts`, the driver upload path under `src/lib/documents/`.
**Interfaces:**
- `storeNotices(org: string, notices: Notice[], o: { quiet: boolean }): Promise<{ created: number; pushed: number }>` — expands recipients to user ids (members with the module at view; the load's dispatcher member, else `dispatch` edit members), drops muted kinds, upserts by key (a returning condition clears `resolved_at` and `read_at` but never pushes again), calls `sendPush` for rows with `pushed_at` null unless `quiet`, in which case it sets `pushed_at` without sending.
- `notifyNow(org: string, kinds: NotificationKind[], entity: { type: "load"; id: string }): Promise<void>` — builds a one-load snapshot, evaluates only those kinds, stores; catches everything and logs a code only.
- `sweepRoom(org: string, now: Date)`: claim, snapshot, evaluate, store (`quiet` when the room has no earlier run), resolve rows whose key is no longer produced, archive rows of members who left or lost the right, move dispatcher rows to the current dispatcher, record the run.
- Route: `GET`/`POST`, `cronSecretMatches` guard, `no-store`, answers room ids and counts only.
- [ ] Tests first: `one push` (notifyNow then sweep → one row, one push), `quiet start`, `reassigned`, muted kind gives no row, a failing `notifyNow` does not fail `confirmDocumentUpload`
- [ ] Calls: `confirmDocumentUpload`, `reviewDocument`, the driver upload confirm → `notifyNow(["papers_complete"])`; `addPendingCharge` → `notifyNow(["pending_charge_added"])`
- [ ] Green tests

### Task 5: Push

**Files:** `npm i web-push` and `@types/web-push` (dev); create `src/lib/notifications/push.ts` with tests, `public/sw.js`, `src/lib/actions/push.ts`.
**Interfaces:**
- `pushConfigured(env?): boolean`; `sendPush(subs: PushSub[], payload: { title: string; body: string; url: string }): Promise<{ sent: number; gone: string[] }>` — TTL 1 hour, urgency high; 404/410 → endpoint in `gone` (caller archives); other errors count `failed_count`, archive at 5.
- Actions (`requireSession()`, no audit): `savePushSubscription(json)`, `removePushSubscription(endpoint)`, `sendTestPush()`, `saveNotificationSettings(form)`.
- `sw.js`: `push` → `showNotification(title, { body, data: { url }, icon: "/icons/…" })`; `notificationclick` → focus an open tab or open `url`. No caching of pages.
- [ ] Tests first: `gone endpoint` (one 410 among three → two sent, one gone, no throw); payload over 3 000 bytes is cut; unset VAPID → `pushConfigured()` false and `sendPush` sends nothing
- [ ] Green tests

### Task 6: Screens

**Files:** Create `src/app/(app)/notifications/page.tsx`, `src/app/(app)/notifications/[id]/route.ts` (or page), `src/components/notifications/{bell,inbox,push-settings}.tsx` with tests; modify `src/components/shell/app-shell.tsx` (bell in the top bar), `src/app/(app)/settings/profile/` (Notifications section), `src/app/(app)/settings/sections.ts`.
- Bell: unread count of the active room from `notification_inbox` (`read_at is null and resolved_at is null`), "99+" over 99; links to `/notifications`.
- `/notifications` "Needs attention": tabs Open and All, rows with kind label, title, body, due time in the room's zone, "Mark read", "Mark all read"; 50 a page, `due_at desc, id`.
- `/notifications/<id>`: own row check, room membership and right check, switches the active room like the room switcher, redirects to `href`; otherwise to `/notifications` with "This notice is no longer available".
- Profile › Notifications: push on this device (asks permission, registers `sw.js`, saves the subscription), "Send a test", the iPhone note ("On iPhone, add TMS to the home screen first"), kind switches; "Push is not set up" when `pushConfigured()` is false.
- [ ] Component tests first: count 0 hides the badge, 100 shows "99+"; a notice for a lost right is not listed; settings show the iPhone note
- [ ] Green tests

### Task 7: Seed, e2e, release note, request document, full checks, one review, one fix pass

**Files:** seed (a broker with declined credit and rating 1, a few notices for the demo dispatcher), `e2e/notifications.spec.ts`, `e2e/customers.spec.ts` (extend), release note in the existing release notes place (`src/lib/releases/`), `docs/requests/2026-11-30-colleague-13-points.md` (points 9, 10, 11 status, group 6 line).
- [ ] e2e: pick the risky broker on a new load → warning lines shown, save still works; upload the last missing paper → accounting user sees the bell count go up and the notice opens the load; mark all read → count 0
- [ ] `npm run lint`, `npm run typecheck`, `npm test` here; `npm run qa` (database, qa:rls, e2e) on the owner's machine
- [ ] One review of the whole group on the strongest model, one fix pass, checks again
