# Status changes, Fleet board layout, Fleet lists order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the tab jump after an edit, add status changes in the row and for many trucks or trailers at once, give the Fleet board hidden units, the room's own order, a loose-trailers tab and toggle, add a page-size choice to every grid, and let the room hide built-in fleet names and order every fleet name.

**Architecture:**
- Migration 0045 adds:
  - two room tables: `fleet_board_layout` and `fleet_list_entries`;
  - a `settings` column in `user_table_prefs`;
  - two columns appended to the `fleet_board` view;
  - one function that renumbers the board order.
- Status changes reuse `updateRecord` from `src/lib/masterdata/mutate.ts`, so the stale check, the database refusals and the audit stay as in the form.
- Pure logic sits next to existing pure modules (`src/lib/grid`, `src/lib/masterdata/form.ts`, `src/lib/fleet`).

**Tech Stack:** Next 16 App Router, server actions, Supabase (RLS), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-status-board-fleet-lists-design.md` (approved, decision 370).

## Global Constraints

- AGENTS.md applies in full. In particular:
  - no commits;
  - a new migration file only;
  - the guard is the first line of an action;
  - only `ActionError`;
  - `recordAuditEvent` on success (personal settings excepted);
  - every room read filtered by `organization_id`;
  - colours only through tokens;
  - English sentence-case UI text, no exclamation marks;
  - no new runtime dependency.
- Read `node_modules/next/dist/docs/` before writing Next.js code: server actions, `redirect`, `revalidatePath`, `useRouter().refresh`.
- Migration file: `supabase/migrations/20261201110000_0045_status_board_lists.sql`.
- Page sizes: `50, 100, 150` and "All". "All" is capped at `1000` rows, with the note "Showing the first 1,000".
- Hidden by status on the board: `inactive`, `for_sale`.
- Status menu lists: drivers, trucks, trailers, customers. Bulk status: trucks and trailers only, at most `500` ids.
- Note text: `"<Label> moved to <Tab label>"`, for example "Truck 038 moved to Inactive".
- Bulk result text: `"5 trucks set to Inactive"`; with skipped units, `"4 trucks set to Inactive. Not changed: Truck 038 (on load 1234)"`.
- Board positions step by 10.
- Fleet lists rights: `requireModule("admin")` / `assertModule("admin", "edit")`, as the current screen.
- Test command for a file: `npx vitest run <file>`. Whole suite: `npm test`. Also `npm run typecheck` and `npm run lint`.

## Review Focus

1. An edit that changes a field which does not decide the tab (for example the notes) must keep the record open on the same tab. This is the most common save. Covered in Task 3.
2. A status change from the row on a record someone else saved meanwhile: the user sees the form's stale message, not "Something went wrong". Covered in Task 4.
3. A bulk set where some ids belong to another room or are archived. Those are skipped and named; nothing is written to another room. Covered in Task 5.
4. Under a column sort, the board order controls are hidden. An arrow click while a sort is active must not reorder by the sorted view. Covered in Task 7.
5. A unit whose current trailer type is a hidden preset: the edit form keeps that value, shown as "(hidden)", and saving does not drop it. Covered in Task 9.

---

### Task 1: Migration 0045, types, RLS cases, deployment note

**Files:**
- Create: `supabase/migrations/20261201110000_0045_status_board_lists.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `docs/deployment.md`
- Test: `src/lib/qa/pure-modules.test.ts` (existing scanners must stay green), `npm run qa:rls` (owner)

