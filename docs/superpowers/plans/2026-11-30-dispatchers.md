# Dispatchers, team drivers and board filters: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each driver a dispatcher and give dispatchers a "My board". Allow bulk reassignment of drivers and loads, put two drivers (a team) on a truck and a load and pay both, and add filters and availability to the planner.

**Architecture:**
- One new migration, `0042_dispatchers.sql`, built up section by section over tasks 1–4.
- Hand-written types in `src/types/database.ts` and `src/lib/*/types|model.ts`.
- Pure logic in `src/lib/dispatchers/` and the existing `src/lib/planner/`, `src/lib/loads/` and `src/lib/payroll/`.
- New server actions in `src/lib/actions/dispatchers.ts`, plus changes to the existing loads, equipment and drivers actions.
- Screen changes in the drivers, loads, trucks and planner components.

**Tech stack:** Next.js 16 (App Router, `src/proxy.ts`), Supabase Postgres with RLS, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-dispatchers-design.md`. Read it, including "Calls made after the builder check". It wins over this plan where the two differ.

## Global constraints

- Read `AGENTS.md` first. Its rules apply to every task: guard first line, `ActionError(code)`, `recordAuditEvent`, `useFormAction`, the active room filter on every read, token colors only, English sentence-case UI text, no `new Date().toISOString().slice(0,10)`.
- Migration file: `supabase/migrations/20261130120000_0042_dispatchers.sql`. Number 0043 belongs to the other session (fuel import, its own worktree ../TMS-fuel). Do not touch `src/lib/fuel-import/`, `src/components/accounting/` or its new action.
- Do not edit migrations 0001–0041. Every function changed in 0042 is a full copy of its **latest** body. Find it with `grep -n "function public.<name>" supabase/migrations/*.sql` and take the highest file. Mark each changed line with `-- 0042:`, the way 0027 marks its decisions. Views change only through `create or replace view` with new columns **appended at the end**.
- No data backfill in 0042. `drivers.fleet_manager_member_id` stays nullable, and its column name stays.
- No commits. The project forbids them, so skip every "commit" step. At the end, report the changed paths.
- Fictional seed names only. Nothing from `untitled folder/`.
- Ports: app 3200, Supabase API 55321, DB 55322. Use `npm run db:*`, never bare `npx supabase`.
- Verification commands: `npm run db:reset && npm run seed`, `npx vitest run <path>`, `npm run typecheck`, `npm run qa:rls`, `npx playwright test e2e/<file>`. Full `npm run qa` runs once, at the end.

## Review focus

1. **Team load already paid, then crew edited.** A co-driver change must follow the same rule the primary driver change follows today, and no driver may end up paid twice for one load. Test in Task 3.
2. **Truck with only a co seat.** Filling a co seat on a truck with no open primary seat is refused with `seat_primary_required`. Test in Task 1.
3. **Same person as driver and co-driver** is refused, both in the database check and in form validation. Test in Task 2.
4. **Bulk move of loads that someone gave to another dispatcher on purpose.** These loads are skipped and counted, not overwritten. Test in Task 4.
5. **Member in two rooms.** The filters, summary and reassign pickers list only the active room's members and drivers. qa-rls case in Task 4, unit test in Task 6.

---

### Task 1: Truck seats (migration section 1)

**Files:**
- Create: `supabase/migrations/20261130120000_0042_dispatchers.sql` (header comment and section 1)
- Modify: `scripts/qa-rls.cases.mjs` (new cases)
- Modify: `src/lib/equipment/*` (types, pure seat rule) and `src/lib/actions/equipment.ts` (`assignEquipment` passes `seat`)
- Test: `src/lib/equipment/seat.test.ts`, `src/lib/actions/equipment.test.ts`

**Interfaces:**
- Produces:
  - column `equipment_assignments.seat text not null default 'primary' check (seat in ('primary','co'))`, plus a check that trailer rows are `primary`;
  - index `equipment_assignments_truck_open_key` dropped and recreated on `(truck_id, seat) where ended_at is null`;
  - the exclusion `equipment_assignments_truck_period_excl` recreated as `(truck_id with =, seat with =, tstzrange(...) with &&)`;
  - `assign_equipment(...)` gains `p_seat text default 'primary'`;
  - new error code `seat_primary_required`, raised when `p_seat = 'co'` and the truck has no open primary row;
  - view `truck_crew(org, truck_id)` or columns on the truck card query: `primary_driver_id/name`, `co_driver_id/name`;
  - TS: `type Seat = "primary" | "co"`.
  - `fleet_board` (0040) is re-created (`create or replace view`, columns appended): its driver join takes only the `primary` seat, so a team truck stays one row; it appends `co_driver_id`, `co_driver_name`, `co_driver_phone`. `fleet_unattached_trailers` keeps working (check its "driver without open truck" rule still holds with seats). `fleet_assignment_history` appends `seat`.

- [ ] **Step 1: Write failing tests.**
  - `seat.test.ts`: `seatRefusal({ seat: "co", primaryOpen: false })` returns `"seat_primary_required"`, `seatRefusal({ seat: "co", primaryOpen: true })` returns `null`, and `seatRefusal({ seat: "primary", primaryOpen: false })` returns `null`.
  - `equipment.test.ts`: `assignEquipment` sends `p_seat: "co"` when the form holds `seat=co`, and maps the DB error `seat_primary_required` to `ActionError("seat_primary_required")`.
- [ ] **Step 2:** Run `npx vitest run src/lib/equipment src/lib/actions/equipment.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write migration section 1 and `seatRefusal(input: { seat: Seat; primaryOpen: boolean }): "seat_primary_required" | null` in `src/lib/equipment/seat.ts`. Make the action change.
- [ ] **Step 4:** Add qa-rls cases:
  - two open truck rows with seats primary and co succeed;
  - a second open primary row on the same truck fails with 23505;
  - co without primary fails with `seat_primary_required`;
  - a trailer row with seat co fails with 23514;
  - `fleet_board` returns one row for a team truck, with both names.
  - Add any new client read to the room-scope scanner (`grep -rn "room-scope" src/lib/qa`).
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npx vitest run src/lib/equipment src/lib/actions/equipment.test.ts && node scripts/qa-rls.mjs`. Expected: PASS.

### Task 2: Co-driver on loads (migration section 2)

**Files:**
- Modify: `0042` (section 2), `src/types/database.ts` and `src/lib/loads/types.ts` (`co_driver_id`, `co_driver_name`)
- Modify: `src/lib/loads/form.ts`, `src/lib/loads/validate.ts`, `src/lib/loads/form-model.ts`, `src/lib/loads/list.ts` (`LOAD_LIST_COLUMNS` gains only `co_driver_name`), `src/lib/actions/loads.ts` (`saveLoad`, `assignLoad`)
- Modify: `src/lib/dispatch/load-estimate.ts` and `src/lib/loads/assign-rules.ts` (wherever a driver's loads are compared, the co-driver counts)
- Modify: `scripts/qa-loads-parity.ts` (only if an assignment rule changed on both sides)
- Test: `src/lib/loads/validate.test.ts`, `src/lib/loads/form.test.ts`, `src/lib/actions/save-load.test.ts`, `src/lib/dispatch/*.test.ts`

**Interfaces:**
- Produces:
  - `loads.co_driver_id uuid`, with a composite FK `(organization_id, co_driver_id)` to drivers, the check `loads_co_driver_distinct check (co_driver_id is distinct from driver_id)`, and `co_driver_id is null or driver_id is not null`, granted in insert and update;
  - `sync_load_assignment` (copy from 0027) runs the same driver checks on `co_driver_id`, with DETAIL `co_driver_id`;
  - `save_load` and `assign_load` (latest copies) read `co_driver_id` from `p_load` or a new `p_co_driver_id uuid default null`;
  - `load_list`, `planner_load_list` and `load_form_options` append `co_driver_id`, `co_driver_name` and, for trucks, `primary_driver_id` and `co_driver_id` of the open seats;
  - TS: `validateCrew({ driverId, coDriverId }): FieldErrors`, where an equal pair gives `{ co_driver_id: "Pick a different driver" }` and a co-driver without a driver gives `{ co_driver_id: "Pick the driver first" }`.

- [ ] **Step 1: Write failing tests.**
  - `validate.test.ts`: the two messages above.
  - `save-load.test.ts`: `co_driver_id` reaches the RPC payload, and the DB errors `driver_not_active` and `driver_cdl_expired` with DETAIL `co_driver_id` land on the `co_driver_id` field.
  - dispatch test: a load where driver X is the co-driver counts as X's load in the overlap and queue check.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Write migration section 2, the types, the validation, the action mapping, and the overlap change.
- [ ] **Step 4:** Add qa-rls cases:
  - `co_driver_id = driver_id` fails with 23514;
  - a co-driver whose CDL has expired fails with `driver_cdl_expired`;
  - a co-driver from another room fails with 23503.
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npx vitest run src/lib/loads src/lib/dispatch src/lib/actions && npm run qa:rls`. Expected: PASS.

### Task 3: Team pay (migration section 3)

**Files:**
- Modify: `0042` (section 3), `src/lib/payroll/calc.ts`, `src/lib/payroll/model.ts`, `src/lib/payroll/queries.ts`, `scripts/qa-payroll-parity.ts`
- Test: `src/lib/payroll/calc.test.ts`, the parity script

**Interfaces:**
- Consumes: `loads.co_driver_id` (Task 2).
- Produces:
  - `driver_settlement_lines.driver_id uuid`, filled from the settlement for every new line. Existing lines are filled by the migration from their settlement's `driver_id`. This is a derived fill, not business data, and it is allowed.
  - `driver_settlement_lines_load_once` recreated on `(load_id, kind, driver_id) where is_live and load_id is not null`.
  - Copies of every function that picks a driver's loads, with `l.driver_id = X` becoming `(l.driver_id = X or l.co_driver_id = X)`: `settlement_fill` (0028), the weekly build function (0015, about line 689), and `payroll_load_options`.
  - A co-driver change on a load with live lines follows the same rule as a `driver_id` change. Find that rule with `grep -n "driver_id" supabase/migrations/*payroll* *money*` and the load guard, and mirror it.

- [ ] **Step 1: Write failing tests.**
  - `calc.test.ts`: for a team load of 500 loaded and 50 empty miles, driver A at 60¢/50¢ gets 30000 + 2500 = 32500 cents, and driver B at 55¢/0¢ gets 27500 cents. Percent pay: B at 25% of 300000 revenue gets 75000.
  - Parity: a team load gives exactly one live line per driver, and a second fill does not add lines.
- [ ] **Step 2:** Run `npx vitest run src/lib/payroll`. Expected: FAIL.
- [ ] **Step 3:** Write section 3 and the pure calc change.
- [ ] **Step 4:** Run `npm run db:reset && npm run seed && npx vitest run src/lib/payroll && npx tsx scripts/qa-payroll-parity.ts`. Expected: PASS.

### Task 4: Reassign functions, board columns, summary (migration section 4)

**Files:**
- Modify: `0042` (section 4), `scripts/qa-rls.cases.mjs`
- Create: `src/lib/dispatchers/reassign.ts`, `src/lib/dispatchers/types.ts`
- Create: `src/lib/actions/dispatchers.ts`
- Test: `src/lib/dispatchers/reassign.test.ts`, `src/lib/actions/dispatchers.test.ts`

**Interfaces:**
- Produces, SQL (`security invoker`, room checked):
  - `reassign_drivers_dispatcher(p_org uuid, p_driver_ids uuid[], p_to uuid, p_move_loads boolean) returns table (drivers_moved int, loads_moved int, loads_kept int)`.
    - It requires drivers edit. When `p_move_loads` is true, it also requires loads edit (`forbidden` otherwise).
    - `p_to` is checked like decision 13 (`member_has_loads_access`), or may be null for "No dispatcher".
    - Open loads are those not delivered, not cancelled and not archived, where `driver_id` or `co_driver_id` is in the list.
    - They are moved only when `dispatcher_member_id is null or = the driver's previous dispatcher`. The rest are counted in `loads_kept`.
  - `reassign_loads_dispatcher(p_org uuid, p_load_ids uuid[], p_to uuid) returns int`.
  - `planner_driver_list`, columns appended: `dispatcher_member_id`, `dispatcher_name`, `co_seat_driver_name`, `trailer_id`, `trailer_unit`, `equipment_type`, `next_available_city`, `next_available_state`, `next_available_at`. The rule is spec §5, over `driver_id` and `co_driver_id`, falling back to home city and state with `now()`.
  - `dispatcher_summary(p_org uuid) returns table (member_id uuid, name text, drivers int, available_now int, open_loads int, delivering_this_week int)`. "This week" uses `room_today` and a Monday week, the same as `src/lib/planner/week.ts`. A `null` member row stands for "No dispatcher".
- Produces, TS:
  - `reassignResultText(r: { drivers_moved: number; loads_moved: number; loads_kept: number }): string`, for example `"Moved 3 drivers and 7 loads. 2 loads kept their dispatcher."`. Use singular forms for 1. With nothing to report, it returns `"Nothing to move"`.
  - Actions `reassignDrivers(_prev, form)` and `reassignLoads(_prev, form)`:
    - the guard is the first line: `assertModule("drivers","edit")` or `assertModule("loads","edit")`;
    - they call `recordAuditEvent` once per action, with the ids and counts in the payload;
    - they return `FormState` with the message.

- [ ] **Step 1: Write failing tests.**
  - The text cases above.
  - Action tests: the guard is called before `form` is read; `forbidden` becomes a form error; `move_loads=on` without loads edit gives `ActionError("forbidden")`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Write section 4, the pure code and the actions.
- [ ] **Step 4:** Add qa-rls cases:
  - a loads viewer cannot reassign;
  - a member of room A cannot move room B's drivers;
  - `loads_kept` counts a load that was given to another dispatcher;
  - `dispatcher_summary` returns only the active room's members.
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npx vitest run src/lib/dispatchers src/lib/actions/dispatchers.test.ts && npm run qa:rls`. Expected: PASS.

### Task 5: Load form defaults and display

**Files:**
- Create: `src/lib/dispatchers/defaults.ts`
- Modify: `src/components/loads/load-form.tsx`, `load-crew.tsx`, `load-card.tsx`, `load-columns.tsx`, `assign-dialog.tsx`, `src/components/live/*` (popup name)
- Test: `src/lib/dispatchers/defaults.test.ts`, `src/components/loads/load-form.test.tsx`, `load-columns.test.tsx`

**Interfaces:**
- Consumes: `load_form_options` truck seats and driver `fleet_manager_member_id` (Task 2).
- Produces:
  - `defaultDispatcher(current: string | null, driver: { fleet_manager_member_id: string | null } | null): string | null`. It keeps `current` when it is non-null.
  - `crewFromTruck(current: { driverId: string | null; coDriverId: string | null }, truck: { primary_driver_id: string | null; co_driver_id: string | null }): { driverId: string | null; coDriverId: string | null }`. It fills only empty fields.
  - `crewLabel(driverName: string | null, coDriverName: string | null): string`, for example `"Lee / Ortiz"`.

- [ ] **Step 1: Write failing tests.**
  - `defaultDispatcher("m1", {fleet_manager_member_id:"m2"})` returns `"m1"`, and `defaultDispatcher(null, {fleet_manager_member_id:"m2"})` returns `"m2"`.
  - `crewFromTruck` keeps a set driver.
  - `crewLabel("Lee", null)` returns `"Lee"`.
  - The form test: picking a driver fills the empty dispatcher select.
  - The columns test: a team row shows `"Lee / Ortiz"`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code. The load form gets an optional "Co-driver" combobox under Driver.
- [ ] **Step 4:** Run `npx vitest run src/lib/dispatchers src/components/loads`. Expected: PASS.

### Task 6: Drivers screen, bulk reassign and trucks seats UI

**Files:**
- Modify: `src/components/drivers/driver-form.tsx`, `driver-detail.tsx`, `driver-columns.tsx`, `src/lib/drivers/list.ts` (Dispatcher filter), `src/lib/imports/*` (label only), `src/components/trucks/truck-detail.tsx`, and the driver card "Assign truck" (seat select)
- Create: `src/components/dispatchers/reassign-dialog.tsx` (shared by drivers and loads)
- Modify: the drivers and loads list pages (selection checkboxes and a "Change dispatcher" button, shown only with edit right). Check `src/components/grid/data-grid.tsx` for row selection first. If there is none, add an optional `selectable` prop there: a checkbox column plus `onSelectionChange(ids: string[])`.
- Test: `src/components/grid/data-grid.test.tsx`, `src/components/dispatchers/reassign-dialog.test.tsx`, `src/components/drivers/driver-form.test.tsx`

**Interfaces:**
- Consumes: the `reassignDrivers` and `reassignLoads` actions (Task 4), `useFormAction`.
- Produces: `<ReassignDialog kind="drivers" | "loads" ids={string[]} members={...} canMoveLoads={boolean} />`.

- [ ] **Step 1: Write failing tests.**
  - The driver form shows the label "Dispatcher".
  - The dialog hides "Also move their open loads" when `canMoveLoads` is false.
  - The dialog shows the action's message on success.
  - The grid calls `onSelectionChange` with the checked ids.
  - The members picker lists only active-room members with the loads right (Review focus 5).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code. The truck card shows "Driver" and "Co-driver" rows, and assigning picks a seat.
- [ ] **Step 4:** Run `npx vitest run src/components`. Expected: PASS.

### Task 7: Planner filters, row details and summary

**Files:**
- Modify: `src/lib/planner/queries.ts`, `src/lib/planner/board.ts`, `src/lib/planner/lanes.ts` (a team load appears in both drivers' lanes), `src/app/(app)/planner/page.tsx`, `src/components/planner/planner-screen.tsx`
- Create: `src/lib/planner/filters.ts`, `src/components/planner/dispatcher-summary.tsx`
- Test: `src/lib/planner/filters.test.ts`, `src/lib/planner/lanes.test.ts`, `src/components/planner/planner-screen.test.tsx`

**Interfaces:**
- Consumes: the new `planner_driver_list` columns and `dispatcher_summary` (Task 4), and `planner_load_list.co_driver_id` (Task 2).
- Produces:
  - `type BoardFilters = { dispatcher: "me" | "all" | "none" | string; equipment: string | null; state: string | null; availableBy: string | null /* YYYY-MM-DD */ }`;
  - `parseBoardFilters(sp: Record<string, string | string[] | undefined>, meIsDispatcher: boolean): BoardFilters`, where a missing `dispatcher` gives `"me"` if `meIsDispatcher`, otherwise `"all"`;
  - `applyBoardFilters(rows: PlannerDriverRow[], f: BoardFilters, meMemberId: string, tz: string): PlannerDriverRow[]`, where `availableBy` compares the room-local date of `next_available_at`;
  - `boardTitle(f: BoardFilters): "My board" | "Planner"`.

- [ ] **Step 1: Write failing tests.**
  - Default `me` when the member is someone's dispatcher, otherwise `all`.
  - `"none"` keeps rows whose `dispatcher_member_id` is null.
  - `state: "TX"` keeps only TX.
  - `availableBy: "2026-12-03"` keeps a driver available at 2026-12-03T22:00 America/Chicago and drops 2026-12-04T01:00 America/Chicago.
  - Lanes: a load with `driver_id` A and `co_driver_id` B appears in A's and B's lanes.
  - The screen shows "Available Dallas, TX · Dec 3 14:00" and the trailer unit with its equipment label.
  - The summary strip is shown only when the dispatcher filter is `all`, and clicking a row sets `?dispatcher=<id>`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the code. Filters are URL search params; reuse `src/lib/grid/url-state.ts` if it fits.
- [ ] **Step 4:** Run `npx vitest run src/lib/planner src/components/planner`. Expected: PASS.

### Task 8: Seed, e2e and the full gate

**Files:**
- Modify: `scripts/seed-data/*`, `scripts/seed-steps/*`
- Modify: `e2e/planner.spec.ts`, `e2e/loads.spec.ts`, `e2e/payroll.spec.ts`, `e2e/master-data.spec.ts`
- Modify: `src/lib/qa/seed-data.test.ts` if it pins seed counts

**Seed:**
- Two dispatcher members, e.g. "Dana Whitfield" and "Marco Reyes" (fictional), each with about half of the drivers.
- One truck with primary and co seats filled.
- One delivered team load inside a payroll week.
- One open load whose dispatcher differs from its driver's dispatcher.

- [ ] **Step 1:** Write the e2e tests:
  - (a) A dispatcher's `/planner` opens as "My board" with only their drivers, and switching to All shows the summary strip.
  - (b) Selecting two drivers, choosing "Change dispatcher" with "Also move their open loads" checked, shows "Moved 2 drivers and … loads" and the kept count.
  - (c) The team load shows "Lee / Ortiz" style names in the list and appears in both lanes.
  - (d) Running payroll for the week gives a line for the team load in both drivers' settlements.
- [ ] **Step 2:** Run `npm run e2e 2>&1 | tail -n 40`. Expected: the new specs FAIL before the seed change and PASS after it.
- [ ] **Step 3:** Run `npm run qa > $TMPDIR/qa.log 2>&1; tail -n 40 $TMPDIR/qa.log`. Expected: every stage passes.
- [ ] **Step 4:** Report the changed paths. Do not commit.
