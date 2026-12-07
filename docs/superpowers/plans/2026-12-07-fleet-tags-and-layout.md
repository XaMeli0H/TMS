# Fleet tags and layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Fleet board gains these features:

- room-wide coloured tags on trucks, with a filter;
- drag to reorder trucks (shared order);
- drag and resize of columns in Edit board (per person);
- drag in place of arrows in the Columns menu;
- full height, with no trailers block under the board.

**Architecture:**

- **Migration 0053** adds:
  - `truck_tags` and `truck_tag_links`;
  - the board view's `tag_ids` and `tags` columns (appended);
  - a locked `place_fleet_board_unit`.
- **Filter.** The tag filter is the grid's existing enum filter, with a new `overlaps` flag on the list spec.
- **Drag.** Uses `@dnd-kit`.
  - Rows: a client sortable layer around the server-rendered table body.
  - Columns: a client layer in the grid header, active only when `layoutEdit` is on.

**Tech Stack:** Next 16 (read `node_modules/next/dist/docs/` before Next code), Supabase/Postgres, React 19, Vitest, Playwright, `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` (new).

**Spec:** `docs/superpowers/specs/2026-12-07-fleet-tags-and-layout-design.md`. Decisions 487, 488, 489. Its "Calls made after the builder check" section is binding.

## Global Constraints

- **No commits and no pushes** (AGENTS.md). The "Commit" steps are replaced by a ledger line.
- **Never run `prettier --write`.** The project is hand-formatted with long lines.
- **Migration.** A new file `supabase/migrations/20261207100000_0053_fleet_tags.sql`. Earlier migrations are never edited.
- **Tables.**
  - Each table has `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references organizations`, `created_at`, `updated_at` (with `set_updated_at()`), RLS through the helper functions, and `prevent_org_change()`.
  - There is no hard delete: `archived_at`.
- **Actions.**
  - The first line is `assertModule("trucks", "edit")`.
  - They throw only `ActionError(code)`.
  - On success they call `recordAuditEvent(...)`.
  - Every read has `.eq("organization_id", s.organization.id)`.
- **Page.** It stays `requireModule("trucks", "view")`. The editing UI shows only with `hasModuleAccess(session, "trucks", "edit")`.
- **UI text.** English, sentence case, no "!".
- **Colours.**
  - Use only these tokens. The tag palette keys map to token classes: `blue→bg-d-blue`, `teal→bg-d-teal`, `green→bg-d-ok`, `yellow→bg-d-warn`, `orange→bg-d-orange`, `red→bg-d-bad`, `pink→bg-d-pink`, `violet→bg-d-violet`, `gray→bg-d-idle`.
  - Check the exact Tailwind class names against `src/app/globals.css` (`--color-d-*`).
- **Tag name.** Trimmed, 1..24 characters. Unique case-insensitively among a room's live tags.
- **Forms** use `useFormAction`.
- **New runtime dependency** `@dnd-kit/*`: record it in the task report with the reason (sortable rows and columns with a keyboard mode).
- **Tests.**
  - `npx vitest run <files>`, quiet output: `| tail -n 40`.
  - DB checks only via `check_start` ("rls" after an "e2e" reset).
  - The sandbox's known failures (`scripts/lib/local-stack.test.ts`, 5 tests) are not ours.

## Review Focus

1. **Two people drag at the same moment.** Both moves land in turn. The final order is a permutation of every visible truck: none lost, none doubled. Covered in Task 1's RLS case.
2. **Dropping a truck while its target was hidden or archived meanwhile.** The result is `invalid_input` or `not_found`, never a corrupted order. Covered in Task 1 and Task 3.
3. **A filtered or searched board, and the Hidden tab.** These show no drag handle, and no column layout edits leak into a filtered view's order. Covered in Task 2 (`showsOrderControls` with a tag filter).
4. **An archived tag.** It disappears from chips, from the filter options and from the picker. A stale `f.tag=<archived id>` URL is ignored, not an error. Covered in Task 2 and Task 6.
5. **A column width dragged far out of range.** It is clamped to the prefs limits (`MIN_WIDTH` and `MAX_WIDTH` in `src/lib/grid/prefs.ts`), so the saved prefs never fail validation and blank the layout. Covered in Task 5.

