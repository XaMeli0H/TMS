# Phase C: the trailer Samsara sees, on the unit card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The minute sync stores the latest Samsara GPS point of each linked TMS trailer, and the Live map's unit card says whether the assigned trailer is with the truck, where it is if not, and which other trailer is moving with the truck.

**Architecture:** Migration 0036 adds `trailer_positions` (shaped like `truck_positions`) and its service-role upsert. The telematics driver gains `listTrailers` and `getTrailerPositions` (Samsara and simulator); a pure matcher links provider trailers to TMS trailers by unit number in the name; a best-effort sync step writes the points. A pure pairing module turns the truck's point, the assigned trailer's point and nearby trailers' points into the card's lines. Settings › Telematics lists the Samsara trailers that are not linked.

**Tech Stack:** Supabase Postgres (RLS, security definer functions, self-tests), Next.js 16 server components, TypeScript, vitest, Playwright (written and type-checked only).

**Spec:** `docs/superpowers/specs/2026-11-29-live-unit-card-design.md`, section "Phase C: the trailer Samsara sees" (approved, decision 170).

## Global Constraints

- AGENTS.md in full (worktree `/Users/ruslan/Projects/TMS/.superpowers/fb1`): no commits or pushes; room filter (`organization_id` of the session's room) on every read; English sentence-case UI, no exclamation marks; colour tokens only; `createAdminClient()` only where AGENTS.md allows (`src/lib/telematics/` is allowed); no new runtime dependency; demo data fictional.
- Migration file: `supabase/migrations/20261129140000_0036_trailer_positions.sql`. It is NOT applied: dry run only (`node /tmp/claude-501/pgtool/dry.mjs <file>`, which runs it inside BEGIN … ROLLBACK). The local database is shared: no `db:reset`, no `npm run qa`/`e2e`/`qa:rls`, no Supabase CLI. Migrations 0033–0035 are applied and are never edited.
- No deleting commands on the machine (`rm -r`, `git clean`, `git restore`, `git checkout -- <file>`, `git reset`).
- Tests: `npx vitest run --maxWorkers=2 <files>` (focused files; the coordinator runs the whole suite); `npx tsc --noEmit`; `npx eslint <changed files>`.
- Pairing values (refined after the C4 review, spec "Coordinator's calls"): the assigned trailer — fixes at most **120 min** old and at most **15 min** apart; distance at most **0.5 mi + the OLDER fix's speed × hours between the fixes**, capped at **15 mi**; not comparable (too old or too far apart in time) and within 0.5 mi → "Last seen …" (muted). "Moving with" — truck and candidate both **≥ 10 mph**, fixes at most **2 min** apart, headings within **30°**, the older fix carried forward along its heading at its speed lands within **0.3 mi** of the newer fix, exactly one candidate, never when the assigned trailer is with the truck; warn tone whenever a trailer is assigned. Distances under 10 mi with one decimal ("3.4 mi"), whole miles from 10 ("118 mi").
- Card copy, exactly: "With the truck"; "Not with the truck · 118 mi away · Joliet, IL · 2 h ago"; "Last seen Joliet, IL · 2 h ago"; "Samsara sees 27845 moving with the truck". The location part is left out when there is no label (and its separator with it); the age part uses the card's `relativeAge`.
- Simulator yard: `{ lat: 41.525, lng: -88.0817, label: "Joliet, IL" }` (a fictional demo point).
- Sync step: best effort, after the vitals step; skipped as "budget" with less than 3 000 ms left; never changes `ok`, the capabilities, the last error, the retry or the cursor.

## Review Focus

1. A Samsara name such as "53 Reefer 27730" while TMS has trailers "53" and "27730": nothing is linked (a wrong trailer on a truck is worse than none); the Settings list says why.
2. A moving truck whose trailer's fix is a minute behind: the two points can be a mile apart and must still pair; a parked truck at a yard with ten trailers within 0.3 mi must never produce "Samsara sees … moving with the truck".
3. Re-linking: when a TMS trailer's Samsara id changes, the new trailer's point replaces the old one even if older.
4. A dispatcher in two rooms sees only the active room's trailer points on the card (organization filter on both card reads), and a member without dispatch or loads cannot read `trailer_positions` at all.
5. A Samsara token without the trailer scope (401 "Token requires …") or a beta endpoint that fails: the run stays ok, positions and hours still sync, the step leaves only a code.

---

### Task C1: `trailer_positions`, its upsert and its types

**Files:**
- Create: `supabase/migrations/20261129140000_0036_trailer_positions.sql`
- Modify: `src/types/database.ts` (after `TruckVitalsInput`)
- Modify: `scripts/qa-rls.cases.mjs` (a `trailerPositionsCase` and its CASES entry, beside `truckVitalsCase`)
- Test: `src/lib/qa/migrations.test.ts` (only if its tables-vs-CASES check needs the new table listed)

**Interfaces:**
- Produces (SQL): `public.trailer_positions` with exactly the columns of `public.truck_positions` (0009) minus `truck_id`, `odometer_mi`, `external_vehicle_id`, plus `trailer_id uuid not null` and `external_trailer_id text not null check (length(external_trailer_id) between 1 and 64)`; same checks, defaults and comments style; `constraint trailer_positions_trailer_id_key unique (trailer_id)`; `constraint trailer_positions_trailer_fk foreign key (organization_id, trailer_id) references public.trailers (organization_id, id) on delete cascade`; an index on `organization_id`; triggers `set_updated_at` and `prevent_org_change` as `truck_positions` has; RLS on; one policy `"trailer_positions select"` for authenticated with `module_org_ids('dispatch')` or `module_org_ids('loads')`, as `"truck_positions select"`; table privileges as `truck_positions`.
- Produces (SQL): `public.upsert_trailer_positions(p_org uuid, p_rows jsonb) returns int`, security definer, `search_path = ''`, execute for `service_role` only. It mirrors `upsert_truck_positions` (0009): room required, an array of at most 5000 rows, each row checked (a row problem raises `22023` `invalid_rows: row <n>: <problem>`), the room must have an enabled connection and not be archived (else 0 rows), a row naming a trailer outside the room raises `23503` `trailer_positions_trailer_fk: a row names a trailer outside the room`, per trailer the batch's latest fix; `on conflict (trailer_id) do update … where tp.organization_id = excluded.organization_id and (tp.located_at <= excluded.located_at or tp.external_trailer_id is distinct from excluded.external_trailer_id)`; returns the rows written. Row fields: `trailer_id`, `lat`, `lng`, `heading_deg`, `speed_mph`, `located_at`, `location_label`, `external_trailer_id` (reuse 0009's row-problem function if its checks fit these fields without the truck ones; else a new `telematics_trailer_position_problem(jsonb)` with the same rules, including the future-fix limit).
- Produces (TS, `src/types/database.ts`): `export type TrailerPosition = { id: string; organization_id: string; trailer_id: string; lat: number; lng: number; heading_deg: number | null; speed_mph: number | null; located_at: string; received_at: string; location_label: string | null; external_trailer_id: string; created_at: string; updated_at: string };` and `export type TrailerPositionInput = Pick<TrailerPosition, "trailer_id" | "lat" | "lng" | "heading_deg" | "speed_mph" | "located_at" | "location_label" | "external_trailer_id">;`