**Interfaces:**
- Produces:
  - table `fleet_board_layout(id, organization_id, truck_id, hidden boolean null, position integer null, created_at, updated_at)`, unique `(organization_id, truck_id)`, composite FK `(organization_id, truck_id) → trucks(organization_id, id)`;
  - table `fleet_list_entries(id, organization_id, kind text check in ('trailer_type','ownership'), entry text check (length 1..80), position integer not null, hidden boolean not null default false, created_at, updated_at)`, unique `(organization_id, kind, entry)`;
  - column `user_table_prefs.settings jsonb not null default '{}'`, with an update grant for `authenticated` like `columns`;
  - view `fleet_board` re-created as in 0042, with `board_hidden boolean`, `board_hidden_by_hand boolean` (`fl.hidden is not null`) and `board_position integer` appended last. `board_hidden` = `coalesce(fl.hidden, tr.status in ('inactive','for_sale'))`. The join is `left join fleet_board_layout fl on fl.organization_id = tr.organization_id and fl.truck_id = tr.id`;
  - function `move_fleet_board_unit(p_truck uuid, p_to text) returns void`. `p_to` is `'up'|'down'|'top'`; security invoker. It takes the caller's room from the truck row. It orders the room's visible board trucks by `(position nulls last, unit_number, id)`, moves the one truck, and upserts positions 10, 20, 30… for every truck of that order. It raises `P0002` when the truck is not found.
  - TS types `FleetBoardLayoutRow`, `FleetListEntryRow`; `FleetBoardRow` gains `board_hidden: boolean; board_hidden_by_hand: boolean; board_position: number | null`.

- [ ] **Step 1:** Write the migration. Both tables follow AGENTS.md: the standard columns, `set_updated_at()`, `prevent_org_change()`, RLS on.
  - Select policies through the existing helper used by `fleet_options` in 0032 (copy its policy shape).
  - Write policies: for `fleet_board_layout`, the trucks edit helper; for `fleet_list_entries`, the admin helper used by `fleet_options`.
  - Keep `security_invoker = true` for the view, and re-run the 0040 check block that refuses a view without it.
  - Grant execute on the function to `authenticated, service_role` only.
- [ ] **Step 2:** Add the types to `src/types/database.ts` by hand, in the style of the neighbours.
- [ ] **Step 3:** Add `statusBoardListsCase(ctx)` to `scripts/qa-rls.cases.mjs` and register it like `routeMilesCase`. Checks:
  - a member of room A cannot read or write room B's `fleet_board_layout` and `fleet_list_entries`;
  - a viewer without trucks edit cannot insert into `fleet_board_layout`;
  - `move_fleet_board_unit` on room B's truck raises.
- [ ] **Step 4:** In `docs/deployment.md` section 1, add a `0045` bullet after `0044`: migrations first, additive only. Pre-deploy check: `select to_regclass('public.fleet_board_layout') is not null and to_regclass('public.fleet_list_entries') is not null and to_regprocedure('public.move_fleet_board_unit(uuid, text)') is not null;`
- [ ] **Step 5:** Run `npm run typecheck && npx vitest run src/lib/qa`. Expected: PASS.

### Task 2: Page size for every grid

**Files:**
- Modify:
  - `src/lib/grid/query.ts`;
  - `src/lib/grid/prefs.ts`;
  - `src/lib/actions/table-prefs.ts`;
  - `src/lib/masterdata/run-list.ts`;
  - `src/components/grid/grid-pagination.tsx`;
  - `src/components/grid/data-grid.tsx`;
  - `src/components/masterdata/master-list-page.tsx`;
  - the pages `src/app/(app)/{loads,fleet,fleet/history,safety,settings/team,platform/rooms}/page.tsx`;
  - `src/lib/safety/queries.ts`, `src/lib/platform/room-queries.ts`.
- Test: `src/lib/grid/query.test.ts`, `src/lib/grid/prefs.test.ts`, `src/components/grid/grid-pagination.test.tsx` (create if missing), `src/lib/actions/table-prefs.test.ts`.

**Interfaces:**
- Produces, in `src/lib/grid/query.ts`:
  - `PAGE_SIZES = [50, 100, 150] as const`, `ALL_ROWS_CAP = 1000`;
  - `type PageSize = 50 | 100 | 150 | "all"`;
  - `parsePageSize(v: unknown): PageSize` (defaults to 50);
  - `rowsPerPage(size: PageSize): number` ("all" → 1000);
  - `pageRange(page: number, size: PageSize = 50)`;
  - `lastPage(total: number, size: PageSize = 50)`. For "all" this is always 1.
