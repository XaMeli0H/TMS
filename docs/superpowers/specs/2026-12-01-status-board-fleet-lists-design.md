# Status changes, Fleet board layout, Fleet lists order (group 2: points 17, 18, 15)

Date: 2026-12-01. Requests: `docs/requests/2026-11-30-colleague-13-points.md`, sections 15, 17, 18. Owner decisions 354, 355, 358 and the owner's later addition to 17 (bulk status on Trucks and Trailers).

## Why

The fleet manager changes statuses of dozens of trucks at a time (100 to 500 units in the company). Today each change costs about 13 seconds, because the list jumps to another tab after every save. The Fleet board shows every truck, including inactive ones, in a fixed sort, 50 rows a page. The trailer type and ownership pickers show built-in names the company never uses, in an order nobody chose.

Success: a status change takes a few seconds and keeps the user where they were; the board shows the working fleet in the company's own order; the pickers show only the names the company uses, in its order.

Anti-goals: a status change that bypasses the rules the form enforces (for example a truck on an active load); a layout that one dispatcher changes for everybody without rights; stale-form errors in open truck forms caused by layout changes.

## Approaches

1. **Chosen: separate layout tables plus small changes to the existing list machinery.** The board's hiding and order and the fleet lists' hiding and order live in their own room tables. Truck rows do not change, so an open truck form never turns stale because someone moved a truck on the board. The board view reads the layout through a join.
2. Columns on `trucks` (`board_hidden`, `board_position`). Fewer tables, but every move updates `trucks.updated_at`: an open truck form then refuses to save as stale, and renumbering positions rewrites many truck rows with an audit trail for each.
3. Per-user layout (each dispatcher hides and orders for themselves). The owner asked for "the room's own order" (355), and a shared board is how the company talks about the fleet. Only the page size and the loose-trailers toggle are per user.

## Point 17: status without jumping

### A1. Stay on the tab after an edit (all lists that use `savedRecordHref`)

The lists are drivers, trucks, trailers, customers, places, teams and safety.

- `savedRecordHref` changes the tab only for a new record (the m8 rule stays). On an edit it keeps the current tab and the page.
- If the saved row still belongs to the tab, the record stays open as now.
- If it no longer belongs, the side panel closes. The list shows a short note above the grid: "Truck 038 moved to Inactive". "Truck 038" is a link that opens the record on the tab that now holds it.
- The note comes from URL params (`moved=<id>`, `to=<tab>`). The page reads the record's name by id, filtered by the room. The note disappears on the next navigation.

### A2. Status menu in the row

Lists with status tabs: drivers, trucks, trailers, customers.

- For a user with "edit" on the module, the Status cell is a small menu with the entity's statuses. Without "edit" it stays a plain badge.
- The choice calls a server action. The action:
  - starts with `assertModule(module, "edit")`;
  - checks the row's `updated_at`, as the form does (stale → the form's stale error, shown as a toast);
  - applies the same status rules as the entity's form (a builder task: find them in each save action and call them from both places);
  - writes `recordAuditEvent`.
- After success the list refreshes. A row that left the tab shows the A1 note.

### A3. Several units at once (Trucks and Trailers only)

- The grid already supports row selection (`selection` in `DataGrid`, `SelectionBar`). For a user with "edit": checkboxes and the bar "N selected · Set status ▾ · Clear".
- The action takes up to 500 ids and one status. Each unit goes through the same rules as A2, with no stale check: only the status changes, and the last write wins (my call).
- One audit event per changed unit.
- Result message: "5 trucks set to Inactive". With skipped units: "4 trucks set to Inactive. Not changed: Truck 038 (on load 1234)".
- Archived units are never changed. Ids of another room are not found and are counted as skipped.

## Point 18: Fleet board

### B1. Hidden units and the room's order

New table `fleet_board_layout`:

- columns: `organization_id`, `truck_id`, `hidden boolean null`, `position integer null`;
- unique `(organization_id, truck_id)`;
- the standard columns, RLS, triggers.

`hidden null` means "follow the status": Inactive and For sale are hidden. `true` or `false` is the hand choice, and it wins over the status (355).

The `fleet_board` view gains two columns: `board_hidden` (the result above) and `board_position`.

Tabs:
- All, With driver, No driver and Owner-operators show only units that are not hidden.
- New tab "Hidden".
- New tab "Trailers not on a truck" (B2).

Default sort is "Board order": `board_position` nulls last, then `unit_number`. Column sorts still work. The order controls show only under the board order.

Edit mode:
- A "Edit board" button, for "edit" on trucks only.
- Each row gets an eye toggle (Hide or Show) and the buttons "Move up", "Move down" and "Move to top".
- Each click saves at once, through actions with `assertModule("trucks", "edit")` and an audit event.
- Moves renumber the room's positions in one database function (positions 10, 20, 30…). Units without a position get one on the first move, in the current board order.
- No drag on the board (my call: arrows work with 500 rows and with the keyboard).

### B2. Loose trailers

- "Trailers not on a truck" becomes a tab of the board's tab bar. It shows the existing list, as a full grid with pages.
- The section under the trucks gets a "Hide trailers" / "Show trailers" button. The choice is remembered per user (B3 storage).

### B3. Page size for every list

- In every `DataGrid` pager: 50, 100, 150, All. "All" is capped at 1,000 rows, with the note "Showing the first 1,000" (my call: a guard against a huge page).
- Remembered per user per list, in a new column `settings jsonb` of `user_table_prefs`, next to the column settings.
- A personal setting: `requireSession()`, no audit (AGENTS.md exception).
- `PAGE_SIZE` (32 uses) becomes a per-call size with 50 as the default. Exports are not affected.

## Point 15: Fleet lists order and hidden built-in names

New table `fleet_list_entries`:

- columns: `organization_id`, `kind` (`trailer_type` or `ownership`), `entry text` (a preset value such as `dry_van`, or `option:<uuid>`), `position integer`, `hidden boolean not null default false`;
- unique `(organization_id, kind, entry)`;
- the standard columns, RLS, triggers.

`hidden` applies to presets only; a room's own name is archived as today.

Settings › Fleet lists:
- Every row has a drag handle, plus "Move up" and "Move down" for the keyboard. Drag uses native HTML drag and drop, with no new dependency.
- Each built-in name has a "Shown in forms" checkbox.
- Saving sends the whole list of the kind in one action, with an audit event.
- Rights: the same as the current Fleet lists screen.

`pickerEntries` takes the room's entries:
- the order follows `position`; a name without a row keeps today's place (presets in code order, then the room's names by label);
- hidden presets are left out;
- the unit's current value is always kept. A hidden preset shows as "Dry van (hidden)", like an archived name.

Hiding affects form pickers only. Filters, CSV import and existing units keep every name (my call: data is never lost by hiding).

## Migration 0045

- `fleet_board_layout` (B1)
- `fleet_list_entries` (15)
- `user_table_prefs.settings jsonb not null default '{}'` (B3)
- `fleet_board` view recreated with `board_hidden` and `board_position` appended
- the renumber function for B1

All additions. Deploy: migrations first, then the app (a note in `docs/deployment.md`).

## Non-goals

- Bulk status on drivers, customers, places, teams or safety.
- Drag on the Fleet board.
- A shared page size for the room.
- Hiding a room's own fleet name (archive covers it).

## Left to the builder

- Exact component split.
- How each entity's status rules are shared between the form and the row menu.
- The note's styling (tokens only).
- e2e coverage:
  - status in the row without a tab jump;
  - bulk status of three trucks;
  - hiding a truck on the board and finding it under Hidden;
  - hiding a preset and not seeing it in the trailer form.
