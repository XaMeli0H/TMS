# Fleet board (feedback item 9, approved by the owner 2026-11-30, decision 141)

## Intent
The colleagues run the fleet from an Excel sheet: one row per truck with its
ownership, the owner-operator's company, plate, trailer, driver, phone, driver
type, fleet notes and safety notes. They want that view in TMS, plus the
history of who had which truck and trailer. TMS already holds almost all of it.

## What gets built
1. Migration `20261130100000_0040_fleet_board.sql` (numbers 0033–0039 belong to
   the other session; never edit 0032):
   - `trucks.safety_notes text` (trimmed, up to 2000), added to the client's
     insert and update column grants of trucks.
   - Three views, all `security_invoker = true, security_barrier = true`, select
     granted to authenticated, so each underlying table's RLS applies (a member
     without drivers view gets no driver columns, without trucks view no rows):
     - `fleet_board`: one row per live truck. Truck: id, organization_id,
       unit_number, plate_number, plate_state, status, ownership + own-name label
       (fleet_options), vendor, notes, safety_notes. Driver of the truck's open
       truck assignment: id, name, phone, driver_type. That driver's open trailer
       assignment: trailer id, unit, plate, equipment_type + own type label,
       ownership + own label. `open_repairs`: repair orders of the truck or that
       trailer not completed or cancelled. `papers_due`: dates of the truck,
       trailer and driver (inspection, registration unless no-expiry, CDL,
       medical card) that are past or within 30 days of the room's today
       (`organizations.timezone`).
     - `fleet_unattached_trailers`: live trailers with no open assignment, with
       type and ownership labels.
     - `fleet_assignment_history`: one row per equipment assignment period:
       started_at, ended_at, asset_type, truck or trailer id and unit, driver id
       and name, who assigned it (`room_actor_name`), note.
   - Self-tests in the migration, as 0032 does (temporary rooms removed in the
     same block).
2. Types, list specs (the masterdata list machinery: tabs, search, sort,
   filters, paging, columns, CSV export), tests.
3. `/fleet` page, guarded `requireModule("trucks")` (view), "Fleet" first in
   the Fleet group of the main nav:
   - Tabs: All, With driver, No driver, Owner-operators (truck ownership or
     driver type owner-operator).
   - Search: unit, plate, vendor, driver name and phone, trailer unit.
   - Columns: Truck (plate, unit), Status, Ownership, Owner company (vendor),
     Driver (link with drivers view), Phone (tel: link), Driver type, Trailer
     (unit link with trailers view, type), Trailer ownership, Tasks (open
     repairs, papers due), Fleet notes (truck notes), Safety notes. Driver
     columns hidden without drivers view, trailer columns without trailers view.
   - A row opens the truck card (`/trucks?id=`).
   - Below the table: "Trailers without a driver" (unit, type, status,
     ownership, plate).
4. `/fleet/history`: the assignment periods, newest first, paged, searchable by
   unit and driver, filter Truck / Trailer, CSV export.
5. Safety notes in the truck form and truck model (field label "Safety
   notes"); the truck card row is added later in fb1 (the other session owns
   truck-detail.tsx).
6. Seed: one fictional safety note on a demo truck. qa-rls: a case for the
   three views (room isolation, anon none, a loads-only member none) and the
   room-scope scanner entries for the new reads.

## Not now
- Where a trailer stands (the sheet's "IL trailers", "FL trailers"): with
  zones, item 3.
- Editing assignments from the board: stays on the driver card.
