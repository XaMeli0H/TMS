# Phase D: the last camera still on the unit card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The minute sync keeps each linked truck's latest road-facing trip start or trip end still from Samsara, and the Live map's unit card shows it (small, with "Road camera · trip end · 2 h ago"), served through TMS so Samsara's link never reaches the browser.

**Architecture:** Migration 0037 adds `truck_camera_stills` (one row per truck; the link column is not selectable by clients) with a service-role upsert, and the telematics reset clears it. The Samsara driver reads `/cameras/media` for the linked vehicles (20 per call, last 23 hours) and the sync step stores the latest still per truck. The simulator gives demo trucks a fictional still. A route `/live/still/[truckId]` checks the user and the room, reads the link with the service key and streams the image; the card shows it in "Where".

**Tech Stack:** Supabase Postgres (RLS, column privileges, security definer functions, self-tests), Next.js 16 route handler and server components, TypeScript, vitest, Playwright (written and type-checked only).

**Spec:** `docs/superpowers/specs/2026-11-29-live-unit-card-design.md`, section "Phase D" with its coordinator's calls (approved, decision 177).

## Global Constraints

- AGENTS.md in full (worktree `/Users/ruslan/Projects/TMS/.superpowers/fb1`): no commits or pushes; room filter (`organization_id` of the session's room) on every read; English sentence-case UI; colour tokens only (the scanner reads every text file under `src/`); `createAdminClient()` only where AGENTS.md allows (`src/lib/telematics/` is allowed, `src/app/` is not); no new runtime dependency; demo data fictional.
- Migration file: `supabase/migrations/20261129150000_0037_camera_stills.sql`. NOT applied: dry run only (`node /tmp/claude-501/pgtool/dry.mjs <file>`). The shared local database: no `db:reset`, no `npm run qa`/`e2e`/`qa:rls`, no Supabase CLI. 0033–0036 are never edited (0036 is not applied but belongs to phase C, which is under review).
- No deleting commands (`rm`, `rm -r`, `git clean`, `git restore`, `git checkout -- <file>`, `git reset`).
- Samsara facts (spec): `/cameras/media` takes at most 20 `vehicleIds` and a window of at most one day; items carry `vehicleId`, `input`, `mediaType`, `triggerReason`, `startTime`, `endTime`, `availableAtTime`, `urlInfo.url`, `urlInfo.urlExpiryTime`. Keep only `input` = `dashcamRoadFacing`, `mediaType` = `image`, `triggerReason` in `tripStartStill`, `tripEndStill`.
- Kinds: `trip_start`, `trip_end`. Window: the last **23 hours**. Batch: **20** vehicles. Sync step: best effort after the trailer step, skipped as "budget" with less than **3 000 ms** left; never changes `ok`, the capabilities, the last error, the retry or the cursor.
- Card copy, exactly: caption "Road camera · trip end · 2 h ago" / "Road camera · trip start · 2 h ago" (age by the card's `relativeAge`); image alt "Road camera still"; the image links to the same route, opening in a new tab. Nothing when there is no still or its link has expired.
- Route: `GET /live/still/[truckId]`; 404 for anything missing, foreign, expired or failing; upstream fetch timeout **10 s**, size cap **5 MB**; response `cache-control: private, max-age=60`, `referrer-policy: no-referrer`; the card's image address carries `?t=<taken_at>`.
- Simulator demo still: link marker `sim:camera-still`; the route sends the browser to `/demo/camera-still.png` for it.

## Review Focus

1. A dispatcher's browser (or any client with a session) can never read Samsara's link: not in the card's HTML, not through PostgREST, not in a redirect.
2. A user of another room, or without dispatch view, gets 404 from the route for a truck id they guess.
3. An expired link, a failing or slow Samsara answer, or a non-image body ends as 404, never as a hung request or a proxied error page.
4. A driver-facing still is never stored or shown.
5. A token without the camera scope, or a failing media call: the run stays ok and the other steps' results stand.

---

### Task D1: `truck_camera_stills`, its upsert, the reset, types and the release note

**Files:**
- Create: `supabase/migrations/20261129150000_0037_camera_stills.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `src/lib/qa/room-scope.test.ts` (register the table and function), `docs/deployment.md` (a `0037` note right after the `0036` note)

**Interfaces:**
- Produces (SQL): `public.truck_camera_stills` — `id`, `organization_id`, `truck_id uuid not null`, `external_vehicle_id text not null` (1..64), `kind text not null check (kind in ('trip_start','trip_end'))`, `taken_at timestamptz not null`, `url text not null check (length(url) between 1 and 4096)`, `url_expires_at timestamptz not null`, `received_at timestamptz not null default now()`, `created_at`, `updated_at`; `unique (truck_id)`; FK `(organization_id, truck_id)` → `trucks (organization_id, id)` on delete cascade; index on `organization_id`; triggers `set_updated_at` and `prevent_org_change`; RLS on; one select policy for dispatch or loads, as `truck_positions`; privileges: `revoke all` from public, anon, authenticated, then `grant select (id, organization_id, truck_id, external_vehicle_id, kind, taken_at, url_expires_at, received_at, created_at, updated_at)` to authenticated — **not `url`**; service_role full.
- Produces (SQL): `public.upsert_truck_camera_stills(p_org uuid, p_rows jsonb) returns int` (security definer, `search_path = ''`, service_role only), mirroring `upsert_truck_positions` (room required, array of at most 5000 rows, row problems raise 22023, a disabled connection or archived room writes 0, a truck outside the room raises 23503 `truck_camera_stills_truck_fk: …`); row fields `truck_id`, `external_vehicle_id`, `kind`, `taken_at`, `url`, `url_expires_at`; the row checks refuse a `url` that is neither `https://…` nor exactly `sim:camera-still`, and an `url_expires_at` not after `taken_at`; per truck the batch's latest `taken_at`; on conflict update when the new `taken_at` is later, or equal with a later `url_expires_at`.
- Produces (SQL): `reset_telematics_sync(p_org)` replaced with 0036's body plus `delete from public.truck_camera_stills s where s.organization_id = p_org;`, rights restated.
- Produces (TS): `TruckCameraStill` (all columns but `url`, as clients see the table) and `TruckCameraStillInput` (the six row fields).

- [ ] **Step 1:** Write the migration with a self-test in 0036's style: a write counts 1; an older still 0; an equal `taken_at` with a later expiry 1 (the link refreshed); a foreign truck 23503; a bad row (kind "driver", an `http://` link, expiry before `taken_at`) 22023; a disabled room 0; `authenticated` cannot execute the function, cannot write, and selecting `url` as a dispatch member is refused (42501) while selecting the other columns works; the reset deletes the room's stills and trailer points and keeps another room's.
- [ ] **Step 2:** Dry-run it — Expected: no error.
- [ ] **Step 3:** Types; the qa-rls case (as `truckVitalsCase`/`trailerPositionsCase`: reads by dispatch, loads, another room, a member without either; `url` refused to every client role; no client writes); extend the reset case `telematicsResetDropsLiveDataCase` to also check trailer points and stills in rooms A and B (C1's deferred minor); register in room-scope; the release note (0037 joins the 0033–0036 release; migrations first; pre-deploy check `select to_regclass('public.truck_camera_stills') is not null and to_regprocedure('public.upsert_truck_camera_stills(uuid, jsonb)') is not null;`).
- [ ] **Step 4:** `npx vitest run --maxWorkers=2 src/lib/qa/migrations.test.ts src/lib/qa/room-scope.test.ts`, `node --check scripts/qa-rls.cases.mjs`, `npx tsc --noEmit` — Expected: pass.
- [ ] **Step 5:** Report (no commit).

### Task D2: reading stills from Samsara and the sync step

**Files:**
- Modify: `src/lib/telematics/types.ts`, `src/lib/telematics/samsara.ts`, `src/lib/telematics/sync-plan.ts`, `src/lib/telematics/sync-core.ts`, `src/app/api/telematics/sync/route.ts`, `scripts/telematics-sync-lines.mjs`, `src/lib/telematics/fixtures/samsara/README.md`
- Create: `src/lib/telematics/fixtures/samsara/camera-media.json` (fictional ids, times and `https://example.invalid/…` links)
- Test: `samsara.test.ts`, `sync-plan.test.ts`, `sync-core.test.ts`, `sync-script.test.ts`, the route's test

**Interfaces:**
- Consumes: D1's `TruckCameraStillInput`, `upsert_truck_camera_stills`.
- Produces (`types.ts`): `export interface TelematicsCameraStill { externalId: string; kind: "trip_start" | "trip_end"; takenAt: string; url: string; urlExpiresAt: string }`; on `TelematicsDriver`: `getCameraStills?(opts: { vehicleIds: readonly string[]; deadline?: Deadline }): Promise<TelematicsCameraStill[]>` — the latest kept still per vehicle.
- Produces (`sync-plan.ts`): `export function stillRows(read: readonly TelematicsCameraStill[], matched: readonly TruckMatch[], now: Date): { rows: TruckCameraStillInput[]; rejected: StillRejects }` — rejects: unmatched vehicle, unreadable or future `takenAt` (beyond `FUTURE_TOLERANCE_MS`), expired link (`urlExpiresAt` ≤ now), a link that is neither `https://` nor `sim:camera-still`.
- Produces (`RoomSyncResult`): `stills?: number`, `stillsSkipped?: "budget" | TelematicsErrorCode`, `rejectedStills?: StillRejects`; `publicResult` copies them; `line(r)` prints `<n> stills` and the skip code, as for trailers.
- Samsara: `/cameras/media?vehicleIds=<≤20>&startTime=<now−23h>&endTime=<now>` per batch of the given ids (a 401 missing-scope sentence → the driver's "licence" error, as elsewhere); keep only the Global Constraints' input, type and triggers; per vehicle the latest `startTime`; `urlInfo.url` and `urlInfo.urlExpiryTime` required.
- Sync step 7c, after the trailer step: when the driver has `getCameraStills` and at least 3 000 ms remain, ask for the linked trucks' vehicle ids (the `matched` of step 4), plan, write with `rpcCount(admin, "upsert_truck_camera_stills", …)`; any error → `stillsSkipped`.

- [ ] **Step 1: Write the failing tests** — the driver: batches of 20 (21 ids → 2 calls), the 23-hour window in the query, a driver-facing item, a video item and a `panicButton` still are dropped, the latest per vehicle wins, a missing `urlInfo` is dropped, 401 missing scope → licence; the plan's rejects; the step: writes after the trailer step, budget skip, an error leaves `ok`, the cursor and the other counts.
- [ ] **Step 2:** `npx vitest run --maxWorkers=2 src/lib/telematics src/app/api/telematics/sync` — Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** The same run — Expected: PASS; `npx tsc --noEmit`; eslint on the changed files.
- [ ] **Step 5:** Report (no commit).

### Task D3: the simulator's stills and the demo picture

**Files:**
- Modify: `src/lib/telematics/simulator.ts`, `src/lib/telematics/simulator.test.ts`
- Create: `scripts/make-demo-camera-still.mjs` (Node built-ins only: writes a 640×360 PNG with `node:zlib` — sky, road and lane shapes, nothing real), `public/demo/camera-still.png` (its output)

**Interfaces:**
- Consumes: D2's `TelematicsCameraStill` and `getCameraStills`.
- Produces: the simulator driver's `getCameraStills({ vehicleIds })`: for each asked `sim-<truck id>` whose truck has a position in this run, one still — `kind` `trip_start` when the truck has a load by the truck-load rule, else `trip_end`; `takenAt` = the run's stamp minus a deterministic 5..120 minutes per truck (from the truck id's hash); `url` = `sim:camera-still`; `urlExpiresAt` = the run's stamp plus 60 minutes.

- [ ] **Step 1: Write the failing tests** (kinds, the deterministic age window, only asked ids, none without a position, the marker and the expiry).
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 src/lib/telematics/simulator.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implement; run the script once (`node scripts/make-demo-camera-still.mjs`) and check the PNG opens (its size and the PNG signature).
- [ ] **Step 4:** Tests PASS; `npx tsc --noEmit`; eslint.
- [ ] **Step 5:** Report (no commit).

### Task D4: the image route and the card

**Files:**
- Create: `src/app/(app)/live/still/[truckId]/route.ts` with its test, `src/lib/telematics/stills.ts` (the service-key read of a link) with its test
- Modify: `src/lib/dispatch/unit-card-queries.ts`, `src/components/live/unit-card.tsx`, their tests, `e2e/live.spec.ts`

**Interfaces:**
- Consumes: D1's table and `TruckCameraStill`.
- Produces (`stills.ts`): `export async function readStillLink(organizationId: string, truckId: string): Promise<{ url: string; expiresAt: string } | null>` (admin client, `eq organization_id`, `eq truck_id`).
- The route: `requireModule("dispatch")` (view) — no dispatch view → 404 (not a redirect page); `truckId` must be a uuid; read the still's row as the user (`kind, taken_at, url_expires_at`, `eq organization_id` of the session's room, `eq truck_id`) — none → 404; expired → 404; then `readStillLink`; `sim:camera-still` → 302 to `/demo/camera-still.png`; else `fetch` with `AbortSignal.timeout(10_000)`, require 200 and an `image/*` type and at most 5 MB (stream with a byte counter, abort past the cap) → 200 with the upstream type and the Global Constraints' headers; anything else → 404. Never log the link.
- The card: `getUnitCardExtras` reads the still's row (as the user, room-filtered, only when the truck exists in the card) and the card shows, in "Where" under the existing lines, the thumbnail (160×90, `alt="Road camera still"`, `src="/live/still/<truckId>?t=<taken_at>"`, linked to the same address with `target="_blank"` and `rel="noopener noreferrer"`) and the caption; nothing when there is no row or `url_expires_at` is past.

- [ ] **Step 1: Write the failing tests** — the route: no session / no dispatch / bad id / another room / expired → 404; the sim marker → 302 to the demo picture; Samsara answering 200 image → streamed with the headers; a non-image, an error status, a timeout, a body over 5 MB → 404; the link never appears in the response or logs. The card: the caption for each kind with the age, the image address carries `t`, nothing when expired or missing; the read is room-filtered.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 src/app src/lib/dispatch src/components/live src/lib/telematics/stills.test.ts src/lib/qa` — Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement. In `e2e/live.spec.ts` add one test (written, type-checked only): a demo truck with a position (1035) shows the caption starting "Road camera · " and its image answers 200.
- [ ] **Step 4:** Tests PASS; `npx tsc --noEmit`; eslint.
- [ ] **Step 5:** Report (no commit).