- Produces, in `src/lib/grid/prefs.ts`:
  - `type TableSettings = { pageSize: PageSize; showTrailers: boolean }`;
  - `parseTableSettings(v: unknown): TableSettings` (defaults `{ pageSize: 50, showTrailers: true }`);
  - `loadTableSettings(tableKey: string): Promise<TableSettings>`. It reads `settings` from the same row as `loadTablePrefs`.
- Produces, in `src/lib/actions/table-prefs.ts`: `saveTableSettings(tableKey: string, patch: Partial<TableSettings>): Promise<{ ok: boolean }>`.
  - `requireSession()` is the first line. No audit.
  - It merges into the existing `settings`. Without a row it inserts one with `columns '[]'`.
- `runList(org, plan, { page, size })`: `size` is optional, default 50.
- `GridPagination` gains a `pageSize: PageSize` prop and a size `<select aria-label="Rows per page">` (50, 100, 150, All). On change it calls `saveTableSettings(tableKey, { pageSize })` and goes to page 1 (`router.push` of `gridHref(..., { page: 1 })` after the save).
- When `pageSize === "all"` and `total > 1000`, the footer shows "Showing the first 1,000".
- `DataGrid` gains `pageSize?: PageSize` and passes it, with `tableKey`, to the pager.

- [ ] **Step 1:** Write the failing tests:
  - `parsePageSize("100") === 100`, `parsePageSize(100) === 100`, `parsePageSize("all") === "all"`, `parsePageSize(7) === 50`, `parsePageSize(null) === 50`;
  - `pageRange(2, 100)` is `{ from: 100, to: 199 }`, `pageRange(1, "all")` is `{ from: 0, to: 999 }`;
  - `lastPage(301, 150) === 3`, `lastPage(5000, "all") === 1`;
  - `parseTableSettings({ pageSize: 150, showTrailers: false })` keeps both; `parseTableSettings({ pageSize: 3 })` is `{ pageSize: 50, showTrailers: true }`;
  - the pager: with `pageSize: "all"`, `total: 1500`, `rowCount: 1000`, it renders "1–1000 of 1500" and "Showing the first 1,000"; the select has 4 options;
  - `saveTableSettings` refuses without a session (the requireSession mock throws) and merges `{ pageSize: 100 }` into `{ showTrailers: false }`.
- [ ] **Step 2:** Run `npx vitest run src/lib/grid src/components/grid src/lib/actions/table-prefs.test.ts`. Expected: FAIL on the missing exports.
- [ ] **Step 3:** Implement. Each DataGrid page loads `loadTableSettings(tableKey)` first, then runs its list with `size`. This makes the read sequential, but it is small.
  - `safety/queries.ts` and `room-queries.ts` take a `size` argument instead of `PAGE_SIZE`.
  - Leave the screens with their own sizes as they are: accounting, maintenance, expenses, documents queue. They do not use `GridPagination`; check with `grep -rn GridPagination src`, and if one does, wire it the same way.
- [ ] **Step 4:** Run `npx vitest run src/lib/grid src/components/grid src/lib/actions src/lib/masterdata && npm run typecheck`. Expected: PASS.

### Task 3: Stay on the tab after an edit, with a "moved" note

**Files:**
- Modify: `src/lib/masterdata/form.ts` (`savedRecordHref`), `src/components/masterdata/master-list-page.tsx`
- Create: `src/components/masterdata/moved-note.tsx`
- Test: `src/lib/masterdata/form.test.ts`, `src/components/masterdata/moved-note.test.tsx`

