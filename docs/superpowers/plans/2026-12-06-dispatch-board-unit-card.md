# Dispatch board and unit card (group 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The planner shows each driver's computed status, location and home time, and refuses loads on home days. The live map unit card gets a full-size photo, Samsara links and "Request new photo".

**Architecture:** Each concern has one home:
- Home time is a new table with write functions that lock the driver row, plus a deferred constraint trigger on `loads` that refuses a driver on home days at commit. The trigger covers every path that sets a driver.
- The status is computed in pure TS from facts that a new view `driver_board_state` returns.
- Photo requests go through the telematics driver interface (`requestCameraStill`), and the result comes back as a camera still of kind `requested` through the existing stills write path.

**Tech Stack:** Next.js 16, Supabase (Postgres, RLS), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-dispatch-board-unit-card-design.md` (decisions 453–457, 466).

## Global Constraints

- All rules of `AGENTS.md`:
  - migrations only as new files: 0051 and 0052;
  - standard table columns and triggers, RLS through helpers, `archived_at`;
  - guard on the first line, `ActionError` only, `recordAuditEvent`;
  - `useFormAction`;
  - an explicit `organization_id` on every read;
  - colours only through tokens;
  - English UI text in sentence case, no "!";
  - `todayIn(tz)`;
  - no commits or pushes in this project. The "Commit" steps below are replaced by a ledger line.
- Guards:
  - home time and photo actions: `assertModule("dispatch", "edit")`;
  - the video library link: `assertModule("admin", "edit")`;
  - pages stay on `requireModule("dispatch")`.
- `createAdminClient()` only in `src/lib/telematics/` (photo request) and the existing allowed folders.
- Days of home time and trip days are calendar days in the room's zone (`organizations.timezone`), both ends included.
- Exact copy:
  - "Home time";
  - "Add home time";
  - "Conflicts with home time";
  - "No location";
  - "Request new photo";
  - "Photo requested";
  - "No photo yet. The truck may be offline.";
  - "Open Samsara";
  - "Request video";
  - "Video library link";
  - "Your Samsara token can't request photos. Add the Write Media Retrieval permission in Samsara."
  - Refusal reason: "on home time" (the assign message reads "Driver is on home time 12/10–12/14").

## Review Focus

1. **A team load.** A load where the co-driver (not the driver) is on home time is refused, the same as the driver. Test in Task 1 (RLS script case) and Task 2.
2. **Home time that touches a trip day only at its edge.** A trip ending 12/10 and home from 12/10 overlap, because both ends are included. Tests in Tasks 1 and 2.
3. **The room's zone around midnight.** A delivery at 23:30 Chicago time on 12/09 is 12/10 in UTC. It must count as 12/09. Test in Task 2.
4. **Re-dating an assigned load into home days is saved, not refused (466), and the board shows the conflict.** Tests in Tasks 1 and 4.
5. **A photo request while one is already open, and a token without the right.** The second request is refused with a clear message, and a 403 maps to the permission message. Tests in Task 5.

---

### Task 1: Migration 0051 — home time, assignment refusal, board state view

**Files:**
- Create: `supabase/migrations/20261206100000_0051_home_time.sql`
- Modify: `scripts/qa-rls.cases.mjs` (new cases)
- Modify: `src/types/database.ts` (table, view, function types)

**Interfaces:**
- Produces:
  - table `driver_home_time(id, organization_id, driver_id, starts_on date, ends_on date, note text null check length <= 200, created_by uuid, archived_at, created_at, updated_at)` with `check (ends_on >= starts_on)` and `check (ends_on - starts_on <= 90)`;
  - RLS: select for dispatch view; no direct insert, update or delete for clients. Writes only through the functions below;
  - `save_driver_home_time(p_org uuid, p_id uuid /* null = new */, p_driver uuid, p_starts date, p_ends date, p_note text) returns uuid`. It locks the driver row and raises:
    - `home_time_overlap` (detail: the other period's dates);
    - `home_time_load_conflict` (detail: the load number). This applies to a load of that driver or co-driver in statuses assigned..at_receiver, not archived, whose trip days overlap;
    - `invalid_choice:driver_id`;
  - `archive_driver_home_time(p_org uuid, p_id uuid) returns void`;
  - `driver_home_time_on(p_org uuid, p_driver uuid, p_from date, p_to date) returns public.driver_home_time` (first active overlap, or null). It is used by the trigger;
  - a constraint trigger `loads_home_time_check`: `after insert or update of driver_id, co_driver_id on loads`, `deferrable initially deferred`. When a driver or co-driver is set or changed and the load's trip days (from `planner_load_list.trip_start`/`trip_end` converted to dates in the room's zone; no dates means no check) overlap an active period, it raises `driver_home_time` with detail `starts_on..ends_on`. Stop date edits alone don't fire it (466);
  - view `driver_board_state` (security_invoker, room column `organization_id`). It has one row per active driver: `driver_id, truck_id, truck_status, truck_in_repair (unit_in_repair), current_load_id, current_load_status (earliest in progress, else earliest assigned, statuses assigned..at_receiver), last_delivered_at, home_starts_on, home_ends_on (the active period that covers today in the room's zone, else null), location_label, located_at (latest truck_positions row of the truck)`.
- Consumes: `unit_in_repair`, `planner_load_list`, `organizations.timezone`.

- [ ] **Step 1: Write failing RLS script cases** in `scripts/qa-rls.cases.mjs`, in the file's existing style:
  - another room can't read `driver_home_time` or `driver_board_state`;
  - a view-only member can read but can't call `save_driver_home_time`;
  - assigning a driver to a load whose trip 12/08–12/10 meets home 12/10–12/12 fails with `driver_home_time`;
  - the same with the co-driver seat fails;
  - updating that load's stops into the period with the driver already set succeeds (466);
  - `save_driver_home_time` over an assigned load's days fails with `home_time_load_conflict`;
  - overlapping periods fail with `home_time_overlap`;
  - an archived period blocks nothing.
- [ ] **Step 2: Run** `npm run qa:rls 2>&1 | tail -n 40`. Expected: the new cases FAIL (function or table missing).
- [ ] **Step 3: Write the migration** with the interfaces above, plus the standard triggers (`set_updated_at`, `prevent_org_change`), grants (execute to authenticated), and `revoke` from public and anon.
- [ ] **Step 4: Run** `npm run db:reset >/dev/null && npm run qa:rls 2>&1 | tail -n 40`. Expected: all cases pass, and the loads parity check shows 0 differences.
- [ ] **Step 5: Update `src/types/database.ts`** (`DriverHomeTime`, `DriverBoardState`, the function args). Run `npx tsc --noEmit`. Expected: clean.
- [ ] **Step 6: Ledger line** (no commit).

### Task 2: Pure logic — trip days, refusal, driver status, colours

**Files:**
- Create: `src/lib/planner/home-time.ts`, `src/lib/planner/home-time.test.ts`
- Create: `src/lib/planner/driver-status.ts`, `src/lib/planner/driver-status.test.ts`
- Modify: `src/lib/loads/assign-rules.ts` (+ test), `src/lib/errors/messages.ts`, the db error mapping that reads `ASSIGN_REFUSALS`
- Modify: `src/lib/loads/model.ts` (tones), `src/components/ui/status-dot.tsx`, `src/app/globals.css`, `src/lib/planner/legend.ts` (+ test)

**Interfaces:**
- Produces:
  - `tripDays(r: { trip_start: string | null; trip_end: string | null }, tz: string): { from: string; to: string } | null`. Returns ISO dates and reuses `tripSpan`.
  - `overlaps(a: { from: string; to: string }, b: { from: string; to: string }): boolean`. Both ends are inclusive.
  - `homeTimeRefusal(periods: readonly { starts_on: string; ends_on: string }[], days: { from: string; to: string } | null): Refusal | null`. Returns code `driver_home_time` with reason "on home time".
  - `homeTimeText(p: { starts_on: string; ends_on: string }): string`, for example "12/10–12/14".
  - `parseHomeTimeForm(input: FormData): { ok: true; value: { driverId: string; startsOn: string; endsOn: string; note: string | null } } | { ok: false; fieldErrors: Record<string, string> }`. Rules: from ≤ to, at most 90 days, note ≤ 200.
  - `type DriverBoardStatus = "available" | "booked" | "dispatched" | "at_pickup" | "loaded" | "in_transit" | "at_delivery" | "delivered" | "out_of_service" | "home_time"`.
  - `DRIVER_BOARD_STATUSES: readonly { value: DriverBoardStatus; label: string; tone: StatusTone }[]`, in the spec's order. Tones:
    - available `ok`;
    - booked `blue`;
    - dispatched `violet`;
    - at_pickup `warn`;
    - loaded `orange`;
    - in_transit `teal`;
    - at_delivery `pink`;
    - delivered `ok` (drawn muted);
    - out_of_service `bad`;
    - home_time `idle`.
  - `driverBoardStatus(s: DriverBoardState, today: string, tz: string): DriverBoardStatus`. Rule order (spec): home time, then out of service (`truck_status` in `BLOCKING_UNIT_STATUSES.truck` or `truck_in_repair`), then load step, then delivered today, then available.
  - `locationText(s: Pick<DriverBoardState, "location_label" | "located_at">, now: Date, tz: string): string`. Returns "Joliet, IL · 12 min", the date when older than 24 h, or "No location".
  - `StatusTone` gains `violet | orange | pink`, with tokens `--d-violet`, `--d-orange`, `--d-pink` (light and dark) in `globals.css`.
  - Load statuses in `LOAD_STATUSES` take the same tones as their board step (assigned blue, en_route_to_shipper violet, at_shipper warn, loaded orange, en_route_to_receiver teal, at_receiver pink, delivered ok). This gives one scheme everywhere.
  - Ruling: the spec says load steps "keep the tones the loads list already uses". Those tones repeat (two blues, three greens), so ten statuses can't be told apart. One shared scheme is what point 6 asks for. Cost if wrong: the loads list dots change colour, and reverting is one map.

- [ ] **Step 1: Write failing tests:**
  - `tripDays` in Chicago: `{trip_start:"2026-12-08T14:00:00Z", trip_end:"2026-12-10T05:30:00Z"}` gives `{from:"2026-12-08", to:"2026-12-09"}`; null and null gives null;
  - `overlaps` at the edge: 12/08–12/10 and 12/10–12/12 gives true; 12/08–12/09 and 12/10 gives false;
  - `homeTimeRefusal` returns `{code:"driver_home_time", reason:"on home time"}`, and null for null days;
  - `driverBoardStatus`:
    - one case per rule, plus home time outranking out of service;
    - a period ending yesterday gives available;
    - delivered at 23:30 Chicago yesterday gives available, not delivered;
  - `locationText`: the three outputs;
  - `parseHomeTimeForm`: reversed dates and 91 days are refused;
  - legend: ten items in order, with labels Available, Booked, Dispatched, At pickup, Loaded, In transit, At delivery, Delivered, Out of service, Home time.
- [ ] **Step 2: Run** `npx vitest run src/lib/planner src/lib/loads/assign-rules.test.ts 2>&1 | tail -n 30`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the interfaces above, add `driver_home_time` to `AssignRefusal` and `ASSIGN_REFUSALS`, and add the messages for `driver_home_time`, `home_time_overlap` and `home_time_load_conflict` to `messages.ts`.
- [ ] **Step 4: Run** the same command plus `npx vitest run 2>&1 | tail -n 15`. Expected: all PASS. Existing tests that pin old tones are updated to the new scheme.
- [ ] **Step 5: Ledger line.**

### Task 3: Home time actions

**Files:**
- Create: `src/lib/actions/home-time.ts`, `src/lib/actions/home-time.test.ts`
- Modify: `src/lib/qa/action-guards.test.ts` (if the scanner lists actions)

**Interfaces:**
- Consumes: `parseHomeTimeForm`; `save_driver_home_time`; `archive_driver_home_time`.
- Produces:
  - `saveHomeTime(prev: FormState, form: FormData): Promise<FormState>`. Its first line is `assertModule("dispatch","edit")`. It passes `id` when editing, and the audit event is `driver_home_time.saved`;
  - `archiveHomeTime(id: string): Promise<{ ok: true } | { ok: false; error: string }>`. Its audit event is `driver_home_time.archived`.
  - Database errors map to `ActionError` codes, with the load number or dates carried into the message.

- [ ] **Step 1: Write failing tests**, in the style of the existing action tests:
  - the guard runs first;
  - an invalid form returns `fieldErrors` without an rpc;
  - an rpc error `home_time_load_conflict` with detail `L-1042` gives the form error "Driver has load L-1042 on these days";
  - success records an audit event with the room id.
- [ ] **Step 2: Run** `npx vitest run src/lib/actions/home-time.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again, then `npx vitest run src/lib/qa 2>&1 | tail -n 15`. Expected: PASS.
- [ ] **Step 5: Ledger line.**

### Task 4: Planner screen

**Files:**
- Modify:
  - `src/lib/planner/queries.ts` (read `driver_board_state` and the week's `driver_home_time`, both `.eq("organization_id", …)`, paged with order);
  - `src/lib/planner/board.ts` (+ test): `PlannerRow` gains `status: DriverBoardStatus`, `statusLabel`, `statusTone`, `location: string`, `homeBars: PlannerHomeBar[]`, and `refusal` from `homeTimeRefusal` for today;
  - `src/lib/planner/day.ts` (+ test);
  - `src/components/planner/planner-screen.tsx` (+ test).
- Create: `src/components/planner/home-time-dialog.tsx`

**Interfaces:**
- Consumes: Task 2 functions; Task 3 actions.
- Produces:
  - `PlannerHomeBar { id; startsOn; endsOn; note; placement: Placement; label: string /* "Home time 12/10–12/14" */; conflict: boolean }`;
  - `PlannerBar.conflict: boolean`. It is true when the load's trip days overlap one of that driver's home bars, and the label then ends with "Conflicts with home time".

- [ ] **Step 1: Write failing tests:**
  - board: a driver with home 12/10–12/12 gets one grey home bar placed on those days;
  - an assigned load 12/09–12/10 on that driver gives `conflict: true` on both bars;
  - the row shows `status`, `statusLabel` "Home time" and `location` "No location" without a position;
  - day view: the home time shows read-only;
  - screen:
    - the row header renders the chip and location;
    - "Add home time" in the row menu opens the dialog with From, To, Note (only with edit right);
    - a home bar click opens edit and Archive;
    - the legend shows ten items.
- [ ] **Step 2: Run** `npx vitest run src/lib/planner src/components/planner 2>&1 | tail -n 30`. Expected: FAIL.
- [ ] **Step 3: Implement.** The dialog uses `useFormAction(saveHomeTime)` and the US date field already used in forms. Home bars use the `idle` tone and a dashed or striped fill from tokens only. Conflict bars get a `bad` outline.
- [ ] **Step 4: Run** the same command, then `npm run lint && npx tsc --noEmit`. Expected: PASS and clean.
- [ ] **Step 5: Ledger line.**

### Task 5: Migration 0052 and the photo request back end

**Files:**
- Create: `supabase/migrations/20261206110000_0052_photo_requests.sql`
- Create: `src/lib/telematics/photo-request.ts` (+ test)
- Create: `src/lib/actions/truck-photo.ts` (+ test)
- Modify:
  - `src/lib/telematics/types.ts`;
  - `samsara.ts` (+ test);
  - `simulator.ts` (+ test);
  - `src/lib/telematics/settings.ts` (+ test);
  - `src/lib/actions/telematics.ts`;
  - `src/components/telematics/connection-form.tsx`;
  - `scripts/qa-rls.cases.mjs`;
  - `src/types/database.ts`.

**Interfaces:**
- Migration:
  - `telematics_connections.video_library_url text null`, with check `~ '^https://cloud(\.eu|\.ca)?\.samsara\.com/'` and length ≤ 500;
  - `truck_camera_stills.kind` accepts `'requested'`. Widen the check, and replace `telematics_camera_still_problem` and `upsert_truck_camera_stills` with copies that accept it;
  - table `truck_photo_requests(id, organization_id, truck_id, external_vehicle_id, retrieval_id text, requested_at timestamptz, requested_by uuid, fulfilled_at timestamptz null, created_at, updated_at)` with standard triggers;
  - a partial unique index on `(organization_id, truck_id) where fulfilled_at is null`;
  - RLS select for dispatch view; writes only through the admin client in `src/lib/telematics/`.
- `TelematicsCameraStill.kind` adds `"requested"`.
- `TelematicsDriver.requestCameraStill?(opts: { vehicleId: string; at: string; deadline?: Deadline }): Promise<{ retrievalId: string }>`:
  - Samsara: `POST /cameras/media/retrieval` with body `{ vehicleId, startTime: at, endTime: at, inputs: ["dashcamRoadFacing"], mediaType: "image" }`;
  - 403 maps to a new `TelematicsErrorCode` `"no_permission"`. This needs the code added to the 0009/0017 checks in 0052 if it is stored; otherwise it is mapped in the action only;
  - simulator: returns `{ retrievalId: "sim-<uuid>" }` and, on the next `getCameraStills`, a still of kind `requested` taken after `at`.
- `getCameraStills` (Samsara): keeps any road-facing image as `requested` when the caller passes `requestedSince: Record<vehicleId, iso>` and the still was taken at or after that time minus 60 s. Trip stills stay as today.
- `requestTruckPhoto(organizationId, truckId, userId): Promise<{ ok: true } | { ok: false; code: "already_requested" | "not_linked" | "no_permission" | "unavailable" | "rate_limited" }>` and `refreshTruckPhoto(organizationId, truckId): Promise<"fulfilled" | "pending" | "stale">` (stale is more than 30 min open) are in `photo-request.ts`.
- Actions `requestTruckPhotoAction(truckId)` and `refreshTruckPhotoAction(truckId)` both start with `assertModule("dispatch","edit")`. Only the request is audited, as `truck.photo_requested`.
- The regular sync passes the open requests' `requestedSince` and marks them fulfilled.
- `parseConnectionForm` reads an optional `video_library_url` (trimmed, checked against the same pattern; an error is `invalid_video_library_url`).

- [ ] **Step 1: Write failing tests:**
  - Samsara driver: the POST body and path; a 403 gives `no_permission`; a `requested` still is kept only after `requestedSince` minus 60 s;
  - simulator round trip;
  - `requestTruckPhoto`: a second open request gives `already_requested`; a truck without an external vehicle gives `not_linked`;
  - action: the guard runs first; the audit event; `no_permission` maps to the exact message;
  - settings: a good EU link is accepted; `https://evil.example/samsara.com/` is refused;
  - RLS cases: the other room can't read `truck_photo_requests`, and a client can't insert.
- [ ] **Step 2: Run** `npx vitest run src/lib/telematics src/lib/actions/truck-photo.test.ts 2>&1 | tail -n 30`. Expected: FAIL.
- [ ] **Step 3: Write the migration, then implement.**
- [ ] **Step 4: Run** `npm run db:reset >/dev/null && npx vitest run 2>&1 | tail -n 15 && npm run qa:rls 2>&1 | tail -n 15`. Expected: PASS.
- [ ] **Step 5: Ledger line.**

### Task 6: Unit card

**Files:**
- Modify: `src/components/live/unit-card.tsx` (+ test), `src/components/live/camera-still.tsx`, the live page's data loading (connection provider, `video_library_url`, the open request)
- Create: `src/components/live/still-dialog.tsx`

**Interfaces:**
- Consumes: Task 5 actions and columns.
- `UnitCardExtras` gains `samsara: { webHost: string; videoLibraryUrl: string | null } | null` (null when the provider isn't Samsara) and `photoRequest: { requestedAt: string } | null`.
- `UnitCardCan.dispatchEdit: boolean`.
- `STILL_KIND.requested = "requested"`.
- The web host by region: `api.samsara.com` maps to `cloud.samsara.com`, `api.eu.samsara.com` to `cloud.eu.samsara.com`, and `api.ca.samsara.com` to `cloud.ca.samsara.com`.

- [ ] **Step 1: Write failing tests:**
  - clicking the still opens a dialog with the full image and caption; Esc closes it;
  - "Open Samsara" has `href="https://cloud.samsara.com"` and `target="_blank"` with `rel="noopener noreferrer"`;
  - "Request video" shows only with a link;
  - neither button shows for the simulator;
  - "Request new photo" shows with `dispatchEdit` only;
  - while a request is open, the button is disabled and "Photo requested · 2 min" shows;
  - after 30 min it shows "No photo yet. The truck may be offline.";
  - while open, the card calls `refreshTruckPhotoAction` every 20 s, for at most 10 minutes (fake timers).
- [ ] **Step 2: Run** `npx vitest run src/components/live 2>&1 | tail -n 30`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again, then `npm run lint && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Ledger line.**

### Task 7: Seed, e2e, docs

**Files:**
- Modify: `scripts/seed-data/planner.ts` or a new `scripts/seed-steps/home-time.ts` (and `scripts/seed.ts`), `src/lib/qa/seed-data.test.ts`
- Create: `e2e/planner-home-time.spec.ts`
- Modify: `e2e/live*.spec.ts` (photo request on the simulator), `docs/requests/2026-11-30-colleague-13-points.md` (points 6 and 16 status), `src/lib/releases/notes.ts` (version 3.2 notes, if that file lists unreleased work)

- [ ] **Step 1: Seed** one fictional home period for two demo drivers in the next week (`daysToNextMonday`), on days without their seeded loads. Then a seed-data test asserts that no seeded load overlaps a seeded home period.
- [ ] **Step 2: Write e2e:**
  - planner: add home time, see the grey bar and the "Home time" chip;
  - try to assign an unassigned load on those days and see "on home time";
  - archive the period;
  - live map (simulator): open a card, click "Request new photo", see "Photo requested";
  - click the still and see the dialog.
- [ ] **Step 3: Run** `npx vitest run 2>&1 | tail -n 10`, `npm run lint`, `npx tsc --noEmit` and `npm run build 2>&1 | tail -n 15`. Then start the Outpost checks "rls" and "e2e" (`check_start`). Expected: all green.
- [ ] **Step 4: Update the docs.**
- [ ] **Step 5: Ledger line.**
