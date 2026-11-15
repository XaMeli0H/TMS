# Phase 3 — Samsara and Live Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Truck positions and driver hours flow into the TMS through one telematics seam (a Samsara driver proven on recorded fixtures, and a deterministic simulator that runs the product end to end without a token), and dispatchers watch active loads on the Live map screen of the approved mockup — list by risk, map, trip strip, KPI row and the shared load card with hours of service — with our own ETA and time buffer.

**Architecture:** `src/lib/telematics/` ports the KEPwise seam (types, factory, budget, host allow-list, sync skeleton): a `TelematicsDriver` interface, a factory that is the only place naming providers, the Samsara REST driver and the simulator. A sync core walks rooms with an enabled connection, writes the latest point per truck and the latest clock per driver through two service-role-only SQL functions, and is triggered by `POST /api/telematics/sync` (cron secret), a local script and a "Sync now" button. The Samsara token lives in Supabase Vault behind two service-role-only functions. ETA, buffer and risk are pure functions in `src/lib/dispatch/`; the Live map page is a server component with one client island that owns MapLibre.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Tailwind CSS 4, Supabase (Postgres 17, RLS, Vault `supabase_vault` 0.3.1 — present in the local stack) via CLI 2.105.0, vitest, Playwright. One new runtime dependency: `maplibre-gl@6.18.0` (Task 8).

**Spec:** `docs/superpowers/specs/2026-11-14-tms-design.md` (read 3, 5.4 last paragraph, 5.5, the «Телематика» part of 5.6, 5.7, 5.8, 5.11, 5.12, 7, 10а items 3, 4, 5, 6). Contracts: **the code as built** (where a plan differs, the code wins), then the reconciled Phase 1 and Phase 2 plans' "Produces" blocks, the task reports in `.superpowers/sdd/2026-11-14-phase-3-telematics-live-map/` (each report's last "Fix round" section wins), and the Ruling / Carry lines of the Phase 0–3 ledgers and `.superpowers/sdd/phase-{1,2,3}-notes.md`. Real names: `isPublicPath(pathname, nodeEnv)` (`@/lib/auth/public-paths`), `createClient` (`@/lib/supabase/server`), `createAdminClient` (`@/lib/supabase/admin`, `import "server-only"`), `hasModuleAccess` (`@/lib/auth/module-access`, re-exported by `@/lib/auth/session`), `readAll(page, pageSize?)` (`@/lib/supabase/paged`).

**Precondition (branch):** Tasks 1, 5, 6, 8 and 9 are built on a branch that contains Phase 0 complete (Tasks 1–9: seed users, `e2e/helpers.ts`, Playwright `webServer`), Phase 1 complete (migrations `0002`–`0007`, `src/lib/qa/room-scope.test.ts` with `ROOM_TABLES`, seed master data), Phase 2 complete (migration `0008`, `@/lib/loads/*`, `@/components/loads/*`, seed loads) and the branch `phase-3-early` merged (Tasks 2, 3, 4, 7). Check all four before Task 1; stop and report if one is missing. Look: `docs/design/approved-shell-loads-live.html` with "Экран" = "Live · карта" (`.list`, `.lh`, `.g`, `.it`, `.pr`, `.map`, `.mapbar`, `.trip`, `.kpi`, `.hos`, `--route`, `--map-*`). Seam source (read only): `/Users/ruslan/Projects/kepwise/src/lib/telematics/{types,driver,stub,logic,map,budget,positions-sync,sync-server,hosts}.ts`; REST driver shape: `git -C /Users/ruslan/Projects/kepwise show 92b49200^:src/lib/telematics/geotab.ts`.

## Global Constraints

Carried over verbatim from Phases 0–2 and the rulings:
- **Never commit or push.** The owner has not asked for commits. End each task by reporting changed paths; the coordinator stages a checkpoint.
- **Never touch `/Users/ruslan/Projects/kepwise` except to read it**, and never touch its Docker containers or ports 3000, 3100, 54320–54329. TMS uses ports: Next 3200; Supabase API 55321, DB 55322, shadow DB 55320, pooler 55329.
- Before writing Next.js code, read the relevant guide under `node_modules/next/dist/docs/`. Next 16 uses `src/proxy.ts`, not `middleware.ts`; a page's `searchParams` is a `Promise` (await it). React 19: component return types are `ReactNode` (no global `JSX` namespace); functions never cross the server→client boundary as props (server actions excepted).
- UI text is English only: short, sentence case, no exclamation marks. US conventions: miles, gallons, USD, 2-letter state codes.
- Money is integer cents (`bigint`, `_cents`). Distances are miles (`numeric(10,1)`, `_mi`). Timestamps are `timestamptz`.
- "Today" on the server is `todayIn(tz)`. `new Date().toISOString().slice(0, 10)` is forbidden.
- Every application table: `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references public.organizations (id) on delete cascade`, `created_at`, `updated_at` with the trigger `<t>_set_updated_at before update … execute function public.set_updated_at()`, RLS enabled, policies written with the helper functions, and the trigger `<t>_prevent_org_change`. No hard deletes: archive with `archived_at`. Each migration is wrapped in `begin; … commit;` and ends with a self-test block in the style of `0002_trucks.sql`. (Phase 3 exceptions, accepted: `truck_positions` and `driver_hos` are caches replaced in place, without `archived_at`; a connection is switched off with `is_enabled`.)
- Every server action that changes data calls its guard — `assertModule(...)` for room data — as its first statement, before reading the form or any other work (`src/lib/qa/action-guards.test.ts`), throws only `ActionError(code)`, and calls `recordAuditEvent(...)` on success. Every error code used exists in `src/lib/errors/messages.ts`. List and settings pages guard with `requireModule(module, "view")` and hide every edit control unless `hasModuleAccess(session, module, "edit")`; a page guard never demands "edit".
- **Every read of room data is bound to the active room.** Each query on a room table or view filters explicitly by `organization_id = <the session's active room>` (lists, counts, detail loaders, change feeds, exports, pickers). RLS says whether the user may see a row; it does not say which room is on screen — a member of two rooms, or a platform admin, would otherwise see rooms mixed. The shared list layer takes `organizationId` as a mandatory argument; a scanner test in `src/lib/qa/` checks reads of registered room tables and views, and each new table or view is added to its registry.
  Phase 3 detail: the scanner is `src/lib/qa/room-scope.test.ts` (`ROOM_TABLES`; it scans every non-test file under `src/` except `src/lib/{platform,supabase,qa}/`, so `src/lib/telematics/` too, and wants `.eq("organization_id", …)` in the same call chain as `.from("<table>")`); `.rpc()` calls pass `p_org`. The sync job is the one place that works across rooms: as `service_role`, room by room, the room list coming from a service-only SQL function.