**Interfaces:**
- `savedRecordHref(returnTo, pathname, id, place?)` keeps its signature. New behaviour when `place && !place.created`:
  - the tab and page are never changed;
  - if the current tab's rule does not hold `place.row`, it does not set `id`. Instead it sets `moved=<id>` and `to=<key of the first non-archived tab that holds the row, or the default tab>`;
  - if the tab holds the row, `id=<id>` as today.
  - A new record keeps today's behaviour (m8).
- `movedTarget(spec: ListSpec, params: SearchParams): { id: string; to: string } | null`, in `form.ts`. It accepts only a uuid `moved` and a `to` that is a key of `spec.tabs`.
- `MovedNote({ label, toLabel, href, closeHref })`, a server component.
  - It renders `<p role="status">` with a link `label` and the text ` moved to ${toLabel}`, plus a "Dismiss" link to `closeHref`.
  - `href` opens the record on its tab: `gridHref(..., { tab: to, id, page: 1 })`, with `moved` and `to` removed.
- `MasterListPage` gains `recordLabel: (row: Row) => string`. It reads the moved record by id with `.eq("organization_id", org)` through `p.spec.source` and `p.spec.select`, and renders `MovedNote` above the grid. It renders nothing if the record is not found. Each of the 7 list pages passes `recordLabel`. Trucks pass `` `Truck ${unit_number}` ``; the others use the label their delete or archive dialog already uses.

- [ ] **Step 1:** Write the failing tests in `form.test.ts`:
  - On the trucks list on tab `active`, an edit with `row.status = "inactive"` returns a URL with `tab=active`, `moved=<id>`, `to=inactive` and no `id`.
  - The same edit with `row.status = "active"` keeps `tab=active&id=<id>`.
  - A new record with `status = "inactive"` still moves to `tab=inactive` (m8 unchanged).
  - `page=3` is kept on an edit.
  - `movedTarget` returns null for `to=bogus` and for a non-uuid `moved`.
  - `MovedNote` renders "Truck 038 moved to Inactive" with the link.
