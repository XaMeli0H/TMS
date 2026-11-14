# Phase 2 — Loads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Loads with stops, charges, room-and-month numbering, two independent status fields and an append-only status history; the Loads screen of the approved mockup (tabs, filters, grid, footer totals, CSV export), the shared load card that Live map will reuse in Phase 3, and the create/edit dialog — seeded and checked end to end as an ordinary dispatcher.

**Architecture:** One migration (`0008`) holds the tables, the number counter, definer views for the grid and card, and — added in Task 3 — the triggers and RPC functions that are the only way status, stop stamps and status events change. Clients may write load header, stop and charge columns only through `save_load()` / `assign_load()` (security invoker, so RLS applies); status, billing and stamps change only through `advance_load()`, `step_back_load()`, `cancel_load()` and `set_load_billing_status()` (security definer with explicit rights checks, because those columns are not granted to clients). A pure TypeScript status machine in `src/lib/loads/` drives the UI and is mirrored step for step in SQL; a live walk in `qa:rls` proves they agree.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Tailwind CSS 4, Supabase (Postgres 17, RLS) via CLI 2.105.0, vitest, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-11-14-tms-design.md` (read 5.3–5.11, the «Грузы» part of 5.6 with both status fields, 7, 8, 10а items 2, 3, 4, 6, 7). Contracts: **the code as built** (where a plan differs, the code wins), then the reconciled Phase 1 plan's "Produces" blocks for Phase 1 Tasks 2–7, the rulings in `.superpowers/sdd/2026-11-14-phase-0-foundation/progress.md`, `.superpowers/sdd/2026-11-14-phase-1-master-data/progress.md`, `.superpowers/sdd/phase-1-notes.md` and `.superpowers/sdd/phase-2-notes.md`. Phase 1 Task 1 exports are listed in `.superpowers/sdd/2026-11-14-phase-1-master-data/task-1-report.md` (use its "Fix round 1" signatures when present). Look: `docs/design/approved-shell-loads-live.html` (`.tabs`, `.filters`, table, `.foot`, `.detail`, `.dh`, `.stop`, `.mk`, `.kv`, `.tot`, `.acts`).

**Precondition (branch):** Phase 2 is built on a branch that contains Phase 0 complete (Tasks 1–9: seed users, `e2e/helpers.ts`, Playwright `webServer`), Phase 1 complete (Tasks 1–7: migrations `0002`–`0007`, seed master data) and the branch `phase-3-early` merged (`src/lib/dispatch/{distance,eta,trip,kpis}.ts`, `src/lib/telematics/`). Check all three before Task 1; stop and report if one is missing.

## Global Constraints

Carried over verbatim from Phases 0 and 1 and the rulings:
- **Never commit or push.** The owner has not asked for commits. End each task by reporting changed paths; the coordinator stages a checkpoint.
- **Never touch `/Users/ruslan/Projects/kepwise` except to read it**, and never touch its Docker containers or ports 3000, 3100, 54320–54329. TMS uses ports: Next 3200; Supabase API 55321, DB 55322, shadow DB 55320, pooler 55329.
- Before writing Next.js code, read the relevant guide under `node_modules/next/dist/docs/`. Next 16 uses `src/proxy.ts`, not `middleware.ts`; a page's `searchParams` is a `Promise` (await it). React 19: component return types are `ReactNode` (no global `JSX` namespace); functions never cross the server→client boundary as props (server actions excepted).
- UI text is English only: short, sentence case, no exclamation marks. US conventions: miles, gallons, USD, 2-letter state codes.
- Money is integer cents (`bigint`, `_cents`). Distances are miles (`numeric(10,1)`, `_mi`). Timestamps are `timestamptz`.
- "Today" on the server is `todayIn(tz)`. `new Date().toISOString().slice(0, 10)` is forbidden.
- Every application table: `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references public.organizations (id) on delete cascade`, `created_at`, `updated_at` with the trigger `<t>_set_updated_at before update … execute function public.set_updated_at()`, RLS enabled, policies written with the helper functions, and the trigger `<t>_prevent_org_change before update … execute function public.prevent_org_change()`. No hard deletes: archive with `archived_at`. Each migration is wrapped in `begin; … commit;` and ends with an in-migration self-test block in the style of `0002_trucks.sql`. (Phase 2 exceptions, accepted: `load_status_events` is append-only without `updated_at`; `load_number_counters` is keyed `(organization_id, period)`; stops and charges of a load are deleted and re-created on edit.)
- Every server action that changes data calls its guard — `assertModule(...)` for room data — as its first statement, before reading the form or any other work (`src/lib/qa/action-guards.test.ts` enforces it), throws only `ActionError(code)`, and calls `recordAuditEvent(...)` on success. Read-only actions (picker searches) still start with the guard and are not audited. Every error code used exists in `src/lib/errors/messages.ts`; reuse existing ones (`stale_record`, `not_found`, `forbidden`, `invalid_input`, `required`).
- List and record pages guard with `requireModule(module, "view")` and gate every edit control with `hasModuleAccess(session, module, "edit")`; a page guard never demands "edit".
- Every read of room data is bound to the active room. Each query on a room table or view filters explicitly by `organization_id = <the session's active room>` (lists, counts, detail loaders, change feeds, exports, pickers, search actions, database functions called from the app). RLS says whether the user may see a row; it does not say which room is on screen — a member of two rooms, or a platform admin, would otherwise see rooms mixed. The shared list layer takes `organizationId` as a mandatory argument; a scanner test in `src/lib/qa/` checks reads of registered room tables and views, and each new table or view is added to its registry (`ROOM_TABLES`).
- `createAdminClient()` may be imported only from files under `src/lib/platform/`, `src/lib/actions/platform*.ts`, `src/lib/actions/team.ts`, `src/lib/telematics/`, and `scripts/`.
- Colours only through the tokens in `src/app/globals.css`. No hex, `rgb()`, `hsl()` or Tailwind palette classes (`bg-zinc-100`, `text-red-500`) anywhere else.
- No new runtime dependency without a line in the task report saying why.
- Demo data is fictional. Nothing from `untitled folder/` may be copied into seed, tests or docs.
- Growing tables are read page by page with an explicit order. `.update()` and `.delete()` check affected rows when logic depends on them.
- Default deny: the baseline (0001 §1) revokes default privileges, including EXECUTE on functions from PUBLIC. Every migration grants explicitly in the style of 0001 §7 / 0002: `revoke all on table … from public, anon, authenticated`, then column-list `grant insert (…)` / `grant update (…)` and `grant select` to `authenticated`, `grant all … to service_role`; every view `revoke all … from public, anon, authenticated` + `grant select … to authenticated`; every function `revoke all on function … from public, anon, authenticated` and then `grant execute` only to the role that calls it (`authenticated`, or `service_role`); trigger functions get no grant. `src/lib/qa/migrations.test.ts` checks, for every table with `organization_id`: RLS, a policy, both triggers (`prevent_org_change` also on tables without `updated_at`), a grant to `authenticated` (or a `-- no client access: <reason>` line right above `create table`) and a `CASES` entry; it forbids `auth.uid()` (use `verified_uid()`) and any grant to `anon` or `public`.
- Owner-rights (`security definer`) functions and views: each checks the caller's room and module itself (the room passed in or the row's room, against `module_org_ids` / `edit_org_ids` — never "any room the caller is in"), sets `search_path = ''` and names every relation and function with its schema (`public.<t>`, `auth.uid()`, `extensions.<f>`), revokes from `public, anon` and is granted only to `authenticated` (or `service_role` when that is the caller). Every view exposes `organization_id`.
- Memberships are inserted only through the service client (`src/lib/platform/invites.ts`; seed scripts under `scripts/`). Audit inserts must not chain `.select()`.
- A reference to another row of the room is a composite FK `(organization_id, x_id) references x (organization_id, id)`; every referenced table gets `unique (organization_id, id)`.
- Row types in `src/types/database.ts` are `export type X = { … }` (the file's style), appended inside `// ── Phase 2 Task N … ──` / `// ── end Phase 2 Task N ──` delimiters, and mirror the migration one to one; `timestamptz` → `string`, `int`/`numeric`/`bigint` → `number`, nullable → `| null`, enum columns typed by their union.
- Every edit form posts the row's raw `updated_at` string; a stale write is refused with `stale_record`. Forms never lose input: a failed action returns `FormState.values` (`@/lib/masterdata/form`).
- Lists and their CSV export share one `ListSpec`, one `FilterDef[]` and `planList()`; the grid schema is always `gridSchemaFor(spec, filters)`, used alike by `parseGridState(searchParams, schema)`, `gridHref(pathname, schema, state, patch)`, `DataGrid` (`schema` prop) and the export route. Every `ColumnDef` whose `cell` is not a plain string or number has `csv`. URLs: list `/<entity>?tab=…&sort=…&f.<key>=…&q=…&page=…` (a date filter is `f.<key>=YYYY-MM-DD..YYYY-MM-DD`, either side may be empty); record `&id=<uuid>`; create `?new=1`; edit `?edit=<uuid>`; export `/<entity>/export?<same grid params>`.
- Model, form, list and other pure modules (`src/lib/loads/*` except `queries.ts`) import nothing server-only: client forms and the seed script (run by `tsx`) import them.
- qa-rls: each table gets a `CASES` entry `{ table, module, insertRow(orgId, ctx), patch, prepare?(ctx) }` for the generic matrix — `insertRow` is synchronous and returns a fresh row on every call (the matrix inserts several rows per room); `prepare` (added by Task 1 to `scripts/qa-rls.mjs`) is awaited once before the matrix and creates parent rows the matrix needs — or `{ table, module, custom(ctx), sweep: true }` for bespoke rules (`sweep: true` on every custom case whose table references `loads`). `ctx = { svc, anon, A, B, u: { ownerA, viewerA, memberA, adminA, ownerB, platform }, check(label, fn), expect: { denied(res, codes = ["42501"]), ok, rows, atLeast, count, none, includes, equals } }`; `viewerA` has view on every case module, `memberA` on none (change it through `ctx.svc` and restore it).
- A module's `built` flag in `src/lib/rights/modules.ts` flips to `true` in the task that lands its screen.

Added by Phase 2:
- Migration file: `supabase/migrations/20261114140000_0008_loads.sql` (after Phase 1's `0002`–`0007` at `20261114130000`–`130500`; Task 1 creates it, Task 3 appends a "Behaviour" section inside the same `begin; … commit;`). Functions follow the default-deny and owner-rights rules above.
- Clients never write `loads.status`, `billing_status`, `load_number`, `delivered_at`, `cancelled_at`, `load_stops.arrived_at`, `departed_at`, `loads.updated_at`, or any row of `load_status_events`, `load_documents`, `load_number_counters`. Those columns are not granted; only Task 3's functions and triggers (and the seed, as `service_role`) write them.
- Every status or billing change made by a person writes exactly one `load_status_events` row, written only by the trigger `log_load_status_change()`. The trigger skips the `service_role` (`current_setting('role', true) = 'service_role'`, which a definer function does not change): the seed writes its replayed history itself. Database triggers that refuse things bind only `authenticated` (invoker triggers test `current_user`, definer triggers `current_setting('role', true)`), like Phase 1's guards.
- Telematics never moves a load's status and never stamps `arrived_at` / `departed_at` (spec 10а.3). Phase 2 writes only `source = 'manual'`; an arrival or departure time entered in the status dialog is a person's entry.
- `LoadStatus` and the other load unions live in `@/types/database`; `src/lib/telematics/simulator.ts` re-exports `LoadStatus` from there. Distance has one source: `greatCircleMiles`, `ROAD_FACTOR`, `EARTH_RADIUS_MI` in `src/lib/dispatch/distance.ts`; `src/lib/loads/miles.ts` imports them and never defines a second haversine.
- New tables and views are added to `ROOM_TABLES` (the room-read scanner's registry in `src/lib/qa/`) in the task that creates them; every app read of them has `.eq("organization_id", session.organization.id)` (or passes `p_org` to a function that filters by it).
- Status labels: Booked, Assigned, En route to shipper, At shipper, Loaded, En route to receiver, At receiver, Delivered, Cancelled. Billing labels: Not ready, Missing paperwork, Ready to bill, Billed, Paid.
- Appointment windows and actual arrival/departure times are entered and shown in the stop's place time zone; everything else in the room's (`session.timezone`).
- An entered step time is at most 5 minutes in the future and not earlier than the latest time already stamped on the load; `occurred_at` holds it, `recorded_at` and `actor_id` hold when and by whom it was recorded.
- Rate per mile = (linehaul + fuel surcharge) ÷ loaded miles; detention, lumper, storage and misc never count.
- Customer and place pickers are the searchable `Combobox`; search runs on the server, at most 20 matches, `%` and `_` taken literally.
- Load URLs add card dialogs: `?id=<uuid>&status=1` (update status), `&cancel=1`, `&assign=1`. Every load action posts `returnTo` (through `safeNextPath`) so the same card and dialogs work on `/loads` and, in Phase 3, on `/live`.
- Billing status changes need `loads: view` **and** `accounting: edit` (spec 10а.7); everything else that writes needs `loads: edit`.
- No Documents section, no "Message driver" button, no ETA or miles-left placeholders (spec 10а.7; Phase 3 fills the named extension points).

## Review Focus

1. Two dispatchers press the next step, or save an edit, on the same load at the same moment: exactly one wins; the other sees "Someone else changed this record…" with their input kept, and the history holds one event, not two. (Task 3 qa-rls case, Task 8 e2e)
2. A load created at 23:59 and another at 00:00 on the first of the month in the room's time zone (not UTC): `2611-…` then `2612-00001`; each room counts on its own; past 99999 the number grows instead of being cut. (Task 1 qa-rls case)
3. Editing stops after the truck left the shipper: visited stops cannot be removed, reordered, retyped or moved to another place, and no stop can be slipped in before the current one; appointments, references and later stops stay editable. (Task 2 test, Task 3 qa-rls case)
4. An appointment window that spans a daylight-saving change, or a time that does not exist: stored correctly in UTC from the place's zone and shown back unchanged; a non-existent time is a field error; 01:30 on the fall-back night means the first 01:30. (Task 2 test)
5. A driver terminated, or a truck or trailer archived, after the load was assigned: the card still shows them, flagged; forward steps are refused with a clear message until reassigned; step back, cancel and reassign still work; pickers no longer offer them. (Task 3 qa-rls case, Task 6 test)

Also pinned by task tests, not repeated here: a five-stop load (Task 2, 3), cancelling a delivered load (Task 2, 3), negative or fractional-cent money (Task 2, 3), a stop at a place without coordinates (Task 2, 7), an arrival recorded after the fact or in the future (Task 2, 3, 6, 8), a customer list too long for a select (Task 3, 5).

---

### Task 1: Schema, numbering, grid views, RLS and types

**Files:**
- Create: `supabase/migrations/20261114140000_0008_loads.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `scripts/qa-rls.mjs` (optional `prepare(ctx)` hook only), `src/lib/telematics/simulator.ts` (replace the local `LoadStatus` union with `export type { LoadStatus } from "@/types/database";`), the room-read scanner's `ROOM_TABLES` registry in `src/lib/qa/` (confirm its file at dispatch time)
- Test: `src/lib/qa/migrations.test.ts` (existing scanner), `scripts/qa-rls.cases.mjs`, `src/lib/telematics/simulator.test.ts` (existing, must still pass)

**Interfaces:**
- Consumes: Phase 0 helpers `public.module_org_ids(text)`, `public.edit_org_ids(text)`, `public.verified_uid()`, `public.set_updated_at()`, `public.prevent_org_change()`, `organizations.timezone`, `profiles.full_name`; Phase 1 tables `customers` (`name`, `mc_number`, `status`, `archived_at`), `places` (`name`, `city`, `state`, `zip`, `timezone`, `lat`, `lng`, `is_banned`, `archived_at`), `drivers` (`driver_number`, `first_name`, `last_name`, `status`, `archived_at`), `trucks`, `trailers` (`unit_number`, `archived_at`), `organization_members` — each with `unique (organization_id, id)` (members: `organization_members_org_id_key`, Phase 1 Task 3); qa-rls case shape and `ctx` as in Global Constraints.
- Produces SQL tables (service columns implied: `id`, `organization_id`, `created_at`, `updated_at`):
  - `loads`: `load_number text not null check (load_number ~ '^\d{4}-\d{5,}$')`, `customer_id uuid not null`, `customer_ref text`, `status text not null default 'booked'` (9 values), `billing_status text not null default 'not_ready'` (5 values), `load_type text not null default 'spot'` (`spot|contract|dedicated|internal`), `dispatcher_member_id`, `sales_rep_member_id`, `driver_id`, `truck_id`, `trailer_id uuid`, `commodity text`, `weight_lb int check (between 0 and 100000)`, `loaded_mi`, `empty_mi numeric(10,1) check (between 0 and 10000)`, `loaded_mi_estimated`, `empty_mi_estimated boolean not null default false`, `notes text`, `delivered_at`, `cancelled_at`, `archived_at timestamptz`; length checks on free text as in `0002`. Constraints: `loads_load_number_key unique (organization_id, load_number)`; `unique (organization_id, id)`; composite FKs `loads_customer_fk`, `loads_driver_fk`, `loads_truck_fk`, `loads_trailer_fk`, `loads_dispatcher_fk`, `loads_sales_rep_fk` (→ `organization_members`); `loads_crew_required check (status in ('booked','cancelled') or (driver_id is not null and truck_id is not null))`; `loads_delivered_at_check check ((status = 'delivered') = (delivered_at is not null))`; same for `cancelled`; `loads_billing_after_delivery check (billing_status = 'not_ready' or status = 'delivered')`.
  - `load_stops`: `load_id uuid not null`, `sequence int not null check (sequence >= 1)`, `stop_type text not null` (`pickup|delivery`), `place_id uuid not null`, `appointment_start timestamptz not null`, `appointment_end timestamptz check (appointment_end is null or appointment_end >= appointment_start)`, `arrived_at`, `departed_at timestamptz check (departed_at is null or (arrived_at is not null and departed_at >= arrived_at))`, `reference`, `notes text`; `load_stops_sequence_key unique (load_id, sequence) deferrable initially deferred`; composite FKs to `loads` and `places`; `unique (organization_id, id)`.
  - `load_charges`: `load_id`, `kind text not null` (`linehaul|fuel_surcharge|detention|lumper|storage|misc`), `amount_cents bigint not null check (amount_cents >= 0)`, `description text`; composite FK to `loads`.
  - `load_status_events` (no `updated_at`; append-only; still gets `load_status_events_prevent_org_change`): `load_id`, `field text not null default 'status' check in ('status','billing_status')`, `from_status text`, `to_status text not null`, `stop_id uuid`, `occurred_at timestamptz not null default now()` (the time the step happened, may be entered), `recorded_at timestamptz not null default now()`, `actor_id uuid references auth.users on delete set null` (who recorded it), `source text not null default 'manual' check in ('manual','telematics')`, `note text`; composite FK to `loads`; `load_status_events_stop_fk (organization_id, stop_id) references load_stops (organization_id, id) on delete set null (stop_id)` (a stop un-reached by a step back may later be deleted by an edit).
  - `load_documents`: `load_id`, `kind text not null` (`rate_confirmation|bol|pod|lumper_receipt|other`), `file_path text not null`, `review_status text not null default 'pending'` (`pending|accepted|rejected`), `uploaded_by uuid references auth.users on delete set null`, `archived_at`. Table only, select grant only.
  - `load_number_counters`: `organization_id uuid not null references public.organizations (id) on delete cascade`, `period text not null check (period ~ '^\d{4}$')`, `last_value int not null`, `primary key (organization_id, period)`; `prevent_org_change` trigger; `-- no client access: written only by next_load_number()` (no grant to `authenticated`).
  - Storage (spec 5.9): private bucket `load-documents` (`insert into storage.buckets … on conflict do nothing`) and policies on `storage.objects` for that bucket where `(storage.foldername(name))[1]` is a room id: select in `module_org_ids('loads')`, insert in `edit_org_ids('loads')` (cast the room ids to text); no screen.
- Produces SQL functions: `next_load_number(p_org uuid, p_at timestamptz default now()) returns text` — security definer; period = `to_char(p_at at time zone <room timezone>, 'YYMM')`; `insert … on conflict do update set last_value = load_number_counters.last_value + 1 returning`; number = period `-` value padded to 5 digits, never truncated (`100000` stays 6 digits); execute granted to `service_role` only. Trigger `assign_load_number()` (definer, before insert on `loads`) always overwrites `new.load_number`; trigger functions revoked from `public, anon, authenticated`.
- Produces views, `security_invoker = false` on purpose (accepted ruling: a loads viewer sees driver, truck and customer names without those modules, spec 10а.6), each with `where l.organization_id in (select public.module_org_ids('loads'))`, each exposing `organization_id`, each `revoke all … from public, anon, authenticated; grant select … to authenticated`: `load_list` = `loads.*` + `customer_name`, `driver_name` (first + last), `driver_number`, `driver_status`, `driver_archived_at`, `truck_unit`, `truck_archived_at`, `trailer_unit`, `trailer_archived_at`, `dispatcher_name`, `first_pickup_{at,end,place_name,city,state,tz}`, `last_delivery_{at,end,place_name,city,state,tz}`, `current_stop_{id,sequence,type,place_name,city,state,tz,lat,lng,appointment_start,appointment_end}` (first stop with `departed_at is null`), `stop_count`, `total_cents` (0 without charges), `linehaul_cents`, `fuel_surcharge_cents`, `status_rank` (position in the status order); excludes archived. `load_stop_list` = `load_stops.*` + `place_name, place_city, place_state, place_timezone, place_lat, place_lng, place_is_banned`. `load_event_list` = `load_status_events.*` + `actor_name`.
- Produces grants: `select` on `loads`, `load_stops`, `load_charges`, `load_status_events`, `load_documents` and the three views; `insert (organization_id, customer_id, customer_ref, load_type, dispatcher_member_id, sales_rep_member_id, driver_id, truck_id, trailer_id, commodity, weight_lb, loaded_mi, empty_mi, loaded_mi_estimated, empty_mi_estimated, notes)` and `update` of the same minus `organization_id` on `loads`; `insert (organization_id, load_id, sequence, stop_type, place_id, appointment_start, appointment_end, reference, notes)`, `update` of the same minus the first two, and `delete` on `load_stops`; `insert (organization_id, load_id, kind, amount_cents, description)`, `update (kind, amount_cents, description)` and `delete` on `load_charges` (children of a load are replaced on edit; Task 3 guards reached stops); `grant all … to service_role` on every table. Policies named like 0001 (`"loads select"`, `"loads insert"`, `"loads update"`, `"load_stops delete"`, …): select `organization_id in (select public.module_org_ids('loads'))`; insert/update/delete where granted `edit_org_ids('loads')`; `load_number_counters` select only.
- Produces TypeScript (`src/types/database.ts`; `LoadStatus` must stay identical to the union in `simulator.ts` it replaces):
```ts
export type LoadStatus = "booked" | "assigned" | "en_route_to_shipper" | "at_shipper" | "loaded" | "en_route_to_receiver" | "at_receiver" | "delivered" | "cancelled";
export type BillingStatus = "not_ready" | "missing_paperwork" | "ready_to_bill" | "billed" | "paid"; export type LoadType = "spot" | "contract" | "dedicated" | "internal"; export type StopType = "pickup" | "delivery";
export type ChargeKind = "linehaul" | "fuel_surcharge" | "detention" | "lumper" | "storage" | "misc"; export type LoadEventField = "status" | "billing_status"; export type LoadDocumentKind = "rate_confirmation" | "bol" | "pod" | "lumper_receipt" | "other";
export type Load = { /* columns above */ };  export type LoadStop = {};  export type LoadCharge = {}; export type LoadStatusEvent = {};  export type LoadDocument = {};  export type LoadNumberCounter = {};
export type LoadListRow = Load & { /* view columns above */ };
export type LoadStopView = LoadStop & { place_name: string; place_city: string; place_state: string; place_timezone: string; place_lat: number | null; place_lng: number | null; place_is_banned: boolean };
export type LoadEventView = LoadStatusEvent & { actor_name: string | null };
```

- [ ] **Step 1: Write the failing qa-rls cases** in `scripts/qa-rls.cases.mjs`, appended after Phase 1's cases in the order `loads`, `load_stops`, `load_charges`, `load_status_events`, `load_documents`, `load_number_counters` (the sweep walks them in reverse). First add to `scripts/qa-rls.mjs` an awaited `await c.prepare?.(ctx)` before `genericCase` (one line; `insertRow` stays synchronous):
  - generic `{ table: "loads", module: "loads", prepare, insertRow, patch: { notes: "qa" } }` — `prepare` creates, with `ctx.svc`, one customer (`name`) and one place (`name`, `address_line1`, `city`, `state`, `timezone`) in each of A and B and keeps their ids; `insertRow(org)` returns `{ organization_id: org, customer_id: <that room's customer> }`; generic `load_stops` (`prepare` also creates one load per room; `insertRow` uses a counter for `sequence`; `patch: { notes: "qa" }`) and `load_charges` (`patch: { description: "qa" }`);
  - `custom` with `sweep: true` for `load_status_events`, `load_documents`, `load_number_counters`: rows made with `ctx.svc` in A; viewer A reads events and documents; member A and owner B read 0; owner A's insert, update and delete are all refused (`42501`); nobody but `service_role` reads counters' grants (owner A select → `42501`);
  - `custom` "load numbers" — Review Focus 2 (room A is `America/Chicago`; set B to `America/Los_Angeles` with `ctx.svc` and restore after). Use months the generic matrix (which numbers loads in the current month) never touches:
```js
const n = (org, at) => svc.rpc("next_load_number", { p_org: org, p_at: at });
expect((await n(A, "2030-12-01T05:59:00Z")).data).toBe("3011-00001"); expect((await n(A, "2030-12-01T06:00:00Z")).data).toBe("3012-00001"); expect((await n(A, "2030-12-01T05:59:30Z")).data).toBe("3011-00002");
expect((await n(B, "2030-12-01T07:59:00Z")).data).toBe("3011-00001");   /* Pacific: still November */ expect((await n(B, "2030-12-01T08:00:00Z")).data).toBe("3012-00001");
// svc sets A's 3101 counter to 99999 → n(A, "2031-01-15T18:00:00Z") === "3101-100000"; owner A calling next_load_number → 42501
// owner A's insert naming load_number is refused (42501); a svc insert with load_number "9999-99999" gets an issued number
// owner A: update loads set status = 'delivered' → 42501; update load_stops set arrived_at = now() → 42501; update loads set updated_at → 42501
// owner A inserts a load with room B's customer → 23503
// member A with module_access { loads: "view" } set through ctx.svc (restored after) reads load_list.driver_name and customer_name non-null without drivers or customers rights; member A with {} and owner B read 0 rows of load_list, load_stop_list, load_event_list
// two rooms: ctx.svc makes member A also a member of B with { loads: "view" }; member A's load_list read with .eq("organization_id", A) returns only A's loads and without the filter returns both rooms' (proof that the app filter, not RLS, picks the room); remove the B membership after
// storage: svc uploads `${A}/x/a.pdf` to load-documents; owner B and member A list 0 objects under `${A}/`; anon reads nothing
```
- [ ] **Step 2:** Run `npm run qa:rls`. Expected: FAIL (tables missing).
- [ ] **Step 3:** Write the migration as listed under Produces, plus `set_updated_at` and `prevent_org_change` triggers on every table with those columns and indexes on `loads (organization_id, status)`, `loads (organization_id, customer_id)`, `load_stops (load_id, sequence)`, `load_charges (load_id)`, `load_status_events (load_id, occurred_at)`; end with a self-test block: anon has nothing on the tables, views and functions; `authenticated` cannot execute `next_load_number` nor insert or update `status`, `billing_status`, `load_number`, `delivered_at`, `cancelled_at`, `arrived_at`, `departed_at`, `updated_at`.
- [ ] **Step 4:** Run `npm run db:reset && npm run test -- migrations simulator && npm run qa:rls`. Expected: PASS.
- [ ] **Step 5:** Write the types in `src/types/database.ts`, switch `simulator.ts` to the re-export, add the six tables and three views to `ROOM_TABLES`. Run `npm run typecheck && npm run test -- qa`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 2: Pure load logic — status machine, billing, money, miles, validation, tabs

**Files:**
- Create: `src/lib/loads/{model,status-machine,billing,money,miles,validate,form,tabs}.ts`
- Modify: `src/lib/format/datetime.ts`, `src/lib/masterdata/list.ts`, `src/lib/masterdata/run-list.ts` (`narrow()` applies `plan.range` with `gte`/`lt`; `tabCounts` applies `tab.in`), `src/lib/errors/messages.ts`, `src/lib/dispatch/distance.ts` (header comment only: it is the single source of distance; drop "becomes re-exports from loads/miles.ts")
- Test: `src/lib/loads/{status-machine,billing,money,miles,validate,form,tabs}.test.ts`, `src/lib/format/datetime.test.ts` (extend), `src/lib/masterdata/list.test.ts` (extend; its existing `toEqual` on the full trucks plan gains `range: []` — the only change to existing assertions)

**Interfaces:**
- Consumes: Task 1 types (`@/types/database`); Phase 1 `@/lib/masterdata/list` `StatusOption`, `TabRule`, `ListSpec`, `ListPlan`, `planList(spec, state)`, `gridSchemaFor(spec, filters: FilterDef[])`, `@/lib/masterdata/form` `parseForm`, `FieldSpec`; Phase 0 `@/lib/grid/url-state` `parseGridState(searchParams, schema)` (date filters arrive as `state.filters.dates[key] = { from, to }`, each side `YYYY-MM-DD` or null), `@/lib/format/money` `parseDollarsToCents`, `@/lib/format/distance` `formatRatePerMile(cents, miles)`, `@/lib/format/datetime` `formatWindow`, `todayIn`; phase-3-early `@/lib/dispatch/distance` `greatCircleMiles(a: LatLng, b: LatLng)` (haversine, R = 3958.8 mi, throws `RangeError` on invalid coordinates), `ROAD_FACTOR`, `EARTH_RADIUS_MI`, `isLatLng`, `LatLng`.
- Produces:
```ts
/* lib/loads/model.ts */ export const LOAD_STATUSES: readonly StatusOption<LoadStatus>[];   // order of spec 5.6; tones booked idle, assigned blue, en_route_to_shipper blue, at_shipper warn, loaded ok, en_route_to_receiver ok, at_receiver teal, delivered ok, cancelled idle
export const ACTIVE_STATUSES: readonly LoadStatus[];   /* assigned … at_receiver */ export const BILLING_STATUSES: readonly StatusOption<BillingStatus>[]; // tones idle, warn, blue, teal, ok
export const LOAD_TYPES: readonly { value: LoadType; label: string }[];   // Spot, Contract, Dedicated, Internal
export const CHARGE_KINDS: readonly { value: ChargeKind; label: string }[]; // Linehaul, Fuel surcharge, Detention, Lumper, Storage, Misc
export const MAX_STOPS = 20, MAX_CHARGES = 20;
export function defaultEquipment(driver: { truck_id: string | null; trailer_id: string | null } | null, chosen: { truck_id: string | null; trailer_id: string | null }): { truck_id: string | null; trailer_id: string | null }; // chosen wins per field
/* lib/loads/status-machine.ts */ export interface MachineStop { id: string; stop_type: StopType; arrived_at: string | null; departed_at: string | null }
export interface MachineLoad { status: LoadStatus; billing_status: BillingStatus; driver_id: string | null; truck_id: string | null; delivered_at: string | null; stops: MachineStop[] }
export type StepAction = "assign" | "start" | "arrive" | "load" | "depart";
export interface Step { action: StepAction; label: string; to: LoadStatus; stopId: string | null; stamp: "arrived_at" | "departed_at" | null }
export function currentStopIndex(stops: readonly MachineStop[]): number | null;      // first stop without departed_at
export function nextStep(l: MachineLoad): Step | null;
export const FUTURE_TOLERANCE_MS = 5 * 60_000;
export function latestStamp(l: MachineLoad): string | null;                          // max of every arrived_at / departed_at on the load
export function stepTimeProblem(l: MachineLoad, at: string, now: string): "time_in_future" | "time_before_previous" | null;   // at > now + 5 min; at < latestStamp (equal is fine)
export function advance(l: MachineLoad, at: string, now: string): { ok: true; load: MachineLoad; step: Step } | { ok: false; code: "crew_required" | "no_next_step" | "time_in_future" | "time_before_previous" };   // stamps and delivered_at take `at`
export function stepBack(l: MachineLoad): { ok: true; load: MachineLoad; to: LoadStatus; stopId: string | null } | { ok: false; code: "no_previous_step" | "billing_started" };
export function canCancel(status: LoadStatus): boolean;                               // every status except delivered, cancelled
export function crewProblem(c: { driver_status: string | null; driver_archived_at: string | null; truck_archived_at: string | null; trailer_archived_at: string | null }): "driver_inactive" | "asset_archived" | null;
export function lockedStopCount(l: MachineLoad): number;                              // booked/assigned: 0; delivered/cancelled: all; else current index + 1
export function validateStopEdit(before: MachineLoad & { stops: (MachineStop & { place_id: string })[] }, after: { id: string | null; stop_type: StopType; place_id: string }[]): Record<string, string>;
/* lib/loads/billing.ts */ export const BILLING_TRANSITIONS: Record<BillingStatus, readonly BillingStatus[]>;
export function canChangeBilling(l: { status: LoadStatus; billing_status: BillingStatus }, to: BillingStatus): { ok: true } | { ok: false; code: "not_delivered" | "invalid_transition" };
/* lib/loads/money.ts */ export function chargesTotalCents(c: readonly { amount_cents: number }[]): number; export function linehaulCents(c: readonly { kind: ChargeKind; amount_cents: number }[]): number;
export function rateBasisCents(c: readonly { kind: ChargeKind; amount_cents: number }[]): number;   // linehaul + fuel_surcharge only
export function loadRatePerMile(l: { linehaul_cents: number; fuel_surcharge_cents: number; loaded_mi: number | null }): string | null;   // (linehaul + fuel) ÷ loaded miles
// lib/loads/miles.ts — spec 10а.2 and 5.8: great circle × 1.2, shown as an estimate. Imports greatCircleMiles and ROAD_FACTOR from
// "@/lib/dispatch/distance" (the one source; no second haversine, no re-definition of the constants); adds only:
export type Coord = { lat: number | null; lng: number | null }; export type MilesEstimate = { miles: number } | { miles: null; missing: number[] };
export function estimateLoadedMiles(stops: readonly Coord[]): MilesEstimate;   // legs summed, ×1.2, rounded to 0.1 once
export function estimateEmptyMiles(from: Coord | null, firstPickup: Coord): number | null;   // null when either side lacks coordinates; never calls greatCircleMiles with nulls
// lib/loads/validate.ts, form.ts
export interface StopInput { id: string | null; stop_type: StopType; place_id: string; appointment_start: string; appointment_end: string | null; reference: string | null; notes: string | null }
export interface ChargeInput { id: string | null; kind: ChargeKind; amount_cents: number; description: string | null }
export interface LoadInput { customer_id: string; customer_ref: string | null; load_type: LoadType; dispatcher_member_id: string | null; sales_rep_member_id: string | null;
  driver_id: string | null; truck_id: string | null; trailer_id: string | null; commodity: string | null; weight_lb: number | null;
  loaded_mi: number | null; empty_mi: number | null; notes: string | null; stops: StopInput[]; charges: ChargeInput[] }
export function validateLoadInput(i: LoadInput): Record<string, string>;   // {} when valid; keys "stops", "stops.<i>.<field>", "charges.<i>.amount"
export function parseLoadForm(input: FormData | Record<string, string>, ctx: { placeTimezones: Record<string, string> }): { ok: true; value: LoadInput } | { ok: false; fieldErrors: Record<string, string> };
// form names: customer_id, customer_ref, load_type, …, stops.<i>.{id,stop_type,place_id,start_local,end_local,reference,notes}, charges.<i>.{id,kind,amount,description}; a charge row with empty amount and description is dropped
/* lib/loads/tabs.ts */ export type LoadTabKey = "active" | "booked" | "delivered" | "needs_billing" | "all" | "cancelled"; export const LOAD_TABS: Record<LoadTabKey, TabRule>;
/* lib/format/datetime.ts (additions; Phase 0 left zone input undefined) */ export function zonedTimeToUtc(local: string, tz: string): string | null;   // "YYYY-MM-DDTHH:mm" in tz → ISO UTC; non-existent or invalid → null; ambiguous → earlier instant
export function utcToZonedLocal(iso: string, tz: string): string;          // inverse, for form defaults
/* lib/masterdata/list.ts (extensions, backwards compatible) */ export type TabRule = { label: string; archived: boolean; eq?: Record<string, string | boolean>; in?: Record<string, readonly string[]>; isNull?: string[] };
// ListSpec.filters stays Record<key, { column }>; a key whose FilterDef is type "date" is read from state.filters.dates:
// from → gte = zonedTimeToUtc(`${from}T00:00`, tz), to → lt = zonedTimeToUtc(`${to + 1 day}T00:00`, tz) (US midnights always exist)
// ListPlan gains range: [string, { gte?: string; lt?: string }][] (always present, [] when none; tab `in` entries come before filter `in` entries)
// planList(spec, state, opts?: { tz?: string }) — a date filter without opts.tz throws a RangeError (programming error)
```
- [ ] **Step 1: Write the failing tests** (values are contract):
```ts
/* status-machine.test.ts */ const AT = "2026-11-16T15:00:00.000Z";
const P = (id: string) => ({ id, stop_type: "pickup", arrived_at: null, departed_at: null }) as const, D = (id: string) => ({ ...P(id), stop_type: "delivery" }) as const;
const fresh = (stops): MachineLoad => ({ status: "booked", billing_status: "not_ready", driver_id: "d", truck_id: "t", delivered_at: null, stops });
it("walks a five-stop load from booked to delivered", () => {
  let l = fresh([P("p1"), P("p2"), D("d1"), D("d2"), D("d3")]); const seen: string[] = [];
  for (let r = advance(l, AT, AT); r.ok; r = advance(l, AT, AT)) { l = r.load; seen.push(l.status); }
  expect(seen).toEqual(["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_shipper", "at_shipper", "loaded",
    "en_route_to_receiver", "at_receiver", "en_route_to_receiver", "at_receiver", "en_route_to_receiver", "at_receiver", "delivered"]);
  expect(l.delivered_at).toBe(AT); expect(l.stops.every((s) => s.arrived_at === AT && s.departed_at === AT)).toBe(true);
  expect(advance(l, AT, AT)).toEqual({ ok: false, code: "no_next_step" });
});
// entered times — the arrival recorded after the fact
const NOW = "2026-11-16T18:00:00.000Z", left = { ...fresh([{ ...P("p"), arrived_at: "2026-11-16T13:42:00.000Z", departed_at: "2026-11-16T15:10:00.000Z" }, D("d")]), status: "en_route_to_receiver" as const };
expect(advance(left, "2026-11-16T16:30:00.000Z", NOW)).toMatchObject({ ok: true, load: { status: "at_receiver", stops: [{}, { arrived_at: "2026-11-16T16:30:00.000Z" }] } });
expect(advance(left, "2026-11-16T15:10:00.000Z", NOW).ok).toBe(true);                                    // equal to the departure
expect(advance(left, "2026-11-16T15:09:59.000Z", NOW)).toEqual({ ok: false, code: "time_before_previous" });
expect(advance(left, "2026-11-16T18:05:00.000Z", NOW).ok).toBe(true);                                    // +5 min allowed
expect(advance(left, "2026-11-16T18:05:01.000Z", NOW)).toEqual({ ok: false, code: "time_in_future" }); expect(latestStamp(left)).toBe("2026-11-16T15:10:00.000Z");
it("steps back one at a time to booked, undoing exactly what each step stamped", () => { /* 14 × stepBack from the delivered load above → status "booked", every stamp null, delivered_at null; then { ok: false, code: "no_previous_step" } */ });
expect(nextStep(fresh([P("p"), D("d")]))).toMatchObject({ action: "assign", label: "Mark assigned", to: "assigned" });
expect(advance({ ...fresh([P("p"), D("d")]), driver_id: null }, AT, AT)).toEqual({ ok: false, code: "crew_required" });
expect(nextStep({ ...fresh([P("p"), D("d")]), status: "assigned" })).toMatchObject({ action: "start", label: "Start trip", to: "en_route_to_shipper", stamp: null });
expect(nextStep({ ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" })).toEqual({ action: "arrive", label: "Arrived at shipper", to: "at_shipper", stopId: "p", stamp: "arrived_at" });
expect(nextStep({ ...fresh([P("p"), D("d")]), status: "at_shipper", stops: [{ ...P("p"), arrived_at: AT }, D("d")] })).toMatchObject({ action: "load", label: "Loaded", to: "loaded", stamp: null });
// depart labels: "Departed shipper"; "Departed receiver" (more stops follow); "Mark delivered" (last stop, to "delivered")
expect(stepBack({ ...fresh([]), status: "delivered", billing_status: "billed" })).toEqual({ ok: false, code: "billing_started" });
expect(stepBack({ ...fresh([]), status: "cancelled" })).toEqual({ ok: false, code: "no_previous_step" });
expect(LOAD_STATUSES.filter((s) => canCancel(s.value)).map((s) => s.value)).toEqual(["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"]);
expect(crewProblem({ driver_status: "terminated", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null })).toBe("driver_inactive");   // Review Focus 5
expect(crewProblem({ driver_status: "active", driver_archived_at: null, truck_archived_at: AT, trailer_archived_at: null })).toBe("asset_archived");
// Review Focus 3 — before: en_route_to_receiver, p1 visited (place "A"), d1 current (place "B")
const before = { ...fresh([]), status: "en_route_to_receiver", stops: [{ ...P("p1"), place_id: "A", arrived_at: AT, departed_at: AT }, { ...D("d1"), place_id: "B" }] };
const p1 = { id: "p1", stop_type: "pickup", place_id: "A" }, d1 = { id: "d1", stop_type: "delivery", place_id: "B" };
expect(validateStopEdit(before, [p1, d1, { id: null, stop_type: "delivery", place_id: "C" }])).toEqual({});       // add after current
expect(validateStopEdit(before, [p1, { ...d1, place_id: "C" }])).toEqual({});                                      // current, not yet arrived
expect(validateStopEdit(before, [{ ...p1, place_id: "C" }, d1])).toEqual({ "stops.0.place_id": "stop_locked" });
expect(validateStopEdit(before, [d1])).toEqual({ stops: "stop_locked" });
expect(validateStopEdit(before, [p1, { id: null, stop_type: "pickup", place_id: "E" }, d1])).toEqual({ stops: "stop_locked" });
expect(validateStopEdit(before, [p1, { ...d1, stop_type: "pickup" }])).toEqual({ "stops.1.stop_type": "stop_locked" });
/* billing.test.ts */ expect(BILLING_TRANSITIONS).toEqual({ not_ready: ["missing_paperwork", "ready_to_bill"], missing_paperwork: ["ready_to_bill"], ready_to_bill: ["missing_paperwork", "billed"], billed: ["paid"], paid: [] });
expect(canChangeBilling({ status: "at_receiver", billing_status: "not_ready" }, "ready_to_bill")).toEqual({ ok: false, code: "not_delivered" });
expect(canChangeBilling({ status: "delivered", billing_status: "not_ready" }, "paid")).toEqual({ ok: false, code: "invalid_transition" });
/* money.test.ts */ const ch = [{ kind: "linehaul", amount_cents: 650000 }, { kind: "fuel_surcharge", amount_cents: 41250 }, { kind: "detention", amount_cents: 0 }] as const;
expect(chargesTotalCents(ch)).toBe(691250); expect(linehaulCents(ch)).toBe(650000);
expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: 2402 })).toBe("$2.71/mi");
expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: null })).toBeNull();
const withDetention = [{ kind: "linehaul", amount_cents: 650000 }, { kind: "detention", amount_cents: 25000 }, { kind: "lumper", amount_cents: 18000 }] as const;
expect(rateBasisCents(withDetention)).toBe(650000); expect(rateBasisCents(ch)).toBe(691250);   // detention and lumper do not inflate the rate
/* miles.test.ts */ const CHI = { lat: 41.8781, lng: -87.6298 }, JOL = { lat: 41.525, lng: -88.0817 }, IND = { lat: 39.7684, lng: -86.1581 }, DAL = { lat: 32.7767, lng: -96.797 }, GRV = { lat: 39.8784, lng: -82.8838 }, PDX = { lat: 45.5152, lng: -122.6784 };
expect(greatCircleMiles(GRV, PDX)).toBeCloseTo(2036.36, 1);   // the dispatch/distance function (re-derived: 2036.356 with R 3958.8)
expect(estimateLoadedMiles([GRV, PDX])).toEqual({ miles: 2443.6 });
expect(estimateLoadedMiles([CHI, JOL, IND, DAL])).toEqual({ miles: 1146.2 });          // not 40.5 + 189.3 + 916.3 = 1146.1
expect(estimateLoadedMiles([CHI, { lat: null, lng: null }, DAL])).toEqual({ miles: null, missing: [1] });
expect(estimateEmptyMiles(CHI, DAL)).toBe(965.6); expect(estimateEmptyMiles(null, DAL)).toBeNull();
/* datetime.test.ts — Review Focus 4 */ expect(zonedTimeToUtc("2026-11-16T07:00", "America/Los_Angeles")).toBe("2026-11-16T15:00:00.000Z"); expect(zonedTimeToUtc("2026-11-16T07:00", "America/Phoenix")).toBe("2026-11-16T14:00:00.000Z");
expect(zonedTimeToUtc("2026-11-01T00:00", "America/Chicago")).toBe("2026-11-01T05:00:00.000Z");
expect(zonedTimeToUtc("2026-11-01T04:00", "America/Chicago")).toBe("2026-11-01T10:00:00.000Z");   // window of 5 real hours
expect(zonedTimeToUtc("2026-11-01T01:30", "America/Chicago")).toBe("2026-11-01T06:30:00.000Z");   // first 01:30
expect(zonedTimeToUtc("2027-03-14T02:30", "America/Chicago")).toBeNull();                         // clocks skip 02:00–03:00
expect(zonedTimeToUtc("2026-02-30T07:00", "America/Chicago")).toBeNull(); expect(utcToZonedLocal("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-11-01T01:30");
expect(formatWindow("2026-11-01T05:00:00Z", "2026-11-01T10:00:00Z", "America/Chicago")).toBe("Sun 00:00–04:00");
/* validate.test.ts */ const S = (t, start, end = null) => ({ id: null, stop_type: t, place_id: "pl", appointment_start: start, appointment_end: end, reference: null, notes: null });
const ok: LoadInput = { customer_id: "c", customer_ref: null, load_type: "spot", dispatcher_member_id: null, sales_rep_member_id: null, driver_id: null, truck_id: null, trailer_id: null,
  commodity: null, weight_lb: null, loaded_mi: null, empty_mi: null, notes: null,
  stops: [S("pickup", "2026-11-16T13:00:00Z"), S("delivery", "2026-11-18T15:00:00Z")], charges: [{ id: null, kind: "linehaul", amount_cents: 650000, description: null }] };
expect(validateLoadInput(ok)).toEqual({});
expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z")] })).toEqual({ stops: "delivery_required" });
expect(validateLoadInput({ ...ok, stops: [S("delivery", "2026-11-16T13:00:00Z")] })).toEqual({ stops: "pickup_required" });
expect(validateLoadInput({ ...ok, stops: [S("delivery", "2026-11-16T13:00:00Z"), S("pickup", "2026-11-17T13:00:00Z"), S("delivery", "2026-11-18T13:00:00Z"), S("pickup", "2026-11-19T13:00:00Z")] }))
  .toEqual({ "stops.0.stop_type": "first_stop_pickup", "stops.3.stop_type": "last_stop_delivery" });
expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z", "2026-11-16T12:59:00Z"), ok.stops[1]] })).toEqual({ "stops.0.appointment_end": "window_end_before_start" });
expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T15:00:01Z"), ok.stops[1]] })).toEqual({ "stops.1.appointment_start": "stops_out_of_order" });
expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T15:00:00Z"), ok.stops[1]] })).toEqual({});   // equal times allowed
expect(validateLoadInput({ ...ok, charges: [{ ...ok.charges[0], amount_cents: -1 }, { ...ok.charges[0], amount_cents: 1.5 }] })).toEqual({ "charges.0.amount": "invalid_money", "charges.1.amount": "invalid_money" });
expect(validateLoadInput({ ...ok, stops: [ok.stops[0], ...Array(20).fill(ok.stops[1])] })).toMatchObject({ stops: "too_many_stops" });
// form.test.ts — the window is read in the place's zone, not the room's
const f = { customer_id: UUID, load_type: "spot", "stops.0.stop_type": "pickup", "stops.0.place_id": GRV_ID, "stops.0.start_local": "2026-11-16T07:00",
  "stops.1.stop_type": "delivery", "stops.1.place_id": PDX_ID, "stops.1.start_local": "2026-11-18T07:00", "stops.1.end_local": "2026-11-18T14:00", "charges.0.kind": "linehaul", "charges.0.amount": "6,500" };
const tz = { placeTimezones: { [GRV_ID]: "America/New_York", [PDX_ID]: "America/Los_Angeles" } };
expect(parseLoadForm(f, tz)).toMatchObject({ ok: true, value: { stops: [{ appointment_start: "2026-11-16T12:00:00.000Z" }, { appointment_start: "2026-11-18T15:00:00.000Z", appointment_end: "2026-11-18T22:00:00.000Z" }], charges: [{ amount_cents: 650000 }] } });
expect(parseLoadForm({ ...f, "charges.0.amount": "6,500.005", "charges.1.kind": "lumper", "charges.1.amount": "-5" }, tz)).toMatchObject({ ok: false, fieldErrors: { "charges.0.amount": "invalid_money", "charges.1.amount": "invalid_money" } });
expect(parseLoadForm({ ...f, "stops.0.start_local": "2027-03-14T02:30", "stops.0.place_id": CHI_ID }, { placeTimezones: { ...tz.placeTimezones, [CHI_ID]: "America/Chicago" } })).toMatchObject({ ok: false, fieldErrors: { "stops.0.start_local": "nonexistent_time" } });
/* tabs.test.ts and list.test.ts */ expect(Object.keys(LOAD_TABS)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
expect(LOAD_TABS.active.in).toEqual({ status: ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"] });
expect(LOAD_TABS.needs_billing).toMatchObject({ eq: { status: "delivered" }, in: { billing_status: ["not_ready", "missing_paperwork", "ready_to_bill"] } });
// planList with a fixture spec whose filters include pickup → { column: "first_pickup_at" } and FilterDef { key: "pickup", label: "Pickup", type: "date" }:
const schema = gridSchemaFor(spec, [{ key: "pickup", label: "Pickup", type: "date" }]);
expect(planList(spec, parseGridState({ "f.pickup": "2026-11-16..2026-11-22" }, schema), { tz: "America/Chicago" }).range).toEqual([["first_pickup_at", { gte: "2026-11-16T06:00:00.000Z", lt: "2026-11-23T06:00:00.000Z" }]]);
expect(planList(spec, parseGridState({ "f.pickup": "2026-11-01.." }, schema), { tz: "America/Chicago" }).range).toEqual([["first_pickup_at", { gte: "2026-11-01T05:00:00.000Z" }]]);   // CDT that morning
expect(planList(spec, parseGridState({ "f.pickup": "2026-13-01..2026-13-02" }, schema), { tz: "America/Chicago" }).range).toEqual([]);   // the grid parser drops it
expect(planList({ ...spec, tabs: { t: { label: "T", archived: false, in: { status: ["a", "b"] } } }, defaultTab: "t" }, parseGridState({}, schema), { tz: "America/Chicago" }).in).toEqual([["status", ["a", "b"]]]);
expect(defaultEquipment({ truck_id: "t1", trailer_id: "r1" }, { truck_id: null, trailer_id: "r9" })).toEqual({ truck_id: "t1", trailer_id: "r9" });
```
- [ ] **Step 2:** Run `npm run test -- loads format masterdata`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement `model`, `billing`, `money`, `miles`, `tabs` and the `list.ts` / `run-list.ts` extensions (existing Phase 1 list tests pass with only `range: []` added to the one full-plan `toEqual`). `model.ts` imports the unions from `@/types/database`; `LOAD_STATUSES` and `BILLING_STATUSES` use `as const satisfies readonly StatusOption[]` like Phase 1 models.
- [ ] **Step 4:** Implement `status-machine.ts`. The rules, from spec 10а.4: booked → assigned (needs driver and truck) → en_route_to_shipper; at the current stop "arrive" stamps `arrived_at` (pickup → at_shipper, delivery → at_receiver); at a pickup "load" → loaded; "depart" from loaded or at_receiver stamps `departed_at`, then the next stop decides (pickup → en_route_to_shipper, delivery → en_route_to_receiver, none → delivered and `delivered_at`). `stepBack` undoes the last step only: from en_route_* it clears the last `departed_at` (→ loaded after a pickup, at_receiver after a delivery) or, with nothing departed, returns to assigned; it refuses when `billing_status ≠ not_ready`. `advance` first runs `stepTimeProblem`, so the rule holds for every step, stamped or not.
- [ ] **Step 5:** Implement `zonedTimeToUtc`: treat `local` as UTC, read the zone's offset at that instant and at ±1 day, try each distinct offset, keep candidates whose `utcToZonedLocal` equals `local`, return the earliest, else null. Then `validate.ts` (codes `pickup_required`, `delivery_required`, `first_stop_pickup`, `last_stop_delivery`, `window_end_before_start`, `stops_out_of_order`, `invalid_money`, `too_many_stops`, `too_many_charges`, `required`) and `form.ts` (`nonexistent_time` when `zonedTimeToUtc` returns null; numbers through Phase 1 `parseForm` kinds).
- [ ] **Step 6:** Add messages: `pickup_required` "Add at least one pickup.", `delivery_required` "Add at least one delivery.", `first_stop_pickup` "The first stop must be a pickup.", `last_stop_delivery` "The last stop must be a delivery.", `window_end_before_start` "The window ends before it starts.", `stops_out_of_order` "Stops must be in time order.", `nonexistent_time` "This time does not exist that day because the clocks change.", `invalid_money` "Enter a dollar amount such as 1,250.00.", `too_many_stops` "A load can have up to 20 stops.", `too_many_charges` "A load can have up to 20 charges.", `stop_locked` "This stop has been reached already. It cannot be moved, removed or changed to another place.", `time_in_future` "This time is in the future.", `time_before_previous` "This time is earlier than the last time recorded on this load."
- [ ] **Step 7:** Run `npm run test -- loads format masterdata`. Expected: PASS.
- [ ] **Step 8: Checkpoint.** Report changed paths.

---

### Task 3: Database functions, server actions and load queries

**Files:**
- Modify: `supabase/migrations/20261114140000_0008_loads.sql` (append section "Behaviour"), `scripts/qa-rls.cases.mjs`, `src/lib/errors/messages.ts`
- Create: `src/lib/loads/{db-errors,types,urls}.ts` (pure), `src/lib/loads/queries.ts` (`import "server-only"`), `src/lib/actions/loads.ts`
- Test: `src/lib/loads/{db-errors,urls}.test.ts`, `scripts/qa-rls.cases.mjs`

**Interfaces:**
- Consumes: Task 1 schema and types; Task 2 `LoadInput`, `parseLoadForm`, `validateLoadInput`, `validateStopEdit`, `defaultEquipment`, `estimateLoadedMiles`, `estimateEmptyMiles`; `zonedTimeToUtc`; Phase 1 `equipment_assignments` open rows (`driver_id`, `asset_type`, `truck_id`, `trailer_id`, `ended_at is null`, Task 4), `drivers.status`, `@/lib/masterdata/form` `FormState`, `formValues`, `@/lib/masterdata/diff` `diffValues`, messages `driver_inactive` and `asset_archived` (Phase 1 Task 4); Phase 0 `@/lib/auth/guards` `assertModule`, `@/lib/auth/module-access` `hasModuleAccess`, `@/lib/audit/log` `recordAuditEvent({ organizationId, entityType, entityId, action, payload })`, `@/lib/actions/action-error` `ActionError`, `@/lib/auth/safe-next` `safeNextPath(raw, fallback)`, `@/lib/shell/params` `withParams`, `@/lib/shell/choices` `isUuid`, `@/lib/supabase/server` `createClient`; `session.organization.id`, `session.member?.id`, `session.timezone`.
- Produces SQL (appended to `0008`):
  - Trigger `sync_load_assignment()` (definer, `before insert or update of driver_id, truck_id, trailer_id on loads` — so it fires whenever those columns are named in the update, even unchanged; `save_load` names them only when they differ from the locked row, `assign_load` always does): for the `authenticated` role, refuses a terminated or archived driver (`driver_inactive`) and an archived truck or trailer (`asset_archived`) among the non-null ids; on insert, or when driver or truck changed, moves `booked` with both set → `assigned` and `assigned` with either missing → `booked`. Later statuses with a missing one fail `loads_crew_required`.
  - Trigger `log_load_status_change()` (definer, after insert, or after update of `status` or `billing_status`; skipped for `service_role`, see Global Constraints): inserts one `load_status_events` row per changed field (on insert: the status only, `from_status` null), `actor_id = verified_uid()`, `occurred_at = coalesce(nullif(current_setting('tms.status_at', true), '')::timestamptz, now())`, `recorded_at = now()`, `note = nullif(current_setting('tms.status_note', true), '')`, `stop_id` from `tms.status_stop_id`.
  - Trigger `guard_load_stops()` (invoker, before update or delete on `load_stops`, active when `current_user = 'authenticated'`): a stop with `arrived_at` cannot be deleted or change `place_id`, `stop_type` or `sequence` (`stop_locked`).
  - `save_load(p_load_id uuid, p_expected_updated_at timestamptz, p_load jsonb, p_stops jsonb, p_charges jsonb) returns uuid` — security invoker; `p_load_id` null creates (`p_load->>'organization_id'`); else locks the row, refuses `stale_record`, `load_cancelled`, the `validateStopEdit` rules (`stop_locked`), and charge changes once `billing_status in ('billed','paid')` (`charges_locked`); re-checks the stop shape (`stops_invalid`); upserts stops by id in posted order (`sequence` = index + 1), deletes stops and charges missing from the payload, and always bumps `loads.updated_at` by updating a granted column (`set customer_id = customer_id`; `updated_at` itself is not granted). Rights: the room is `p_load->>'organization_id'` on create, the row's room on edit, checked against `edit_org_ids('loads')` by RLS (invoker).
  - `assign_load(p_load_id uuid, p_expected_updated_at timestamptz, p_driver_id uuid, p_truck_id uuid, p_trailer_id uuid) returns void` — security invoker; `stale_record`, `load_cancelled`.
  - `advance_load(p_load_id uuid, p_expected_updated_at timestamptz, p_at timestamptz default null) returns text` (null = `now()`; `time_in_future` when `p_at > now() + interval '5 minutes'`, `time_before_previous` when earlier than the greatest `arrived_at`/`departed_at` on the load; the stamp, `delivered_at` and the event's `occurred_at` take `p_at` through `tms.status_at`), `step_back_load(p_load_id uuid, p_expected_updated_at timestamptz, p_note text) returns text`, `cancel_load(p_load_id uuid, p_expected_updated_at timestamptz, p_note text) returns void`, `set_load_billing_status(p_load_id uuid, p_expected_updated_at timestamptz, p_to text, p_note text default null) returns void` — security definer; row not in `module_org_ids('loads')` → `not_found`; rights in the row's room `edit_org_ids('loads')` (billing: `module_org_ids('loads')` and `edit_org_ids('accounting')`) else `forbidden`; lock `for update`; `stale_record`; the transitions of Task 2's `nextStep` / `stepBack` / `canCancel` / `BILLING_TRANSITIONS` step for step; forward steps after `booked` refuse `driver_inactive` / `asset_archived`; notes required for step back and cancel (`note_required`); codes `no_next_step`, `no_previous_step`, `billing_started`, `not_cancellable`, `not_delivered`, `invalid_transition`; set `tms.status_note` / `tms.status_stop_id` with `set_config(…, true)` before the update.
  - `load_form_options(p_org uuid) returns jsonb` — security definer; `forbidden` unless `p_org in (select public.module_org_ids('loads'))`; every list filtered by `organization_id = p_org`; shape `LoadFormOptions` below (the small lists only); drivers not archived and not terminated; trucks and trailers not archived; members active; `last_drop` = the last delivery place of the truck's latest non-cancelled load.
  - Picker searches, security definer so a `loads: edit` user without the `customers` or `places` module can still pick (rooms always from `p_org`, checked against `edit_org_ids('loads')` else `forbidden`; `%`, `_` and `\` in `p_q` escaped, `ilike … escape '\'`; `limit 20`): `search_load_customers(p_org uuid, p_q text) returns table (id uuid, name text, mc_number text)` — name contains `p_q` or `mc_number` starts with its digits; not archived, not `do_not_use`; order by name. `search_load_places(p_org uuid, p_q text) returns setof <PlaceOption columns>` — name or city contains, or zip starts with; not archived; banned ones included. `load_places_by_id(p_org uuid, p_ids uuid[])` — same columns, for the save action and form defaults. `load_filter_customers(p_org uuid) returns table (id uuid, name text)` — `p_org in module_org_ids('loads')` else `forbidden`; customers referenced by the room's loads, order by name, `limit 500` (grid filter).
  - Execute on all eleven functions: `revoke all … from public, anon, authenticated`, then `grant execute … to authenticated` only; trigger functions revoked and not granted. Every listing function filters by `organization_id = p_org` and checks the caller's right in `p_org` itself (a member of two rooms gets only `p_org`'s rows). Add a self-test block: anon cannot execute any of them.
- Produces TypeScript:
```ts
/* lib/loads/db-errors.ts */ export type LoadErrorCode = "stale_record" | "not_found" | "forbidden" | "load_cancelled" | "stop_locked" | "stops_invalid" | "charges_locked" | "crew_required" | "driver_inactive" | "asset_archived"
  | "note_required" | "no_next_step" | "no_previous_step" | "billing_started" | "not_cancellable" | "not_delivered" | "invalid_transition" | "invalid_money" | "time_in_future" | "time_before_previous";
export function loadErrorCode(err: { code?: string; message: string }): LoadErrorCode | null;
/* lib/loads/types.ts (pure; client components and pickers import these types) */ export interface PlaceOption { id: string; name: string; city: string; state: string; zip: string | null; timezone: string; lat: number | null; lng: number | null; is_banned: boolean }
export interface LoadFormOptions {
  drivers: { id: string; name: string; driver_number: string; truck_id: string | null; trailer_id: string | null }[];
  trucks: { id: string; unit_number: string; holder_name: string | null; last_drop: { lat: number; lng: number } | null }[];
  trailers: { id: string; unit_number: string; holder_name: string | null }[]; members: { id: string; name: string }[] }
export interface LoadDetail { load: LoadListRow; stops: LoadStopView[]; charges: LoadCharge[]; events: LoadEventView[] }   // stops by sequence; charges by created_at, id; events by occurred_at desc, id desc
/* lib/loads/queries.ts ("server-only"; user client; every read .eq("organization_id", organizationId) or p_org = organizationId) */
export async function getLoadDetail(organizationId: string, id: string): Promise<LoadDetail | null>;   // null when the load is not in that room
export async function getLoadFormOptions(organizationId: string): Promise<LoadFormOptions>;   // React cache()
export async function getPlacesById(organizationId: string, ids: string[]): Promise<PlaceOption[]>;
export async function getLoadFilterCustomers(organizationId: string): Promise<{ id: string; name: string }[]>;
// lib/actions/loads.ts ("use server"; every action awaits its guard first, then reads `id` (the load; the name EntityForm posts), `updated_at`, `returnTo`;
// the room is always s.organization.id; ids are checked with isUuid (else { error: "invalid_input" }); database errors map through loadErrorCode, unknown → "save_failed";
// success → redirect(afterActionHref(returnTo, loadId)))
/* lib/loads/urls.ts (Phase 3 imports these unchanged) */ export const LOAD_DIALOG_PARAMS = ["new", "edit", "status", "cancel", "assign"] as const;
export function loadHref(pathname: string, params: Record<string, string | string[] | undefined>, patch: Record<string, string | null>): string;   // withParams; closing a dialog keeps id
export function afterActionHref(returnTo: unknown, loadId: string): string;   // safeNextPath(returnTo, "/loads") with id=loadId and every LOAD_DIALOG_PARAMS key removed
export async function saveLoad(prev: FormState, form: FormData): Promise<FormState>;           // assertModule("loads","edit"); create when no `id`; dispatcher defaults to session.member?.id; *_mi_estimated = value equals the server's estimate; placeTimezones and coordinates from getPlacesById(posted place ids)
export async function assignLoad(prev: FormState, form: FormData): Promise<FormState>;         // assertModule("loads","edit"); empty truck/trailer default from the driver's open assignments (defaultEquipment)
export async function advanceLoad(prev: FormState, form: FormData): Promise<FormState>;        // assertModule("loads","edit"); optional at_local + at_tz (the stop's place zone) → zonedTimeToUtc → p_at; empty → null (now); nonexistent → field error at_local
export async function stepBackLoad(prev: FormState, form: FormData): Promise<FormState>;   /* + note */ export async function cancelLoad(prev: FormState, form: FormData): Promise<FormState>;         // + note
export async function setLoadBillingStatus(prev: FormState, form: FormData): Promise<FormState>; // assertModule("loads","view") and hasModuleAccess(s, "accounting", "edit") else ActionError("forbidden"); + to, note
// audit: entityType "load"; actions "create" { load_number }, "update" { changes }, "assign" { driver_id, truck_id, trailer_id }, "advance" | "step_back" | "cancel" { from, to, note }, "billing_status" { from, to, note }
```
- [ ] **Step 1: Write the failing tests:**
```ts
/* db-errors.test.ts */ expect(loadErrorCode({ code: "P0001", message: "stale_record" })).toBe("stale_record"); expect(loadErrorCode({ code: "P0001", message: "stop_locked" })).toBe("stop_locked"); expect(loadErrorCode({ code: "P0001", message: "time_before_previous" })).toBe("time_before_previous");
expect(loadErrorCode({ code: "23514", message: 'new row for relation "loads" violates check constraint "loads_crew_required"' })).toBe("crew_required");
expect(loadErrorCode({ code: "23514", message: 'violates check constraint "load_charges_amount_cents_check"' })).toBe("invalid_money");
expect(loadErrorCode({ code: "22P02", message: 'invalid input syntax for type bigint: "1.5"' })).toBe("invalid_money");
expect(loadErrorCode({ code: "42501", message: "permission denied for table loads" })).toBe("forbidden"); expect(loadErrorCode({ code: "42P01", message: "x" })).toBeNull();
/* urls.test.ts */ expect(afterActionHref("/loads?tab=active&id=X&status=1", "Y")).toBe("/loads?tab=active&id=Y"); expect(afterActionHref("//evil.com", "Y")).toBe("/loads?id=Y");
expect(afterActionHref("/live?id=X&cancel=1", "X")).toBe("/live?id=X"); expect(loadHref("/loads", { tab: "active", id: "X", status: "1" }, { status: null })).toBe("/loads?tab=active&id=X");
```
  qa-rls `custom` case "load workflow" (owner A unless stated):
  - `save_load` creates P, P, D, D, D with driver and truck → status `assigned`, one event `null → assigned`; 13 × `advance_load` give the Task 2 sequence from `en_route_to_shipper` to `delivered`; 14 events in all; every stop stamped;
  - a load inserted by `ctx.svc` gets no event (the trigger skips `service_role`); the same insert by owner A gets one;
  - Review Focus 1: on a fresh assigned load, two `advance_load` with the same `p_expected_updated_at` through `Promise.all` → exactly one succeeds, the other fails `stale_record`; the load has 2 events; two `save_load` edits with the same expected value → one `stale_record`;
  - entered times: on a load `en_route_to_receiver` whose pickup departed one hour ago, `advance_load(…, p_at = now() - 30 min)` → `at_receiver`, the stop's `arrived_at` and the event's `occurred_at` equal `p_at`, `recorded_at` within 5 s of now, `actor_id` = owner A; on the next load `p_at = now() + 10 min` → `time_in_future`; `p_at` before the pickup's `departed_at` → `time_before_previous`; stepping back clears that `arrived_at`;
  - picker searches: `ctx.svc` gives member A `{ loads: "edit" }` only; A has customers "100% Freight", "Lake_Side Foods", "Acme Haul" (do_not_use), "Old Co" (archived); member A's direct `from("customers")` reads 0 rows, but `search_load_customers(A, "fre")` returns "100% Freight"; `"%"` returns only "100% Freight"; `"_"` returns only "Lake_Side Foods"; `"acme"` and `"old"` return nothing; owner B with `p_org = A` → `forbidden`, with `p_org = B` never returns A's rows; two rooms: `ctx.svc` makes member A also a `loads: edit` member of B with a "100% Freight B" customer → `search_load_customers(A, "fre")` returns only A's row, `(B, "fre")` only B's; remove the B membership after; 25 places named "Dock 01"…"Dock 25" → `search_load_places(A, "dock")` returns 20; viewer A (loads view) → `forbidden`; restore member A's rights;
  - `step_back_load` with note `" "` → `note_required`; with "Wrong button" → previous status, the stamp cleared, the event carries the note;
  - `cancel_load` on the delivered load → `not_cancellable`; on an assigned load with a note → `cancelled_at` set; `save_load` on it → `load_cancelled`;
  - billing: on a non-delivered load → `not_delivered`; viewer A (loads view) → `forbidden`; after `ctx.svc` adds `accounting: "edit"` to viewer A: `not_ready → ready_to_bill` ok, `ready_to_bill → paid` → `invalid_transition`; `step_back_load` on that load → `billing_started`; restore viewer A's rights;
  - Review Focus 3: on a load `en_route_to_receiver` after the first pickup departed: `save_load` without that stop, or with another place for it, → `stop_locked`; a new stop inserted before the current one → `stop_locked`; a direct `delete` of the visited stop → `stop_locked`; adding a delivery at the end and moving the current stop's appointment → ok;
  - Review Focus 5: on an assigned load with D1/T1, `ctx.svc` terminates D1 → `advance_load` fails `driver_inactive`, `step_back_load` succeeds, `assign_load` to D1 again fails `driver_inactive`, `assign_load` to active D2/T2 succeeds and `advance_load` works again; archive T2 → `advance_load` fails `asset_archived`;
  - `assign_load` clearing the truck of an assigned load → `booked` with one event; clearing it on an `en_route_to_shipper` load → `crew_required`;
  - money: a charge of `-100` → `23514`; `1.5` → `22P02`;
  - owner B `advance_load` on A's load → `not_found`; member A `save_load` → error; `load_form_options(A)` as owner B → `forbidden`, as viewer A → drivers listed without D1 (terminated).
- [ ] **Step 2:** Run `npm run test -- db-errors urls && npm run qa:rls`. Expected: FAIL.
- [ ] **Step 3:** Append the triggers and functions to the migration. Run `npm run db:reset && npm run test -- migrations && npm run qa:rls`. Expected: PASS. Prove the stale check bites: remove the `updated_at` comparison from `advance_load` locally, see the concurrency check fail, restore, `npm run db:reset`; note it in the report.
- [ ] **Step 4:** Implement `db-errors.ts`, `types.ts`, `urls.ts`, `queries.ts` and the actions (every `.from("load_list" | "load_stop_list" | "load_charges" | "load_event_list")` read carries `.eq("organization_id", organizationId)`). Add messages: `stops_invalid` "Check the stops: a pickup first, a delivery last.", `charges_locked` "Charges are locked once the load is billed.", `crew_required` "Assign a driver and a truck first.", `note_required` "Add a note.", `no_next_step` "There is no next step for this load.", `no_previous_step` "There is no step to go back to.", `billing_started` "Billing has started for this load. Ask accounting to reset it first.", `not_cancellable` "Delivered or cancelled loads cannot be cancelled.", `not_delivered` "Billing status changes after delivery.", `invalid_transition` "This change is not allowed.", `load_cancelled` "Cancelled loads cannot be changed."; reword Phase 1's `driver_inactive` to "This driver is terminated or archived." and `asset_archived` stays "This unit is archived." so both read right on the equipment and the load screens.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test`. Expected: PASS (the Phase 0 `action-guards` scanner sees a guard in every action).
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 4: Loads list screen

**Files:**
- Create: `src/lib/loads/list.ts` (pure), `src/lib/loads/totals.ts` (`server-only`), `src/app/(app)/loads/page.tsx`, `src/app/(app)/loads/export/route.ts`, `src/components/loads/{load-columns,load-footer}.tsx`
- Modify: `src/lib/loads/queries.ts` (+ `loadFilters`), `src/lib/rights/modules.ts` (`loads.built = true`), `src/lib/rights/access.test.ts` (the exact built list gains `"loads"` first, catalogue order), `src/lib/masterdata/export.ts` and `src/components/masterdata/master-list-page.tsx` (pass `{ tz: session.timezone }` to `planList`), the `ROOM_TABLES` registry if the page reads a source not yet registered
- Test: `src/lib/loads/list.test.ts`, `src/components/loads/load-columns.test.tsx`

**Interfaces:**
- Consumes: Task 2 `LOAD_TABS`, `LOAD_STATUSES`, `BILLING_STATUSES`, `loadRatePerMile`; Task 3 `getLoadFormOptions` (members), `getLoadFilterCustomers`; Phase 1 `@/lib/masterdata/list` `ListSpec`, `ListPlan`, `planList`, `gridSchemaFor(spec, filters)`, `exportHref(pathname, schema, state)`, `@/lib/masterdata/run-list` `runList(plan, range)`, `tabCounts(spec)`, `EXPORT_CAP`, `@/lib/masterdata/export` `csvExportResponse({ module, spec, filters, tableKey, columns, filename, request })`, `@/components/masterdata/status-label` `StatusLabel`, `statusText` (CSV) — `runList`, `tabCounts` and `csvExportResponse` gain a mandatory `organizationId` in Phase 1 Task 1's fix round: use the final signatures; Phase 0 `DataGrid` (props `tableKey, pathname, searchParams, schema, state, columns, rows, total, tabs?, filters?, prefs, empty, exportHref?, footer?`), `ColumnDef`, `FilterDef`, `parseGridState`, `applyColumnPrefs`, `loadTablePrefs`, `TopBar`, `EmptyState`, `buttonClass`, `withParams`, `formatCents`, `formatDayTime`, `formatWindow`, `formatMiles`.
- Produces:
```ts
/* lib/loads/list.ts */ export const LOAD_LIST: ListSpec;   // source "load_list", select "*", tabs LOAD_TABS, defaultTab "active", search load_number, customer_ref, customer_name, driver_name, truck_unit;
// sort { load: "load_number", status: "status_rank", customer: "customer_name", driver: "driver_name", pickup: "first_pickup_at", delivery: "last_delivery_at", rate: "total_cents" }, default pickup desc;
// filters { dispatcher: { column: "dispatcher_member_id" }, customer: { column: "customer_id" }, status: { column: "status" }, pickup: { column: "first_pickup_at" } }
export function loadFilterDefs(o: { members: { id: string; name: string }[]; customers: { id: string; name: string }[] }): FilterDef[];
// [dispatcher enum (members), customer enum (customers), status enum (LOAD_STATUSES), pickup { type: "date" }] — labels Dispatcher, Customer, Status, Pickup
/* lib/loads/queries.ts */ export async function loadFilters(organizationId: string): Promise<FilterDef[]>;   // loadFilterDefs from getLoadFormOptions(org).members and getLoadFilterCustomers(org); page and export share it
/* lib/loads/totals.ts */ export interface LoadTotals { count: number; sums: { linehaulCents: number; totalCents: number; loadedMi: number } | null }
export async function loadListTotals(organizationId: string, plan: ListPlan, count: number): Promise<LoadTotals>;   // runList({ ...plan, select: "id,linehaul_cents,total_cents,loaded_mi" }, "all"); above EXPORT_CAP (too_many_rows) → sums null
// components/loads/load-columns.tsx — the Phase 3 extension point for ETA buffer and miles left
export interface LoadColumnExtension { after: string; columns: ColumnDef<LoadListRow>[] } export function loadColumns(extensions?: readonly LoadColumnExtension[]): ColumnDef<LoadListRow>[];
export function LoadFooter(p: { totals: LoadTotals }): ReactNode;   // "14 loads · $48,900 linehaul · $52,300 total · 6,210 loaded mi"; sums null → "14,201 loads"
```
- Columns (mockup minus ETA): `load` "Load" (bold number), `status` "Status" (`StatusLabel` with `LOAD_STATUSES`), `customer` "Customer", `driver` "Driver · Truck" (name, sub unit; "—" when none), `pickup` "Pickup" (city, state; sub `formatDayTime` in `first_pickup_tz`), `delivery` "Delivery" (city, state; sub `formatWindow` in `last_delivery_tz`), `rate` "Rate" right-aligned (`formatCents(total, { cents: false })`; sub `loadRatePerMile(row)` = (linehaul + fuel) per loaded mile); `defaultHidden`: `reference`, `billing` (`StatusLabel` with `BILLING_STATUSES` — their tones are dot tones, not `Pill` tones), `trailer`, `dispatcher`, `miles` (loaded mi, "est." suffix when estimated), `type`. `load`, `status` are not hideable. Every column has `csv` (`statusText` for the two status columns). Cells contain no links of their own.
- [ ] **Step 1: Write the failing tests:**
```ts
/* list.test.ts */ const filters = loadFilterDefs({ members: [], customers: [{ id: UUID, name: "TQL" }] }), schema = gridSchemaFor(LOAD_LIST, filters);
const st = parseGridState({ tab: "needs_billing", "f.customer": UUID, "f.status": "delivered,lost", q: "26" }, schema);   // the parser drops "lost"
expect(planList(LOAD_LIST, st, { tz: "America/Chicago" })).toMatchObject({ source: "load_list", eq: [["status", "delivered"]],
  in: [["billing_status", ["not_ready", "missing_paperwork", "ready_to_bill"]], ["customer_id", [UUID]], ["status", ["delivered"]]], range: [],
  order: [{ column: "first_pickup_at", ascending: false }, { column: "id", ascending: true }] });
expect(Object.keys(LOAD_LIST.tabs)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
expect(filters.map((f) => [f.key, f.type])).toEqual([["dispatcher", "enum"], ["customer", "enum"], ["status", "enum"], ["pickup", "date"]]);
/* load-columns.test.tsx */ expect(loadColumns().filter((c) => !c.defaultHidden).map((c) => c.key)).toEqual(["load", "status", "customer", "driver", "pickup", "delivery", "rate"]);
expect(loadColumns([{ after: "delivery", columns: [eta] }]).map((c) => c.key).slice(5, 8)).toEqual(["delivery", "eta", "rate"]);
expect(loadColumns().some((c) => /eta|left/i.test(c.header))).toBe(false);
it("renders Pickup and Delivery in each place's zone", () => { /* row first_pickup_at "2026-11-18T19:00:00Z" tz America/New_York → "Wed 14:00"; last_delivery "2026-11-23T15:00:00Z"–"2026-11-23T22:00:00Z" tz America/Los_Angeles → "Mon 07:00–14:00" */ });
expect(loadColumns().find((c) => c.key === "rate")!.csv!(row)).toBe("6500.00");   // CSV money as plain dollars
expect(loadColumns().find((c) => c.key === "status")!.csv!(row)).toBe("En route to receiver");
it("keeps detention out of the rate per mile", () => { /* row total_cents 675000, linehaul_cents 650000, fuel_surcharge_cents 0, loaded_mi 2402 → rate cell shows "$6,750" and "$2.71/mi" */ });
```
- [ ] **Step 2:** Run `npm run test -- loads`. Expected: FAIL.
- [ ] **Step 3:** Implement `list.ts`, `loadFilters`, `totals.ts`, `load-columns.tsx`, `load-footer.tsx`.
- [ ] **Step 4:** Implement the `/loads` page (its own page, not `MasterListPage`: it needs the footer, the load card and the load dialogs): `const s = await requireModule("loads", "view")`; `await searchParams`; `canEdit = hasModuleAccess(s, "loads", "edit")`; `filters = await loadFilters(s.organization.id)`; `schema = gridSchemaFor(LOAD_LIST, filters)`; `plan = planList(LOAD_LIST, state, { tz: s.timezone })`; rows, `tabCounts` and totals all for `s.organization.id`; `TopBar` title "Loads" with a "New load" link (`withParams(pathname, sp, { new: "1", edit: null })`) only when `canEdit`; `DataGrid` (`tableKey: "loads"`) with tabs + counts, `filters`, `exportHref(pathname, schema, state)`, `footer={<LoadFooter …/>}`, empty state "No loads here" / "Create a load to start planning the trip." with the New load button when `canEdit` ("Nothing in this view" / "Try another tab." when other tabs have loads, like `MasterListPage`). Leave a marked slot where Task 6 renders the card and dialogs. Export route: `const s = await requireModule("loads", "view")`, then `csvExportResponse({ module: "loads", organizationId: s.organization.id, spec: LOAD_LIST, filters: await loadFilters(s.organization.id), tableKey: "loads", columns: loadColumns(), filename: "loads", request })`. Flip `loads.built` and update `access.test.ts`; `home.test.ts` and `nav.test.ts` already use fixture catalogues (Phase 1). Note: `/loads` becomes the home path of every member with loads access (first in catalogue order).
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS. Open `/loads` in both themes and compare tabs, filters, table and footer with the mockup by one screenshot; delete it.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 5: Searchable pickers — `Combobox` and the search actions

**Files:**
- Create: `src/components/ui/combobox.tsx`, `src/lib/loads/pickers.ts`, `src/lib/actions/load-pickers.ts`
- Modify: `src/app/dev/ui/page.tsx` (Combobox in both modes and themes)
- Test: `src/components/ui/combobox.test.tsx`, `src/lib/loads/pickers.test.ts`, `src/lib/actions/load-pickers.test.ts`

**Interfaces:**
- Consumes: Task 3 SQL `search_load_customers(p_org, p_q)`, `search_load_places(p_org, p_q)`, `@/lib/loads/types` `PlaceOption`, `LoadFormOptions`; Phase 0 `assertModule`, `ActionError`, `FIELD_CLASS` (`@/components/ui/input`), tokens; `@/lib/supabase/server` `createClient`.
- Produces:
```ts
// components/ui/combobox.tsx ("use client"; WAI-ARIA combobox with listbox popup)
export interface ComboOption { value: string; label: string; detail?: string; tone?: "bad" | "warn"; data?: unknown }
type ComboSource = { options: readonly ComboOption[] } | { search: (q: string) => Promise<ComboOption[]>; minChars?: number };   // client filter | async (debounce 200 ms, default minChars 2)
export function Combobox(p: { name: string; label: string; value: ComboOption | null; onChange?: (o: ComboOption | null) => void; placeholder?: string;
  disabled?: boolean; error?: string } & ComboSource): ReactNode;   // posts a hidden input `name` = value.value
// `search` and `onChange` are functions: only client components (or a server action passed as `search`) supply them; `data` must be serialisable.
// pickers.ts and the actions use `import type { ComboOption }` (no runtime import of the client module).
/* lib/loads/pickers.ts (pure) */ export const PICKER_LIMIT = 20;
export function normalizePickerQuery(q: string): string;                      // trim, collapse spaces, max 60 chars
export function filterOptions(options: readonly ComboOption[], q: string): ComboOption[];   // case-insensitive substring of label + detail; first PICKER_LIMIT
export function customerOption(c: { id: string; name: string; mc_number: string | null }): ComboOption;   // label name, detail "MC 123456"
export function placeOption(p: PlaceOption): ComboOption;                     // label name, detail "Chicago, IL 60607", banned → detail + " · banned", tone "bad"; data = p
export function driverOption(d: LoadFormOptions["drivers"][number]): ComboOption;   // "Marcus Hill", detail "D-101"
export function unitOption(u: { id: string; unit_number: string; holder_name: string | null }): ComboOption;   // "1041", detail "Marcus Hill"
/* lib/actions/load-pickers.ts ("use server"; read-only, no audit) */ export async function searchLoadCustomers(q: string): Promise<ComboOption[]>;   // `const s = await assertModule("loads","edit")` first; rpc search_load_customers({ p_org: s.organization.id, p_q: normalized q }); "" → [] without a call
export async function searchLoadPlaces(q: string): Promise<ComboOption[]>;      // same guard; rpc search_load_places({ p_org: s.organization.id, p_q }); placeOption
```
- Behaviour: typing opens the list and filters; ArrowDown/ArrowUp move `aria-activedescendant` (wrapping); Enter selects and closes; Esc closes, a second Esc restores the text of the current value; Tab leaves without changing the value; blur with unmatched text restores it. Input `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`; list `role="listbox"`, items `role="option"` with `aria-selected`; "Searching…" and "No matches" rows are not options; an async answer older than the latest query is dropped. Look: the Phase 0 `Input` box, list on `--raised` with `--line` border, active row `--hover`, banned detail in `--bad`.
- [ ] **Step 1: Write the failing tests:**
```ts
/* pickers.test.ts */ expect(normalizePickerQuery("  tql   logistics ")).toBe("tql logistics");
expect(filterOptions([unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" }), unitOption({ id: "2", unit_number: "1042", holder_name: null }), unitOption({ id: "3", unit_number: "1033", holder_name: null })], "104").map((o) => o.label)).toEqual(["1041", "1042"]);
expect(filterOptions(units, "marcus").map((o) => o.label)).toEqual(["1041"]);   // detail is searched too
expect(placeOption({ ...dock, city: "Chicago", state: "IL", zip: "60607", is_banned: true })).toMatchObject({ detail: "Chicago, IL 60607 · banned", tone: "bad" });
expect(customerOption({ id: "c", name: "TQL", mc_number: "411122" })).toMatchObject({ label: "TQL", detail: "MC 411122" });
// load-pickers.test.ts — vi.mock guards and the server client
it("refuses without loads: edit", async () => { /* assertModule throws ActionError("forbidden") → rejects; rpc never called */ });
it("passes the session's room and the normalized query", async () => { /* rpc("search_load_customers", { p_org: session.organization.id, p_q: "100% fr" }) for input " 100%  fr " */ });
it("returns [] for a blank query without calling the database", async () => {});
/* combobox.test.tsx */ it("filters a fixed list as you type and selects with arrows and Enter", async () => { /* type "104" → options 1041, 1042; ArrowDown, ArrowDown, Enter → hidden input value "2", listbox gone, onChange called once */ });
it("closes on Esc and restores the value text on a second Esc", async () => {});
it("wires the ARIA combobox pattern", () => { /* role combobox, aria-expanded false→true, aria-controls = listbox id, aria-activedescendant = active option id */ });
it("searches after 200 ms and drops an out-of-order answer", async () => { /* fake timers; "tq" then "tql"; the "tq" promise resolves last → list shows only the "tql" result; search called twice */ });
it("shows No matches and never offers it as an option", async () => {});
```
- [ ] **Step 2:** Run `npm run test -- combobox pickers`. Expected: FAIL.
- [ ] **Step 3:** Implement `pickers.ts`, `load-pickers.ts` and `Combobox` (no new dependency). The room-crossing, rights and literal `%`/`_` cases live in Task 3's qa-rls case against the SQL itself.
- [ ] **Step 4:** Add both modes to `/dev/ui` in both themes. Run `npm run lint && npm run typecheck && npm run test`. Expected: PASS (the no-raw-colors and action-guards scanners included). Check by keyboard alone on `/dev/ui`: reach, filter, pick, clear.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 6: Shared load card and its dialogs

**Files:**
- Create: `src/components/loads/{load-card,load-stops,load-crew,load-charges,load-history,next-step-button,status-dialog,cancel-dialog,assign-dialog,load-dialogs}.tsx`
- Modify: `src/app/(app)/loads/page.tsx`
- Test: `src/components/loads/load-card.test.tsx`

**Interfaces:**
- Consumes: Task 2 `nextStep`, `stepBack`, `canCancel`, `crewProblem`, `BILLING_TRANSITIONS`, `LOAD_STATUSES`, `BILLING_STATUSES`, `CHARGE_KINDS`, `chargesTotalCents`, `loadRatePerMile`, `latestStamp`, `utcToZonedLocal`; Task 3 `LoadDetail`, `getLoadDetail(organizationId, id)`, `getLoadFormOptions(organizationId)`, the six actions, `loadHref`, `afterActionHref`, `LOAD_DIALOG_PARAMS`; Task 5 `Combobox`, `driverOption`, `unitOption`; Phase 1 `DetailSection`, `KeyValues({ rows })`, `StatusLabel({ value, options })`, `AuditFeed({ entityType, entityId, tz, fields?, organizationId })` (gains `organizationId` in Task 1's fix round); Phase 0 `DetailPanel({ title, closeHref, footer? })`, `Dialog({ open, title, closeHref, width? })`, `Pill` (tones `ok|warn|bad|neutral`), `StatusDot`, `Button`, `SubmitButton`, `Field`, `Select`, `Textarea`, `formatDayTime`, `formatWindow`, `formatCents`, `formatMiles`, `withParams`.
- Produces (Phase 3 imports these unchanged):
```ts
/* components/loads/load-card.tsx (server component: `stopExtra` runs on the server and is never handed to a client component) */ export interface LoadCardSlots { headerExtra?: ReactNode; stopExtra?: (stop: LoadStopView) => ReactNode; crewExtra?: ReactNode }   // Phase 3: risk pill, ETA line, hours-of-service tiles
export function LoadCard(p: { detail: LoadDetail; can: { edit: boolean; bill: boolean }; tz: string; pathname: string; searchParams: Record<string, string | string[] | undefined>; slots?: LoadCardSlots }): ReactNode;   // tz = the room's zone
// components/loads/load-dialogs.tsx (server component; renders the dialog the URL names, nothing otherwise)
export async function LoadDialogs(p: { session: OrgSessionContext; pathname: string; searchParams: Record<string, string | string[] | undefined> }): Promise<ReactNode>;
// loads data for session.organization.id only; returnTo = withParams(pathname, searchParams, {}) (the current URL; afterActionHref strips the dialog keys), so /live works unchanged
```
- Card layout from the mockup's `.detail`, inside `DetailPanel` (`closeHref` removes `id`): header — number, `StatusLabel` of the status, billing `StatusLabel` once delivered (status tones are dot tones, not `Pill` tones), `headerExtra`; lane "Groveport, OH to Portland, OR" and sub "TQL · ref 3142728 · 2,402 mi · Spot" ("est." after estimated miles); section "Stops" — one row per stop, marker done (`--d-ok`) / current (`.mk.next`) / later (`--d-idle`), "Pickup · Prairie Foods DC, Groveport, OH", sub "Appointment Mon 07:00–14:00" or "Arrived Wed 13:42 · departed 15:10" in the place's zone, then `stopExtra`; the current stop carries the `NextStepButton` when `can.edit`; section "<driver> · truck <unit> · trailer <unit>" with Pills "Terminated" / "Archived" (bad) and the line "Reassign before the next step." when `crewProblem` is set, an "Assign" / "Change" link (`assign=1`) when `can.edit`, then `crewExtra`; section "Charges" — `KeyValues` per charge, Total row (`.tot`), rate per mile; section "Status history" — "At shipper · Wed 13:42 · Dana Kowal" (`occurred_at` in the stop's place zone, room zone for steps without a stop) plus "recorded Wed 15:10" when `recorded_at` is more than 5 minutes later, plus the note, billing events labelled "Billing: Ready to bill"; `AuditFeed` (`entityType: "load"`, the room's `organizationId`; it renders its own "Changes" section or nothing). Footer `.acts`: "Update status" (primary, `status=1`) when `can.edit`, or `can.bill` and delivered; "Edit" (`?edit=<id>`) when `can.edit` and not cancelled; "Cancel" (`cancel=1`) when `can.edit` and `canCancel`.
- Dialogs: status — next-step button (label from `nextStep`) with an optional "Time" field (`datetime-local` named `at_local`, prefilled with now in the zone of the stop the step acts on — the first stop for "Mark assigned" and "Start trip" — labelled with that zone, e.g. "Pacific time", and posting `at_tz`), "Step back to <label>" with a required note, and for `can.bill` a Billing select limited to `BILLING_TRANSITIONS[current]` plus note; the timeline's quick `NextStepButton` posts no time (now); cancel — required reason; assign — a client island with driver, truck and trailer `Combobox`es (fixed lists from `getLoadFormOptions`, passed as data; truck and trailer fill from the driver's open assignments until changed by hand); every form posts `id` (the load), `updated_at`, `returnTo`. Dialogs render only for the rights that use them (status: `can.edit`, or `can.bill` and delivered; cancel and assign: `can.edit`).
- [ ] **Step 1: Write the failing tests** (`vi.mock("@/lib/actions/loads")`; fixture `detail` = the mockup load: 2611-00184, TQL, ref 3142728, Groveport OH pickup arrived `2026-11-11T18:42:00Z` and departed `2026-11-11T20:10:00Z` (America/New_York), Portland OR delivery current with window `2026-11-16T15:00:00Z`–`22:00:00Z` (America/Los_Angeles), room zone America/Chicago, Marcus Hill · 1041 · 27734, linehaul $6,500 + fuel $412.50, status `en_route_to_receiver`):
```ts
it("shows lane, stops and charges like the mockup", () => { /* "2611-00184", "Groveport, OH to Portland, OR", "Arrived Wed 13:42 · departed 15:10" (America/New_York), "Appointment Mon 07:00–14:00" (America/Los_Angeles), "Total" "$6,912.50" */ });
it("puts the next step on the current stop", () => { /* button "Arrived at receiver" inside the Portland row; none inside the Groveport row */ });
it("never shows Documents, Message driver, ETA or miles left", () => { /* queryByText(/Documents|Message driver|ETA|mi left/) === null */ });
it("shows no action buttons to a viewer, and only Update status to billing when delivered", () => { /* can { edit:false, bill:false } → no buttons; { edit:false, bill:true } + delivered → only "Update status" */ });
it("flags a terminated driver and disables the next step", () => { /* driver_status "terminated" → Pill "Terminated", text "Reassign before the next step.", next-step button disabled; "Change" link present */ }); // Review Focus 5
it("renders Phase 3 slots", () => { /* slots { headerExtra: "RISK", stopExtra: () => "ETA-X", crewExtra: "HOS" } → all three visible; ETA-X once per stop */ });
it("hides Cancel when delivered", () => {});
it("prefills the status dialog's Time in the current stop's zone", () => { /* now 2026-11-16T18:00:00Z, current stop Portland → at_local "2026-11-16T10:00", label "Pacific time", hidden at_tz "America/Los_Angeles" */ });
it("shows when a late-recorded step was recorded", () => { /* event occurred_at 13:42Z… recorded_at +3 h → "recorded …" shown; +2 min → not shown */ });
it("shows the rate per mile without detention", () => { /* charges linehaul 650000, detention 25000, loaded_mi 2402 → Total "$6,750.00", "$2.71/mi" */ });
```
- [ ] **Step 2:** Run `npm run test -- load-card`. Expected: FAIL.
- [ ] **Step 3:** Implement the card parts, `NextStepButton` (client; `useActionState(advanceLoad)`; shows `errorMessage(code)` under the button, e.g. the stale message), the three dialogs and `LoadDialogs`.
- [ ] **Step 4:** Wire the page: with `?id=<uuid>` render `LoadCard` from `getLoadDetail(s.organization.id, id)` with `tz = s.timezone` (missing or another room's → panel says "This record no longer exists."), `can.edit = hasModuleAccess(s, "loads", "edit")`, `can.bill = hasModuleAccess(s, "accounting", "edit")`; always render `LoadDialogs`.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS. Compare the card with the mockup's `.detail` by one screenshot per theme; delete them.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 7: Create and edit dialog

**Files:**
- Create: `src/lib/loads/form-model.ts`, `src/components/loads/{load-form,stops-editor,charges-editor,miles-fields}.tsx`
- Modify: `src/components/loads/load-dialogs.tsx` (`new=1`, `edit=<uuid>`; the server part loads options, detail and places for the active room and passes plain data to the client `LoadForm`)
- Test: `src/lib/loads/form-model.test.ts`

**Interfaces:**
- Consumes: Task 2 `estimateLoadedMiles`, `estimateEmptyMiles`, `defaultEquipment`, `lockedStopCount`, `CHARGE_KINDS`, `LOAD_TYPES`, `MAX_STOPS`, `MAX_CHARGES`, `utcToZonedLocal`, `chargesTotalCents`; Task 3 `saveLoad`, `@/lib/loads/types` `PlaceOption`, `LoadFormOptions`, `LoadDetail`, `getLoadFormOptions(org)`, `getLoadDetail(org, id)`, `getPlacesById(org, ids)` (always `session.organization.id`); Task 5 `Combobox`, `searchLoadCustomers`, `searchLoadPlaces`, `customerOption`, `placeOption`, `driverOption`, `unitOption`; Phase 1 `@/components/masterdata/entity-form` `EntityForm({ action, title, closeHref, returnTo, id?, updatedAt?, children: (s: FormState) => ReactNode })` (client; posts `id`, `updated_at`, `returnTo`; children sit in a two-column grid and are remounted with `state.values` after a failed save — so `load-form.tsx` is `"use client"`, keeps the model above `EntityForm`, and full-width parts use `col-span-2`), `formHelpers`, `FormState`; Phase 0 `Field`, `Input`, `Select`, `Textarea`, `Button`, `US_TIMEZONES`. Customer and Place are async `Combobox`es; Dispatcher, Sales rep, Driver, Truck and Trailer are fixed-list `Combobox`es; Type and charge Kind stay `Select`.
- Produces:
```ts
// lib/loads/form-model.ts (pure; the client island keeps this state)
export interface StopRow { key: string; id: string | null; stop_type: StopType; place: PlaceOption | null; start_local: string; end_local: string; reference: string; notes: string; locked: "none" | "type" | "place" }   // "type": current stop, type fixed; "place": reached, type and place fixed (lockedStopCount)
export interface ChargeRow { key: string; id: string | null; kind: ChargeKind; amount: string; description: string }
export interface LoadFormModel { customer: { id: string; name: string } | null; driver_id: string; truck_id: string; trailer_id: string; equipmentTouched: boolean; stops: StopRow[]; charges: ChargeRow[];
  loaded_mi: string; empty_mi: string; loadedTouched: boolean; emptyTouched: boolean; loadedHint: string | null; emptyHint: string | null }
export function initialLoadFormModel(o: LoadFormOptions, detail: LoadDetail | null, values?: Record<string, string>, places?: readonly PlaceOption[]): LoadFormModel;   // values (after a failed save) win over detail; places = getPlacesById for posted ids
export function withDriver(m: LoadFormModel, driverId: string, o: LoadFormOptions): LoadFormModel;   // fills truck and trailer unless equipmentTouched, then as withTruck
export function withStops(m: LoadFormModel, stops: StopRow[], o: LoadFormOptions): LoadFormModel;   // re-estimates untouched miles from each row's place coordinates
export function withTruck(m: LoadFormModel, truckId: string, o: LoadFormOptions): LoadFormModel;   // re-estimates untouched empty miles
```
- Dialog (`EntityForm`, width `lg`, title "New load" / "Edit 2611-00184"): Customer (search by name or MC; on edit the current customer is the initial value from `detail.load.customer_name`), Reference, Type, Dispatcher (default the current member), Sales rep; Stops editor — rows with Type, Place (search by name, city or ZIP; banned shown in `--bad`; the row posts `stops.<i>.place_id`), Window start and end (`datetime-local`) labelled with the place's zone ("Pacific time"), Reference, Notes, Move up / Move down / Remove; locked rows show type and place as text with "Reached"; "Add pickup" / "Add delivery" (new rows default to after the last); Driver, Truck, Trailer (when editing a load whose driver is terminated or whose unit is archived, that current value stays selectable, labelled "· terminated" / "· archived", and is the only such option); Commodity, Weight (lb); Loaded miles and Empty miles with the hint "Estimate: straight line × 1.2" or "No estimate: <place> has no coordinates."; Charges editor — Kind, Amount ($), Description, a running Total; Notes. A new load starts with one pickup, one delivery and one Linehaul row.
- [ ] **Step 1: Write the failing tests:**
```ts
const o = fixtureOptions();   // driver D-101 holds truck T1031 (last_drop CHI) and trailer R27721
const GRV: PlaceOption = { ...place, id: "GRV", lat: 39.8784, lng: -82.8838, timezone: "America/New_York" }, PDX = { ...place, id: "PDX", lat: 45.5152, lng: -122.6784, timezone: "America/Los_Angeles" }, NOC = { ...place, id: "NOC", name: "Nowhere Cold Storage", lat: null, lng: null };
let m = initialLoadFormModel(o, null);
expect(m.stops.map((s) => s.stop_type)).toEqual(["pickup", "delivery"]); expect(m.charges).toMatchObject([{ kind: "linehaul", amount: "" }]);
m = withStops(m, [{ ...m.stops[0], place: GRV }, { ...m.stops[1], place: PDX }], o);
expect(m).toMatchObject({ loaded_mi: "2443.6", loadedHint: "Estimate: straight line × 1.2" });
m = withDriver(m, "D-101", o); expect(m).toMatchObject({ truck_id: "T1031", trailer_id: "R27721" });
expect(withDriver({ ...m, equipmentTouched: true, truck_id: "T1032" }, "D-101", o).truck_id).toBe("T1032");
expect(m.empty_mi).toBe(String(estimateEmptyMiles({ lat: 41.8781, lng: -87.6298 }, { lat: 39.8784, lng: -82.8838 })));
const typed = { ...m, loaded_mi: "2500", loadedTouched: true };
expect(withStops(typed, [...typed.stops, { ...typed.stops[1], key: "x", id: null, place: GRV }], o).loaded_mi).toBe("2500");  // never overwrite typed miles
expect(withStops(m, [{ ...m.stops[0], place: NOC }, m.stops[1]], o)).toMatchObject({ loaded_mi: "", loadedHint: "No estimate: Nowhere Cold Storage has no coordinates." });
expect(initialLoadFormModel(o, enRouteDetail).stops.map((s) => s.locked)).toEqual(["place", "type", "none"]);   // visited, current, later
expect(initialLoadFormModel(o, detail).stops[1].start_local).toBe("2026-11-16T07:00");   // shown in the place's zone (PDX)
expect(initialLoadFormModel(o, detail, { "charges.0.amount": "6,5x" }).charges[0].amount).toBe("6,5x");   // input survives a failed save
expect(initialLoadFormModel(o, null, { "stops.0.place_id": "GRV", "stops.0.stop_type": "pickup" }, [GRV]).stops[0].place).toEqual(GRV);   // the picked place survives too
```
- [ ] **Step 2:** Run `npm run test -- form-model`. Expected: FAIL.
- [ ] **Step 3:** Implement `form-model.ts`. Run the test. Expected: PASS.
- [ ] **Step 4:** Implement the dialog components and the `new` / `edit` branches of `LoadDialogs` (only when `can.edit`; edit of a cancelled load renders the card instead). Field errors from `saveLoad` map onto rows by `stops.<i>.<field>` and `charges.<i>.amount`.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS. Manual check as the seeded owner: create a two-stop load, edit it, and confirm a failed save (empty customer) keeps every stop and charge as typed.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 8: Seed and end-to-end checks

**Files:**
- Create: `scripts/seed-data/loads.ts`, `scripts/seed-loads.ts`, `e2e/loads.spec.ts`, `src/lib/qa/seed-loads.test.ts`
- Modify: `scripts/seed.ts` (call `seedLoads` for both rooms; add user `billing@demo.tms.local` with `loads: view, accounting: edit`), `scripts/seed-data/master-data.ts` (`OTHER_ROOM_MASTER_DATA` gains 1 customer and 2 places), `e2e/helpers.ts` (`"billing"` added to the `signIn` union and `USERS`), `supabase/seed/README.md`. `scripts/seed.ts`, `e2e/helpers.ts` and the README come from Phase 0 Tasks 8–9 and `scripts/seed-master-data.ts` from Phase 1 Task 7: confirm at dispatch time how `seed.ts` creates users (through the service client, never by inserting memberships from app code), how it calls `seedMasterData`, and the exact `USERS` shape.

**Interfaces:**
- Consumes: Task 2 `advance`, `validateLoadInput`, `zonedTimeToUtc`, `ACTIVE_STATUSES`; Task 1 schema; Phase 1 `scripts/seed-data/master-data.ts` `DEMO_MASTER_DATA`, `OTHER_ROOM_MASTER_DATA` (D-101–D-109 hold trucks 1031–1039 and trailers 27721–27729; D-112 terminated; TQL; places at Groveport OH 39.8784,-82.8838 and Portland OR 45.5152,-122.6784), `scripts/seed-master-data.ts` `seedMasterData(admin, organizationId, data, today)`; Phase 0 seed rooms "Demo Carrier" (America/Chicago) and "Other Carrier", users `owner@`, `dispatch@` (edit on loads, dispatch, customers, places, drivers, trucks, trailers), `accounting@` (view on loads and customers), `nomodules@` (`@demo.tms.local`), `owner@other.tms.local`; `e2e/helpers.ts` `signIn(page, who)`, `USERS`; Playwright `webServer` on port 3200.
- Produces: `export interface SeedLoad { ref: string; customer: string; type: LoadType; driver: string | null; target: LoadStatus; billing: BillingStatus; cancelNote?: string; stops: { place: string; type: StopType; day: number; start: string; end: string | null }[]; charges: { kind: ChargeKind; dollars: string }[] }`; `export const DEMO_LOADS: SeedLoad[]`, `OTHER_ROOM_LOADS: SeedLoad[]`; `export async function seedLoads(admin: SupabaseClient, organizationId: string, loads: SeedLoad[], today: string, tz: string): Promise<{ created: number }>` — natural key `customer_ref`; times from `day` offsets and place-zone `HH:MM` through `zonedTimeToUtc`; stamps produced by replaying `advance(l, at, at)` up to `target` with times spaced along the appointments; loads (never naming `load_number`: the trigger issues it), stamped stops, status, billing and one `load_status_events` row per replayed step (`occurred_at` = the step time, `source` 'manual', `actor_id` null) are written with the service client — the refusing triggers bind only `authenticated` and `log_load_status_change()` skips `service_role`, so the seed's events are the only ones; a second run returns `created: 0`.
- Demo room, 30 loads: booked 8 (no crew), assigned 1, en_route_to_shipper 1, at_shipper 1, loaded 1, en_route_to_receiver 2 (one has five stops P, P, D, D, D, now past the second pickup), at_receiver 1, delivered 12 (billing not_ready 4, missing_paperwork 2, ready_to_bill 2, billed 2, paid 2; one hauled by terminated D-112), cancelled 3 with notes. Active loads use D-101–D-107 once each; D-108 and D-109 stay free for the e2e. `e2e/master-data.spec.ts` (Phase 1) moves D-101's truck and terminates D-102, so the five-stop load and every seed load this spec walks or edits use D-103–D-107; spec files must not depend on their run order. Lanes between the Phase 1 places; linehaul $900–$7,500, some fuel surcharge, one detention. Other room: 3 loads (booked, en_route_to_receiver, delivered) with its own driver; its first number equals the demo room's on purpose.
- [ ] **Step 1: Write the failing test** `src/lib/qa/seed-loads.test.ts`:
```ts
expect(DEMO_LOADS.length).toBe(30);
expect(new Set(DEMO_LOADS.map((l) => l.target))).toEqual(new Set(["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered", "cancelled"]));
it("passes the same validation as the dialog", () => { /* each load → LoadInput (today "2026-11-14") → validateLoadInput === {} */ });
it("reaches every target by replaying advance", () => {});
it("gives each active driver one active load and their own truck", () => { /* drivers of ACTIVE_STATUSES loads unique; truck = the driver's open assignment in DEMO_MASTER_DATA; no terminated driver on an active load */ });
it("leaves D-108 and D-109 without active loads", () => {});
it("keeps the five-stop load away from D-101 and D-102", () => {});
expect(DEMO_LOADS.filter((l) => l.target === "delivered" && l.billing !== "billed" && l.billing !== "paid").length).toBe(8);   // Needs billing
expect(DEMO_LOADS.some((l) => l.stops.length === 5)).toBe(true);
```
- [ ] **Step 2:** Run `npm run test -- seed-loads`. Expected: FAIL.
- [ ] **Step 3:** Write the data and `seedLoads`. Run `npm run db:reset && npm run seed && npm run seed`. Expected: the second run reports `created 0` for loads in both rooms; `npm run test -- seed-loads` PASS.
- [ ] **Step 4:** Write `e2e/loads.spec.ts`, signed in as `dispatch` (an ordinary employee) unless stated:
  - sidebar shows Loads; tab counts match the seed (Active 7, Booked 8, Delivered 12, Needs billing 8, Cancelled 3);
  - New load: type "tq" in Customer and pick TQL with ArrowDown and Enter; type "grove" in Place and pick the Groveport place; pickup there 2 days ahead 07:00–14:00, delivery at the Portland place 4 days ahead, linehaul `6,500` → Loaded miles shows 2443.6 with the estimate hint; driver D-109 fills truck 1039 and trailer 27729; save → the card opens via `?id=`, number matches `^\d{4}-\d{5}$` with the current Chicago `YYMM`, status Assigned, Total $6,500.00;
  - walk it: Start trip; Update status → set Time to 20 minutes ago (in the Groveport place's zone) → Arrived at shipper, and the stop shows that time while history adds "recorded …" only if more than 5 minutes apart; a Time 1 hour ahead shows "This time is in the future."; then Loaded, Departed shipper, Arrived at receiver; Update status → Step back with an empty note shows "Add a note."; with "Wrong button" → En route to receiver; then Arrived at receiver, Mark delivered → Delivered tab lists it; history shows 9 events with the note;
  - Review Focus 1: two pages on the five-stop load; page A presses the next step, then page B → "Someone else changed this record…"; after reload B sees A's status and one new history line;
  - editing that five-stop load: the visited pickups show "Reached" with no Remove; moving the last delivery's window and saving works;
  - Cancel a booked seed load with reason "Broker cancelled" → listed under Cancelled; a delivered load shows no Cancel button;
  - filter Customer = TQL, click Export → the CSV has a header plus exactly the footer's count of rows;
  - `accounting` (loads view only): sees Loads and the card, no New load, Edit, Update status or Cancel; `/loads?new=1` renders no dialog;
  - `billing`: on a Needs billing load, Update status shows only Billing; Ready to bill, then Billed → it leaves Needs billing;
  - `nomodules`: no Loads in the sidebar; `/loads` redirects home, never a 500; `otherOwner`: sees exactly 3 loads, none of the demo room's.
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npm run e2e`. Expected: all pass. Fix product bugs the tests expose in the owning files, not by weakening the tests.
- [ ] **Step 6:** Run `npm run qa`. Expected: lint, typecheck, test, build, qa:rls, e2e all green. Paste the summary lines into the report.
- [ ] **Step 7: Checkpoint.** Report changed paths.
