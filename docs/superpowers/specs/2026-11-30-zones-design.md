# Zones (feedback item 3, approved by the owner 2026-11-30, decision 154)

## Intent
The colleagues asked for zones on the map: "Yard #1, Yard #2, Shop #1,
restricted road or place". They want to see their yards, shop and no-go
places on the Live map and know which trucks are there; their Excel sheet
also splits the trailers into "IL trailers" and "FL trailers". The owner
decided earlier (decision 117) that zones start as circles and real shapes
come later, and approved this design (decision 154).

A zone is a place (Places) with a zone kind. Places already have
coordinates and a geofence radius (50 to 5000 m, default 500); the circle is
that radius around those coordinates. No separate zone table until shapes
are built: yards and shops are real addresses the trucks visit, and the unit
card's "Create place here" already makes places from a truck's position.

## Goals
1. A place can be a Yard, a Shop or a Restricted zone, or none.
2. The Live map draws every zone as a circle, coloured by kind, with its name.
3. A truck whose last position is inside a zone says so in the Live map's
   truck lists and in its marker's name.
4. A trailer (no GPS from the telematics provider) can have a home yard set by
   hand; the Trailers list and the Fleet board show it, and the Fleet board's
   "Trailers not on a truck" is grouped by home yard.

## Non-goals (now)
- Polygons, restricted roads, any shape other than a circle.
- Alerts or notifications when a truck enters or leaves a zone.
- Zone kind or home yard in the spreadsheet imports.
- Zones on the schematic map (the fallback without tiles has no real scale).
- A show/hide switch for zones on the map.
- Zone flags in the Loads layer's risk list (the marker's name carries it).
- The zone line on the unit card and the "Home yard" row on the trailer card:
  the other session (fb1) owns `unit-card*` and `trailer-detail.tsx` and adds
  both when fb2 is merged back.

## Anti-goals
- `is_banned` keeps its meaning (do not book loads there); a restricted zone is
  a different thing and the two flags are independent.
- A plain save of a trailer by someone who cannot see places must never clear
  its home yard.
- Zones never change the map's fit or block a click on a truck marker.

## Rules that decide behaviour
- **Who sees zones.** Zones are places, so they follow the places RLS: circles,
  names, a truck's zone line and the Fleet board's yard grouping appear only
  for members with Places view. /live does not read zones without it.
- **Zone needs coordinates.** A place with a zone kind must have coordinates
  (form error, and a check in the database).
- **Which zone a truck is in.** The great-circle distance from the truck's last
  fix to the zone's centre is at most the radius. If several zones contain it:
  a restricted zone wins; then the smallest radius; then the name; then the id.
  A truck without a usable fix is in no zone. The fix's age does not matter
  (the list already shows it).
- **Truck line text.** Yard or shop: "In {name}". Restricted: "In restricted
  zone: {name}", in the bad tone.
- **Home yard.** Only a live (not archived) yard of the same room can be
  chosen. A trailer keeps a home yard that was archived or stopped being a
  yard later; the form shows it as the current choice with "(archived)" or
  "(not a yard)" so saving does not drop it. The field shows only to members
  who can read at least one live yard; when it is not on the form, the save
  leaves the stored value alone.

## What gets built
1. Migration `supabase/migrations/20261130110000_0041_zones.sql` (0033–0039 are
   the other session's; 0040 is applied and never edited):
   - `places.zone_kind text` null, check in ('yard', 'shop', 'restricted');
     constraint `places_zone_needs_coordinates` (zone_kind is null or lat is not
     null); added to the client's insert and update column grants; partial
     index on (organization_id, name) where zone_kind is not null and
     archived_at is null.
   - `trailers.home_place_id uuid` null, foreign key (organization_id,
     home_place_id) → places (organization_id, id) named
     `trailers_home_place_fk`; partial index; insert and update grants.
   - A before insert or update trigger on trailers: when home_place_id is set
     on insert, or changed on update, the place must be a live yard; else it
     raises with SQLSTATE 23514 and the message `home_yard_invalid`. Security
     invoker: a caller who cannot read places cannot set one.
   - `fleet_unattached_trailers` replaced with the same body plus two columns at
     the end: `home_place_id` and `home_yard_name` (left join to places, so the
     reader's places RLS applies). Options stay as 0040 left them:
     `security_invoker = true` and no `security_barrier` (0040's header says
     why; its self-test checks both).
   - Self-tests in the migration, as 0032 and 0040 do; no change to
     audit_required_rights (no new actions).
2. Types: `Place.zone_kind`, `Trailer.home_place_id`, `TrailerListRow.home_place`
   (name, zone_kind, archived_at), `FleetUnattachedTrailerRow` with the two new
   columns.
3. Pure logic `src/lib/zones/`: kinds and labels, distance in metres, the zone of
   a point (the rule above), a circle as a closed ring of [lng, lat] points for
   MapLibre, the truck line text; tests.
4. Places: "Zone" select (None, Yard, Shop, Restricted) next to the geofence
   radius; a "Zones" tab (zone_kind in the three kinds), a "Zone" column and
   filter, the zone on the place card, the field in the change history; CSV
   export follows the columns.
5. Live map: the page reads the room's zones (places view only) once per
   render; both renderers (MapKit `CircleOverlay`, MapLibre fill + line layers
   from the ring) draw them under the routes and markers, re-coloured on a
   theme change; a non-interactive name label above each circle from about
   zoom 9 in; the truck lists and the marker names carry the zone line.
6. Trailers: "Home yard" select in the form (from the room's live yards, via the
   pick options the trailer form already receives, so `trailer-detail.tsx` is not
   edited), a "Home yard" column and filter in the list (column only for members
   with Places view), the change history names the yard (a "place" reference
   kind in the feed); the save validates the choice and keeps the stored value
   when the field was not posted.
7. Fleet board: with Places view, "Trailers not on a truck" gets a "Yard" column
   and sub-headings per home yard (yards by name, "No home yard" last, units in
   order within each).
8. Colours: three tokens in `src/app/globals.css`, in all three theme blocks:
   `--zone-yard` (as `--d-blue`), `--zone-shop` (as `--d-teal`),
   `--zone-restricted` (as `--d-bad`), with Tailwind colour aliases.
9. Seed (fictional): the existing "Demo Carrier Yard" (Joliet, IL) becomes a
   yard; new places: a second yard in Florida, a shop near the Joliet yard and a
   restricted low-clearance spot in Chicago; the demo trailers that are not on a
   truck get home yards in IL and FL.
10. qa:rls: a zones case (grants, both checks, the trigger, cross-room foreign
    key, the replaced view's isolation and its places RLS) and room-scope
    scanner entries for the new reads.
11. e2e `e2e/zones.spec.ts`: make a yard in Places (and the coordinates
    refusal), see it in the Zones tab; give a new trailer that yard and see it in
    the Trailers list and grouped on the Fleet board; put a zone around a live
    truck's position and see "In {zone}" in the All trucks list.

## Left to the builder
- Circle opacity and line width, label look and the exact zoom where labels
  appear (tokens only, about zoom 9 on both maps).
- Placement of the Zone field and column, pills and tones, phone card slots.
- Whether a demo truck is parked inside a demo yard (only if the telematics seed
  supports a parked truck without new machinery).