- Every edit form posts the row's raw `updated_at`; a stale write is refused with `stale_record` (the update filters on it and checks the affected rows). Forms never lose input: a failed action returns `FormState.values` (`@/lib/masterdata/form`), minus secret fields.
- `createAdminClient()` may be imported only from files under `src/lib/platform/`, `src/lib/actions/platform*.ts`, `src/lib/actions/team.ts`, `src/lib/telematics/`, and `scripts/`.
- Colours only through the tokens in `src/app/globals.css`. No hex, `rgb()`, `hsl()` or Tailwind palette classes (`bg-zinc-100`, `text-red-500`) anywhere else.
- No new runtime dependency without a line in the task report saying why.
- Demo data is fictional. Nothing from `untitled folder/` may be copied into seed, tests or docs.
- Growing tables are read page by page with an explicit order. `.update()` and `.delete()` check affected rows when logic depends on them.
- Default deny: the baseline revokes default privileges from `anon` and `authenticated`; every migration grants explicitly in the style of 0001 §7 / 0002: `revoke all on table … from public, anon, authenticated`, column-list grants and `grant select` to `authenticated`, `grant all … to service_role`; every view `revoke all … from public, anon, authenticated` + `grant select … to authenticated`; every function `revoke all on function … from public, anon, authenticated`, then `grant execute` only to its caller (`authenticated` or `service_role`). `src/lib/qa/migrations.test.ts` checks RLS, a policy, both triggers, a grant to `authenticated` (or `-- no client access: <reason>` right above `create table`) and a `CASES` entry for every table with `organization_id`; it forbids `auth.uid()` and any grant to `anon` or `public`.
- Owner-rights (`security definer`) functions use `set search_path = ''` and name every relation and function with its schema (`public.<t>`, `vault.<f>`); functions callable by `authenticated` take the room (`p_org`) and check the caller's right in that room (`module_org_ids` / `edit_org_ids`), never "any room the caller is in"; `service_role`-only functions take `p_org` and are called only after a guard or the cron secret. Every view exposes `organization_id`.
- qa-rls: each table gets a `CASES` entry — generic `{ table, module, insertRow(orgId, ctx), patch, prepare?(ctx) }` or `{ table, module, custom(ctx), sweep: true }` (`sweep: true` on every custom case whose table references another room table). `ctx = { svc, anon, A, B, u: { ownerA, viewerA, memberA, adminA, ownerB, platform }, check(label, fn), expect: { denied(res, codes = ["42501"]), ok, rows, atLeast, count, none, includes, equals } }`; `viewerA` has view on every case module, `memberA` on none, `adminA` has `{ admin: "edit" }` (change rights through `ctx.svc` and restore them).
- Pure modules (`src/lib/dispatch/*` except `live-queries.ts`; `src/lib/telematics/*` except `secrets.ts`, `queries.ts`, `sync-server.ts`) import nothing server-only: the seed script (run by `tsx`) and client components import them.
- Memberships are inserted only through the service client (`src/lib/platform/invites.ts`; seed scripts under `scripts/`). Audit inserts must not chain `.select()`.
- A reference to another row of the room is a composite FK `(organization_id, x_id) references x (organization_id, id)`; every referenced table gets `unique (organization_id, id)`.
- Row types in `src/types/database.ts` are `export type X = { … }` (the file's style), appended inside `// ── Phase 3 Task N … ──` / `// ── end Phase 3 Task N ──` delimiters, and mirror the migration one to one; `timestamptz` → `string`, `int`/`numeric`/`bigint` → `number`, nullable → `| null`, enum columns typed by their union.
- A module's `built` flag in `src/lib/rights/modules.ts` flips to `true` in the task that lands its screen.
- Server actions call the guard before reading the form (scanner enforces).

Added by Phase 3:
- Migration file: `supabase/migrations/20261114150000_0009_telematics.sql` (Task 1 creates it, Task 5 appends the sync functions; confirm at dispatch that no later migration took the number). Every function follows the owner-rights and default-deny rules above.
- **Secrets.** The Samsara token is stored only through `public.set_room_secret()` and read only through `public.get_room_secret()`, both executable by `service_role` alone, called only from `src/lib/telematics/secret-store.ts` (pure, takes the service client as an argument, so the sync core and the seed can use it); `src/lib/telematics/secrets.ts` (`server-only`) wraps it for app code. The token is never returned by a server action, rendered (the input is `type="password"`, `autoComplete="off"`, always empty), put in a URL, logged (`console.*`), placed in an audit payload, in `FormState.values`, in `telematics_connections.config` or `last_error`, or in a thrown error's message. Errors leave drivers as `TelematicsError` codes; user-facing text is built from the code, never from a provider response body.
- Outbound calls go only to `https://api.samsara.com`, `https://api.eu.samsara.com` or `https://api.ca.samsara.com` (`SAMSARA_HOSTS`), with `redirect: "error"`, `cache: "no-store"` and `AbortSignal.timeout(TELEMATICS_FETCH_TIMEOUT_MS)` (10 000 ms). A stored base URL outside the list is refused on save and again in the driver.
- `createDriver()` in `src/lib/telematics/driver.ts` is the only code that names a provider implementation; everything else uses `TelematicsDriver`.
- Provider units are converted at the driver boundary: metres → miles (`/ 1609.344`), milliseconds → whole minutes (floor). Nothing past the driver sees metres, kilometres or milliseconds.
- Telematics never changes `loads.status`, never stamps `arrived_at` / `departed_at`, never writes `load_status_events` (spec 10а.3). Sync writes only `truck_positions`, `driver_hos` and its own connection row.
- `truck_positions` and `driver_hos` are written only by `upsert_truck_positions()` / `upsert_driver_hos()` (service role); no client grant to insert, update or delete them.
- ETA, buffer and risk come only from `estimateStop()` (`src/lib/dispatch/eta.ts`); screens never compute them. Every ETA shown carries the word "estimate" or "est."; a buffer resting on an assumed drive clock (`bufferLabel(…).uncertain`) is marked. Speed shown is the reported `speed_mph`, never derived from two positions; staleness comes from `positionAgeMin` / `STALE_POSITION_MIN`.
- Automatic sync runs at most once a minute per room; "Sync now" has a 20-second cooldown. Every provider call is bounded by a `Deadline`; `retry_after` honours `retryAfterSec` (capped at 300 s by the driver); only error codes are stored, never provider text. `maplibre-gl` is imported only by `src/components/live/live-map.tsx`.
- Telematics error texts live in `messages.ts` under `telematics_<code>` keys (`auth`, `internal`, `unavailable` are too generic for the shared map).

## Review Focus

1. Samsara lists a vehicle the TMS has never seen, or two trucks / two vehicles share a unit number: nothing is guessed — the vehicle shows as unmatched or ambiguous on the settings screen with the reason, and no position is written for it until an admin sets the truck's external id. (Task 2 test, Task 5 test)
2. The token is revoked or the HOS licence is missing in the middle of the day: the sync records `auth` / `licence` in plain words, other rooms keep syncing, a 403 on hours alone keeps positions flowing, and positions already stored turn "No live data" after 30 minutes instead of showing a confident ETA. (Task 3 test, Task 5 test, Task 7 test)
3. A position stamped in the future, or older than the one already stored: a fix more than 5 minutes ahead of the server clock is dropped, an older fix never overwrites a newer one, and a fix older than 30 minutes yields "Position is N min old", not a buffer. (Task 1 qa-rls case, Task 5 test, Task 7 test)
4. The sync route called twice at once, a 429 storm, or a connection disabled while a sync runs: exactly one run claims a room; a rate-limited room is not called again before `Retry-After`; a disabled room gets no further writes. (Task 1 qa-rls case, Task 5 test)
5. The tile server is down or the browser goes offline: the risk list, trip strip and card keep working, truck markers still render as DOM in the schematic fallback, an "Offline" pill shows the age of the data, and the minute refresh pauses instead of erroring. (Task 8 test, Task 9 e2e)

Also pinned by task tests, not repeated here: a stop without coordinates (Task 7), a window already closed (Task 7), daylight-saving time inside an ETA (Task 7), a truck with a position whose driver has no clock (Task 7, Task 8), a token that never reaches HTML or audit (Task 6, Task 9).

---

### Task 1: Schema, Vault secrets, live views, RLS and types

**Files:**
- Create: `supabase/migrations/20261114150000_0009_telematics.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `src/lib/telematics/types.ts` (the unions become `export type { TelematicsProvider, DutyStatus, TelematicsErrorCode, CapabilityState } from "@/types/database"`), `src/lib/qa/room-scope.test.ts` (`ROOM_TABLES` gains `telematics_connections`, `truck_positions`, `driver_hos`, `live_truck_list` in a `// ── Phase 3 Task 1 ──` block)
- Test: `src/lib/qa/migrations.test.ts` (existing scanner), `scripts/qa-rls.cases.mjs`, the existing `src/lib/telematics/*.test.ts` (must still pass)

**Interfaces:**
- Consumes: Phase 0 helpers `public.module_org_ids(text)`, `public.edit_org_ids(text)`, `public.admin_org_ids()` (= `edit_org_ids('admin')`), `public.verified_uid()`, `public.set_updated_at()`, `public.prevent_org_change()`; Phase 1 `trucks` (`unit_number`, `status`, `vin`, `external_vehicle_id`, `archived_at`), `drivers` (`first_name`, `last_name`, `external_driver_id`, `archived_at`), `equipment_assignments` (`driver_id`, `asset_type = 'truck'`, `truck_id`, open rows `ended_at is null`), each with `unique (organization_id, id)`; Phase 2 `loads` (`truck_id`, `driver_id`, `status`, `updated_at`; active = `assigned` … `at_receiver`, the list of `ACTIVE_STATUSES` in `@/lib/loads/model`); qa-rls `ctx` as in Global Constraints. Note: `module_org_ids('dispatch')` also requires `dispatch` in the room's `enabled_modules` (default: every module).
- Produces SQL tables (service columns implied):
  - `telematics_connections`: `provider text not null check (provider in ('samsara','simulator'))`, `config jsonb not null default '{}'` (only key `baseUrl`; check `jsonb_typeof(config) = 'object'`), `is_enabled boolean not null default false`, `last_sync_at timestamptz`, `last_error text` (≤ 300 chars), `last_error_code text check in ('auth','licence','rate_limited','unavailable','bad_response','no_token','internal')`, `capabilities jsonb` (`{ "vehicles": n, "gps": …, "hos": … }` from the last test or sync), `feed_cursor text`, `sync_started_at timestamptz`, `retry_after timestamptz`; `unique (organization_id)`. Triggers `telematics_connections_set_updated_at` and `_prevent_org_change` (likewise on the two tables below).
  - `truck_positions` (latest point per truck, replaced in place — a cache, so no `archived_at`): `truck_id uuid not null`, `lat numeric(9,6) not null check (lat between -90 and 90)`, `lng numeric(9,6) not null check (lng between -180 and 180)`, `heading_deg smallint check (between 0 and 359)`, `speed_mph numeric(5,1) check (between 0 and 150)`, `odometer_mi numeric(10,1) check (>= 0)`, `located_at timestamptz not null`, `received_at timestamptz not null default now()`, `location_label text`, `external_vehicle_id text not null`; `unique (truck_id)`; FK `truck_positions_truck_fk (organization_id, truck_id) → trucks`.
  - `driver_hos` (latest snapshot per driver): `driver_id uuid not null`, `duty_status text not null check in ('off_duty','sleeper_berth','driving','on_duty','yard_move','personal_conveyance','unknown')`, `drive_remaining_min`, `shift_remaining_min`, `cycle_remaining_min int check (>= 0)` (nullable), `captured_at timestamptz not null`, `received_at timestamptz not null default now()`; `unique (driver_id)`; FK `driver_hos_driver_fk (organization_id, driver_id) → drivers`.
- Produces SQL functions:
  - `set_room_secret(p_org uuid, p_name text, p_secret text) returns void` and `get_room_secret(p_org uuid, p_name text) returns text` — `security definer`, `set search_path = ''`; `p_name ~ '^[a-z_]{1,40}$'` else raise `invalid_secret_name`; Vault name `'room:' || p_org || ':' || p_name`; set uses `vault.update_secret` when the name exists, else `vault.create_secret`; `p_secret` null or blank deletes the row from `vault.secrets` (if the migration owner may not delete there — see the Step 3 check — it stores `''` instead); get reads `vault.decrypted_secrets` and returns `nullif(…, '')`, null when absent. `revoke all … from public, anon, authenticated; grant execute … to service_role`.
  - Vault check (Step 3): `select extversion from pg_extension where extname = 'supabase_vault'` returned `0.3.1` on the local stack on 2026-11-14 (`supabase/config.toml` has no Vault setting: the extension ships with the stack's Postgres image). If it returns no row at implementation time (e.g. a future cloud project without Vault), the fallback is an encrypted column: table `room_secrets (organization_id, name, ciphertext bytea, unique (organization_id, name))` with no client grants (marker `-- no client access: secrets`), the two functions gain a last argument `p_key text` and use pgcrypto `extensions.pgp_sym_encrypt` / `pgp_sym_decrypt`, and `secret-store.ts` passes env `TMS_SECRETS_KEY` (32+ random bytes, base64; `scripts/env-local.mjs` generates it like `CRON_SECRET`); the qa-rls cases stay the same. Report which path was taken.
  - `upsert_truck_positions(p_org uuid, p_rows jsonb) returns int` and `upsert_driver_hos(p_org uuid, p_rows jsonb) returns int` — definer, `set search_path = ''`, service_role only; every row gets `organization_id = p_org` (the composite FK refuses another room's truck or driver); write nothing and return 0 unless the room's connection `is_enabled` (Review Focus 4); `on conflict (truck_id|driver_id) do update … where truck_positions.located_at <= excluded.located_at` (resp. `captured_at`) so an older fix never overwrites a newer one (Review Focus 3); return rows written.
- Produces view `live_truck_list` (`security_invoker = false`, `where organization_id in (select public.module_org_ids('dispatch'))`): every non-archived truck — `truck_id, organization_id, unit_number, truck_status, driver_id, driver_name` (open truck assignment), `active_load_id` (a load of this truck in `assigned`…`at_receiver`, latest `updated_at`), `is_free` (`truck_status = 'active' and driver_id is not null and active_load_id is null`, spec 10а.5), `lat, lng, heading_deg, speed_mph, located_at, location_label`, `duty_status, drive_remaining_min, shift_remaining_min, cycle_remaining_min, hos_captured_at`; all names schema-qualified. Note: definer views filtered by `module_org_ids()` return nothing to the service role (no `verified_uid()`); service code reads base tables.
- Produces grants and policies: `telematics_connections` select `(id, organization_id, provider, config, is_enabled, last_sync_at, last_error, last_error_code, capabilities, created_at, updated_at)`, insert `(organization_id, provider, config, is_enabled)`, update `(provider, config, is_enabled)` to `authenticated`; policies `"telematics_connections select"` on `module_org_ids('admin')` (the settings page guards at view level), insert and update on `admin_org_ids()`; `feed_cursor`, `sync_started_at`, `retry_after` not granted. `truck_positions`, `driver_hos`: select to `authenticated`, policy `organization_id in (select public.module_org_ids('dispatch')) or organization_id in (select public.module_org_ids('loads'))` (spec 10а.6); nothing else. `live_truck_list`: select to `authenticated`. `grant all … to service_role` on the three tables. Delete granted nowhere. Self-test block: anon has nothing on the tables, the view and the four functions; `authenticated` cannot execute them nor select `feed_cursor`.
- Produces TypeScript (`src/types/database.ts`, Phase 3 delimiters): `export type TelematicsProvider = "samsara" | "simulator"; export type DutyStatus = "off_duty" | "sleeper_berth" | "driving" | "on_duty" | "yard_move" | "personal_conveyance" | "unknown"; export type TelematicsErrorCode = "auth" | "licence" | "rate_limited" | "unavailable" | "bad_response" | "no_token" | "internal"; export type CapabilityState = "available" | "not_licensed" | "not_supported";` (identical to the unions in `src/lib/telematics/types.ts`, which then re-exports them) and `export type TelematicsConnection = {…}` (the granted columns; `config: { baseUrl?: string }`; `capabilities: { vehicles: number; gps: CapabilityState; hos: CapabilityState } | null` — structurally `CapabilityReport`, declared here so `database.ts` imports nothing from `src/lib`), `TruckPosition`, `DriverHos`, `LiveTruckRow`.

- [ ] **Step 1: Write the failing qa-rls cases** (three `custom` entries with `sweep: true`, appended after Phase 2's cases in the order `telematics_connections` (module `admin`, so `viewerA` gets no view on it), `truck_positions`, `driver_hos` (module `dispatch`); the view is checked inside `truck_positions`):
```js
// telematics_connections
// svc inserts a simulator connection for A and B; ownerA and adminA read A's row (.eq("organization_id", A)); viewerA, memberA read 0; ownerB reads 0 of A
// ownerA update { is_enabled: true } → count 1; memberA → count 0; ctx.svc gives memberA { admin: "view" } → reads 1, update count 0; restore
// ownerA select("feed_cursor") → 42501; ownerA update { last_sync_at: now } → 42501; ownerA insert a second row for A → 23505
// secrets — "an ordinary member can never read a token"
await ctx.svc.rpc("set_room_secret", { p_org: A, p_name: "samsara_token", p_secret: "tok-A-qa" });
expect((await ctx.svc.rpc("get_room_secret", { p_org: A, p_name: "samsara_token" })).data).toBe("tok-A-qa");
for (const who of ["ownerA", "adminA", "viewerA", "memberA", "ownerB"]) denied(await u[who].db.rpc("get_room_secret", { p_org: A, p_name: "samsara_token" }));   // 42501
denied(await u.memberA.db.rpc("set_room_secret", { p_org: A, p_name: "samsara_token", p_secret: "x" })); denied(await ctx.anon.rpc("get_room_secret", { p_org: A, p_name: "samsara_token" }));
denied(await u.ownerA.db.schema("vault").from("decrypted_secrets").select("*"), ["PGRST106", "42501"]);   // vault is not an exposed API schema
// no row of any client-readable table or view contains "tok-A-qa" (select * from telematics_connections, audit_log as ownerA)
// set "" → get returns null; p_name "../x" → denied(res, ["P0001"]) with message invalid_secret_name; B's get of A's name → null
// truck_positions / driver_hos (svc creates truck T and driver D in A, enables A's connection)
expect((await ctx.svc.rpc("upsert_truck_positions", { p_org: A, p_rows: [{ truck_id: T, lat: 41.8781, lng: -87.6298, located_at: "2026-11-14T15:00:00Z", external_vehicle_id: "v1" }] })).data).toBe(1);
// same row with located_at 14:00Z → returns 0 and the stored row keeps 15:00Z (Review Focus 3)
// disable A's connection → upsert of a newer fix returns 0 (Review Focus 4); re-enable
// upsert_truck_positions(p_org: A) naming B's truck → error 23503, nothing written
// ownerA (loads/dispatch via owner) reads 1; memberA reads 0; ctx.svc gives memberA { loads: "view" } only → reads 1 (spec 10а.6); ownerB reads 0; anon reads 0
// ownerA insert / update / delete on truck_positions and driver_hos → all refused; ownerA rpc upsert_truck_positions → 42501
// live_truck_list: ownerA sees T with lat set and is_free false while an assigned load holds T; memberA with { loads: "view" } only reads 0 rows; restore memberA {}
// two rooms: ctx.svc makes memberA a { dispatch: "view" } member of A and B (B gets its own truck and fix) → live_truck_list .eq("organization_id", A) returns only A's; without the filter both (proof that the app filter picks the room); remove the B membership
```
- [ ] **Step 2:** Run `npm run qa:rls`. Expected: FAIL (tables missing).
- [ ] **Step 3:** Run the Vault check `docker exec supabase_db_tms psql -U postgres -At -c "select extversion from pg_extension where extname='supabase_vault'"`. Expected: `0.3.1` → Vault path; empty → fallback path above. On the Vault path also run `select has_table_privilege('postgres','vault.secrets','DELETE'), has_table_privilege('postgres','vault.decrypted_secrets','SELECT')` (the migration owner runs the definer functions) and report both. Write the migration as listed (indexes: `truck_positions (organization_id)`, `driver_hos (organization_id)`; triggers per Global Constraints; `create extension if not exists supabase_vault with schema vault` guarded by the check).
- [ ] **Step 4:** Run `npm run db:reset && npm run test -- migrations && npm run qa:rls`. Expected: PASS. Prove the secret guard bites: locally `grant execute on function public.get_room_secret(uuid, text) to authenticated`, see the member case fail, `npm run db:reset`; note it in the report.
- [ ] **Step 5:** Write the types, switch `src/lib/telematics/types.ts` to the re-exports, register the four names in `ROOM_TABLES`. Run `npm run typecheck && npm run test -- qa telematics`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths and which secret path (Vault or fallback) was taken.

---

### Task 2: The telematics seam — types, errors, units, factory, matching, budget

**Status: built** — see task-2-report.md; signatures below are superseded by the report where they differ.

**Files:**
- Create: `src/lib/telematics/{types,errors,units,budget,match,driver}.ts`
- Test: `src/lib/telematics/{errors,units,budget,match,driver}.test.ts`

**Interfaces:**
- Consumes: Task 1 types; KEPwise `types.ts`, `driver.ts`, `budget.ts`, `logic.ts` (`fleetMatchSummary` shape) as port sources.
- Produces:
```ts
/* types.ts */ export const PROVIDERS: readonly { value: TelematicsProvider; label: string }[];   // Samsara, Simulator
export interface TelematicsVehicle { externalId: string; name: string; vin: string | null; plate: string | null }
export interface TelematicsPosition { externalId: string; lat: number; lng: number; headingDeg: number | null; speedMph: number | null; odometerMi: number | null; locatedAt: string; label: string | null }
export interface TelematicsHosClock { externalDriverId: string; driverName: string; externalVehicleId: string | null; dutyStatus: DutyStatus;
  driveRemainingMin: number | null; shiftRemainingMin: number | null; cycleRemainingMin: number | null; capturedAt: string }
export type CapabilityState = "available" | "not_licensed" | "not_supported";
export interface CapabilityReport { vehicles: number; gps: CapabilityState; hos: CapabilityState }
export interface PositionsPage { positions: TelematicsPosition[]; cursor: string | null }
export interface TelematicsDriver {   // as built (Task 3 fix round): every method takes an optional deadline
  listVehicles(opts?: { deadline?: Deadline }): Promise<TelematicsVehicle[]>;
  getPositions(opts?: { after?: string | null; deadline?: Deadline }): Promise<PositionsPage>;   // spec 5.8 sketch + feed cursor
  getHosClocks?(opts?: { deadline?: Deadline }): Promise<TelematicsHosClock[]>;
  checkCapabilities(opts?: { deadline?: Deadline }): Promise<CapabilityReport>;
}
export interface TelematicsConfig { baseUrl?: string }
/* errors.ts */ export type TelematicsErrorKind = "auth" | "licence" | "rate_limited" | "unavailable" | "bad_response";
export class TelematicsError extends Error { readonly kind: TelematicsErrorKind; readonly retryAfterSec: number | null; readonly status: number | null; constructor(kind, opts?: { retryAfterSec?: number; status?: number }) }   // message = kind, never a body
export function errorCodeOf(e: unknown): TelematicsErrorCode;   // TelematicsError → kind; anything else → "internal"
/* units.ts */ export const METERS_PER_MILE = 1609.344;
export function metersToMiles(m: unknown): number | null;    // rounded to 0.1; non-finite or < 0 → null
export function msToMinutes(ms: unknown): number | null;     // floor; negative → 0; non-finite → null
export function normalizeHeading(deg: unknown): number | null;   // ((round(deg) % 360) + 360) % 360
/* budget.ts (port) */ export const TELEMATICS_FETCH_TIMEOUT_MS = 10_000, SYNC_BUDGET_MS = 50_000, ROOM_HEADROOM_MS = 25_000;
export interface Deadline { expired(): boolean; remainingMs(): number } export function deadlineIn(ms: number, now?: () => number): Deadline;
/* match.ts */ export interface MatchTruck { id: string; unit_number: string; vin: string | null; external_vehicle_id: string | null }   // non-archived only
export type MatchVia = "external_id" | "unit_number" | "vin";
export interface TruckMatch { truckId: string; externalId: string; via: MatchVia }
export interface AmbiguousVehicle { externalId: string; name: string; reason: "duplicate_vehicle_name" | "duplicate_truck_unit" | "unit_vin_conflict" | "duplicate_vehicle_vin"; truckIds: string[] }   // truckIds may be empty
export interface MatchSummary { matched: TruckMatch[]; ambiguous: AmbiguousVehicle[]; unknownVehicles: TelematicsVehicle[]; trucksWithoutVehicle: { truckId: string; unit: string }[] }
export function normalizeUnit(name: string): string;   // trim, uppercase, strip a leading "TRUCK", "UNIT" or "#", collapse spaces
export function matchTrucks(trucks: readonly MatchTruck[], vehicles: readonly TelematicsVehicle[]): MatchSummary;
/* driver.ts — the only file naming implementations */ export interface DriverContext { token: string | null; fetch?: typeof fetch; now?: () => Date; world?: SimWorld; sleep?: (ms: number) => Promise<void> }
export type { SimWorld };   // from ./simulator (Task 4)
export function createDriver(conn: { provider: TelematicsProvider; config: TelematicsConfig }, ctx: DriverContext): TelematicsDriver;   // samsara without (or blank) token → throws TelematicsError("auth"); simulator without world, unknown provider → TelematicsError("unavailable")
// Task 1 moves TelematicsProvider, DutyStatus, TelematicsErrorCode, CapabilityState to @/types/database; types.ts re-exports them.
```
- [ ] **Step 1: Write the failing tests:**
```ts
/* units.test.ts */ expect(metersToMiles(1609.344)).toBe(1); expect(metersToMiles(482803.2)).toBe(300); expect(metersToMiles(160934)).toBe(100); expect(metersToMiles(-5)).toBeNull(); expect(metersToMiles("x")).toBeNull();
expect(msToMinutes(22_200_000)).toBe(370); expect(msToMinutes(59_999)).toBe(0); expect(msToMinutes(-1)).toBe(0); expect(msToMinutes(null)).toBeNull();
expect(normalizeHeading(-1)).toBe(359); expect(normalizeHeading(360)).toBe(0); expect(normalizeHeading(151.69)).toBe(152);
/* errors.test.ts */ expect(new TelematicsError("rate_limited", { retryAfterSec: 0.40235 })).toMatchObject({ kind: "rate_limited", retryAfterSec: 0.40235, message: "rate_limited" });
expect(errorCodeOf(new TypeError("fetch failed"))).toBe("internal"); expect(errorCodeOf(new TelematicsError("licence"))).toBe("licence");
/* budget.test.ts */ let t = 0; const d = deadlineIn(1000, () => t); expect(d.expired()).toBe(false); t = 1000; expect(d.expired()).toBe(true); expect(d.remainingMs()).toBe(0);
/* match.test.ts — Review Focus 1 */ const T = (id, unit, vin = null, ext = null) => ({ id, unit_number: unit, vin, external_vehicle_id: ext });
const V = (externalId, name, vin = null) => ({ externalId, name, vin, plate: null });
expect(normalizeUnit(" truck #1041 ")).toBe("1041"); expect(normalizeUnit("Unit 10-41")).toBe("10-41");
const r = matchTrucks([T("t1", "1041", null, "s-9"), T("t2", "1042"), T("t3", "1043", "1FUJHHDR2NLMK1234"), T("t4", "1044")],
  [V("s-9", "Old name"), V("s-2", "1042"), V("s-3", "Cascadia", "1fujhhdr2nlmk1234"), V("s-5", "1050"), V("s-6", "1044"), V("s-7", "1044")]);
expect(r.matched).toEqual([{ truckId: "t1", externalId: "s-9", via: "external_id" }, { truckId: "t2", externalId: "s-2", via: "unit_number" }, { truckId: "t3", externalId: "s-3", via: "vin" }]);
expect(r.ambiguous).toEqual([{ externalId: "s-6", name: "1044", reason: "duplicate_vehicle_name", truckIds: ["t4"] }, { externalId: "s-7", name: "1044", reason: "duplicate_vehicle_name", truckIds: ["t4"] }]);
expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-5"]); expect(r.trucksWithoutVehicle).toEqual([{ truckId: "t4", unit: "1044" }]);
expect(matchTrucks([T("a", "1041"), T("b", "1041")], [V("s-1", "1041")]).ambiguous[0]).toMatchObject({ reason: "duplicate_truck_unit", truckIds: ["a", "b"] });
expect(matchTrucks([T("a", "1041"), T("b", "1042", "1FUJHHDR2NLMK1234")], [V("s-1", "1041", "1FUJHHDR2NLMK1234")]).ambiguous[0]).toMatchObject({ reason: "unit_vin_conflict", truckIds: ["a", "b"] });
expect(matchTrucks([T("a", "1041", null, "s-1")], [V("s-2", "1041")]).matched).toEqual([]);   // a truck with a stored id is never re-matched by unit
/* driver.test.ts */ expect(() => createDriver({ provider: "samsara", config: {} }, { token: null })).toThrow(TelematicsError);
expect(createDriver({ provider: "simulator", config: {} }, { token: null, world: EMPTY_WORLD }).getHosClocks).toBeTypeOf("function");
```
- [ ] **Step 2:** Run `npm run test -- telematics`. Expected: FAIL.
- [ ] **Step 3:** Implement the six files. `matchTrucks` order: (1) stored `external_vehicle_id` equal to a vehicle id; (2) among the rest, `normalizeUnit(name) === unit_number`; (3) VIN equal (uppercase). A vehicle name used by two vehicles, a unit held by two trucks, or a unit and a VIN pointing at different trucks is ambiguous and matches nothing; output arrays are sorted by `externalId` / `unit`. `driver.ts` imports `createSamsaraDriver` (Task 3) and `createSimulatorDriver` (Task 4); until they exist, export stubs that throw `TelematicsError("unavailable")` and replace them in those tasks.
- [ ] **Step 4:** Run `npm run test -- telematics`. Expected: PASS.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 3: Samsara driver on recorded fixtures

**Status: built** — see task-3-report.md; signatures below are superseded by the report where they differ.

**Files:**
- Create: `src/lib/telematics/{samsara,hosts}.ts`, `src/lib/telematics/fixtures/samsara/{vehicles-page-1,vehicles-page-2,stats-feed-page-1,stats-feed-page-2,stats-feed-empty,stats-snapshot,hos-clocks,error}.json`, `src/lib/telematics/fixtures/samsara/README.md` (source page and date of each fixture)
- Modify: `src/lib/telematics/driver.ts`
- Test: `src/lib/telematics/{samsara,hosts}.test.ts`

**Interfaces:**
- Consumes: Task 2 types, `TelematicsError`, units, `Deadline`, `TELEMATICS_FETCH_TIMEOUT_MS`.
- Produces: `export const SAMSARA_HOSTS = ["api.samsara.com", "api.eu.samsara.com", "api.ca.samsara.com"] as const; export function validSamsaraBaseUrl(v: string): boolean;` (empty → true; `https:` only; host exactly in the list; no port, path other than `/`, query, user or password) `export function samsaraBaseUrl(c: TelematicsConfig): string;` (default `https://api.samsara.com`; invalid → throws `TelematicsError("bad_response")` before any request) `export function createSamsaraDriver(config: TelematicsConfig, ctx: Required<Pick<DriverContext, "token">> & DriverContext): TelematicsDriver;` `export const MAX_FEED_PAGES = 20, MAX_LIST_PAGES = 20, MAX_RETRY_AFTER_SEC = 300;` As built (fix round): `retryAfterSec` is capped at 300 s (null when the provider sent none); any first-page 4xx other than 401/403/429 on a stored cursor restarts once without it; a 429 is waited out only when ≤ 5 s and at least 2 s of deadline remain; each method without a deadline uses `deadlineIn(SYNC_BUDGET_MS)`; fixes are sanitised at the boundary (ISO `locatedAt`, > 5 min in the future dropped, exactly 0,0 dropped). Known gap (Task 5 fixes it): a request aborted by the deadline throws `unavailable` and drops the pages already read.
- Endpoints, verified 2026-11-14 against developers.samsara.com:
  - `GET /fleet/vehicles?limit=512&after=<cursor>` → `data[].{id, name, vin, licensePlate, externalIds}`, `pagination.{endCursor, hasNextPage}`; limit 1–512; scope Read Vehicles; 25 req/s. — https://developers.samsara.com/reference/listvehicles
  - `GET /fleet/vehicles/stats/feed?types=gps,obdOdometerMeters,gpsOdometerMeters&after=<cursor>` (at most 3 types) → `data[].{id, name, externalIds, gps[], obdOdometerMeters[], gpsOdometerMeters[]}`; `gps[]` items `{ time, latitude, longitude, headingDegrees, speedMilesPerHour, isEcuSpeed, reverseGeo: { formattedLocation }, address: { id, name } }` (time, latitude, longitude required); `pagination.endCursor` may be `""`; first call without `after` returns the latest stats; `hasNextPage: false` means wait ≥ 5 s. — https://developers.samsara.com/reference/getvehiclestatsfeed, https://developers.samsara.com/docs/vehicle-stats-feed
  - `GET /fleet/vehicles/stats?types=gps` (snapshot; `gps` is one object, response paginated) — used only by `checkCapabilities`. Shape confirmed at https://developers.samsara.com/reference/getvehiclestats; the path itself comes from the research notes and was not visible in the fetched reference — the driver treats a 404 here as `gps: "available"` when the feed call succeeds.
  - `GET /fleet/hos/clocks?limit=512&after=<cursor>` → `data[].{driver: {id, name}, currentDutyStatus: {hosStatusType}, currentVehicle: {id, name, ExternalIds}, clocks: {break: {timeUntilBreakDurationMs}, drive: {driveRemainingDurationMs}, shift: {shiftRemainingDurationMs}, cycle: {cycleRemainingDurationMs, cycleStartedAtTime, cycleTomorrowDurationMs}}, violations}`; `hosStatusType` ∈ `offDuty, sleeperBed, driving, onDuty, yardMove, personalConveyance`, or `""` when the app is disconnected; scope Read ELD Compliance Settings (US); Safety-only orgs have no access. No timestamp on a clock: `capturedAt` = the response's `Date` header, else `now()`. — https://developers.samsara.com/reference/gethosclocks, https://developers.samsara.com/docs/required-plans-for-api-and-webhooks
  - Errors: body `{ message, requestId }` on 4xx; 5xx bodies are plain strings; 401 missing/invalid token; 403 token lacks access (licence or scope); 429 with `Retry-After` in fractional seconds (`0.40235`); limits 150 req/s per token, 200 req/s per org. — https://developers.samsara.com/docs/response-codes, https://developers.samsara.com/docs/rate-limits
  - Not confirmed in the docs, so the driver tolerates both: whether an expired or foreign feed cursor answers 400 (driver retries once without `after`), and whether a licence gap answers 403 or an empty `data` (empty HOS data → `hos: "available"`, zero clocks).
- Error mapping: 401 → `auth`; 403 → `licence`; 429 → wait `Retry-After` (default 1 s) once if ≤ 5 s and the deadline allows, then `rate_limited` with `retryAfterSec`; 5xx, network failure, timeout → `unavailable`; 404, non-JSON, missing `data` or `pagination` → `bad_response`. In `checkCapabilities`, 403 on HOS → `hos: "not_licensed"` (a state, not a throw); 403 on vehicles → throws `licence`.

- [ ] **Step 1: Write the fixtures** from the reference pages' schemas (fictional ids, names `1031`–`1033`, coordinates near Chicago and Indianapolis; feed page 1 has two `gps` points for one vehicle, a vehicle without `gps`, one point missing `latitude`, `hasNextPage: true`; page 2 `hasNextPage: false`, `endCursor: ""`; `hos-clocks.json` covers every `hosStatusType` plus `""`).
- [ ] **Step 2: Write the failing tests** (fake `fetch` records each `Request`; `sleep` is a spy):
```ts
const TOKEN = "samsara-secret-TEST-123";
it("sends the bearer token, no-store and no redirects, only to the allowed host", async () => { /* every call: headers.authorization === `Bearer ${TOKEN}`, redirect "error", url.origin "https://api.samsara.com" */ });
it("pages vehicles until hasNextPage is false", async () => { /* 2 calls, second with after=<page1 endCursor>; 3 vehicles; vin uppercased; plate from licensePlate */ });
it("reads the feed: latest point per vehicle, units converted, cursor returned", async () => {
  const r = await d.getPositions({ after: null });
  expect(r.positions).toContainEqual({ externalId: "281474977075001", lat: 41.8781, lng: -87.6298, headingDeg: 152, speedMph: 55, odometerMi: 300, locatedAt: "2026-11-14T15:00:00Z", label: "I-65 S, Lowell, IN" });
  expect(r.positions.map((p) => p.externalId)).not.toContain("281474977075003");   // no usable gps point
  expect(r.cursor).toBe("page1-end");                                              // "" on the last page keeps the previous cursor
  expect(urls[0].searchParams.get("types")).toBe("gps,obdOdometerMeters,gpsOdometerMeters");
});
it("passes the stored cursor and restarts once when the cursor is refused with 400", async () => {});
it("stops paging at the deadline and returns what it has", async () => {});
it("maps clocks to minutes and duty statuses", async () => { /* driveRemainingDurationMs 22200000 → 370; sleeperBed → sleeper_berth; "" → unknown; capturedAt = Date header */ });
it("maps 401 to auth and 403 to licence", async () => {});
it("reports a missing HOS licence as a state", async () => { /* clocks 403 → checkCapabilities() === { vehicles: 3, gps: "available", hos: "not_licensed" } */ });
it("waits Retry-After once on 429, then reports rate_limited with the delay", async () => { /* 429 "0.40235" then 200 → sleep(403) once; 429 twice → TelematicsError rate_limited, retryAfterSec 0.40235; Retry-After "30" → no wait, rate_limited 30 */ });
it("maps 500, a thrown fetch and a timeout to unavailable, and HTML to bad_response", async () => {});
it("never puts the token in an error", async () => { /* for each failure above: String(e), e.message, JSON.stringify(e) do not contain TOKEN */ });
/* hosts.test.ts */ for (const ok of ["", "https://api.samsara.com", "https://api.eu.samsara.com/"]) expect(validSamsaraBaseUrl(ok)).toBe(true);
for (const bad of ["http://api.samsara.com", "https://api.samsara.com.evil.io", "https://evil.io/api.samsara.com", "https://api.samsara.com:8443", "https://u:p@api.samsara.com", "https://169.254.169.254", "https://api.samsara.com/v1?x=1"]) expect(validSamsaraBaseUrl(bad)).toBe(false);
```
- [ ] **Step 3:** Run `npm run test -- samsara hosts`. Expected: FAIL.
- [ ] **Step 4:** Implement `hosts.ts`, `samsara.ts` (one private `request(path, params, deadline)` doing headers, timeout, error mapping and the single 429 wait) and wire `createSamsaraDriver` into `driver.ts`. Latest point = greatest `time`; odometer = latest `obdOdometerMeters`, else latest `gpsOdometerMeters`; `label` = `reverseGeo.formattedLocation ?? address.name ?? null`.
- [ ] **Step 5:** Run `npm run test -- telematics`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths and any schema detail the fixtures had to assume.

---

### Task 4: Simulator driver

**Status: built** — see task-4-report.md; signatures below are superseded by the report where they differ.

**Files:**
- Create: `src/lib/telematics/simulator.ts`
- Modify: `src/lib/telematics/driver.ts`
- Test: `src/lib/telematics/simulator.test.ts`

**Interfaces:**
- Consumes: Task 2 types; `greatCircleMiles`, `ROAD_FACTOR`, `isLatLng` from `@/lib/dispatch/distance` (as built; not `src/lib/loads/miles.ts`).
- Produces:
```ts
export const SIM_SPEED_MPH = 55, SIM_DRIVE_MIN = 660, SIM_BREAK_MIN = 600, SIM_SHIFT_MIN = 840, SIM_CYCLE_MIN = 4200;
export interface SimStop { lat: number | null; lng: number | null; arrived_at: string | null; departed_at: string | null }
export interface SimLoad { truckId: string; driverId: string; status: LoadStatus; startedAt: string | null; stops: SimStop[] }   // startedAt = occurred_at of the event to en_route_to_shipper
export interface SimWorld { trucks: { id: string; unit_number: string; vin: string | null }[]; drivers: { id: string; driver_number: string; name: string; truckId: string | null }[];
  loads: SimLoad[]; lastDrops: Record<string, { lat: number; lng: number }>;   // truckId → last delivery place of its latest delivered load
  odometerBaseMi?: Record<string, number> }   // as built: truckId → miles of earlier loads (default 0)
// As built: distance from @/lib/dispatch/distance; LoadStatus declared locally until Phase 2 Task 1 makes it a re-export of @/types/database;
// the moving clock belongs to load.driverId (vehicle = the load's truck), at most one clock per driver; odometer and cycle count every leg of the active load; whole-minute ticks.
export function simDrivingMinutes(elapsedMin: number): number;   // floor(e / 1260) * 660 + min(e mod 1260, 660)
export function simulateFleet(world: SimWorld, now: Date): { vehicles: TelematicsVehicle[]; positions: TelematicsPosition[]; clocks: TelematicsHosClock[] };
export function createSimulatorDriver(world: SimWorld, now: () => Date): TelematicsDriver;   // checkCapabilities → { vehicles: trucks.length, gps: "available", hos: "available" }; cursor always null
```
- Rules: vehicle `externalId = "sim-" + truck.id`, `name = unit_number`, `vin`; driver `externalDriverId = "sim-" + driver.id`. A truck on a load in `en_route_to_shipper` / `en_route_to_receiver` moves from the previous stop (its `departed_at` is the leg start) — or, for the first leg, from `lastDrops[truckId]` (else the first stop) starting at `startedAt` — toward the current stop (first without `departed_at`), by linear interpolation in lat/lng with fraction `min(1, 55 × simDrivingMinutes(elapsed) / 60 / (greatCircleMiles × 1.2))`; heading = initial bearing, speed 55 while driving, 0 on a break or after reaching the stop (it parks there; telematics never stamps arrival). `assigned` → parked at `lastDrops` (else first stop); `at_shipper`, `loaded`, `at_receiver` → parked at the current stop; no active load → parked at `lastDrops`, else no position. A stop without coordinates gives no position. `locatedAt = now` (whole seconds). Odometer = `200000 + hash(truckId) % 100000` + miles driven on the leg. Clock for a moving truck with phase `p = elapsed mod 1260`: `p < 660` → `driving`, drive `660 − p`, shift `max(0, 840 − p)`; else `sleeper_berth`, drive 0, shift 0; parked or free → `on_duty` at a stop / `off_duty` otherwise, drive 660, shift 840; cycle `max(0, 4200 − (1200 + hash(driverId) % 1200) − drivenOnLeg)`. A driver without a truck gets no clock.

- [ ] **Step 1: Write the failing tests** (CHI = 41.8781,-87.6298, IND = 39.7684,-86.1581; great circle 164.82 mi, road 197.79 mi):
```ts
const T0 = "2026-11-16T12:00:00Z", at = (min: number) => new Date(Date.parse(T0) + min * 60_000);
const world: SimWorld = { trucks: [{ id: "t1", unit_number: "1041", vin: null }, { id: "t2", unit_number: "1042", vin: null }, { id: "t3", unit_number: "1043", vin: null }],
  drivers: [{ id: "d1", driver_number: "D-101", name: "Marcus Hill", truckId: "t1" }, { id: "d9", driver_number: "D-109", name: "Ana Diaz", truckId: null }],
  loads: [{ truckId: "t1", driverId: "d1", status: "en_route_to_receiver", startedAt: null, stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, { ...IND, arrived_at: null, departed_at: null }] }],
  lastDrops: { t2: DAL } };
const p = (min) => simulateFleet(world, at(min)).positions.find((x) => x.externalId === "sim-t1")!;
expect(p(60)).toMatchObject({ speedMph: 55, headingDeg: 152 }); expect(p(60).lat).toBeCloseTo(41.2914, 4); expect(p(60).lng).toBeCloseTo(-87.2206, 4);
expect(p(240)).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0 });                       // reached at 215.8 min, parked, no arrival stamped
expect(simulateFleet(world, at(60)).positions.find((x) => x.externalId === "sim-t2")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });   // free truck at its last drop
expect(simulateFleet(world, at(60)).positions.some((x) => x.externalId === "sim-t3")).toBe(false);   // no load, no last drop
expect(simDrivingMinutes(700)).toBe(660); expect(simDrivingMinutes(1300)).toBe(700);           // the 10-hour break is honoured
expect(simulateFleet(world, at(60)).clocks).toEqual([expect.objectContaining({ externalDriverId: "sim-d1", dutyStatus: "driving", driveRemainingMin: 600, shiftRemainingMin: 780 })]);   // d9 has no truck → no clock
expect(simulateFleet(world, at(60))).toEqual(simulateFleet(world, at(60)));                    // deterministic
it("parks a truck whose current stop has no coordinates nowhere", () => {});
it("starts the first leg at startedAt from the last drop", () => {});
```
- [ ] **Step 2:** Run `npm run test -- simulator`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire `createSimulatorDriver` into `driver.ts` (`ctx.world` required; `ctx.now` default `() => new Date()`).
- [ ] **Step 4:** Run `npm run test -- telematics`. Expected: PASS.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 5: Synchronisation — core, route, script

**Files:**
- Modify: `supabase/migrations/20261114150000_0009_telematics.sql` (append "Sync"), `src/lib/auth/public-paths.ts`, `src/lib/auth/public-paths.test.ts`, `package.json` (`"telematics:sync": "node scripts/telematics-sync.mjs"`), `scripts/qa-rls.cases.mjs`, `src/lib/errors/messages.ts`, `src/lib/telematics/{samsara,samsara.test}.ts` (deadline abort, below)
- Create: `src/lib/telematics/{secret-store,secrets,world,sync-plan,sync-core,sync-server}.ts`, `src/app/api/telematics/sync/route.ts`, `scripts/telematics-sync.mjs`
- Test: `src/lib/telematics/{sync-plan,sync-core,world}.test.ts`, `src/app/api/telematics/sync/route.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4 as built (`createDriver`, `matchTrucks`, `MatchTruck`, `TruckMatch`, `deadlineIn`, `SYNC_BUDGET_MS`, `ROOM_HEADROOM_MS`, `errorCodeOf`, `TelematicsError.retryAfterSec`, `SimWorld`); `createAdminClient` (`@/lib/supabase/admin`, server-only: only `secrets.ts` and `sync-server.ts` import it); `readAll`; `isPublicPath(pathname, nodeEnv)`; `errorMessage`; Phase 1 tables `trucks`, `drivers` (`external_driver_id`), `equipment_assignments`; Phase 2 tables `loads`, `load_stops`, `load_status_events`, view `load_stop_list` (`place_lat`, `place_lng`).
- Produces SQL (service_role only; `set search_path = ''`): `telematics_enabled_rooms() returns setof uuid` (rooms with `is_enabled`, ordered by id — the sweep's room list, so no unbound `.from()` read exists); `claim_telematics_sync(p_org uuid, p_manual boolean default false) returns boolean` — one `update … set sync_started_at = now() where organization_id = p_org and is_enabled and (sync_started_at is null or sync_started_at < now() - interval '2 minutes') and (retry_after is null or retry_after <= now()) and (p_manual or last_sync_at is null or last_sync_at < now() - interval '55 seconds') and (not p_manual or last_sync_at is null or last_sync_at < now() - interval '20 seconds') returning true`; `finish_telematics_sync(p_org uuid, p_ok boolean, p_code text, p_error text, p_cursor text, p_retry_after_sec numeric, p_capabilities jsonb) returns void` — clears `sync_started_at`; ok → `last_sync_at = now(), last_error = null, last_error_code = null`, `feed_cursor = coalesce(p_cursor, feed_cursor)`; else `last_error_code = p_code, last_error = left(p_error, 300)`; `retry_after = now() + p_retry_after_sec * interval '1 second'` when given.
- Produces TypeScript:
```ts
/* secret-store.ts (pure; the only caller of the two secret functions) */ export const TOKEN_SECRET = "samsara_token";
export async function getRoomSecret(admin: SupabaseClient, organizationId: string, name: string): Promise<string | null>; export async function setRoomSecret(admin: SupabaseClient, organizationId: string, name: string, value: string | null): Promise<void>;
/* secrets.ts ("server-only"; createAdminClient + secret-store) */ export async function putRoomToken(organizationId: string, token: string | null): Promise<void>; export async function readRoomToken(organizationId: string): Promise<string | null>;
export async function hasRoomToken(organizationId: string): Promise<boolean>; export async function saveCapabilities(organizationId: string, report: CapabilityReport): Promise<void>;   // .eq("organization_id", …)
/* world.ts */ export async function loadSimWorld(admin: SupabaseClient, organizationId: string): Promise<SimWorld>;   // base tables via the service client, every read .eq("organization_id", organizationId), paged with readAll, explicit order;
// trucks non-archived; drivers non-archived with truckId = open truck assignment; loads in ACTIVE_STATUSES with stops (place lat/lng) by sequence and startedAt = latest occurred_at of a status event to en_route_to_shipper;
// lastDrops = last delivery place of each truck's latest delivered load; odometerBaseMi = sum of loaded_mi + empty_mi of the truck's delivered loads (Task 4 carry)
/* sync-plan.ts (pure) */ export const FUTURE_TOLERANCE_MS = 5 * 60_000;
export interface PositionRow { truck_id: string; lat: number; lng: number; heading_deg: number | null; speed_mph: number | null; odometer_mi: number | null; located_at: string; location_label: string | null; external_vehicle_id: string }
export function positionRows(positions: readonly TelematicsPosition[], matched: readonly TruckMatch[], now: Date): { rows: PositionRow[]; rejected: { future: number; invalid: number; unmatched: number } };   // invalid: NaN, out of range, (0, 0); one row per truck, latest locatedAt
export function matchClocks(clocks: readonly TelematicsHosClock[], drivers: readonly { id: string; external_driver_id: string | null }[], truckDriver: ReadonlyMap<string, string>, matched: readonly TruckMatch[]): { driver_id: string; duty_status: DutyStatus; drive_remaining_min: number | null; shift_remaining_min: number | null; cycle_remaining_min: number | null; captured_at: string }[];   // by external_driver_id, else currentVehicle → truck → open assignment; two clocks on one driver → neither
export function rotateRooms(ids: readonly string[], now: Date): string[];   // port of KEPwise rotateTargets
export function syncErrorText(code: TelematicsErrorCode): string;   // errorMessage(`telematics_${code}`)
/* sync-core.ts (no "server-only": the seed imports it) */ export interface RoomSyncResult { organizationId: string; ok: boolean; skipped?: "not_claimed" | "budget"; positions: number; clocks: number; code?: TelematicsErrorCode; rejected?: { future: number; invalid: number; unmatched: number } }
export async function runRoomSync(admin: SupabaseClient, organizationId: string, opts: { now?: () => Date; deadline?: Deadline; manual?: boolean; fetch?: typeof fetch }): Promise<RoomSyncResult>;
export async function runSweep(admin: SupabaseClient, opts: { now?: () => Date; deadline?: Deadline; fetch?: typeof fetch }): Promise<RoomSyncResult[]>;   // rpc telematics_enabled_rooms(), rotated; stops starting rooms when remainingMs < ROOM_HEADROOM_MS (rest → skipped "budget")
/* sync-server.ts ("server-only") */ export async function syncRoomNow(organizationId: string): Promise<RoomSyncResult>; export async function syncAllRooms(): Promise<RoomSyncResult[]>;
/* route.ts */ export async function POST(request: Request): Promise<Response>; export const dynamic = "force-dynamic", maxDuration = 60;
export function cronSecretMatches(header: string | null, secret: string | undefined): boolean;   // "Bearer <secret>"; sha256 both, crypto.timingSafeEqual; unset/empty secret → false
```
- `runRoomSync` order: claim (false → `skipped: "not_claimed"`) → read the connection (`.eq("organization_id", …)`) and `getRoomSecret` → for `samsara` without a token finish with `no_token` → driver (simulator gets `loadSimWorld`) → `listVehicles({ deadline })` → non-archived trucks → `matchTrucks` → `getPositions({ after: feed_cursor, deadline })` → `positionRows` → `upsert_truck_positions` → if `getHosClocks`: clocks (`{ deadline }`) → `matchClocks` → `upsert_driver_hos`; a `licence` error from clocks records `capabilities.hos = "not_licensed"` and still finishes ok → `finish_telematics_sync`. For a simulator room `matchClocks` gets each driver's `external_driver_id ?? "sim-" + id`, so a clock lands on the load's driver, not on the truck's assigned one (Task 4 ruling). Every provider call gets the run's `deadline` (default `deadlineIn(SYNC_BUDGET_MS)`). Any thrown error finishes with `errorCodeOf(e)`, `p_error = syncErrorText(code)` (never `e.message`), `p_retry_after_sec = e.retryAfterSec ?? 60` for `rate_limited`. The route returns `{ rooms: RoomSyncResult[] }` (no messages); 401 for a missing or wrong secret (a session cookie alone never runs it), 503 when `CRON_SECRET` is unset.
- Deadline abort (Task 3 carry): change `samsara.ts` so that when a feed request is aborted by the run's deadline (not by the 10 s timeout) after at least one page was processed, `getPositions` returns the positions read so far with the last cursor instead of throwing `unavailable` — otherwise a backlog slower than the budget re-reads the same pages every minute and never catches up. Test it beside the existing deadline tests.
- `public-paths.ts`: add the exact path `/api/telematics/sync` (exact match, not a prefix), in production too.
- `scripts/telematics-sync.mjs`: loads `.env.local` with `process.loadEnvFile`, refuses a non-localhost site URL, POSTs to `http://localhost:3200/api/telematics/sync` with `Authorization: Bearer $CRON_SECRET`, prints one line per room (`<org> ok 12 positions 9 clocks` / `<org> auth`); `--watch` repeats every 60 s.

- [ ] **Step 1: Write the failing tests:**
```ts
/* sync-plan.test.ts */ const NOW = new Date("2026-11-14T15:00:00Z"), m: TruckMatch[] = [{ truckId: "t1", externalId: "v1", via: "unit_number" }];
const P = (o) => ({ externalId: "v1", lat: 41.8781, lng: -87.6298, headingDeg: null, speedMph: 0, odometerMi: null, locatedAt: "2026-11-14T14:59:00Z", label: null, ...o });
const C = (externalDriverId: string, externalVehicleId: string | null): TelematicsHosClock => ({ externalDriverId, driverName: "X", externalVehicleId, dutyStatus: "driving", driveRemainingMin: 600, shiftRemainingMin: 780, cycleRemainingMin: 3000, capturedAt: "2026-11-14T14:59:00.000Z" });
expect(positionRows([P({ locatedAt: "2026-11-14T15:05:00Z" })], m, NOW).rows).toHaveLength(1);                                   // +5 min tolerated
expect(positionRows([P({ locatedAt: "2026-11-14T15:05:01Z" })], m, NOW)).toMatchObject({ rows: [], rejected: { future: 1 } });     // Review Focus 3
expect(positionRows([P({ lat: 0, lng: 0 }), P({ lat: Number.NaN })], m, NOW).rejected.invalid).toBe(2);
expect(positionRows([P({ externalId: "v-unknown" })], m, NOW)).toMatchObject({ rows: [], rejected: { unmatched: 1 } });           // Review Focus 1
expect(positionRows([P({}), P({ locatedAt: "2026-11-14T14:58:00Z", lat: 40 })], m, NOW).rows).toEqual([expect.objectContaining({ truck_id: "t1", lat: 41.8781 })]);
expect(positionRows([P({ locatedAt: "2026-10-01T00:00:00Z" })], m, NOW).rows).toHaveLength(1);                                   // old fixes are kept; the screen calls them stale
expect(matchClocks([C("sd1", null), C("sd2", "v1")], [{ id: "d1", external_driver_id: "sd1" }, { id: "d2", external_driver_id: null }], new Map([["t1", "d2"]]), m).map((r) => r.driver_id)).toEqual(["d1", "d2"]);
expect(matchClocks([C("sd1", null), C("sd1b", "v1")], [{ id: "d1", external_driver_id: "sd1" }], new Map([["t1", "d1"]]), m)).toEqual([]);   // two clocks on one driver
/* sync-core.test.ts — fake admin client records rpc calls; fake fetch */
it("isolates rooms: a 401 in room A records auth and room B still syncs", async () => {});                                       // Review Focus 2
it("keeps positions flowing when hours answer 403", async () => { /* upsert_driver_hos not called; finish ok with capabilities.hos "not_licensed" */ });
it("does nothing when another run holds the claim", async () => { /* claim → false → { skipped: "not_claimed" }; driver never created */ });   // Review Focus 4
it("records retry_after from a 429", async () => { /* finish p_code "rate_limited", p_retry_after_sec 30 */ });
it("stops starting rooms when the budget runs low", async () => { /* deadline remaining 20 000 ms → every room skipped "budget" */ });
it("never records a provider body or the token as last_error", async () => { /* 500 body "Bearer samsara-secret…" → p_error === "Samsara is not answering. The next sync will try again." */ });
it("finishes no_token for samsara without a secret", async () => {});
it("stores the feed cursor only after a successful run", async () => {});
it("passes a deadline to every driver call", async () => { /* spy driver: listVehicles, getPositions, getHosClocks each receive opts.deadline */ });
/* world.test.ts — fake admin client */ it("binds every read to the room and fills startedAt, lastDrops and odometerBaseMi", async () => { /* each recorded chain has eq("organization_id", org) */ });
/* route.test.ts */ expect(cronSecretMatches("Bearer s3cret", "s3cret")).toBe(true); expect(cronSecretMatches("Bearer s3cre", "s3cret")).toBe(false); expect(cronSecretMatches(null, "s3cret")).toBe(false); expect(cronSecretMatches("Bearer ", "")).toBe(false);
it("answers 401 without the header and with a wrong one, and never runs the sweep", async () => { /* vi.mock sync-server; POST(new Request(url, { method: "POST" })) → 401; syncAllRooms not called */ });
it("answers 503 when CRON_SECRET is unset", async () => {}); it("ignores a session cookie without the header", async () => { /* 401 */ });
/* public-paths.test.ts */ expect(isPublicPath("/api/telematics/sync", "production")).toBe(true); expect(isPublicPath("/api/telematics/sync/x", "production")).toBe(false); expect(isPublicPath("/api/telematics", "production")).toBe(false);
```
  Add a qa-rls `custom` case: `claim_telematics_sync(A)` twice through `Promise.all` → exactly one `true`; after `finish(…, p_retry_after_sec => 60)` a claim returns false; a claim on a disabled connection returns false; `telematics_enabled_rooms()` lists A only while A is enabled; ownerA calling any of the three functions → 42501.
- [ ] **Step 2:** Run `npm run test -- sync public-paths && npm run qa:rls`. Expected: FAIL.
- [ ] **Step 3:** Append the three functions; implement `secret-store.ts`, `secrets.ts`, `world.ts`, `sync-plan.ts`, `sync-core.ts`, `sync-server.ts`, the route, the path, the script and the deadline-abort change. Add error messages to `src/lib/errors/messages.ts`: `telematics_auth` "Samsara did not accept the token. Create a new read-only API token and paste it here.", `telematics_licence` "Your Samsara plan or token does not include this data.", `telematics_rate_limited` "Samsara asked us to slow down. The next sync waits and tries again.", `telematics_unavailable` "Samsara is not answering. The next sync will try again.", `telematics_bad_response` "Samsara sent an answer we could not read.", `telematics_no_token` "Paste a Samsara API token to connect.", `telematics_internal` "The sync failed. The next sync will try again.", `telematics_cooldown` "A sync just ran. Try again in a few seconds."
- [ ] **Step 4:** Run `npm run db:reset && npm run test && npm run qa:rls`. Expected: PASS. With `npm run dev` running and a simulator connection inserted for the demo room by hand: `npm run telematics:sync` prints `ok`; `curl -X POST localhost:3200/api/telematics/sync` → 401.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 6: Settings → Telematics

**Files:**
- Create: `src/app/(app)/settings/telematics/page.tsx`, `src/components/telematics/{connection-form,test-result,match-table,sync-status}.tsx`, `src/lib/telematics/{settings,queries}.ts`, `src/lib/actions/telematics.ts`
- Modify: `src/app/(app)/settings/settings-nav.tsx` (`ITEMS` gains `{ key: "telematics", label: "Telematics", href: "/settings/telematics", admin: true }`; the layout already renders the "Settings" `TopBar` and passes `showAdmin`), `src/lib/errors/messages.ts`
- Test: `src/lib/telematics/settings.test.ts`, `src/lib/actions/telematics.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5 (`putRoomToken`, `hasRoomToken`, `readRoomToken`, `saveCapabilities`, `getRoomSecret`, `createDriver`, `loadSimWorld`, `matchTrucks`, `MatchSummary`, `AmbiguousVehicle`, `syncRoomNow`, `syncErrorText`, `deadlineIn`, `SAMSARA_HOSTS`, `CapabilityReport`, `RoomSyncResult`); Phase 1 `@/lib/masterdata/form` `FormState`, `formValues`, `@/lib/masterdata/mutate` `updateRecord({ supabase, organizationId }, TRUCKS_TABLE, id, expectedUpdatedAt, values)` (audits "update" itself; on a failed audit returns `{ error: "audit_failed", saved }`), `@/lib/trucks/model` `TRUCKS_TABLE` (constraint `trucks_external_vehicle_id_active_key` → field `external_vehicle_id` "duplicate"), `@/components/masterdata/detail-blocks` `KeyValues`, `DetailSection`; Phase 0 `assertModule`, `requireModule`, `hasModuleAccess`, `recordAuditEvent`, `ActionError`, `errorMessage`, `formatDayTime`, `Field`, `Input`, `Select`, `Checkbox`, `SubmitButton`, `Pill`, `isUuid`.
- Produces:
```ts
/* settings.ts (pure) */ export const SECRET_FIELDS = ["token"] as const;
export function parseConnectionForm(input: FormData | Record<string, string>): { ok: true; value: { provider: TelematicsProvider; baseUrl: string | null; isEnabled: boolean; token: string | null } } | { ok: false; fieldErrors: Record<string, string> };   // token trimmed, "" → null (keep), max 512, no whitespace inside; region us|eu|ca → SAMSARA_HOSTS
export function safeFormValues(form: FormData): Record<string, string>;   // formValues without SECRET_FIELDS
export function capabilityLines(r: CapabilityReport, provider: TelematicsProvider): string[];
// ["12 vehicles found", "Truck locations: available", "Driver hours: available"] | "Driver hours: not licensed, or the token lacks access" (403 means either; Task 3 carry) | "…: not available from this provider"
export function ambiguityLabel(v: AmbiguousVehicle): string;   // exhaustive over reason: duplicate_vehicle_name "Two vehicles are named 1044"; duplicate_truck_unit "More than one truck claims this vehicle";
// unit_vin_conflict "Unit number and VIN point to different trucks"; duplicate_vehicle_vin "Another vehicle reports the same VIN"
export function connectionStatus(c: Pick<TelematicsConnection, "is_enabled" | "last_sync_at" | "last_error_code">, now: Date, tz: string): { tone: "ok" | "warn" | "bad" | "idle"; text: string };   // "Off" | "Last sync Sat 14:02" | "Last sync failed: <syncErrorText(code)>" | "No sync for 15 minutes" (warn, > 10 min)
/* queries.ts ("server-only"; reads with the service client after the page guard, every read .eq("organization_id", organizationId): an admin: view member has no trucks or dispatch rights) */
export async function getTelematicsSettings(organizationId: string): Promise<{ connection: TelematicsConnection | null; hasToken: boolean }>;
export async function getMatchSummary(organizationId: string): Promise<(MatchSummary & { trucks: (MatchTruck & { updated_at: string })[]; positionsAt: Record<string, string> }) | { error: TelematicsErrorCode }>;   // live listVehicles with deadlineIn(10_000)
/* actions/telematics.ts ("use server"; each awaits assertModule("admin", "edit") first) */
export async function saveTelematicsConnection(prev: FormState, form: FormData): Promise<FormState>;   // no row → insert; else update .eq("organization_id", org).eq("updated_at", posted) with a row count (0 → stale_record) — no upsert (organization_id is not granted for update);
// token → putRoomToken after the row is saved; values = safeFormValues(form); audit "telematics_connection" "update" { provider, is_enabled, base_url, token_changed: boolean }
export type TestState = { report?: CapabilityReport; error?: TelematicsErrorCode };
export async function testTelematicsConnection(prev: TestState, form: FormData): Promise<TestState>;   // tests the saved connection and token (save first); checkCapabilities({ deadline }); saveCapabilities; audit "test" { provider, vehicles, gps, hos } or { provider, error }
export async function setTruckExternalId(prev: FormState, form: FormData): Promise<FormState>;        // id (truck), external_vehicle_id ("" clears, max 64), updated_at → updateRecord(TRUCKS_TABLE) (its own audit)
export async function syncTelematicsNow(): Promise<{ result?: RoomSyncResult; error?: string }>;      // syncRoomNow; skipped "not_claimed" → error "telematics_cooldown"; audit "sync" { ok, positions, clocks, code }
```
- Screen (`requireModule("admin")` — view; the Save, Test, Sync now and "Set vehicle id" controls only when `hasModuleAccess(s, "admin", "edit")`); no `TopBar` of its own (the settings layout has it). Section "Connection" (the form posts `updated_at`): Provider (`Select`: Samsara, Simulator); for Samsara: Region (US, Canada, Europe), "API token" password input, always empty, hint "Use a read-only token from Samsara Settings → API tokens." and, when `hasToken`, the line "A token is saved. Paste a new one to replace it."; "Enabled" checkbox; Save. Section "Test": "Test connection" → `capabilityLines` or the error text. Section "Status": `connectionStatus`, "Sync now" (disabled 20 s after a run). Section "Trucks": summary "9 of 14 trucks matched"; table Unit, Matched by (Samsara id / Unit number / VIN), Vehicle, Last position (`formatDayTime`); rows for ambiguous vehicles with `ambiguityLabel`, unknown vehicles ("Not in your fleet"), trucks without a vehicle; each truck row has an inline "Set vehicle id" form (`setTruckExternalId`, posting the truck's `updated_at`).

- [ ] **Step 1: Write the failing tests:**
```ts
/* settings.test.ts */ expect(parseConnectionForm({ provider: "samsara", region: "eu", token: "  abc123  ", is_enabled: "on" })).toEqual({ ok: true, value: { provider: "samsara", baseUrl: "https://api.eu.samsara.com", isEnabled: true, token: "abc123" } });
expect(parseConnectionForm({ provider: "samsara", region: "us", token: "" })).toMatchObject({ ok: true, value: { token: null, isEnabled: false } });
expect(parseConnectionForm({ provider: "geotab", region: "mars", token: "a b" })).toEqual({ ok: false, fieldErrors: { provider: "invalid", region: "invalid_region", token: "invalid_token" } });
const fd = new FormData(); fd.set("provider", "samsara"); fd.set("token", "tok-123"); expect(safeFormValues(fd)).toEqual({ provider: "samsara" });
expect(capabilityLines({ vehicles: 12, gps: "available", hos: "not_licensed" }, "samsara")).toEqual(["12 vehicles found", "Truck locations: available", "Driver hours: not licensed, or the token lacks access"]);
for (const reason of ["duplicate_vehicle_name", "duplicate_truck_unit", "unit_vin_conflict", "duplicate_vehicle_vin"] as const) expect(ambiguityLabel({ externalId: "s", name: "1044", reason, truckIds: [] })).not.toBe("");
const NOW = new Date("2026-11-14T20:10:00Z"); expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T20:02:00Z", last_error_code: "auth" }, NOW, "America/Chicago")).toEqual({ tone: "bad", text: "Last sync failed: Samsara did not accept the token. Create a new read-only API token and paste it here." });
/* actions/telematics.test.ts — vi.mock guards, secrets, audit, server client */
it("refuses a member without admin before reading the form", async () => {});
it("stores the token only through putRoomToken and never echoes it", async () => { /* failed save (bad region) → state.values has no "token"; recordAuditEvent payload JSON has no "tok-123" and token_changed true; putRoomToken not called on failure */ });
it("keeps the saved token when the field is empty", async () => { /* putRoomToken not called */ });
it("refuses a region outside US, Canada and Europe", async () => {});
it("refuses a stale form", async () => { /* update count 0 → { error: "stale_record" }, putRoomToken not called */ });
it("reports cooldown when the claim is refused", async () => {});
```
- [ ] **Step 2:** Run `npm run test -- telematics`. Expected: FAIL.
- [ ] **Step 3:** Implement `settings.ts`, `queries.ts`, the actions and the screen; add messages `invalid_region` "Choose a Samsara region." and `invalid_token` "Paste the token exactly as Samsara shows it." (reuse `stale_record`, `invalid_input`, `audit_failed`). The service client is used only inside `src/lib/telematics/` (`secrets.ts`, `queries.ts`): the action file may not import it.
- [ ] **Step 4:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS. As the seeded owner: choose Simulator, enable, Test, Sync now; choose Samsara, paste a fake token, save; View source of the page contains no token.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 7: ETA, buffer and risk — pure

**Status: built** — see task-7-report.md; signatures below are superseded by the report where they differ.

**Files:**
- Create: `src/lib/dispatch/{distance,eta,trip,kpis}.ts`
- Test: `src/lib/dispatch/{eta,trip,kpis}.test.ts`

**Interfaces:**
- Consumes: Phase 0 `formatDayTime`, `formatDuration`, `formatMiles` (as built, distance is defined here, not consumed from Phase 2; `ACTIVE_STATUSES` and `LoadStatus` are not used).
- Produces:
```ts
/* distance.ts — spec 5.8: the source of miles hides behind one interface */ export type LatLng = { lat: number; lng: number };
export interface DistanceSource { miles(a: LatLng, b: LatLng): number } export const straightLineDistance: DistanceSource;   // greatCircleMiles × 1.2
export const ROAD_FACTOR = 1.2, EARTH_RADIUS_MI = 3958.8; export function isLatLng(p: { lat: unknown; lng: unknown }): p is LatLng; export function greatCircleMiles(a: LatLng, b: LatLng): number;   // as built: the one source (Phase 2 imports it)
/* eta.ts */ export const AVG_SPEED_MPH = 55, DRIVE_LIMIT_MIN = 660, BREAK_MIN = 600, AT_RISK_MIN = 60, STALE_POSITION_MIN = 30, FUTURE_FIX_TOLERANCE_MIN = 5;
export type Risk = "late" | "at_risk" | "on_time" | "unknown";
export interface EstimateInput { now: Date; position: { lat: number; lng: number; located_at: string } | null; driveRemainingMin: number | null;
  stop: { lat: number | null; lng: number | null; appointment_start: string; appointment_end: string | null; arrived_at: string | null }; distance?: DistanceSource }
export type StopEstimate =
  | { state: "estimated"; risk: Risk; milesLeft: number; drivingMin: number; breaks: number; eta: string; windowEnd: string; bufferMin: number; clockKnown: boolean; positionAgeMin: number }   // as built
  | { state: "arrived"; risk: "on_time" } | { state: "no_position" | "no_coordinates"; risk: "late" | "unknown"; windowEnd: string }
  | { state: "stale_position"; risk: "late" | "unknown"; ageMin: number; windowEnd: string };
export function estimateStop(i: EstimateInput): StopEstimate;
export function isFreeTruck(t: { truck_status: string; driver_id: string | null; active_load_id: string | null }): boolean;   // spec 10а.5, mirrors live_truck_list.is_free
/* trip.ts */ export function restLabel(breaks: number): string;   // 0 "None", 1 "One 10-hour break", n "n 10-hour breaks"
export function tripStrip(e: StopEstimate, stopTz: string): { left: string; driving: string; rest: string; etaLabel: string; etaValue: string | null; tone: "ok" | "warn" | "bad" | "idle"; note: string | null };
export function bufferLabel(e: StopEstimate): { text: string; tone: TripTone; uncertain: boolean };   // as built: "+1h 05m" ok, "−0h 20m" warn/bad by risk, "No live data" idle, "Late · no live data" bad, "At stop" ok; uncertain = !clockKnown
// as built: export type TripTone = "ok" | "warn" | "bad" | "idle"; tripStrip etaLabel reads "ETA est. · appointment closes|closed Thu 19:00"; drivingMin and the ETA round up;
// a fix > 5 min in the future or at exactly 0,0 → no_position
export function tripProgress(stops: readonly (LatLng | null)[], currentIndex: number, milesLeft: number | null, distance?: DistanceSource): number;   // 0..1; legs from the first stop to the last; before the first stop 0
/* kpis.ts */ export function weekRange(today: string, tz: string): { gte: string; lt: string };   // Monday 00:00 to next Monday 00:00 in tz, as UTC ISO
```
- Algorithm (`estimateStop`), in this order:
```text
windowEnd = appointment_end ?? appointment_start
if arrived_at                         → { state: "arrived", risk: "on_time" }
closed = windowEnd <= now                 // spec 10а.5: the window closed and no arrival → late, whatever the data
if stop.lat or stop.lng is null       → { state: "no_coordinates", risk: closed ? "late" : "unknown" }
if position is null                   → { state: "no_position",   risk: closed ? "late" : "unknown" }
ageMin = floor((now − located_at) / 60 000)   (a future located_at counts as 0)
if ageMin > 30                        → { state: "stale_position", ageMin, risk: closed ? "late" : "unknown" }
milesLeft  = round1(distance.miles(position, stop))
drivingMin = round(milesLeft × 60 / 55)
clock      = driveRemainingMin ?? 660;  clockKnown = driveRemainingMin != null
breaks     = drivingMin <= clock ? 0 : ceil((drivingMin − clock) / 660)
eta        = now + (drivingMin + breaks × 600) minutes, seconds dropped
bufferMin  = floor((windowEnd − eta) / 60 000)
risk       = closed ? "late" : bufferMin < 60 ? "at_risk" : "on_time"
```
  All arithmetic is on UTC instants, so a daylight-saving change between now and the window changes nothing; only display converts to the stop's place zone. The 14-hour shift and 70-hour cycle are not modelled in this phase (spec 5.8 names only the drive clock); the card shows the shift and cycle tiles so a dispatcher sees them.

- [ ] **Step 1: Write the failing tests** (worked cases; `NOW = new Date("2026-11-16T15:00:00Z")`; `fixed = (mi) => ({ miles: () => mi })`; stop at IND unless stated):
```ts
const pos = { lat: 41.8781, lng: -87.6298, located_at: "2026-11-16T14:55:00Z" };
const S = (end: string, o = {}) => ({ lat: 39.7684, lng: -86.1581, appointment_start: "2026-11-16T13:00:00Z", appointment_end: end, arrived_at: null, ...o });
// W1 — 600 mi, full clock: 654.5 → 655 min, no break, ETA 01:55Z, window 03:00Z → +65 on time
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }))
  .toEqual({ state: "estimated", risk: "on_time", milesLeft: 600, drivingMin: 655, breaks: 0, eta: "2026-11-17T01:55:00.000Z", windowEnd: "2026-11-17T03:00:00.000Z", bufferMin: 65, clockKnown: true });
// W2 — same trip, 5h left on the clock: one 10-hour break → 1255 min, ETA 11:55Z, window 12:30Z → +35 at risk
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 300, stop: S("2026-11-17T12:30:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 1, eta: "2026-11-17T11:55:00.000Z", bufferMin: 35, risk: "at_risk" });
// W3 — no clock known: assume 660, mark less certain
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: null, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 0, bufferMin: 65, clockKnown: false });
// W4 — real geometry, the mockup's long haul: Groveport → Portland 2443.6 mi, 2666 min, clock 6h10m → 4 breaks, 5066 min = 84h26m
expect(estimateStop({ now: NOW, position: { ...GRV, located_at: "2026-11-16T15:00:00Z" }, driveRemainingMin: 370, stop: { ...S("2026-11-20T03:00:00Z"), ...PDX } }))
  .toMatchObject({ milesLeft: 2443.6, drivingMin: 2666, breaks: 4, eta: "2026-11-20T03:26:00.000Z", bufferMin: -26, risk: "at_risk" });   // window still open → at risk, shown as −0h 26m