- [ ] **Step 1:** Write the migration with a self-test `do` block in the style of 0033's (sentinel rows, everything undone by raising a sentinel exception caught at the end): a write counts 1; an older fix counts 0 and leaves the row; an equal fix counts 1; a row with a different `external_trailer_id` and an OLDER fix counts 1 and replaces the point; a foreign trailer raises 23503; a malformed row (lat 91, missing `located_at`, a fix 10 minutes ahead) raises 22023; a room without an enabled connection writes 0; `authenticated` cannot execute the function and cannot insert, update or delete; a dispatch member reads the room's row and a member with neither dispatch nor loads reads none (as 0033's self-test reads as a member).
- [ ] **Step 2:** Dry-run it: `node /tmp/claude-501/pgtool/dry.mjs supabase/migrations/20261129140000_0036_trailer_positions.sql` — Expected: the self-test's notices and a rollback, no error.
- [ ] **Step 3:** Add the types; add `trailerPositionsCase` to `scripts/qa-rls.cases.mjs` mirroring `truckVitalsCase` (reads by a dispatch member, a loads member, a member of another room and a trailers-only member; no client writes; the function refused to `authenticated`) and its CASES entry. Run `npx vitest run --maxWorkers=2 src/lib/qa/migrations.test.ts` — Expected: PASS (add the table where that test lists tables, if it fails for the new table). `node --check scripts/qa-rls.cases.mjs`. `npx tsc --noEmit`.
- [ ] **Step 4:** Report (no commit).

### Task C2: reading Samsara trailers, linking them and the sync step

**Files:**
- Modify: `src/lib/telematics/types.ts`, `src/lib/telematics/samsara.ts`, `src/lib/telematics/sync-plan.ts`, `src/lib/telematics/sync-core.ts`, `src/app/api/telematics/sync/route.ts`, `scripts/telematics-sync-lines.mjs`
- Create: `src/lib/telematics/trailer-match.ts`, `src/lib/telematics/trailer-match.test.ts`, fixtures `src/lib/telematics/fixtures/samsara/trailers.json`, `src/lib/telematics/fixtures/samsara/trailer-stats-gps.json` (fictional names, ids and points; the field names the probe found, spec section "Phase C")
- Test: `src/lib/telematics/samsara.test.ts`, `sync-plan.test.ts`, `sync-core.test.ts`, `sync-script.test.ts`, `src/app/api/telematics/sync/route.test.ts`

**Interfaces:**
- Consumes: C1's `TrailerPositionInput` and `upsert_trailer_positions`.
- Produces (`types.ts`): `export interface TelematicsTrailer { externalId: string; name: string }`; `export interface TelematicsTrailerPosition { externalId: string; name: string; lat: number; lng: number; headingDeg: number | null; speedMph: number | null; locatedAt: string; label: string | null }`; on `TelematicsDriver`: `listTrailers?(opts?: { deadline?: Deadline }): Promise<TelematicsTrailer[]>` and `getTrailerPositions?(opts?: { deadline?: Deadline }): Promise<TelematicsTrailerPosition[]>`.
- Produces (`trailer-match.ts`): `export interface TrailerMatch { trailerId: string; externalId: string }`; `export interface UnlinkedTrailer { externalId: string; name: string; reason: "no_trailer" | "several_trailers" | "shared_trailer"; trailerIds: string[] }`; `export function matchTrailers(trailers: readonly { id: string; unit_number: string }[], provider: readonly TelematicsTrailer[]): { matched: TrailerMatch[]; unlinked: UnlinkedTrailer[] }` — runs: split on `/[^\p{L}\p{N}]+/u`, upper-cased; a unit links only if it holds a digit; a provider trailer fits a TMS trailer when the unit's runs appear in a row among the name's runs; exactly one fit each way links; a name fitting several TMS trailers is `several_trailers`; a TMS trailer fitted by several names makes each of those names `shared_trailer` (`trailerIds` = the contested trailer); a name fitting none is `no_trailer`.
- Produces (`sync-plan.ts`): `export function trailerPositionRows(read: readonly TelematicsTrailerPosition[], matched: readonly TrailerMatch[], now: Date): { rows: TrailerPositionInput[]; rejected: TrailerPositionRejects }` with the same reject reasons and rules as `positionRows` for a fix (unmatched, bad point, future beyond `FUTURE_TOLERANCE_MS`, older duplicate) — name the type `TrailerPositionRejects`.
- Produces (`RoomSyncResult`): `trailers?: number`, `trailersSkipped?: "budget" | TelematicsErrorCode`, `rejectedTrailers?: TrailerPositionRejects`; the route's `publicResult` copies the three; `line(r)` in `scripts/telematics-sync-lines.mjs` prints `trailers <n>` (and the skip code, as for vitals).
- Samsara: `listTrailers` reads `/fleet/trailers` (pages like `listVehicles`, `MAX_LIST_PAGES`); `getTrailerPositions` reads `/beta/fleet/trailers/stats?types=gps` (pages with `after`; each item's `gps` parsed with the same guards as a vehicle's fix: finite, not 0/0, readable time, label from `reverseGeo.formattedLocation`); a 401 with Samsara's missing-scope sentence becomes the driver's existing "licence" error, as for the other endpoints.
- Sync step 7b in `runRoomSync`, after vitals: `result.trailers = 0`; when the driver has `getTrailerPositions` and at least 3 000 ms remain: read the room's non-archived trailers (`id, unit_number`, paged, ordered by id), the driver's trailer positions, link them (`matchTrailers`; in a simulator room a provider id is `sim-<trailer id>` and links to that trailer, as trucks do), plan the rows and write them with `rpcCount(admin, "upsert_trailer_positions", …)`; any error → `trailersSkipped = errorCodeOf(e)`. The step links over the complete `listTrailers` list and takes positions only for linked ids; a list or positions read cut short writes nothing that run (`trailersSkipped: "budget"`). After writing, the step drops stored points this read contradicts (coordinator rulings in the C2 brief and ledger: `result.trailersDropped`).

- [ ] **Step 1: Write the failing tests:** `trailer-match.test.ts` (fits: "27730" ↔ unit "27730"; "Trailer T-27730" ↔ unit "T-27730" and ↔ unit "27730"; no fit for unit "DRY"; "53 Reefer 27730" with units "53" and "27730" → both unlinked, `several_trailers`; two names "27730 A" and "27730 B" with unit "27730" → both `shared_trailer` with `trailerIds: [id of 27730]`; case and punctuation do not matter); `samsara.test.ts` (both methods parse the fixtures; paging with `after`; a 0/0 point and an unreadable time are dropped; 401 missing scope → licence); `sync-plan.test.ts` (rows and rejects as for positions); `sync-core.test.ts` (writes trailer rows after vitals; budget skip; an error in the step leaves `ok: true`, the cursor and positions as they were and puts the code in `trailersSkipped`); `route.test.ts` and `sync-script.test.ts` (the new fields copied and printed).
- [ ] **Step 2:** Run them: `npx vitest run --maxWorkers=2 src/lib/telematics src/app/api/telematics/sync` — Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement to the interfaces above.
- [ ] **Step 4:** Run the same command — Expected: PASS; then `npx tsc --noEmit` and eslint on the changed files.
- [ ] **Step 5:** Report (no commit).

### Task C3: the simulator's trailers

**Files:**
- Modify: `src/lib/telematics/simulator.ts`, `src/lib/telematics/world.ts`
- Test: `src/lib/telematics/simulator.test.ts`, `src/lib/telematics/world.test.ts`, and any seed test that pins the world's shape (`src/lib/qa/seed-live.test.ts`)

**Interfaces:**
- Consumes: C2's `TelematicsTrailer`, `TelematicsTrailerPosition` and the two optional driver methods.
- Produces: `SimWorld.trailers: { id: string; unit_number: string; status: string; holderTruckId: string | null }[]` (holder: the driver of the trailer's open assignment, then that driver's open truck assignment); `export const SIM_YARD = { lat: 41.525, lng: -88.0817, label: "Joliet, IL" }`; `simulateFleet` also returns `trailers: TelematicsTrailer[]` (externalId `sim-<id>`, name = unit number) and `trailerPositions: TelematicsTrailerPosition[]`; `createSimulatorDriver` implements `listTrailers` and `getTrailerPositions`.
- The story (spec, coordinator's calls): an `active` trailer whose holder's truck has a load by the truck-load rule and a position rides with it (same point, heading, speed and label; `locatedAt` 30 s before the truck's); every other trailer stands at `SIM_YARD` (speed 0, heading null, `locatedAt` = the run's stamp); the first `active` trailer by unit number with no holder is hooked to the first truck by unit number whose load is moving (`MOVING`) and which no trailer's holder has — it rides with that truck.

- [ ] **Step 1: Write the failing tests** in `simulator.test.ts`: a world with truck A on a moving load holding trailer X, truck B between loads holding trailer Y, truck C on a moving load holding nothing, truck D on a load holding trailer W whose status is `needs_repair`, and trailer Z (active, no holder) → X with A (fix 30 s older than A's), Y and W at `SIM_YARD`, Z with C; the outputs are deterministic for a fixed `now`. `world.test.ts`: `loadSimWorld` reads trailers and open trailer assignments filtered by the room and not archived/ended.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 src/lib/telematics/simulator.test.ts src/lib/telematics/world.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same, plus `src/lib/qa/seed-live.test.ts` — Expected: PASS; `npx tsc --noEmit`; eslint on changed files.
- [ ] **Step 5:** Report (no commit).

### Task C4: the card's Trailer lines

**Files:**
- Create: `src/lib/dispatch/trailer-pairing.ts`, `src/lib/dispatch/trailer-pairing.test.ts`
- Modify: `src/lib/dispatch/unit-card-queries.ts`, `src/components/live/unit-card.tsx`, `e2e/live.spec.ts`
- Test: the existing tests of `unit-card-queries.ts` and `unit-card.tsx`

**Interfaces:**
- Consumes: C1's `TrailerPosition`; `src/lib/dispatch/distance.ts` for miles between two points; `relativeAge` as `src/lib/dispatch/unit-card.ts` uses it.
- Produces (`trailer-pairing.ts`, pure): `export type TrailerFix = { lat: number; lng: number; speedMph: number | null; at: string; label: string | null }`; constants `PAIR_MAX_AGE_MIN = 120`, `PAIR_MAX_GAP_MIN = 15`, `PAIR_BASE_MI = 0.5`, `PAIR_MAX_ALLOWANCE_MI = 15`, `MOVING_MPH = 10`; `export function isPaired(truck: TrailerFix, trailer: TrailerFix, now: Date): boolean`; `export type TrailerView = { assigned: { state: "with_truck" } | { state: "away"; miles: number; label: string | null; at: string } | { state: "last_seen"; label: string | null; at: string } | null; movingWith: { id: string; unit_number: string } | null }`; `export function trailerView(input: { truck: TrailerFix | null; assigned: { id: string; fix: TrailerFix | null } | null; others: readonly { id: string; unit_number: string; fix: TrailerFix }[]; now: Date }): TrailerView` — `assigned` null without an assigned trailer or without its fix; "last_seen" when the truck has no fix or the truck's fix is older than 120 min; `movingWith` only when the truck's fix is fresh and moving and exactly one of `others` (not the assigned trailer) is moving and paired; `export function trailerLines(view: TrailerView, now: Date, tz: string): { text: string; tone: "ok" | "warn" | "muted" | "plain"; trailerId?: string }[]` — tones: with the truck ok; not with the truck warn; last seen muted; moving with: warn when a different trailer is assigned, plain when none is.
- Card read (in `getUnitCardExtras`, only when `can.trailers`, beside the trailer read): the assigned trailer's `trailer_positions` row (`eq organization_id`, `eq trailer_id`) and, when the truck has a position, up to 50 rows of the room within lat ± 0.25 and lng ± 0.35 of it with `located_at` in the last 120 minutes, newest first, with their trailers' unit numbers (live trailers of the room only). `UnitCardExtras` gains what the card needs for `trailerView`.
- Card UI: the lines under the trailer line in the Trailer section (`data-trailer-state` on each: `with_truck`, `away`, `last_seen`, `moving_with`); "27845" in "Samsara sees 27845 moving with the truck" links to `/trailers?id=<id>`; colour tokens only.

- [ ] **Step 1: Write the failing tests:** `trailer-pairing.test.ts` — at the limits: 0.5 mi and 0.51 mi apart with equal times and speed 0; 60 mph with fixes 60 s apart and 1.4 mi apart pairs, 2.6 mi apart does not; fixes 15 and 16 minutes apart; a trailer fix 121 minutes old; the 15 mi cap (70 mph, 15 min apart, 16 mi); two moving candidates → `movingWith` null; a stopped truck with one paired stopped candidate → null; the assigned trailer itself never counts as `movingWith`; the exact strings of Global Constraints, the label left out when null, "3.4 mi" and "118 mi". Card and query tests: both new reads filter `organization_id`; without `can.trailers` neither runs; the lines render with their states.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 src/lib/dispatch src/components/live` — Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement. In `e2e/live.spec.ts` add one test (written and type-checked, not run): truck 1045 (live demo, moving, no trailer) shows "Samsara sees 27730 moving with the truck"; a demo truck on a load with its trailer shows "With the truck"; a demo truck between loads with its trailer shows a line starting "Not with the truck · " (pick the trucks from the seed data, as the spec's other live tests do).
- [ ] **Step 4:** Run the tests again — Expected: PASS; `npx tsc --noEmit`; eslint on changed files.
- [ ] **Step 5:** Report (no commit).

### Task C5: unlinked Samsara trailers in Settings › Telematics, and the release note

**Files:**
- Modify: `src/lib/telematics/queries.ts` (beside `getMatchSummary`), the Settings › Telematics page and its components (`src/app/(app)/settings/telematics/`, `src/components/telematics/`), `docs/deployment.md` (section 1: a `0036` note after the `0033`–`0035` one)
- Test: `src/lib/telematics/queries.test.ts`, the component's test

**Interfaces:**
- Consumes: C2's `listTrailers` and `matchTrailers`.
- Produces: `export async function getTrailerMatchSummary(organizationId: string, opts?: Opts): Promise<{ total: number; linked: number; unlinked: UnlinkedTrailer[] } | MatchError>` (`Opts`, `MatchError` as `getMatchSummary` has; provider reads through the same screen cache; a driver without `listTrailers` → `{ total: 0, linked: 0, unlinked: [] }`).
- UI (admin page, under the vehicle match table), exact copy: heading "Trailers"; "Samsara trailers: 40 · linked to TMS trailers: 31"; then, when any, a list of unlinked names, each with its reason: "No TMS trailer with this number", "Fits several TMS trailers: 27730, 27731", "Another Samsara trailer fits 27730 too"; a provider error shows the page's existing error text for the match table.
- Release note (`docs/deployment.md`, section 1): `0036` (`20261129140000_0036_…`, the trailers' last Samsara points on the unit card) goes out with 0033–0035, by the same `--include-all` rule from the merged tree; migrations first, then the app (the app reads `trailer_positions`); pre-deploy check: `select to_regclass('public.trailer_positions') is not null and to_regprocedure('public.upsert_trailer_positions(uuid, jsonb)') is not null;` must answer `true`.

- [ ] **Step 1: Write the failing tests** (summary: counts, reasons, room filter on the TMS trailers read, error path; component: the copy above).
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 src/lib/telematics/queries.test.ts <component test>` — Expected: FAIL.
- [ ] **Step 3:** Implement; write the release note.
- [ ] **Step 4:** Run the tests — Expected: PASS; `npx tsc --noEmit`; eslint on changed files.
- [ ] **Step 5:** Report (no commit).
