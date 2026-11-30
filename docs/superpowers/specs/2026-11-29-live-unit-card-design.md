# Live map: the unit card (feedback item 1, 2026-11-29)

## Intent

Colleagues want what Samsara shows when a vehicle is clicked on its map: the
truck, its trailer and its driver together, without leaving TMS. The owner's
call (2026-11-29): all of Samsara's function, rebuilt in TMS's own design and
made convenient for a dispatcher. Samsara's card, as far as its public help
says: name, live location and speed, driver assignment, fuel level, a recent
camera still; the full view adds HOS, sensors, diagnostics; trailers selected
by the driver and detected moving with the vehicle carry a state icon. Map
actions: add the point to the address book, dispatch a vehicle to a point.

## Goals

- Choosing a truck on the Live map (marker or the side list, `?truck=`) opens
  a unit card in the card slot the load card uses, on desktop and in the
  phone sheet.
- The card, top to bottom (our call: dispatcher first):
  1. Header: plate and unit number, truck status, make/model/year in muted text.
  2. Where: location label, speed and heading, "moving / stopped / no signal",
     the fix's age; Open in Google Maps; Copy coordinates.
  3. Driver: name (link to the driver), phone (tel: link), duty status and the
     HOS clocks (drive, shift, cycle) with their age, reusing the HOS tiles.
  4. Trailer: unit (link), type label (room options included), plate; "No
     trailer assigned" when none. Source: the driver's open trailer assignment.
  5. Load: the active load (number link, customer, current/next stop, ETA and
     risk as the load card shows them), else the next queued load, else "No
     load" with a "Find a load" action.
  6. Actions: Open truck, Create place here (Places form prefilled with the
     coordinates and location label), Report a problem (maintenance, as the
     truck panel does).
- Later phases, gated on what the room's Samsara token allows (checked
  against the API before building): fuel level and engine state (an extra
  stats feed in the minute sync, stored next to the position); Samsara's
  trailer pairing (selected vs moving with the truck) shown as the trailer
  state; a recent camera still when the truck has a camera.

## Non-goals / anti-goals

- Not a copy of Samsara's look or layout; TMS components and tokens only.
- No new polling from the browser to Samsara; data comes from the existing
  minute sync and the database.
- Nothing per row added to the load list (`LOAD_LIST_COLUMNS` rule); the
  card reads its own data for one truck.

## Constraints

AGENTS.md in full: room filter on every read, `requireModule("dispatch")`
level view for the page, edit-only actions hidden by `hasModuleAccess`,
English sentence-case UI, colour tokens only, no new runtime dependency.

## Approaches

1. Card in the existing card slot, data read server-side for the selected
   truck on navigation (chosen): matches how the load card works, no client
   fetching, phone sheet comes for free.
2. Marker popover on the map: closer to Samsara, but the Apple map overlay
   is a client widget, cramped on phones, and duplicates the card slot.
3. A separate truck page: loses the map context the dispatcher is in.

## The token probe and phase B (2026-11-29)

A read-only probe of the room's Samsara token (GET only, status codes and
field names) answered 200 for vehicles, vehicle stats (`fuelPercents`,
`engineStates`) and assets; 401 "Token requires … permissions" for trailers,
trailer statistics, drivers, assignments (driver–vehicle and driver–trailer),
camera media ("Media Retrieval"), and HOS clocks ("ELD Compliance Settings
(US)"). So phase B (fuel and engine) is built now. Phases C (the trailer
Samsara sees) and D (a camera still) wait for a token with those read
permissions; the owner asked the company's Samsara admins for one.

Phase B, as built:

- Storage (migration 0033): `truck_positions` gains `fuel_percent` (whole
  0..100) with `fuel_at`, and `engine_state` (off, on, idle) with `engine_at`
  (when that state began). Written only by `upsert_truck_vitals` (service
  role), onto an existing position row, each part only when newer.
- Sync: after hours of service, the minute sync reads the snapshot
  `/fleet/vehicles/stats?types=fuelPercents,engineStates` (no cursor to keep,
  unlike the feed the spec first named). The step is best effort: it never
  fails a run or changes capabilities, the last error or the cursor; it is
  skipped when less than 3 seconds of the run's budget remain. The simulator
  gives demo trucks fuel and engine states too.
- Card: one line under the motion line, "Fuel 62% · Engine on" (engine
  states "Engine on", "Idling", "Engine off"); "Low fuel 12%" in the warning
  colour at 15% or less; a reading older than an hour shows its age. Nothing
  when the truck has no readings.