// boundaries
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 655, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 0 });   // driving == clock
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 0, stop: S("2026-11-17T12:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 1, bufferMin: 5 });
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T02:55:00Z"), distance: fixed(600) })).toMatchObject({ bufferMin: 60, risk: "on_time" });   // 60 is not "under 60"
// late: window closed, no arrival — with or without data
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z"), distance: fixed(26) })).toMatchObject({ risk: "late", bufferMin: -88 });
expect(estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S("2026-11-16T14:00:00Z") })).toEqual({ state: "no_position", risk: "late", windowEnd: "2026-11-16T14:00:00.000Z" });
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z", { arrived_at: "2026-11-16T13:50:00Z" }) })).toEqual({ state: "arrived", risk: "on_time" });
// explicit states
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z", { lat: null, lng: null }) })).toMatchObject({ state: "no_coordinates", risk: "unknown" });
expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:29:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ state: "stale_position", ageMin: 31, risk: "unknown" });
expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:30:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state).toBe("estimated");   // exactly 30 min
expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T15:20:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state).toBe("estimated");   // future fix = age 0
expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ milesLeft: 197.8, drivingMin: 216 });   // default distance: straight line × 1.2
// DST: fall back 2026-11-01 in Chicago — 180 min of driving across the change
const dst = estimateStop({ now: new Date("2026-11-01T05:30:00Z"), position: { ...pos, located_at: "2026-11-01T05:30:00Z" }, driveRemainingMin: 660, stop: S("2026-11-01T09:00:00Z"), distance: fixed(165) });
expect(dst).toMatchObject({ eta: "2026-11-01T08:30:00.000Z", bufferMin: 30 }); expect(tripStrip(dst, "America/Chicago").etaValue).toBe("Sun 02:30");
/* trip.test.ts */ expect(restLabel(0)).toBe("None"); expect(restLabel(1)).toBe("One 10-hour break"); expect(restLabel(4)).toBe("4 10-hour breaks");
expect(tripStrip(W4, "America/Los_Angeles")).toEqual({ left: "2,444 mi", driving: "44h 26m", rest: "4 10-hour breaks", etaLabel: "ETA · appointment closes Thu 19:00", etaValue: "Thu 19:26", tone: "warn", note: null });
expect(tripStrip(W3, "America/Chicago").note).toBe("Driver hours unknown, full clock assumed");
expect(bufferLabel(W1)).toEqual({ text: "+1h 05m", tone: "ok" }); expect(bufferLabel(W4)).toEqual({ text: "−0h 26m", tone: "warn" }); expect(bufferLabel(LATE)).toMatchObject({ tone: "bad" });
expect(tripProgress([GRV, PDX], 1, 912)).toBeCloseTo(0.6268, 3); expect(tripProgress([GRV, PDX], 0, 96)).toBe(0); expect(tripProgress([GRV, null], 1, 10)).toBe(0);
expect(isFreeTruck({ truck_status: "active", driver_id: "d", active_load_id: null })).toBe(true); expect(isFreeTruck({ truck_status: "needs_repair", driver_id: "d", active_load_id: null })).toBe(false);
/* kpis.test.ts */ expect(weekRange("2026-11-14", "America/Chicago")).toEqual({ gte: "2026-11-09T06:00:00.000Z", lt: "2026-11-16T06:00:00.000Z" });
expect(weekRange("2026-11-02", "America/Chicago")).toEqual({ gte: "2026-11-02T06:00:00.000Z", lt: "2026-11-09T06:00:00.000Z" });
```
- [ ] **Step 2:** Run `npm run test -- dispatch`. Expected: FAIL.
- [ ] **Step 3:** Implement the four files (`formatDuration` without sign for driving time; `formatMiles` for left; `formatDayTime(windowEnd, stopTz)` in the ETA label).
- [ ] **Step 4:** Run `npm run test -- dispatch`. Expected: PASS.
- [ ] **Step 5: Checkpoint.** Report changed paths.

---

### Task 8: Live map screen and the loads grid's ETA column

**Files:**
- Create: `src/app/(app)/live/page.tsx`, `src/lib/dispatch/{live-model,live-queries,map-style}.ts`, `src/components/live/{live-screen,risk-list,live-map,map-fallback,trip-strip,hos-tiles,eta-line,risk-pill,auto-refresh,layer-toggle,card-slots}.tsx`, `src/components/loads/eta-column.tsx`, `src/lib/qa/maplibre-scope.test.ts`
- Modify: `package.json` (`maplibre-gl` exact `6.18.0`), `src/app/(app)/loads/page.tsx` (ETA extension and card slots), `src/lib/rights/modules.ts` (`dispatch.built = true`), `src/lib/rights/access.test.ts` (the exact built list gains `"dispatch"` after `"loads"`, catalogue order), `src/proxy.ts` (set request header `x-tms-pathname`, always overwriting any incoming value, on every response path including the refreshed-cookie one), `src/app/(app)/layout.tsx` (`navModeFor(headers().get("x-tms-pathname") ?? "", cookie)` replaces the inline `=== "rail"` test), `src/lib/shell/nav.ts`
- Test: `src/lib/dispatch/live-model.test.ts`, `src/components/live/{live-map,risk-list}.test.tsx`, `src/components/loads/eta-column.test.tsx`, `src/lib/shell/nav.test.ts` (extend; its fixture catalogue is untouched)

**Interfaces:**
- Consumes: Task 7 as built (`estimateStop`, `StopEstimate` with `positionAgeMin`, `bufferLabel` with `uncertain`, `tripStrip`, `tripProgress`, `isFreeTruck`, `weekRange`, `STALE_POSITION_MIN`, `TripTone`, `LatLng`); Task 1 `LiveTruckRow`, `TruckPosition`, `DriverHos`; Phase 2 `@/types/database` `LoadListRow`, `LoadStopView`; `@/lib/loads/queries` `getLoadDetail(organizationId, id)`; `@/components/loads/load-card` `LoadCard({ detail, can: { edit, bill }, tz, pathname, searchParams, slots })`, `LoadCardSlots`; `@/components/loads/load-dialogs` `LoadDialogs({ session, pathname, searchParams })` (builds `returnTo` from them); `@/components/loads/load-columns` `loadColumns`, `LoadColumnExtension`; `@/lib/loads/model` `LOAD_STATUSES`, `ACTIVE_STATUSES`; Phase 0 `requireModule`, `hasModuleAccess`, `TopBar` (`kpis: { label, value, tone?: "bad" | "warn" }[]`), `DetailPanel`, `withParams`, `Pill`, `StatusDot`, `EmptyState`, `formatCents`, `formatDayTime`, `formatDuration`, `formatMiles`, `todayIn`, `readAll`.
- Produces:
```ts
/* map-style.ts */ export const MAP_STYLES = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" } as const;   // OpenFreeMap: no key, no account; both answered 200 JSON on 2026-11-14
export const MAP_ATTRIBUTION = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";
/* live-model.ts (pure) */ export type RiskGroupKey = Risk;   // "late" | "at_risk" | "on_time" | "unknown"
export interface LiveItem { loadId: string; loadNumber: string; lane: string; sub: string; milesText: string; buffer: ReturnType<typeof bufferLabel>; progress: number; estimate: StopEstimate; truckId: string | null }
export interface MapMarker { truckId: string; unit: string; lat: number; lng: number; headingDeg: number | null; speedMph: number | null; tone: TripTone; layer: "loads" | "free"; loadId: string | null; label: string; stale: boolean }
// speedMph = the reported speed_mph (never derived from two fixes); stale = estimate.state "stale_position", or for a free truck floor((now − located_at) / 60 000) > STALE_POSITION_MIN
export interface RouteLines { travelled: [number, number][]; remaining: [number, number][]; destination: [number, number] | null }   // [lng, lat]
export interface LiveModel { kpis: { active: number; late: number; atRisk: number; freeTrucks: number; linehaulWeekCents: number }; groups: { key: RiskGroupKey; label: string; items: LiveItem[] }[]; markers: MapMarker[]; dataAt: string | null }
export function buildLiveModel(i: { now: Date; loads: LoadListRow[]; stops: LoadStopView[]; trucks: LiveTruckRow[]; linehaulWeekCents: number }): LiveModel;
export function routeLines(stops: readonly LoadStopView[], position: LatLng | null): RouteLines;   // visited stops + position solid; position + current and later stops dashed; destination = last stop
export function schematicLayout(points: readonly LatLng[], box: { width: number; height: number }, pad?: number): { x: number; y: number }[];   // equirectangular fit of the bounding box
/* live-queries.ts ("server-only"; user client; every read .eq("organization_id", organizationId), paged with an explicit order) */
export async function getLiveData(organizationId: string, tz: string, now: Date): Promise<LiveModel & { stopsByLoad: Record<string, LoadStopView[]> }>;   // load_list in ACTIVE_STATUSES, load_stop_list for those ids (chunks of 100), live_truck_list, linehaul of non-cancelled loads with first_pickup_at in weekRange(todayIn(tz), tz)
export async function getLoadLiveInfo(organizationId: string, load: LoadListRow, stops: LoadStopView[], now: Date): Promise<{ estimate: StopEstimate | null; hos: DriverHos | null; position: TruckPosition | null }>;
export async function estimatesFor(organizationId: string, rows: readonly LoadListRow[], now: Date): Promise<Map<string, StopEstimate>>;   // /loads grid: active rows only; their stops, positions and clocks
// estimateStop input: stop = the current stop's LoadStopView mapped { lat: place_lat, lng: place_lng, appointment_start, appointment_end, arrived_at }; position = truck_positions row; driveRemainingMin = driver_hos.drive_remaining_min ?? null
/* components */ export function LiveMap(p: { markers: MapMarker[]; route: RouteLines | null; layer: "loads" | "free"; selectedLoadId: string | null; hrefFor: Record<string, string> }): ReactNode;   // "use client"; the only importer of maplibre-gl
export function MapFallback(p: { markers: MapMarker[]; route: RouteLines | null; layer: "loads" | "free"; selectedLoadId: string | null; hrefFor: Record<string, string>; reason: "offline" | "tiles" | "webgl" }): ReactNode;   // SVG schematic with the same markers
/* card-slots.tsx (server) */ export function liveCardSlots(info: Awaited<ReturnType<typeof getLoadLiveInfo>>, stopTz: string, currentStopId: string | null, tz: string): LoadCardSlots;   // headerExtra RiskPill; stopExtra EtaLine on the current stop; crewExtra HosTiles
export function etaExtension(estimates: ReadonlyMap<string, StopEstimate>): LoadColumnExtension;   // { after: "delivery", columns: [{ key: "eta", header: "ETA buffer", align: "right", hideable: true, cell, csv }] }
export function AutoRefresh(p: { everyMs?: number }): ReactNode;   // "use client"; router.refresh() every 60 000 ms while visible and online; shows the Offline pill
/* nav */ export function navModeFor(pathname: string, cookie: string | undefined): "full" | "rail";   // cookie value wins; no cookie → "rail" on /live, else "full"
```
- Colour and the raw-colour scanner (`src/lib/qa/no-raw-colors.test.ts` reads every non-test `.ts/.tsx/.css` under `src/` except `globals.css` for hex, colour functions and palette classes; `https://` URLs are stripped first): markers and the schematic use token classes (`bg-d-ok`, `fill-map-bg`, `stroke-route`, …); MapLibre paint properties get their colours only at runtime from `getComputedStyle(document.documentElement).getPropertyValue("--route")` etc. and `setPaintProperty`; the OpenFreeMap style JSON carries its own colours and is not our source; `maplibre-gl/dist/maplibre-gl.css` is imported from the package inside `live-map.tsx`. No colour literal, not even in a comment (`#1041` in a comment counts as hex).
- Page `/live` (`const s = await requireModule("dispatch")`, view; reads with `s.organization.id`; without `loads: view` → `EmptyState` "Live map needs access to Loads" / "Ask an admin to give you view access to Loads." — the trip data lives in the loads views): `TopBar` title "Live map", `kpis` Active, Late (`bad`), At risk (`warn`), Free trucks today, Linehaul this week (`formatCents(…, { cents: false })`); grid `300px minmax(0,1fr)` plus the 320 px card when `?id=`. Risk list (`.list`): header "Active loads" / "Sorted by risk"; groups in order Late, At risk, On time, then "No live data" when non-empty, each with dot and count; items sorted by `bufferMin` ascending (late by `windowEnd`); item = lane (first pickup city, ST to last delivery city, ST), buffer text (marked "assumed hours" in `--muted` when `buffer.uncertain`), sub "2611-00184 · Marcus Hill · 1041" (or "· at shipper" while parked), right "912 mi" / "96 mi to pickup" / "No live data", progress bar (`.pr`, tone class); the item is a link to `withParams(…, { id })` with `aria-current` when selected; keyboard ↑/↓ moves between items. Map (`.map`): `LiveMap` with layer toggle "Loads" / "Free trucks" (`?layer=free`, links, `.mapbar`; no Weather), markers as DOM (`<button data-testid="truck-marker" data-unit data-tone data-layer>` inside `maplibregl.Marker`, colour from `--d-ok|--d-warn|--d-bad|--d-idle`, a `title` "1041 · 64 mph · I-80 W" from `speedMph`, "· 42 min old" when `stale`), selected load: travelled line solid `--route` 2.5 px, remaining dashed `3 6`, destination ring; colours read from CSS variables with `getComputedStyle` at runtime and re-read when `html[data-theme]` or `prefers-color-scheme` changes (`MutationObserver` + `matchMedia`) together with `setStyle(MAP_STYLES[theme])`; fit bounds to markers once, then keep the user's view across refreshes (the map instance lives in a ref and only `setData` / marker moves happen on prop change). Fallback: no WebGL (constructor throws), a style or tile `error` event, or `navigator.onLine === false` → `MapFallback` (SVG on `--map-bg`, same marker buttons positioned by `schematicLayout`, route polylines `data-testid="route-travelled|route-remaining"`, a muted line "Map tiles are unavailable. Positions are drawn schematically."). Trip strip (`.trip`) under the selected load: Left, Driving time, Rest required, `tripStrip(…).etaLabel` ("ETA est. · appointment closes Thu 19:00") → value (tone), plus the note in `--muted`; without an estimate: the state text ("No truck position yet", "Position is 42 min old", "This stop has no coordinates, so there is no ETA.", "At stop"). Card: Phase 2 `LoadCard` from `getLoadDetail(s.organization.id, id)` with `tz = s.timezone`, `pathname = "/live"`, `can = { edit: hasModuleAccess(s, "loads", "edit"), bill: hasModuleAccess(s, "accounting", "edit") }` and `liveCardSlots` — header pill "At risk · −20m" / "Late" / "On time · +1h 05m" / "No live data"; current stop line "ETA Thu 19:26 (estimate)"; HOS tiles Drive / Shift / Cycle (`formatDuration`, cycle in whole hours "41h"), duty status and "as of 14:02", or "No hours from telematics" when the driver has no clock; `LoadDialogs({ session: s, pathname: "/live", searchParams })` (its `returnTo` is then the `/live` URL). `AutoRefresh` mounted once. `/loads` passes `etaExtension(await estimatesFor(s.organization.id, rows, now))` (others "—") and the same slots (`getLoadLiveInfo(s.organization.id, …)`) to its card. Flipping `dispatch.built` makes `/live` the home path of a member whose first accessible built module is dispatch.

