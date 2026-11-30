# Dispatchers, team drivers and board filters (design)

Date: 2026-11-30. Block 1 of the owner's 13-point list (sections 1 and the filter part of 6).

## Why

The carrier runs several dispatchers. Each one works a set of drivers and wants to open TMS and see their own drivers and loads first, without scrolling past everyone else's. Management wants the whole picture and needs to move drivers and loads between dispatchers when someone is off or the fleet is rebalanced. Some trucks run with two drivers (a team), and today a load can carry only one.

## Owner decisions (2026-11-30)

- No. 262: this block goes first.
- No. 264: everyone sees everyone. The default view is "mine", and an "All dispatchers" switch shows the rest. Rights stay per module. There is no new role and no RLS wall.
- No. 265: team pay means each driver is paid at their own terms for all of the load's miles (two full settlements lines, one per driver).
- No. 263 (maps) is not part of this block.

## Goals

1. Every driver has a dispatcher.
2. A new load's dispatcher is filled in from its driver.
3. A dispatcher's drivers can be reassigned in bulk, and their open loads can optionally go with them.
4. Several loads can be moved to another dispatcher in bulk.
5. A truck can hold two drivers (primary and co-driver). A load carries both drivers, and both are paid.
6. The planner board opens as "My board", has filters, and shows each row's truck, trailer, equipment type, dispatcher and next availability.
7. A strip at the top of the board summarises each dispatcher for management.

## Non-goals (later blocks)

- Hard visibility limits per dispatcher. Decision 264 ruled these out.
- Dispatcher commission (block 12) and revenue per dispatcher (block 7).
- New driver or board statuses such as Available, Home time or Out of service (block 6).
- Address suggestions and route maps (block 2, Apple Maps).
- Partials and trips (block 5).

## Anti-goals

