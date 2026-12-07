# Fleet: tags, drag to reorder, personal columns, no trailers block

Request from the colleagues who started using TMS (2026-12-07), passed on by the owner. Owner decisions 487 and 488.

## Why

The dispatchers live on the Fleet board (`/fleet`). Three things slow them down today:

- They cannot mark trucks with their own short labels ("Team", "Reefer", "Needs PM") and find those trucks quickly.
- Reordering is done with arrow buttons one step at a time: rows in Edit board (Move up / Move down / Move to top) and columns in the Columns menu (Move up / Move down). Moving a truck 20 places takes 20 clicks.
- The board has a fixed height (`h-[70vh]` in `src/app/(app)/fleet/page.tsx`). When the trailers block is hidden, the bottom third of the screen stays empty. A colleague asked for the board to use that space.

Success: a dispatcher drags a truck or a column to its place in one move, sets each column's width once and keeps it, sees and filters trucks by coloured tags, and the board fills the screen.

## Goals

1. **Tags on trucks** (decision 487: shared, on trucks, with a filter).
   - One tag list per room: a name and a colour.
   - A truck may carry several tags. They show on the board in a Tags column as small minimal chips (a coloured dot and the name).
   - The board can be filtered by tag.
2. **Drag to reorder rows** in Edit board. The truck order stays one order for the whole room (decision 488), as it is today (`move_fleet_board_unit`, `trucks` board position, 0045).
3. **Drag to reorder columns, and resize columns**, saved per person (decision 488). The storage already exists: `user_table_prefs.columns` holds `order`, `hidden`, `widths` (`src/lib/grid/prefs.ts`). The grid already applies `widths` (`data-grid.tsx` `<col style>`), but there is no control that sets a width today.
4. **Remove the trailers block** under the board (`UnattachedTrailers`, `TrailersToggle`, the `showTrailers` table setting). The board takes the full height of the page. The "Trailers not on a truck" tab stays, and remains the place to see loose trailers.

## Non-goals

- Per-person truck order or per-person hidden trucks (decision 488 rejected it).
- Tags on drivers, trailers or loads. Tags in other screens (planner, live map, truck card) are not in this change.
- Changing the other list screens. The column drag and resize work goes into the shared grid, so other lists may get it for free. That is fine, but no other screen is reworked here.

## Anti-goals