## Phase C: the trailer Samsara sees (approved 2026-11-29, decision 170)

What the widened read-only token answered (GET only, status codes and field
names): `/fleet/trailers` 200 (`id`, `name`, `enabledForMobile`; no VIN or
plate); `/beta/fleet/trailers/stats?types=gps` 200 (per trailer `id`, `name`,
`gps` with `latitude`, `longitude`, `headingDegrees`, `speedMilesPerHour`,
`time`, `reverseGeo.formattedLocation`; a feed exists too); the legacy
`/v1/fleet/trailers/assignments` 200 with every `trailerAssignments` empty.
So Samsara pairs no trailer with a vehicle for this fleet: TMS decides "with
the truck" itself, from the two points.

As decided:

- **Sync.** After fuel and engine, the minute sync reads the trailer GPS
  snapshot and stores the latest point of each TMS trailer it can link. Best
  effort, like the vitals step: a failure leaves only a code in the result and
  never fails the run, changes the capabilities, the last error or the cursor;
  skipped with less than 3 seconds of the run's budget left. A stored point
  that Samsara's complete trailer list contradicts (its Samsara trailer is
  listed but no longer links to that TMS trailer) is removed; the point of a
  trailer Samsara no longer lists is kept (after 24 hours the card reads it
  as "Last seen").
- **Linking.** A Samsara trailer is linked to the TMS trailer whose unit
  number stands as a whole word in the Samsara name (the name and the unit
  split into letter-and-digit runs; the unit's runs must appear in a row, and
  the unit must hold a digit). One Samsara trailer to one TMS trailer only:
  a name that fits several TMS trailers, or a TMS trailer that several names
  fit, links nothing. An admin sees the trailers Samsara has that are not
  linked, with the reason, in Settings › Telematics.
- **Storage (migration 0036).** `trailer_positions`, one row per TMS trailer,
  shaped like `truck_positions` (point, heading, speed, fix time, received
  time, location label, the Samsara trailer id), read by dispatch and loads
  like truck positions, written only by `upsert_trailer_positions` (service
  role). A newer or equal fix wins, and so does a row whose Samsara trailer
  id differs from the stored one (the link changed).