- [ ] **Step 1: Write the failing tests:**
```ts
/* live-model.test.ts */ it("groups by risk in the mockup's order and counts the KPIs", () => { /* fixture: 1 late, 3 at risk, 2 on time, 1 without position, 2 free trucks, linehaulWeekCents 24884800 → kpis { active: 7, late: 1, atRisk: 3, freeTrucks: 2, linehaulWeekCents: 24884800 }; groups keys ["late","at_risk","on_time","unknown"]; at-risk items sorted −20, +26, +45 */ });
it("omits the No live data group when empty", () => {});
it("puts a truck with a position but a driver without a clock in a group, flagged as assumed", () => { /* estimate.clockKnown false; item still in on_time */ });
it("marks markers of trucks on active loads with the risk tone and free trucks idle on the free layer", () => {});
expect(routeLines([visitedGRV, currentPDX], { lat: 41, lng: -104 })).toEqual({ travelled: [[-82.8838, 39.8784], [-104, 41]], remaining: [[-104, 41], [-122.6784, 45.5152]], destination: [-122.6784, 45.5152] });
expect(routeLines([visitedGRV, { ...currentPDX, place_lat: null, place_lng: null }], null)).toEqual({ travelled: [[-82.8838, 39.8784]], remaining: [], destination: null });
expect(schematicLayout([{ lat: 40, lng: -100 }, { lat: 50, lng: -80 }], { width: 200, height: 100 }, 0)).toEqual([{ x: 0, y: 100 }, { x: 200, y: 0 }]);
/* live-map.test.tsx — vi.mock("maplibre-gl") */ it("falls back to the schematic when the map constructor throws, keeping one DOM marker per truck", () => { /* 5 markers → 5 getAllByTestId("truck-marker"), text "Map tiles are unavailable…" */ });
it("falls back on a tile error event and when offline", () => {});
it("never re-creates the map when markers change", () => { /* Map constructor called once across two renders */ });
/* risk-list.test.tsx */ it("links each item to ?id and marks the selected one", () => {});
/* eta-column.test.tsx */ expect(loadColumns([etaExtension(new Map([["L1", W4]]))]).map((c) => c.key).slice(5, 8)).toEqual(["delivery", "eta", "rate"]);
it("renders −0h 26m in warn and '2,444 mi left', and — for a row without an estimate", () => {}); it("exports signed minutes in CSV", () => { /* "-26" */ });
/* maplibre-scope.test.ts */ it("imports maplibre-gl only from src/components/live/live-map.tsx", () => {});
/* nav.test.ts */ expect(navModeFor("/live", undefined)).toBe("rail"); expect(navModeFor("/live", "full")).toBe("full"); expect(navModeFor("/loads", undefined)).toBe("full");
```
- [ ] **Step 2:** Run `npm run test -- dispatch live eta-column maplibre nav`. Expected: FAIL.
- [ ] **Step 3:** `npm install maplibre-gl@6.18.0 --save-exact`. Report line: "maplibre-gl — the spec's map library (5.1, 11): vector map with markers and route lines on open tiles that need no key; BSD-3; no other map dependency." Import its CSS inside `live-map.tsx` only.
- [ ] **Step 4:** Implement `map-style.ts`, `live-model.ts`, `live-queries.ts`, the components, the page, `etaExtension`, `navModeFor` and the proxy header (the `(app)` layout reads `headers().get("x-tms-pathname")`). Flip `dispatch.built` (href `/live`) and update `access.test.ts`'s exact built list.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS (no-raw-colors scanner included: no colour literal in map code).
- [ ] **Step 6:** With a simulator connection and one `npm run telematics:sync`, open `/live` as the seeded dispatcher in both themes; compare list, map bar, trip strip, KPI row and HOS tiles with the mockup by one screenshot each; block `tiles.openfreemap.org` in DevTools and confirm the schematic; delete the screenshots.
- [ ] **Step 7: Checkpoint.** Report changed paths and the dependency line.