- A dispatcher must never lose sight of a driver or load because of this work.
- Payroll must not pay a team load twice to the same driver, or skip the co-driver.
- Migrations 0001–0021 are in production, and 0022–0041 are applied. Nothing in them is edited. All changes go into a new migration (0042; 0043 is the other session's), and every function it changes is copied in full with the changed lines marked, as 0027 does.

## Approaches considered

- **A. Co-driver column (chosen).** Add `loads.co_driver_id` and a seat on truck assignments (`primary` or `co`). This is the smallest change. A team is two people, which matches the request, and every view that reads `driver_id` gains one more column. Payroll's "paid once" index changes to "paid once per driver".
- **B. `load_drivers` join table (n drivers per load).** This is more general, but every view, the status machine checks, the planner, the live map and payroll would move from a column to a join. It is a lot of work, and no request asks for more than two drivers.
- **C. Team only on the truck, with the load reading its drivers from the truck at that moment.** Rejected: history would change when the truck's crew changes later, and payroll needs the crew fixed on the load.

## Design

### 1. The driver's dispatcher

- Reuse `drivers.fleet_manager_member_id`. Rename only the label, to "Dispatcher", on the driver form, card, columns and import. Do not rename the column (it is in production).
- The picker lists active members with the loads right, the same rule decision 13 gives load pickers.
- The drivers list gains a Dispatcher filter.

### 2. The load's dispatcher by default

- On the load form, choosing a driver while the dispatcher field is empty fills in that driver's dispatcher. This is a pure function in `src/lib/loads/`, with tests. A dispatcher the user already set is never overwritten.
- There is no database trigger. The field stays editable and optional.

### 3. Reassigning

- **Drivers → dispatcher.** On the drivers list, select rows and choose "Change dispatcher", then pick the member. A checkbox reads "Also move their open loads". Open means not delivered, not cancelled and not archived, where the driver is the driver or the co-driver.
- **Loads → dispatcher.** On the loads list, select rows and choose "Change dispatcher".
- One SQL function per action, so each runs in one transaction. Guards: `assertModule("drivers", "edit")`, plus `loads` edit when loads move. The function checks the target member the same way decision 13 does.
- Audit: one event per changed driver and one per changed load. Load history already shows dispatcher changes.
- The number of changed rows is returned and shown as "Moved 3 drivers and 7 loads".

### 4. Team drivers

- `equipment_assignments` gains `seat text not null default 'primary' check (seat in ('primary', 'co'))`. It applies to truck rows only, and trailer rows stay `primary`. The open-truck unique index becomes `(truck_id, seat) where ended_at is null`. A driver still has at most one open truck.
- The truck card and the driver card's "Assign truck" let you pick the seat. The truck card shows both drivers.
- `loads.co_driver_id uuid` gets a composite foreign key to drivers and the check `co_driver_id is distinct from driver_id`. The column is granted in insert and update, like `driver_id`.
- `sync_load_assignment` applies the same driver checks to `co_driver_id` as to `driver_id`: active, CDL and medical card in date. Errors carry `co_driver_id` as DETAIL. The function is copied from 0027.
- The load form gets an optional "Co-driver" field. Choosing a truck fills in driver and co-driver from the truck's open seats, but only fields that are empty.
- Anything that refuses to put a driver on overlapping loads must count the co-driver the same way. The builder checks `queuedBehind` and the planner's assign rules, plus any SQL that compares a driver's loads.
- Display: wherever a load shows its driver (list, card, planner bar, live map popup), a team load shows "Lee / Ortiz". `LOAD_LIST_COLUMNS` gains only the co-driver's name.
- The planner shows a team load in both drivers' rows.
- Payroll (decision 265):
  - Settlement building takes loads where the driver is `driver_id` or `co_driver_id`.
  - Each driver's line uses that driver's own pay terms on the load's full loaded and empty miles, or the full revenue for percent pay.
  - The "paid once" index `driver_settlement_lines_load_once (load_id, kind)` becomes "once per driver", using the settlement's driver. The builder adds `driver_id` to the line if the index needs it.
  - The pure payroll logic and its parity check change together with the SQL.

### 5. Board (planner) filters and row details

- Filters live in the URL so a filtered view can be bookmarked:
  - **Dispatcher.** Defaults to the signed-in member when any driver has them as dispatcher, otherwise All. Choices are Me, All, each dispatcher, and "No dispatcher".
  - **Equipment type.** From the trailer on the driver's truck assignment.
  - **Available in state.** The two-letter state of the next-available place.
  - **Available by date.** Rows whose next availability is on or before that date.
- `planner_driver_list` gains these columns (appended, through `create or replace view`):
  - dispatcher member id and name;
  - co-driver seat partner name;
  - trailer id, unit and equipment type;
  - next available city, state and time.

  Next available is the last delivery of the driver's latest live load (not delivered, not cancelled). With no such load, it is the driver's home city and state, and the time is now.
- A row reads: driver (and partner), truck unit, trailer unit with equipment type, dispatcher, then "Available Dallas, TX · Dec 3 14:00".
- The title reads "My board" when the filter is Me, and "Planner" otherwise. The menu item keeps its place.

### 6. Dispatcher summary (management)

- A collapsible strip above the board, shown when the filter is All. It has one row per dispatcher with these columns:
  - drivers;
  - drivers available now (no live load);
  - open loads;
  - loads delivering this week.
- Clicking a row sets the Dispatcher filter.
- Counts come from one grouped query, filtered by the active room.

## Constraints (from AGENTS.md)

- Layer order: migration with RLS, then types, then pure logic with tests, then actions, then screen, then seed, then e2e.
- Every read filters by the active room's `organization_id`. Pages are guarded at "view", and edit buttons go through `hasModuleAccess(..., "edit")`. Forms use `useFormAction`.
- Colors come from tokens only, and UI text is short, in English, in sentence case.
- The seed gets two dispatchers, a team truck and a team load (fictional names).
- e2e covers four flows: My board default, bulk reassign with loads, a team load showing in both rows, and a team payroll producing two lines.

## Left to the builder

- Exact SQL of the next-available column, and whether it is a lateral join or a helper function.
- Where on the loads list the bulk action bar sits (reuse the existing selection pattern if there is one).
- Whether the summary strip is its own component or part of the planner screen.

## Calls made after the builder check (author's calls, owner may overrule)

1. **No backfill.** `fleet_manager_member_id` stays nullable, and the migration changes no stored data, because production data is the company's. Drivers without a dispatcher show under "No dispatcher", and management sets dispatchers with the bulk "Change dispatcher" action. "My board" falls back to All when no driver has the signed-in member as dispatcher. The form does not require the field.
2. **Crew changes after pay.** `co_driver_id` follows exactly the rule `driver_id` already follows once a load has live settlement lines (whatever the current code does for a driver change, the co-driver gets the same). The line gains `driver_id`. The "paid once" index becomes `(load_id, kind, driver_id) where is_live`. Each driver is paid in the settlement week that takes the load for them.
3. **Team load dispatcher.** The default comes from the primary driver (`driver_id`) only.
4. **Seats.** A `co` seat can be filled only while the truck's `primary` seat is open. When the primary driver leaves, the co-driver is not promoted: the dispatcher reassigns them. Existing rows become `primary`. Filling the load form from the truck: driver ← primary seat, co-driver ← co seat, and only empty fields are filled.
5. **Bulk moves.**
   - The "Also move their open loads" checkbox appears only for users with loads edit. Without loads edit, only the drivers move.
   - The checkbox moves only those open loads whose dispatcher is empty or is the driver's previous dispatcher. Loads that someone deliberately gave to another dispatcher are skipped, and the result message counts them ("2 loads kept their dispatcher").
6. **Next availability.** It is computed over loads where the driver is `driver_id` or `co_driver_id`.
7. **Other readers of `driver_id`.** The builder greps all SQL and TS readers of `loads.driver_id`. Wherever a reader answers "which loads is this driver on" (overlap and queue, planner, live map popup, driver card loads, payroll), the co-driver is counted. Wherever a reader answers "who is the load's driver" (upload link text, invoices), the primary driver is used, unchanged.
