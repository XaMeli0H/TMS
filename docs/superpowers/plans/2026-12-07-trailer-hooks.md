# Trailer hooks on trucks Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Executed by Sonnet helpers from narrow briefs and verified by the coordinator. The migration task gets an extra strong-model review before it is applied.

**Goal:**

- A trailer is hooked to a truck, not given to a driver, with history.
- Quick hook, change and unhook from the truck card, the trailer card and the Fleet row.
- Assign driver from the truck and trailer cards.

**Architecture:**

- **Migration 0054** adds:
  - `truck_trailer_hooks` and the locked `hook_trailer` / `unhook_trailer`;
  - a move of the open driver trailer assignments into hooks;
  - a refusal of new trailer assignments in `assign_equipment`;
  - every SQL reader rewritten to take the trailer from the truck's open hook.
- **TypeScript readers** follow.
- **The old trailer rows of `equipment_assignments` stay as history.** Nothing is deleted.

**Tech stack:** Next 16, Supabase/Postgres, React 19, Vitest and Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-trailer-hooks-design.md` (decisions 495–498).

**Order:** after the Fleet plan, Tasks 4–8, and after the card sections plan (`2026-12-07-card-sections.md`). The new card blocks get keys there.

## Global Constraints

- **AGENTS.md applies in full.** Most relevant here:
  - no commits;
  - never edit an applied migration; the new file is `supabase/migrations/20261208100000_0054_trailer_hooks.sql`;
  - the table standard (id, org, timestamps, `set_updated_at`, RLS through helpers, `prevent_org_change`, `archived_at` and no hard delete);
  - an action starts with its guard, throws `ActionError` only, and audits on success;
  - every read has `.eq("organization_id", …)`;
  - forms use `useFormAction`;
  - English UI text, sentence case;
  - colours through tokens only.
- **Views are replaced with `create or replace view`.** Their columns keep their names, types and order. New columns are appended only.
- **Functions are copied from their latest definition**, with a `-- 0054:` comment on each changed line. The latest definitions are:

  | Object | Latest definition |
  | --- | --- |
  | `fleet_board` | 0053:103 |
  | `fleet_unattached_trailers` | 0042:378 |
  | `planner_driver_list` | 0042:1909 |
  | `load_form_options` | 0042:1199 |
  | `driver_list` | 0005:610 |
  | `assign_equipment` | 0042:155 |
  | `close_assignments_on_asset_archive` | 0005:548 |

- **Error codes**, added to `src/lib/errors/messages.ts`:
  - `trailer_taken` → "This trailer is on another truck"
  - `driver_has_no_truck` → "This driver has no truck"
  - `trailer_hooks_to_truck` → "Trailers hook to trucks now"
- **Audit actions:** `trailer_hooked` and `trailer_unhooked`, following `equipment_assigned` and `equipment_released`.
- **Never run `prettier --write`.**
- DB checks only through `check_start`.

## Calls made (coordinator)

1. **Change is one step.** Hooking a trailer to a truck that already has one ends the truck's old hook in the same transaction, and the old trailer becomes free. Taking a trailer that is hooked to *another* truck needs `p_take_over = true`; otherwise the error is `trailer_taken`.
2. **Assign driver from the trailer card.** You pick a driver. The trailer is hooked to that driver's open primary truck, through `hook_trailer`. A driver with no truck gets `driver_has_no_truck`. The right needed is `trucks:edit`, because the action hooks.
3. **Assign driver and co-driver from the truck card.** These reuse the existing `assignEquipment` action (asset_type `truck`, the seat, take-over) and its rules and rights (`drivers:edit`). The only new part is a dialog that picks the driver instead of the unit.
4. **`assign_equipment` with `p_asset_type = 'trailer'`** raises `trailer_hooks_to_truck` (errcode 22023). Old callers fail loudly instead of writing a model that is no longer read.
5. **Archiving a truck or a trailer** ends its open hook, through the archive triggers, the same way assignments end today.
6. **A driver who leaves** keeps nothing to close for trailers, because the trailer stays on the truck.

## Review Focus

1. **The data move on production.**
   - Each open trailer assignment whose driver has an open primary truck becomes exactly one hook.
   - Two drivers on one truck (primary and co) never produce two hooks. Only the primary seat counts.
   - A truck that would get two trailers keeps the newest `started_at` hook. The other trailer is freed and counted in the `raise notice`.
2. **Two people hook the same trailer at once.** One wins. The other gets `trailer_taken`, or takes it over only with the checkbox. The unique indexes never surface as a raw 23505.
3. **Readers stay in step.**
   - The fleet board, the planner driver list, the load form and the unit card show the same trailer for a truck.
   - The driver card shows its truck's trailer read-only.
4. **Archiving the truck or the trailer** frees the other side. No open hook points at an archived unit.
5. **A user with trucks view only** sees the hooks and none of the Hook, Change or Unhook buttons.

---

### Task 1: Migration 0054

**Files:**
- Create: `supabase/migrations/20261208100000_0054_trailer_hooks.sql`.
- Modify: `src/types/database.ts` (`TruckTrailerHook` row; `LoadFormOptions` trucks gain `trailer_id`).
- Modify: `scripts/qa-rls.cases.mjs` (new cases, below).

**Contents, in this order:**

1. **The table `truck_trailer_hooks`.**
   - Columns: `truck_id` and `trailer_id` (not null, FK); `started_at timestamptz not null default now()`; `ended_at timestamptz`; `created_by uuid`; `note text` (≤ 500 characters); the standard columns.
   - Check: `ended_at is null or ended_at >= started_at`.
   - Partial unique indexes:
     - `truck_trailer_hooks_truck_open_key (truck_id) where ended_at is null`;
     - `truck_trailer_hooks_trailer_open_key (trailer_id) where ended_at is null`;
     - plain indexes on `truck_id` and `trailer_id`.
   - RLS:
     - select is `trucks` view or `trailers` view in the org (the helpers used by 0005 for `equipment_assignments`);
     - insert and update only through the functions (no direct insert, update or delete grants for `authenticated`), like 0042 did for the assignment columns.
2. **`hook_trailer(p_organization_id uuid, p_truck_id uuid, p_trailer_id uuid, p_take_over boolean default false, p_note text default null) returns uuid`.**
   - It is `security definer` with `set search_path = ''`.
   - The right check is the trucks edit helper plus the trailers view helper in that org; otherwise 42501.
   - Locks: advisory xact locks on the truck and the trailer keys in ascending order, the same key scheme as `assign_equipment`. Then it re-reads both units.
   - Errors:
     - `not_found` (P0002) if a unit is missing or in another org;
     - `asset_archived` if a unit is archived;
     - `trailer_taken` (P0001 with that message) if the trailer is open on another truck and the call has no take-over.
   - Then:
     1. it ends the trailer's open hook on another truck (take-over);
     2. it ends the truck's open hook (change);
     3. it inserts the new one and returns its id.
   - Hooking the same pair again returns the existing open id and changes nothing.
3. **`unhook_trailer(p_organization_id uuid, p_hook_id uuid) returns void`.**
   - Same right check and locks.
   - `not_found` if the hook is missing or already ended.
4. **Archive triggers.** Copy `close_assignments_on_asset_archive` so it also ends open hooks of the archived truck or trailer.
5. **The data move**, in one `do $$` block:
   - For each open `equipment_assignments` row with asset_type `trailer`: find the driver's open `truck` row with seat `primary`.
   - If one is found, insert a hook with the same `started_at`, unless the truck or the trailer already has one. If two trailers compete for one truck, the newer `started_at` wins.
   - Changed in review (2026-12-08): either seat counts; the hook starts at `greatest(assignment start, seat start)`, and of two trailers for one truck the later hook start wins (then the later assignment start). The migration's move check pins both.
   - Set `ended_at = now()` on every such trailer row.
   - `raise notice 'trailer hooks: % moved, % freed'`.
6. **`assign_equipment` copy.** Add the refusal from call 4 as its first check after the right check.
7. **Readers.**
   - `fleet_board`: the trailer columns come from the truck's open hook.
   - `fleet_unattached_trailers`: live trailers with no open hook; `driver_id` and `driver_name` become `null::uuid` and `null::text`.
   - `planner_driver_list` and `driver_list`: the trailer of the driver's open primary truck.
   - `load_form_options`:
     - in `drivers`, `trailer_id` is the hook of the driver's truck;
     - in `trucks`, append `'trailer_id'` (the truck's open hook trailer).
8. **A self-check `do $$` block** that rolls back (pattern 0005:742):
   - hook;
   - change;
   - take-over refused, then allowed;
   - unhook;
   - archiving the trailer ends the hook.

**RLS cases** (`qa-rls.cases.mjs`):
- a user with trucks view only can read hooks and cannot call `hook_trailer` (42501);
- a member of another room cannot see or hook;
- direct insert is denied;
- `assign_equipment` for a trailer gives `trailer_hooks_to_truck`;
- after the seed, every open hook's truck and trailer are live and in the same org.

- [ ] Step 1: Write the RLS cases (they fail without the migration).
- [ ] Step 2: Write the migration and the types.
- [ ] Step 3: A strong-model review of the SQL alone (data move, locks, view column order), before it is applied.
- [ ] Step 4: `check_start` "e2e" (it resets and applies the migration), then "rls". Expected: both pass. Read the `raise notice` count in the e2e log.
- [ ] Step 5: Ledger line.

### Task 2: Actions and queries

**Files:**
- Create:
  - `src/lib/actions/trailer-hooks.ts` and its test;
  - `src/lib/fleet/hooks.ts` and its test.
- Modify:
  - `src/lib/errors/messages.ts`;
  - `src/lib/actions/equipment.ts`: refuse asset_type `trailer` before the RPC, with `trailer_hooks_to_truck`.

**Produces:**
- `hookTrailer(prev, formData)`. It is a form action for `useFormAction`:
  - fields: `truck_id`, `trailer_id`, `take_over` ("on"), and an optional `note`;
  - guard `assertModule("trucks","edit")`;
  - it calls the `hook_trailer` RPC;
  - error mapping: 42501 → forbidden, P0002 → not_found, the message `trailer_taken` → trailer_taken, `asset_archived` → asset_archived, anything else → save_failed;
  - audit `trailer_hooked` with `{ truck_id, trailer_id, took_over }`;
  - `revalidatePath` for `/fleet`, `/trucks` and `/trailers`.
- `unhookTrailer(prev, formData)`: field `hook_id`; audit `trailer_unhooked`.
- `hookTrailerToDriver(prev, formData)`: fields `trailer_id`, `driver_id`, `take_over`.
  - It reads the driver's open primary truck (org filter).
  - With no truck, it throws `driver_has_no_truck`.
  - Otherwise it does the same as `hookTrailer`.
- From `src/lib/fleet/hooks.ts`:
  - `openHookForTruck(supabase, orgId, truckId)`;
  - `openHookForTrailer(supabase, orgId, trailerId)`;
  - `listHooks(supabase, orgId, by: { truckId } | { trailerId }, limit = 50)`, ordered by `started_at desc`.
  - Each returns `{ id, truck_id, truck_unit, trailer_id, trailer_unit, started_at, ended_at, note }`.

**Tests:**
- each error mapping;
- audit on success only;
- the guard runs before reading the form;
- `hookTrailerToDriver` with no truck gives `driver_has_no_truck` and no RPC call;
- `assignEquipment` for a trailer is refused.

### Task 3: TypeScript readers and the driver card

**Files:**
- `src/lib/dispatch/unit-card-queries.ts` (around line 86): the trailer comes from the truck's open hook.
- `src/lib/telematics/world.ts` (around lines 143–146): the same.
- `src/lib/documents/imports.ts` (around lines 168–190): an open hook also counts as "in use".
- `src/components/equipment/equipment-section.tsx` and the driver card:
  - the Trailer row shows the trailer of the driver's truck, read-only, with a link to the truck;
  - there is no Assign trailer button;
  - a `?assign=trailer` link renders nothing.
- `src/components/equipment/assign-dialog.tsx`: the `trailer` mode is removed.
- Tests next to each. Update the existing tests that build trailer assignments.

### Task 4: UI on the cards, the Fleet row and the load form

**Files:**
- Create:
  - `src/components/fleet/hook-trailer-dialog.tsx`:
    - picks a trailer for a truck: free trailers first, then hooked ones with their truck shown;
    - the checkbox "Take it from truck N" appears when the pick is hooked elsewhere;
    - an optional note.
  - `src/components/fleet/hook-to-truck-dialog.tsx`: picks a truck for a trailer.
  - `src/components/fleet/assign-driver-dialog.tsx`:
    - picks a driver for a truck seat (primary or co) through `assignEquipment`;
    - or, on the trailer card, picks a driver through `hookTrailerToDriver`.
  - `src/components/fleet/hook-section.tsx`: the current hook, its buttons, and a short history (the last 10 hooks).
- Modify:
  - **Truck card:**
    - a block `trailer`, titled "Trailer", with Hook trailer, or Change and Unhook;
    - in the Drivers block, Assign driver and Assign co-driver when the seat is empty, with `drivers:edit`.
  - **Trailer card:** a block `truck`, titled "Truck", with Hook to truck, or Change and Unhook, plus Assign driver.
  - **Fleet board:** the trailer cell shows a small "Change trailer" button in edit mode for trucks:edit. It opens `hook-trailer-dialog`.
  - **Load form** (`src/components/loads/load-form.tsx`): when a truck is picked and the trailer was not touched by hand (`equipmentTouched`), set `trailer_id` to that truck's `trailer_id` from the options.
- **Rights:** buttons only with `hasModuleAccess(session,"trucks","edit")` (hooks) and `"drivers","edit"` (driver seats).

**Tests:**
- each dialog's happy path and its error in the form;
- the take-over checkbox shows only for a hooked pick;
- a view-only user sees no buttons;
- the load form picks the truck's trailer and does not override a hand-picked one.

### Task 5: Seed, docs and e2e

**Files:**
- `scripts/seed-steps/master-data.ts`: demo trailers are hooked to trucks, not given to drivers. Leave 2 trucks with no trailer and 2 free trailers.
- `supabase/seed/README.md`: update the trailer line.
- `docs/deployment.md`, section 1: a note for 0054. Apply the migration before the app. The `raise notice` count tells how many trailers were freed.
- `e2e/trailer-hooks.spec.ts`:
  1. On a truck card, hook a free trailer.
  2. Change it to another trailer.
  3. The Fleet row shows the new trailer.
  4. On a trailer card, hook to truck with take-over.
  5. Unhook.
  6. On a truck card, assign a co-driver.

- [ ] Run `check_start` "всё". Expected: e2e and rls pass.
- [ ] Ledger line, then the final strong-model review of the whole plan's work.