---

### Task 9: Seed, end-to-end checks and the whole-project QA run

**Files:**
- Create: `scripts/seed-data/live.ts`, `scripts/seed-telematics.ts`, `e2e/live.spec.ts`, `src/lib/qa/seed-live.test.ts`
- Modify: `scripts/seed.ts` (call `seedTelematics` for the demo room after `seedLoads`), `e2e/helpers.ts`, `playwright.config.ts` (load `.env.local` with `process.loadEnvFile` when present), `supabase/seed/README.md`. These come from Phase 0 Tasks 8–9, Phase 1 Task 7 and Phase 2 Task 8, unbuilt while this plan was reconciled: confirm at dispatch time how `seed.ts` creates the admin client and calls `seedMasterData` / `seedLoads`, whether `playwright.config.ts` already loads `.env.local` and has `webServer`, the exact `signIn(page, who)` union and `USERS` shape, and whether `scripts/seed-loads.ts` exports a single-load writer to reuse.

**Interfaces:**
- Consumes: Task 5 `runRoomSync`, `loadSimWorld`; Task 4 `simulateFleet`, `SimWorld`; Task 7 `estimateStop`; Phase 2 `seedLoads(admin, organizationId, loads, today, tz)`, `SeedLoad`, `zonedTimeToUtc`, `advance`; Phase 1 `seedMasterData(admin, organizationId, data: SeedMasterData, today)`; Phase 0 `signIn`, `USERS`, `todayIn`.
- Produces: `export const LIVE_FLEET: SeedMasterData` (trucks `1045`–`1047` active, drivers `D-113`–`D-115` with open truck assignments, and the places its lanes need if the Phase 1 seed lacks them; seeded through `seedMasterData`) and `export const LIVE_LOADS` — three loads with refs `LIVE-LATE`, `LIVE-RISK`, `LIVE-ONTIME` on lanes of 400–520 road miles (e.g. Chicago, IL → Nashville, TN: one driving day, so no 10-hour break falls inside the test window and the groups hold for about six hours), pickup departed `now − 2 h`, delivery `en_route_to_receiver`; window ends: late = `now − 60 min`; at risk and on time = the `estimateStop` ETA of the simulated position at seed time `+ 30 min` and `+ 6 h` (computed with `simulateFleet` + `estimateStop`, so the buffer stays put while the truck drives). Loads are written with the service client like Phase 2's seed (never naming `load_number`; stamped stops; one `load_status_events` row per replayed step, `source` 'manual'). `export function buildLiveSeed(now: Date): { loads: …; world: SimWorld }` (pure). `export async function seedTelematics(admin: SupabaseClient, organizationId: string, now: Date): Promise<{ created: number }>` — upserts a simulator connection (`is_enabled true`; every read and update `.eq("organization_id", …)`), seeds `LIVE_FLEET` and `LIVE_LOADS` (natural keys), then `runRoomSync(admin, organizationId, { manual: true })`; a second run creates nothing. `e2e/helpers.ts`: `export async function syncTelematics(request: APIRequestContext): Promise<void>` (POST with `Authorization: Bearer ${process.env.CRON_SECRET}`; expects 200).