- Dragging must not be the only way. A keyboard user must still be able to move a row and a column (the drag library's keyboard mode, or the old buttons kept in a menu).
- A drag on the board must never change the order while a filter, search or non-board sort is on. Today the order controls show only when `showsOrderControls(state)` is true, and the same rule holds for the drag handle.
- Two dispatchers dragging at the same time must not corrupt the order. The last move wins, and the board shows the room's real order after each move.
- No new colours outside `globals.css` tokens.

## Constraints (from AGENTS.md)

- **Migration.** A new numbered file in `supabase/migrations/`, the next free number after 0052.
  - Tag tables follow the table rule: id, organization_id, timestamps, `set_updated_at()`, RLS through the helper functions, `prevent_org_change()`.
  - There is no hard delete: a tag is archived through `archived_at`.
- **Server actions** start with `assertModule("trucks", "edit")`, throw only `ActionError(code)`, and call `recordAuditEvent(...)` on success.
- **Page guards.**
  - The page stays `requireModule("trucks", "view")`. Tag editing is shown only with `hasModuleAccess(session, "trucks", "edit")`.
  - Anyone with trucks view sees the tags and the filter.
- **Reads.** Every read filters by the active room's `organization_id`.
- **UI text.** English, sentence case, no "!".
- **Forms** use `useFormAction`.

## Approaches considered

- **Drag mechanics.**
  - (a) Hand-written pointer events. No dependency, but scroll-while-dragging, keyboard support and drop animation all have to be written.
  - (b) `@dnd-kit` (core and sortable). A small, well-known library with built-in keyboard sorting and accessibility announcements.
  - **Picked (b)**, my call. It is a new runtime dependency and the task report must say why.
- **Column resize.** A small hand-written handle on the header edge (pointer events). It writes `widths` through the existing prefs save. No library: it is one handle and one number.
- **Tag colours.**
  - (a) Free hex colours: refused, against the token rule.
  - (b) A fixed palette from the existing dot tokens: `--color-d-blue`, `-teal`, `-ok`, `-warn`, `-orange`, `-bad`, `-pink`, `-violet`, `-idle`.
  - **Picked (b).** The stored value is the palette key (for example `blue`), with a check constraint on the allowed keys.
- **Row move on the server.**
  - Today's `move_fleet_board_unit(truck, 'up'|'down'|'top')` takes one step per call.
  - The drop needs "place this truck right before or after that truck", in one call.
  - **Picked:** a new function. It renumbers in one transaction and keeps the 0045 renumbering semantics. Today's function takes no lock (it reads the order and upserts), so the new one takes a transaction advisory lock on the room (`pg_advisory_xact_lock` keyed by organization) before it reads the order. That way two simultaneous drops serialise. The board UI stops calling the old function.

## Decided shape (builder may refine names)

- **Tables.**
  - `truck_tags`: id, organization_id, name (trimmed, 1..24 chars, unique per room among live tags, case-insensitive), color (palette key), archived_at, timestamps.
  - `truck_tag_links`: id, organization_id, truck_id, tag_id, created_at, updated_at, unique (truck_id, tag_id).
  - Composite foreign keys keep the truck and the tag in the same room.
  - A link to an archived tag stops showing. Archiving a tag does not delete its links.
- **Board read.** `fleet_board` gains the truck's live tags (for example an array of tag ids, or a json array of id, name and color), so the list reads tags with the rows and makes no extra query per row.
- **Filter.**
  - A "Tag" filter on the board: pick one or more tags, and a truck shows if it has any of them.
  - The grid's filter kinds today are enums, texts and dates on scalar columns. The builder decides whether to add an array-overlap kind or a view column per need, while keeping the list query paged and ordered.
- **Edit board.**
  - Each row gets a drag handle.
  - The Tags cell becomes a picker: a popover with the room's tags as checkboxes, and "New tag" (name plus colour from the palette).
  - "Manage tags" (rename, recolour, archive) sits next to the board's Edit controls.
  - Hide from board stays as it is.
- **Columns.**
  - In Edit board, column headers can be dragged to reorder and resized by their right edge.
  - The Columns menu keeps hide and show, and replaces its arrow buttons with drag.
  - Everything saves to the person's own `user_table_prefs`.
  - "Reset to default" stays.
- **Trailers block removed.**
  - The board container becomes flex-1 (full height).
  - `UnattachedTrailers`, `TrailersToggle` and their tests go, along with the `showTrailers` setting read.
  - The setting key in stored JSON is simply ignored, so no migration is needed for it.

## Left to the builder

- Exact names, the migration number, the drop function's signature.
- How the tag array reaches the filter.
- Where "Manage tags" lives: a menu or a dialog.
- Whether the old Move buttons survive as a keyboard fallback, or the drag library's keyboard mode replaces them.
- Seed: a few fictional tags on demo trucks.
- e2e: a drag of a row, a drag and a resize of a column, adding a tag and filtering by it, and the board filling the page with no trailers block.

## Calls made after the builder check (mine, for the owner to check)

1. **Edit board shows every truck on one page.** It ignores the page size while editing, so any truck can be dragged anywhere. The room has about 40 trucks. The drop function takes "before truck X" or "after truck X" only.
2. **The arrow buttons go.** Moving with the keyboard uses the drag library's keyboard mode: focus the handle, press Space, use the arrows, press Space again.
3. **The tag filter.**
   - It is the grid's existing enum filter, with the room's tags as its options. In the URL it is `f.tag=<id>,<id>`. A new `overlaps` flag on the list spec's filter makes it match a truck that has any of the chosen tags. So no fourth filter kind is needed.
   - A truck shows if it has any of the chosen tags.
   - The filter counts as a filter, so the drag handle is off while it is on. This is the same rule as `showsOrderControls`.
4. **Who manages tags.** Anyone with trucks edit can create, attach, rename, recolour and archive tags. This is the same right as editing the board. Every change is audited.
5. **Tag names and archiving.**
   - The name is unique among live tags only (a partial unique index on lower(name) where archived_at is null).
   - There is no unarchive: you create the tag again.
   - "Manage tags" lists live tags only.
6. **Export.** The CSV export includes a Tags column (names, comma-separated).
7. **Where column drag and resize work.**
   - Header drag and edge resize work on the Fleet board in Edit board only, following the owner's words ("во время edit").
   - The Columns menu (hide and show, now reorder by drag) stays available to everyone, as today.
   - The loose-trailers tab and the other lists are not changed in this task.
8. **Code facts.** Adding tags to `fleet_board` means `create or replace view` with the column appended at the end (as 0045 did), plus updates to `BOARD_COLUMNS` and `FleetBoardRow`.