- [ ] **Step 2:** Run `npx vitest run src/lib/masterdata/form.test.ts src/components/masterdata/moved-note.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. Update the existing tests that pinned the old edit jump: they now expect the note. Each change of an old expectation gets a `Ruling:` line in the ledger.
- [ ] **Step 4:** Run `npx vitest run src/lib/masterdata src/components/masterdata src/lib/actions`. Expected: PASS.

### Task 4: Status menu in the row (drivers, trucks, trailers, customers)

**Files:**
- Create: `src/lib/actions/record-status.ts`, `src/components/masterdata/status-menu.tsx`
- Modify: `src/components/{drivers,trucks,trailers,customers}/*-columns.tsx`, and the four list pages (pass `canEdit` to the column builders through `ColumnsFor` context if it is not already there)
- Test: `src/lib/actions/record-status.test.ts`, `src/components/masterdata/status-menu.test.tsx`, `src/lib/qa/action-guards.test.ts` (the scanner must see the new file)

**Interfaces:**
- `type StatusEntity = "drivers" | "trucks" | "trailers" | "customers"`.
- `STATUS_ENTITIES: Record<StatusEntity, { module: ModuleKey; table: EntityTable; statuses: readonly StatusOption[]; spec: ListSpec; noun: [string, string] }>`, in `record-status.ts`. It uses the existing `*_TABLE`, `*_STATUSES` and `*_LIST`. The nouns are `["truck","trucks"]` and so on.
- `setRecordStatus(entity: StatusEntity, id: string, status: string, expectedUpdatedAt: string): Promise<{ ok: true; moved: { to: string } | null } | { ok: false; error: string }>`. Steps:
  1. The first line is `assertModule(STATUS_ENTITIES[entity].module, "edit")`, after checking that `entity` is a key (otherwise `ActionError("invalid_input")`).
  2. It validates `status` against the list and `id` as a uuid.
  3. It calls `updateRecord(ctx, table, id, expectedUpdatedAt, { status })`. On `!ok` it returns `{ ok: false, error: result.state.error }`.
  4. It calls `revalidatePath(spec path)`.
  5. `moved` is the tab key that now holds the row, through `tabHolds` (exported from `form.ts` if not already).
- `StatusMenu({ entity, id, updatedAt, value, options, tabRule })`, a client component.
  - A button with the current `StatusLabel`, which opens a menu of the statuses.
  - The choice calls `setRecordStatus`. On success: `router.refresh()`. If the row left the tab, it pushes the URL with `moved` and `to`, so Task 3's note shows.
  - On failure it shows a toast with `errorMessage(error)` from `src/lib/errors/messages.ts`. A stale save gives the form's stale message.
  - The columns render `StatusMenu` only when the editor has "edit"; otherwise `StatusLabel`.

- [ ] **Step 1:** Write the failing tests, with mocked `assertModule`, a fake supabase in the style of `save-load.test.ts`, and mocked `recordAuditEvent`:
  - `setRecordStatus("trucks", id, "inactive", u)` writes only `{ status: "inactive" }`, audits `update` with `changes.status`, and returns `moved: { to: "inactive" }`.
  - A wrong `updated_at` gives `{ ok: false, error: "stale_record" }` with no write.
  - Status `"bogus"` is refused with no read.
  - `assertModule` is called before any read (call order).
  - `entity` `"places"` throws `ActionError("invalid_input")`.
  - `StatusMenu` without edit is not rendered as a button.
- [ ] **Step 2:** Run `npx vitest run src/lib/actions/record-status.test.ts src/components/masterdata/status-menu.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire the four column files.
- [ ] **Step 4:** Run `npx vitest run src/lib/actions src/components src/lib/qa`. Expected: PASS.

### Task 5: Bulk status on Trucks and Trailers

**Files:**
- Modify: `src/lib/actions/record-status.ts`, `src/app/(app)/trucks/page.tsx`, `src/app/(app)/trailers/page.tsx`
- Create: `src/components/masterdata/bulk-status-bar.tsx`
- Test: `src/lib/actions/record-status.test.ts`, `src/components/masterdata/bulk-status-bar.test.tsx`

**Interfaces:**
- `setStatusMany(entity: "trucks" | "trailers", ids: string[], status: string): Promise<{ changed: number; skipped: { id: string; label: string; reason: string }[] }>`.
  - Guard first. Ids are de-duplicated and must be uuids; more than 500 throws `ActionError("invalid_input")`.
  - It reads the rows with `.eq("organization_id", org).in("id", ids)`, selecting `id, updated_at, status, archived_at` and the label column.
  - Missing ids are skipped with reason "not found". Archived ones are skipped with reason "archived". A unit already in that status is neither counted nor skipped.
  - Each remaining row goes through `updateRecord` with its own read `updated_at`. A failure goes to `skipped`, with `reason` = `errorMessage(code)`; for the active-load refusal, "on load <n>" through `activeLoadOf` when the code is `truck_on_active_load` or `trailer_on_active_load`.
  - One `revalidatePath` at the end.
- `bulkStatusText(noun: [string, string], statusLabel: string, r): string`, a pure function in the same file or a pure module. It gives "5 trucks set to Inactive", "1 truck set to Inactive", or "4 trucks set to Inactive. Not changed: Truck 038 (on load 1234)".
- `BulkStatusBar({ entity, options })`, a client component, rendered as `selection.bar`. It reads `useGridSelection()` and shows "Set status" with a menu. It shows the text above as a toast, clears the selection and calls `router.refresh()`.
- Trucks and Trailers pages pass `selection={{ label: (r) => \`Truck ${r.unit_number}\`, bar: <BulkStatusBar entity="trucks" options={TRUCK_STATUSES} /> }}`, and the same for trailers.

- [ ] **Step 1:** Write the failing tests:
  - Three ids, one of another room (absent from the read), one archived, one fine: `changed: 1`, two skipped with "not found" and "archived". No query lacks `organization_id` (assert on the recorded queries).
  - 501 ids are refused before any read.
  - `bulkStatusText` gives the three exact strings above.
  - The bar renders "Set status" and calls the action with the selected ids.
- [ ] **Step 2:** Run the two test files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/lib/actions src/components/masterdata`. Expected: PASS.

### Task 6: Fleet board list: hidden tab, board order, trailers tab

**Files:**
- Modify: `src/lib/fleet/board.ts`, `src/app/(app)/fleet/page.tsx`, `src/app/(app)/fleet/export/*` (if it builds the same plan), `src/components/fleet/unattached-trailers.tsx`
- Test: `src/lib/fleet/board.test.ts`

**Interfaces:**
- `FLEET_BOARD_LIST.tabs`:
  - all, with_driver, no_driver and owner_operators each gain `eq: { board_hidden: false }` merged with their own equality;
  - new `hidden: { label: "Hidden", archived: false, eq: { board_hidden: true } }`;
  - new `trailers: { label: "Trailers not on a truck", archived: false }`, handled by the page, not by `planList` on `fleet_board`.
- `BOARD_COLUMNS` gains `board_hidden, board_hidden_by_hand, board_position`.
- `sort` gains `order: "board_position"`; `defaultSort` becomes `{ key: "order", dir: "asc" }`. The plan must order nulls last, then `unit_number`, then `id`. If `planList` cannot express nulls-last, add an optional `nullsLast?: true` to the sort entry in `ListSpec`, applied in `planList`; ledger a ruling.
- `isBoardOrder(state: GridState): boolean`: true when the sort is null or `order`.
- The page:
  - when `state.tab === "trailers"`, it renders a full `DataGrid` of `FLEET_TRAILERS_LIST` with pages (size from Task 2), and the trucks grid is not rendered;
  - tab counts for `trailers` come from a `tabCounts(org, FLEET_TRAILERS_LIST).all`;
  - the board tabs' counts must not count hidden units (they do through the `eq`).

- [ ] **Step 1:** Write the failing tests in `board.test.ts`:
  - the tab keys are `["all","with_driver","no_driver","owner_operators","hidden","trailers"]`;
  - `with_driver.eq` equals `{ has_driver: true, board_hidden: false }`;
  - `planList(FLEET_BOARD_LIST, state with no sort)` orders by `board_position` nulls last, then `unit_number`, then `id`;
  - `isBoardOrder` is true without a sort and false with `{ key: "truck" }`.
- [ ] **Step 2:** Run `npx vitest run src/lib/fleet/board.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/lib/fleet src/lib/masterdata && npm run typecheck`. Expected: PASS.

### Task 7: Board edit mode: eye and order

**Files:**
- Create: `src/lib/actions/fleet-board.ts`, `src/components/fleet/board-edit-controls.tsx`
- Modify: `src/components/fleet/fleet-columns.tsx`, `src/app/(app)/fleet/page.tsx`
- Test: `src/lib/actions/fleet-board.test.ts`, `src/components/fleet/board-edit-controls.test.tsx`, `src/lib/qa/action-guards.test.ts`

**Interfaces:**
- `setBoardHidden(truckId: string, hidden: boolean | null): Promise<void>`.
  - Guard: `assertModule("trucks", "edit")`.
  - It reads the truck with `.eq("organization_id", org)`; a missing truck throws `ActionError("not_found")`.
  - It upserts into `fleet_board_layout` on `(organization_id, truck_id)`. `null` means "follow the status".
  - Audit: `entityType "truck"`, `action "board_visibility"`, `payload { hidden }`. Then `revalidatePath("/fleet")`.
- `moveBoardUnit(truckId: string, to: "up" | "down" | "top"): Promise<void>`.
  - Guard first, validate `to`, then `rpc("move_fleet_board_unit", { p_truck, p_to })`. `P0002` maps to `ActionError("not_found")`.
  - Audit `action "board_order"`, `payload { to }`. Then `revalidatePath("/fleet")`.
- The page reads `edit=1` from the URL. The "Edit board" / "Done" link is shown only with trucks edit.
- In edit mode `fleetColumns(rights, { edit: true, boardOrder: isBoardOrder(state) })` adds a first column `BoardEditControls`:
  - the eye button has `aria-label` "Hide from board" or "Show on board";
  - "Move up", "Move down" and "Move to top" buttons are shown only when `boardOrder`;
  - on a row whose hand choice is set, a small "Follow status" button calls `setBoardHidden(id, null)`.
- "Follow status" is shown when the row's `board_hidden_by_hand` (Task 1) is true.

- [ ] **Step 1:** Write the failing tests:
  - `setBoardHidden` calls the guard before any read; it upserts `{ organization_id, truck_id, hidden: true }` with `onConflict "organization_id,truck_id"`; it audits `board_visibility`; for a truck of another room it throws `not_found` with no write.
  - `moveBoardUnit(id, "sideways")` throws `invalid_input` without calling rpc.
  - The controls without `boardOrder` render no "Move up".
- [ ] **Step 2:** Run the test files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/lib/actions src/components/fleet src/lib/qa`. Expected: PASS.

### Task 8: Loose trailers toggle (per user)

**Files:**
- Modify: `src/app/(app)/fleet/page.tsx`
- Create: `src/components/fleet/trailers-toggle.tsx`
- Test: `src/components/fleet/trailers-toggle.test.tsx`

**Interfaces:**
- Consumes `loadTableSettings("fleet").showTrailers` and `saveTableSettings("fleet", { showTrailers })` from Task 2.
- `TrailersToggle({ shown })`, a client component: a button "Hide trailers" / "Show trailers" with `aria-pressed`. It saves, then calls `router.refresh()`.
- The page skips the trailers read when `!showTrailers` and renders only the toggle in the block's place.

- [ ] **Step 1:** Write the failing test: clicking "Hide trailers" calls `saveTableSettings("fleet", { showTrailers: false })` and the refresh.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/components/fleet`. Expected: PASS.

### Task 9: Fleet lists: hidden built-in names and the room's order

**Files:**
- Modify: `src/lib/fleet/options.ts`, `src/lib/fleet/queries.ts`, `src/lib/actions/fleet-options.ts`, `src/app/(app)/settings/fleet/page.tsx`, `src/app/(app)/settings/fleet/fleet-lists.tsx`, `src/components/trailers/trailer-form.tsx`, `src/components/trucks/truck-form.tsx`, and the places that call `roomFleetPickOptions` / `fleetPickOptions`
- Test: `src/lib/fleet/options.test.ts`, `src/lib/actions/fleet-options.test.ts`, `src/app/(app)/settings/fleet/fleet-lists.test.tsx` (create if missing)

**Interfaces:**
- `type FleetListLayout = { entry: string; position: number; hidden: boolean }[]`.
  - `entry` is a preset value or `optionChoice(id)`.
- `pickerEntries(presets, options, current, layout: FleetListLayout = [], currentValue: string | null = null)`.
  - It builds today's list, then sorts by layout position. Entries without a layout row keep their relative order after the ones that have a row.
  - It drops presets whose layout row has `hidden`, unless the preset equals `currentValue`; that one stays, labelled `` `${label} (hidden)` ``.
- `listFleetLayout(organizationId: string, kind: FleetOptionKind): Promise<FleetListLayout>`, in `queries.ts`: ordered by `position`, then `entry`, filtered by room. `roomFleetPickOptions` returns `trailerTypeLayout` and `ownershipLayout` as well.
- `saveFleetListLayout(kind: FleetOptionKind, rows: { entry: string; hidden: boolean }[]): Promise<{ ok: true } | { ok: false; error: string }>`.
  - Guard first: `assertModule("admin", "edit")`.
  - Every `entry` must be a preset of the kind or an option of the room; anything else is `invalid_input`. `hidden` on an option entry is refused.
  - It writes positions 10, 20… by upsert on `(organization_id, kind, entry)` and deletes the room's rows of the kind whose entry is not in `rows`.
  - One audit event: `entityType "fleet_option"`, `action "reorder"`, `payload { kind, order: entries, hidden: hidden entries }`.
- `FleetLists` UI:
  - Each row gets a drag handle: native `draggable`, `onDragStart`, `onDragOver`, `onDrop`, `aria-hidden`. It also gets "Move up" and "Move down" buttons with aria-labels.
  - Each built-in row gets a checkbox "Shown in forms".
  - One "Save order" button per list. It is disabled until something changes and uses `useFormAction` per AGENTS.md (or a listed exception, with a ruling).

- [ ] **Step 1:** Write the failing tests:
  - Layout `[{entry:"option:<A>",position:10,hidden:false},{entry:"dry_van",position:20,hidden:false}]` puts option A first, then Dry van, then the remaining presets in code order.
  - A hidden `reefer` is dropped; with `currentValue "reefer"` it stays as "Reefer (hidden)".
  - `saveFleetListLayout` refuses an unknown entry and `hidden` on an option, guard first, and writes positions `[10, 20, 30]`.
  - The Settings rows show the "Shown in forms" checkbox on presets only.
- [ ] **Step 2:** Run `npx vitest run src/lib/fleet src/lib/actions/fleet-options.test.ts "src/app/(app)/settings/fleet"`. Expected: FAIL.
- [ ] **Step 3:** Implement and pass the layout and the unit's current preset to both forms.
- [ ] **Step 4:** Run `npx vitest run src/lib/fleet src/lib/actions src/components/trailers src/components/trucks "src/app/(app)/settings"`. Expected: PASS.

### Task 10: Seed, e2e, requests doc, full check

**Files:**
- Modify: `scripts/seed.ts`, `e2e/masterdata.spec.ts` (or the spec file holding the trucks tests; find it with `grep -ln "trucks" e2e`), `e2e/fleet.spec.ts` (create if missing), `docs/requests/2026-11-30-colleague-13-points.md`
- Create: `scripts/seed-steps/board-layout.ts`

**Interfaces:**
- `seedBoardLayoutStep(ctx, foundation)`, demo room only, idempotent (upsert with `ignoreDuplicates`):
  - one active truck hidden by hand;
  - positions for the first 3 trucks by unit;
  - `fleet_list_entries` hiding the `conestoga` preset of `trailer_type`, if it exists in `EQUIPMENT_TYPES`; otherwise the last preset.

- [ ] **Step 1:** Write the seed step and call it after the fleet seed.
- [ ] **Step 2:** e2e tests, as the dispatcher or admin user the existing fleet tests use:
  - "status in the row keeps the tab": Trucks › Active, the row menu → Inactive, the URL still has the Active tab, and the note "moved to Inactive" is visible.
  - "bulk status for three trucks": select three rows, Set status → Out of service, the toast "3 trucks set to Out of service".
  - "hidden truck is under Hidden": /fleet, Edit board, Hide on a row, the Hidden tab lists it.
  - "a hidden trailer type is not in the trailer form": the seeded hidden preset is absent from the New trailer type picker.
- [ ] **Step 3:** Mark points 15, 17 and 18 "(Done)" in the requests doc, with the line "Built 2026-12-01 (migration 0045); not released yet." and the group 2 line in the order list.
- [ ] **Step 4:** Run `npm run lint && npm run typecheck && npm test > $TMPDIR/g2-suite.log 2>&1; tail -n 20 $TMPDIR/g2-suite.log`. Expected: all green. e2e and qa:rls are run by the owner with `npm run qa`.