- [ ] **Step 1: Write the failing test** `src/lib/qa/seed-live.test.ts`:
```ts
const now = new Date("2026-11-16T15:00:00Z"), { loads, world } = buildLiveSeed(now);   // pure builder used by seedTelematics
expect(loads.map((l) => l.ref)).toEqual(["LIVE-LATE", "LIVE-RISK", "LIVE-ONTIME"]);
it("lands each load in its risk group at seed time and 3 hours later", () => { /* for t in [now, now+20 min, now+3 h]: estimateStop over simulateFleet(world, t) with the clock simulateFleet gives → ["late", "at_risk", "on_time"] */ });
it("uses fictional people and units not used by Phases 1-2", () => {});
```
- [ ] **Step 2:** Run `npm run test -- seed-live`. Expected: FAIL.
- [ ] **Step 3:** Write the data, the builder and `seedTelematics`. Run `npm run db:reset && npm run seed && npm run seed`. Expected: the second run reports `created 0` for telematics; the demo room's connection has `last_sync_at` set and `truck_positions` holds a row per moving or parked truck.
- [ ] **Step 4:** Write `e2e/live.spec.ts` (`test.beforeAll` → `syncTelematics`; every test blocks `https://tiles.openfreemap.org/**` with `page.route(…, (r) => r.abort())`), signed in as `dispatch` (an ordinary employee) unless stated:
  - sidebar shows Live map; `/live` shows the KPI row and the groups "Late", "At risk", "On time", each with at least one item; `LIVE-LATE`'s load is under Late and `LIVE-RISK`'s under At risk;
  - the map area shows the schematic note and `getByTestId("truck-marker")` counts at least the active loads with a position (≥ 3);
  - click the `LIVE-RISK` item → URL has `id=`; trip strip shows Left, Driving time, Rest required and "ETA est. · appointment closes"; `route-travelled` and `route-remaining` exist; the card shows Drive, Shift and Cycle tiles and "(estimate)";
  - `page.clock.install()` before load, `page.clock.fastForward(61_000)` → still `id=` in the URL, the item still `aria-current`, the list scroll position unchanged; `context.setOffline(true)` → "Offline" pill, no error page; back online;
  - layer "Free trucks" → URL `layer=free`, every visible marker has `data-layer="free"`;
  - `/loads?tab=active` shows the "ETA buffer" header and a "mi left" sub on an active row;
  - `accounting` (loads view, no dispatch): no Live map in the sidebar; `/live` redirects home, never a 500; `nomodules`: same; `dispatch` opening `/settings/telematics` is refused;
  - `owner`: `/settings/telematics` → Simulator, Enabled, Save; Test connection shows "vehicles found", "Truck locations: available", "Driver hours: available"; Sync now → status "Last sync" with the current minute (wrap in `expect(…).toPass({ timeout: 30_000 })`: a click inside the 20-second cooldown shows "A sync just ran…" and is retried); the trucks table lists `1041` as matched by Unit number; switch to Samsara, paste `samsara-e2e-DO-NOT-RENDER-7f3a`, Save → "A token is saved", the input is empty, `page.content()` of `/settings/telematics`, `/live`, `/loads` and `/settings/team` (audit) never contains the token; switch back to Simulator and save.
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npm run e2e`. Expected: all pass. Fix product bugs the tests expose in the owning files, not by weakening the tests.
- [ ] **Step 6:** Run `npm run qa`. Expected: lint, typecheck, test, build, qa:rls, e2e all green. Paste the summary lines into the report.
- [ ] **Step 7: Checkpoint.** Report changed paths. The report ends with a section "To do when a Samsara token arrives" that copies both first-contact checklists from `task-3-report.md` (read-only calls; nothing in this phase calls Samsara) and the open owner items: the tile provider sees viewed map areas; duplicated VINs block unit matching (Task 2 ruling); shift and cycle are not modelled in the ETA.