- **Card, Trailer section** (the driver's open trailer assignment, as now):
  - the assigned trailer is with the truck: "With the truck";
  - it is elsewhere: "Not with the truck · 118 mi away · Joliet, IL · 2 h
    ago" in the warning colour;
  - the truck has no position to compare: "Last seen Joliet, IL · 2 h ago",
    muted;
  - the truck is moving and exactly one other linked trailer moves with it:
    "Samsara sees 27845 moving with the truck" (the unit links to the
    trailer); never at a stop, where a yard holds many trailers;
  - nothing extra when there is no Samsara point to show.
- **Simulator.** Demo trailers ride with their trucks; the others stand in
  the yard (eight of them in the seeded demo), so the card's states can be
  seen locally.

Coordinator's calls (not asked):

- "With the truck" (the assigned trailer): both fixes at most 2 hours old and
  at most 15 minutes apart, and the distance at most 0.5 mi plus the speed of
  the OLDER of the two fixes times the time between them, capped at 15 mi
  (refined after the C4 review: with the faster speed, a trailer dropped 10
  minutes ago read "With the truck" while the truck was 8 mi on). When the
  fixes are not comparable (a fix older than 2 hours, or more than 15 minutes
  apart) and the trailer is within 0.5 mi, the card says "Last seen …"
  (muted), not "Not with the truck". "Moving": 10 mph or more. Distances
  under 10 mi with one decimal, whole miles above with thousands separators.
- A trailer fix older than 24 hours reads "Last seen …" (muted) whatever the
  distance, so a dead tracker does not warn forever (final review); between 2
  and 24 hours the rules above stand.
- "Moving with" (another linked trailer, no TMS assignment behind it): only
  while the truck is moving and its own assigned trailer is not with it; the
  candidate moving too; the two fixes at most 2 minutes apart; headings
  within 30°; and the older fix, carried forward along its heading at its
  speed to the newer fix's time, within 0.3 mi of the newer fix — so a convoy
  neighbour 0.8 mi behind never reads as hooked. Exactly one candidate, or
  nothing. The line is in the warning colour whenever a trailer is assigned
  (with or without a point of its own).
- The simulator's story: an active trailer rides with its holder's truck
  while that truck is on a load (its fix 30 seconds older than the truck's, at
  the truck's current point carried back along its heading by its speed ×
  30 s, so the card's dead reckoning finds it exactly);
  between loads, and for a trailer that is not active, it waits at the yard
  (a fixed demo point, "Joliet, IL"); the first active trailer with no holder
  is hooked to the first truck on a moving load that holds no trailer. So a
  truck on a load shows "With the truck", a truck between loads shows "Not
  with the truck", and the live demo's first truck shows "Samsara sees …
  moving with the truck".
- Not now: trailers drawn on the map, assigning a trailer from the card, an
  admin override of the link (as trucks have); the Settings list shows what
  the override would be needed for.

## Phase D: the last camera still (approved 2026-11-29, decision 177)

What the read-only token answered (GET only, status codes, field names and
enum values): vehicles with a dash cam carry `cameraSerial`;
`/cameras/media` answers 200 with `data.media[]` items holding `vehicleId`,
`input` (only `dashcamRoadFacing` seen), `mediaType` (`image`),
`triggerReason` (`tripStartStill`, `tripEndStill`), `startTime`, `endTime`,
`availableAtTime` and `urlInfo` (`url`, `urlExpiryTime`); at most 20 vehicle
ids per call and a window of at most one day (7 days answered 400). So
Samsara itself keeps a road-facing still from the start and the end of each
trip, readable without any request to the camera and without write rights.
The dashboard's on-demand retrieval (Safety › Video Library, "Retrieve
video") is not used.

As decided:

- **Sync.** The minute sync stores the latest road-facing still of each
  linked truck (trip start or trip end), best effort like the vitals step,
  asking for the camera vehicles 20 at a time within the one-day window.
- **Storage (migration 0037).** Per truck: the still's kind (trip start or
  trip end), its time, Samsara's link and the link's expiry; written only by
  a service-role function; read by dispatch and loads, like positions.
- **Card.** A "Camera" section at the end of the card, after "Load" and
  before the actions (so that in the phone sheet the driver and the trailer
  come first): a small image with "Road camera · trip end · 2 h ago"; a tap
  opens it large. Nothing, not even the heading, when there is no still, its
  link has expired or the picture cannot be shown.
- **Through TMS.** The image is served by a TMS route that checks the Live
  map's view right and the room, reads the stored link on the server and
  streams the image: Samsara's link never reaches the browser.
- **Road-facing only.** Stills of a driver-facing camera are never stored.
- **Demo.** The simulator gives demo trucks a fictional image.
- Not now: "take a still now" (needs write rights and costs the camera's
  data).

Coordinator's calls (not asked):

- The stored Samsara link is not selectable by any client: the table grants
  `authenticated` select on every column but the link, so the card reads the
  still's kind and time as the user, and only the image route reads the link,
  with the service key, after its own guard (dispatch view) and the room
  check. A dispatcher's browser never sees the link, not even through the API.
- The sync asks for the last 23 hours (inside the one-day limit) for the
  room's linked vehicles, 20 at a time, every minute, so the latest still's
  link is re-signed while it is within the window; a still older than that
  disappears from the card when its link expires.
- The route answers 404 for a missing or expired still, fetches Samsara's
  image with a timeout and a size cap, and serves it `private` with a short
  cache; the card's image address carries the still's time, so a new still
  is never shown from the browser's cache of an old one.
- The route fetches only Samsara's own hosts (https, samsara.com and its
  subdomains), without following redirects; any other stored link is refused
  without a request.
- An answer typed as a raster image (JPEG, PNG, WebP, GIF) is served as that
  type; one with a generic type (none, `application/octet-stream`,
  `binary/octet-stream`) is served as the type its first bytes show, and
  refused when they show none; SVG and every other type are refused.
- The simulator's marker link answers with a redirect (302) to the demo
  picture in `public/`, without any request out of the app.
- Anything refused is a plain 404: no still, another room's, an expired
  link, and every refused fetch (another host, an error status, a redirect, a
  timeout, an empty body, a body over 5 MB, a type that is no raster image).
  A refused fetch also writes one server log line
  `[stills] still not served: <reason>`, a reason code and never the link.
- The simulator's demo still is a fictional picture shipped in `public/`,
  drawn by a small script kept in `scripts/`.
- The card shows a still only when it is of the vehicle the truck's position
  is of: a truck linked to another Samsara vehicle never shows the previous
  vehicle's picture (no row is deleted for it); a truck without a position
  shows its still (final review).

## Left to the builder

Exact queries (one round trip if possible), component split, tests, how the
phone sheet shows the card, what "Find a load" links to (an existing loads
view of unassigned loads).