---

### Task 1: Migration 0053, the database layer

**Files:**
- Create: `supabase/migrations/20261207100000_0053_fleet_tags.sql`
- Modify: `src/types/database.ts`: `TruckTag` and `TruckTagLink` rows; `FleetBoardRow` gains `tag_ids: string[]` and `tags: { id: string; name: string; color: TagColor }[]`
- Test: `scripts/qa-rls.cases.mjs`, a new `truck_tags` group (follow the file's existing groups for room A and room B, owner, viewer, member without trucks, anon, and platform admin)

**Interfaces:**
- **Produces, tables.**
  - `truck_tags(id, organization_id, name text, color text, archived_at, created_at, updated_at)`.
    - A check constraint: `name = btrim(name)` and length 1..24.
    - A check constraint: color in ('blue','teal','green','yellow','orange','red','pink','violet','gray').
    - A partial unique index on `(organization_id, lower(name)) where archived_at is null`.
    - `unique (organization_id, id)`.
  - `truck_tag_links(id, organization_id, truck_id, tag_id, created_at, updated_at)`.
    - `unique (organization_id, truck_id, tag_id)`.
    - Composite foreign keys `(organization_id, truck_id) → trucks(organization_id, id)` and `(organization_id, tag_id) → truck_tags(organization_id, id)`.
- **Produces, RLS.**
  - select: `organization_id in (select public.module_org_ids('trucks'))`.
  - insert and update on `truck_tags`: `edit_org_ids('trucks')`.
  - Links: insert and delete for `edit_org_ids('trucks')`. Delete is allowed on the link table only, because a link is not business data. If the reviewer objects, use an `archived_at` on links instead and say so in the ledger.
  - Grant only the columns a client writes.
- **Produces, view.** `fleet_board`, by `create or replace view`, with two columns appended at the end and nothing else changed:
  - `tag_ids uuid[]`: the truck's live tags, ordered by lower(name), `'{}'` when none;
  - `tags jsonb`: `[{id,name,color}]` in the same order.
  - Copy the 0045 definition verbatim, then append.
- **Produces, function.** `place_fleet_board_unit(p_truck uuid, p_target uuid, p_after boolean) returns void`.
  - Security invoker, like `move_fleet_board_unit` in 0045.
  - It first takes `pg_advisory_xact_lock(hashtextextended('fleet_board:' || v_org::text, 0))`.
  - It builds the same visible order as 0045, removes `p_truck`, and inserts it before or after `p_target`.
  - It renumbers 10, 20, 30… with the same upsert.
  - Errors:
    - `p_truck` or `p_target` hidden or not in the order → `22023`;
    - not found → `P0002`;
    - `p_truck = p_target` → no-op.
  - `move_fleet_board_unit` is re-created with the same lock line added and its body otherwise unchanged.

- [ ] **Step 1: Write the RLS cases** in `scripts/qa-rls.cases.mjs`:
  - owner A creates a tag;
  - a duplicate name with different case → 23505;
  - archiving it, then creating the same name again → ok;
  - a bad colour or a 25-character name → 23514;
  - viewer A reads tags and cannot write them (42501);
  - owner B reads 0 rows and cannot link A's truck to B's tag (23503);
  - `fleet_board.tags` shows the live tag, and not an archived one;
  - `place_fleet_board_unit` moves truck 5 after truck 1, and the order is checked;
  - placing onto a hidden truck → 22023;
  - the race: 10 rounds of two clients placing different trucks at once, and the final `board_position` order is a permutation of every visible truck.
- [ ] **Step 2: Write the migration**, ending with a self-test block in the style of 0040 and 0045.
- [ ] **Step 3: Run check "e2e"** (it resets the DB, which applies 0053), **then check "rls".** Expected: rls `N passed, 0 failed`, including the new truck_tags cases. If e2e fails only on the AUTH_DOWN sign-in glitch, note it and copy any `[auth]` lines for session tms-2a270c-t1.
- [ ] **Step 4: Update `src/types/database.ts`** and run `npx tsc --noEmit -p .`. Expected: no output.
- [ ] **Step 5: Ledger line.**

### Task 2: Pure logic: palette, overlaps filter, board list

**Files:**
- Create: `src/lib/fleet/tags.ts` and `src/lib/fleet/tags.test.ts`
- Modify:
  - `src/lib/masterdata/list.ts`: ListSpec filter `overlaps?: true`, `ListPlan.overlaps: [string, string[]][]`, planList;
  - `src/lib/masterdata/run-list.ts`: apply `.overlaps(column, values)`;
  - `src/lib/fleet/board.ts`: append `tag_ids, tags` to `BOARD_COLUMNS`, and add `filters: { tag: { column: "tag_ids", overlaps: true } }`;
  - `src/app/(app)/fleet/export/route.ts`: a Tags column.
- Test: `src/lib/masterdata/list.test.ts`, `src/lib/fleet/board.test.ts`, and the export route test if one exists (`ls src/app/(app)/fleet/export`).

**Interfaces:**
- **Produces, from `src/lib/fleet/tags.ts`.**
  - `export const TAG_COLORS = ["blue","teal","green","yellow","orange","red","pink","violet","gray"] as const`.
  - `export type TagColor = (typeof TAG_COLORS)[number]`.
  - `export const TAG_DOT_CLASS: Record<TagColor, string>`: the token classes from Global Constraints.
  - `export function parseTagName(raw: unknown): string | null`: trims; returns null when empty, over 24 characters, or not a string.
  - `export function isTagColor(v: unknown): v is TagColor`.
  - `export function tagFilterDef(tags: { id: string; name: string }[]): FilterDef`: `{ key: "tag", label: "Tag", type: "enum", options: tags.map(t => ({ value: t.id, label: t.name })) }`.
  - `export function tagsText(tags: { name: string }[]): string`: names joined with ", ", for the CSV.
- **Produces, planList.** A filter with `overlaps` pushes `[column, values]` to `plan.overlaps` instead of `in`.

- [ ] **Step 1: Write the failing tests.**
  - `parseTagName("  Team ")` → `"Team"`; `""`, `"x".repeat(25)` and `5` → `null`.
  - `isTagColor("red")` → true; `"#f00"` → false.
  - planList with `f.tag` values `[id1, id2]` → `plan.overlaps` equals `[["tag_ids", [id1, id2]]]` and `plan.in` has no `tag_ids`.
  - `showsOrderControls` with `filters.enums.tag = [id]` → false.
  - `gridSchemaFor(FLEET_BOARD_LIST, [tagFilterDef([{id, name}])])` accepts `f.tag=<id>` and drops an unknown id (a stale archived tag).
- [ ] **Step 2: Run them.** `npx vitest run src/lib/fleet src/lib/masterdata | tail -n 40`. Expected: FAIL (missing exports).
- [ ] **Step 3: Implement** as specified in the Interfaces. In run-list, apply overlaps the same way as `in`, for both the list query and the count query.
- [ ] **Step 4: Run the tests again.** Expected: PASS. Also run `npx tsc --noEmit -p .`: clean.
- [ ] **Step 5: Ledger line.**

### Task 3: Server actions

**Files:**
- Create:
  - `src/lib/actions/fleet-tags.ts` and `src/lib/actions/fleet-tags.test.ts`. Mock the Supabase client the way `src/lib/actions/fleet-board.test.ts` does.
- Modify:
  - `src/lib/actions/fleet-board.ts`: replace `moveBoardUnit` with `placeBoardUnit`;
  - `src/lib/actions/fleet-board.test.ts`;
  - `src/lib/errors/messages.ts`: `tag_name_taken`, with the message "A tag with this name already exists".

**Interfaces:**
- **Produces, every function.**
  - First line: `const s = await assertModule("trucks", "edit")`.
  - Then `assertRoom(s, roomId)`.
  - Errors: `invalid_input`, `not_found`, `tag_name_taken` (from 23505), `save_failed`.
  - Audit with entity type `truck_tag` for tag changes and `truck` for links and placement.
  - `revalidatePath("/fleet")`.
- **Produces, the functions.**
  - `createTruckTag(roomId: string, name: string, color: string): Promise<{ id: string }>`.
  - `updateTruckTag(roomId: string, tagId: string, name: string, color: string): Promise<void>`. Checks that one row was touched; otherwise `not_found`.
  - `archiveTruckTag(roomId: string, tagId: string): Promise<void>`.
  - `setTruckTags(roomId: string, truckId: string, tagIds: string[]): Promise<void>`.
    - It reads the truck and the live tags in the room. An unknown or archived id → `invalid_input`.
    - It inserts the missing links and deletes the extra ones.
    - At most 20 tags.
  - `placeBoardUnit(roomId: string, truckId: string, targetId: string, after: boolean): Promise<void>`.
    - It calls rpc `place_fleet_board_unit`. `P0002` → `not_found`, `22023` → `invalid_input`.
    - Audit action `board_order`, payload `{ target: targetId, after }`.
- **`moveBoardUnit` is removed.** Grep its uses: `board-edit-controls.tsx` is rewritten in Task 4.

- [ ] **Step 1: Write the failing tests.**
  - The guard runs before anything else: a forbidden user gets `forbidden` and no client call.
  - Bad name or colour → `invalid_input`.
  - 23505 → `tag_name_taken`.
  - `setTruckTags` with another room's tag id → `invalid_input`.
  - `placeBoardUnit` maps the rpc errors and audits once.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and tsc.** Expected: PASS, clean.
- [ ] **Step 5: Ledger line.**

### Task 4: Row drag in Edit board

**Files:**
- Modify:
  - `package.json` and lock: `npm install @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities` (registry.npmjs.org is allowed);
  - `src/components/fleet/board-edit-controls.tsx`: the eye stays; the arrows go; a drag handle comes in;
  - `src/components/grid/data-grid.tsx`: an optional prop `sortableRows?: { ids: string[]; onPlaceLabel: string }`, which wraps `<tbody>` in a client `SortableRows` layer;
  - `src/app/(app)/fleet/page.tsx`: in edit mode on the board order, read `"all"` rows instead of a page.
- Create: `src/components/grid/sortable-rows.tsx`, with its test.
- Test: `src/components/fleet/board-edit-controls.test.tsx`, `src/components/grid/sortable-rows.test.tsx`.

**Interfaces:**
- **Produces, `SortableRows`.** `SortableRows({ ids, roomId, children }: { ids: string[]; roomId: string; children: ReactNode })`. It is a client component:
  - a DndContext with `PointerSensor` (activation distance 4px) and `KeyboardSensor` (`sortableKeyboardCoordinates`);
  - a `SortableContext` with `verticalListSortingStrategy`.
- **Produces, `RowDragHandle`.** `RowDragHandle({ id, label }: { id: string; label: string })`.
  - It is a client component and uses `useSortable({ id })`.
  - It attaches the node ref and the transform to `closest("tr")` through a callback ref and an effect.
  - Its button's aria-label is `Drag ${label}` (for example "Drag 2611").
- **Drop.** On drop, `SortableRows` calls `placeBoardUnit(roomId, activeId, overId, newIndex > oldIndex)`.
  - It reorders optimistically.
  - On an error it reverts and shows the error text with `role="alert"`.
  - It calls `router.refresh()` after success.
- **Where the handle shows.** Only when `editing && showsOrderControls(state)`. With a filter, a search, another tab or a column sort, the handle is not rendered.

- [ ] **Step 1: Write the failing tests.**
  - `BoardEditControls` in board order renders "Drag 2611" and no "Move up".
  - With `boardOrder=false` it renders no handle.
  - `SortableRows`, driven by the keyboard (focus the handle, Space, ArrowDown, Space), calls `placeBoardUnit` with `(room, idA, idB, true)`. Mock the action.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Install the packages and implement.**
- [ ] **Step 4: Run** `npx vitest run src/components/fleet src/components/grid | tail -n 40` and tsc. Expected: PASS.
- [ ] **Step 5: Ledger line.** Include the dependency note.

### Task 5: Columns: drag in the menu, header drag and resize in Edit board

**Files:**
- Modify:
  - `src/components/grid/grid-columns-menu.tsx`: sortable list items with a handle; arrows removed; the hide checkbox and "Reset to default" stay;
  - `src/components/grid/data-grid.tsx`: an optional prop `layoutEdit?: boolean`, passed to `GridHeader`;
  - `src/components/grid/grid-header.tsx` (or wherever `GridHeader` lives): when `layoutEdit`, a client layer makes the header cells sortable horizontally and gives each a right-edge resize handle;
  - `src/app/(app)/fleet/page.tsx`: `layoutEdit={editing}`.
- Create: `src/lib/grid/layout.ts` and `src/lib/grid/layout.test.ts`.

**Interfaces:**
- **Produces, from `src/lib/grid/layout.ts`.**
  - `export function moveKey(order: string[], from: string, to: string): string[]`: pinned columns are left in place by the caller.
  - `export function clampWidth(px: number): number`: rounds, then clamps to `[MIN_WIDTH, MAX_WIDTH]` from `src/lib/grid/prefs.ts`. Export them if they are not exported yet.
- **Saving.** Use the existing save that `GridColumnsMenu` already calls. Check `src/lib/actions/table-prefs.ts` for the name. Save `{ order, hidden, widths }` with the resized key updated.
- **Resize.**
  - Pointer down on the handle → follow pointermove → on pointerup save once.
  - The handle has `role="separator"`, `aria-orientation="vertical"` and `aria-label={`Resize ${header}`}`.
  - ArrowLeft and ArrowRight change the width by 16px, then save.
- **Clicks.** Header sort links still work when no drag happened (activation distance 4px).

- [ ] **Step 1: Write the failing tests.**
  - `moveKey(["a","b","c"], "c", "a")` → `["c","a","b"]`.
  - `clampWidth(5)` → MIN_WIDTH; `clampWidth(99999)` → MAX_WIDTH; `clampWidth(120.6)` → 121.
  - The Columns menu renders "Drag Status" handles and no "Move Status up".
  - A header in `layoutEdit` renders "Resize Status", and ArrowRight on it saves widths with Status at the old width + 16.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the grid suites and tsc. Expected: PASS.
- [ ] **Step 5: Ledger line.**

### Task 6: Tags on screen: chips, picker, manage, filter

**Files:**
- Modify:
  - `src/components/fleet/fleet-columns.tsx`: a `tags` column ("Tags", hideable, after Truck), whose cell shows `TagChips`. In edit mode the cell also shows a `TagPicker` button;
  - `src/app/(app)/fleet/page.tsx`:
    - read the room's live tags: `.eq("organization_id", organizationId).is("archived_at", null)`, ordered by name;
    - pass `filters={[tagFilterDef(tags)]}`, `gridSchemaFor(FLEET_BOARD_LIST, [tagFilterDef(tags)])`;
    - in edit mode, a "Manage tags" button next to "Done".
- Create:
  - `src/components/fleet/tag-chips.tsx`: server-safe, a dot with the `TAG_DOT_CLASS` colour and the name, small, `text-text2`;
  - `src/components/fleet/tag-picker.tsx`: client; a popover with a checkbox per tag, and "New tag" (name field, 9 colour swatches as radio buttons labelled by colour name); it calls `setTruckTags` and `createTruckTag` through `useFormAction`;
  - `src/components/fleet/manage-tags-dialog.tsx`: client; rename, recolour and Archive per tag (`updateTruckTag`, `archiveTruckTag`), with the empty state "No tags yet".
  - Tests next to each.

**Interfaces:**
- **Consumes:** `TAG_COLORS`, `TAG_DOT_CLASS`, `tagFilterDef` (Task 2); `createTruckTag`, `updateTruckTag`, `archiveTruckTag`, `setTruckTags` (Task 3); `FleetBoardRow.tags` (Task 1).

- [ ] **Step 1: Write the failing tests.**
  - `TagChips` with two tags renders both names in order.
  - The picker shows checked tags for the truck. Unchecking one and confirming calls `setTruckTags(room, truck, [remaining])`.
  - "New tag" with an empty name shows a field error and makes no call.
  - `tag_name_taken` shows "A tag with this name already exists" in the form.
  - The manage dialog's Archive calls `archiveTruckTag`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the fleet component suites and tsc. Expected: PASS.
- [ ] **Step 5: Ledger line.**

### Task 7: Remove the trailers block; full height

**Files:**
- Modify:
  - `src/app/(app)/fleet/page.tsx`:
    - drop the `unattached` block query and the `showTrailers` use;
    - the board container `h-[70vh] min-h-[360px] flex-none` → `min-h-0 flex-1`, and the outer wrapper loses `overflow-y-auto` if the grid scrolls itself;
    - the trailers tab keeps its own `runList`.
  - The table-settings code that defines `showTrailers`: grep `showTrailers`, remove its reading and writing, and leave stored JSON alone.
- Delete: `src/components/fleet/unattached-trailers.tsx`, `unattached-trailers.test.tsx`, `trailers-toggle.tsx` and `trailers-toggle.test.tsx`, after confirming with grep that the trailers tab does not use them. `TRAILERS_BLOCK_CAP` goes if unused.

- [ ] **Step 1: Write the failing test.** A page test, or update the existing Fleet page test if there is one, saying there is no "Trailers not on a truck" block heading and no "Hide trailers" or "Show trailers" button on the board tab.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it, and run** `npx vitest run src/components/fleet src/lib/fleet src/app | tail -n 40`, lint (`npx eslint src/app/(app)/fleet src/components/fleet src/components/grid src/lib/fleet`) and tsc. Expected: PASS and clean.
- [ ] **Step 5: Ledger line.**

### Task 8: Seed and e2e

**Files:**
- Modify:
  - the seed module that creates the demo trucks (grep `unit_number` under `scripts/seed-data/`): add three fictional tags (`Team` blue, `Reefer` teal, `Needs PM` yellow) and link them to 4–5 demo trucks;
  - `e2e/fleet.spec.ts`: remove or replace the trailers-block assertions;
  - plus new tests:
    1. **Tags.** In Edit board, create the tag "QA tag" (violet) on a truck. It shows as a chip. `?f.tag=` with it shows only that truck. Archive it in "Manage tags", and the chip is gone.
    2. **Row drag.** Drag a truck by its handle down two places with the keyboard (focus, Space, ArrowDown ×2, Space). After reload the order holds.
    3. **Columns.** In Edit board, widen Status with the keyboard on "Resize Status". After reload the width holds (the `<col>` style width is larger).
    4. **Full height.** On the board tab, no "Hide trailers" button, and the grid's bottom is within 40px of the viewport bottom at 1280×800.

- [ ] **Step 1: Write the e2e tests and the seed.**
- [ ] **Step 2: Run check "e2e".** Expected: all pass. Only a known AUTH_DOWN sign-in glitch is tolerated: rerun once, and send the `[auth]` server lines to session tms-2a270c-t1.
- [ ] **Step 3: Run check "rls".** Expected: 0 failed.
- [ ] **Step 4: Ledger line.** Then the final whole-branch review (Opus), the fix pass, and a report to the owner in Russian.
