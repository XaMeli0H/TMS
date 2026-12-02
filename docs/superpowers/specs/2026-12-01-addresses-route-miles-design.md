# Addresses, route map, road miles and RPM (design)

Date: 2026-12-01. Group 1 of the colleague's list (decision 358): point 2 (location and maps when adding a load) and point 4 (automatic mileage and RPM). Source of the points: `docs/requests/2026-11-30-colleague-13-points.md`.

## Why

Dispatchers book loads by phone and from rate confirmations. Today a stop can only use a place that was saved before. A new shipper means leaving the load form, creating the place in Places, pressing "Find coordinates" (Census geocoder, off by default) and coming back. Addresses get typed by hand, coordinates are often missing, and then the miles are missing too.

The colleague wants four things. First, search by ZIP, city, state or full address with suggestions while typing. Second, the whole route on a map. Third, miles filled in by themselves. Fourth, total miles and all-mile RPM next to the loaded RPM, with estimated and actual miles kept apart.

Success: a dispatcher types "75261" or "Walmart DC Dallas" into a stop, picks a suggestion and never leaves the form. The route shows on a map with every stop in order. Miles, total miles and both RPMs appear without typing. After delivery the actual miles come from the truck's odometer.

## Owner decisions

- 263 (earlier): Apple Maps, not Google.
- 347: Apple suggestions go right in the stop's Place field. Saved places come first, Apple addresses below. Picking an Apple address creates the place by itself (address, coordinates, time zone) and puts it in the stop.
- 348: the route map is always in the load card. In the load form it is behind a "Show route" button.
- 350: the route follows Apple's roads. A leg Apple does not answer is drawn as a dashed straight line. Without Apple keys (the MapLibre map) all legs are straight lines.
- 351: every Apple call (suggestions, an address's coordinates, the road route) goes through our server with the Apple Maps Server API. This is the same as the live ETA (`src/lib/maps/apple-distance.ts`).
- 358: points 2 and 4 are built and released together.
- 359: actual miles come from the Samsara odometer and can be corrected by hand.
- 360: driver pay per mile stays on the planned miles (`loaded_mi`, `empty_mi`), as today. Actual miles are for RPM and reports only.
- 361: a city or ZIP suggestion narrows the search; only an exact address or a business creates a place.
- 362: a member with loads edit rights can create a place from a suggestion without places edit rights.

## Goals

1. **Address suggestions in the stop's Place field.**
   - Saved places of the room come first, as today (`search_load_places`). Apple suggestions come below them, under their own heading.
   - Suggestions start after a pause in typing, from the third character.
   - They accept a ZIP, a city, "city, ST" or a full street address, and they are limited to the US.
2. **Picking a suggestion creates a place.**
   - The server resolves the suggestion to a full address and coordinates through Apple.
   - It then creates the place in the room, or reuses an existing live place with the same normalised address, and returns it to the stop.
   - The place gets its name, address, coordinates and time zone, and it is recorded in `audit_log` as a place creation.
3. **Road miles.**
   - The planned loaded miles are the sum of Apple's road legs between the stops in order.
   - The planned empty miles are Apple's road miles from the truck's previous drop (today's `lastDrop` rule) to the first pickup.
   - Both are marked "estimated", as today.
   - A leg Apple cannot answer falls back to straight line × 1.2 (`ROAD_FACTOR`) for that leg, and the miles stay estimated.
4. **Recalculation.**
   - When stops are added, removed, reordered or changed, the planned miles are computed again, unless a person typed them. This keeps today's `*_mi_estimated` rule: a typed value is kept.
   - A change of a charge (rate) changes RPM at once, because RPM is computed when shown and never stored.
5. **Actual miles.**
   - Two new columns on the load: actual loaded and actual empty miles.
   - They are filled from the Samsara odometer once the load is delivered:
     - Actual loaded miles = the odometer at the last delivery's arrival − the odometer at the first pickup's departure.
     - Actual empty miles = the odometer at the first pickup's arrival − the odometer at the truck's previous delivery departure, when the same truck made that delivery.
   - A dispatcher can type or correct them. A typed value is never overwritten by the odometer.
   - Without Samsara, or without a reading near those times, they stay empty for a person to fill.
6. **Totals and RPM** on the load card, and as optional columns in the loads list:
   - Total miles = empty + loaded, planned and actual each.
   - Loaded RPM = (linehaul + fuel surcharge) ÷ loaded miles. This is today's `loadRatePerMile`.
   - All-mile RPM = gross ÷ total miles, where gross is the same rate basis as loaded RPM.
   - Each RPM takes every mile value from the actual miles when there is one, else from the planned miles. The figure says "actual" when every value it used is actual, else "est.".
   - Example: a load with no earlier delivery by the same truck has no actual empty miles. Its all-mile RPM then uses the actual loaded miles plus the planned empty miles and says "est.". Its loaded RPM says "actual".
7. **Route map** in the load card and in the form behind "Show route":
   - Every stop has a numbered marker with its type (P for pickup, D for delivery), and the road line runs between them in order.
   - The empty leg from the previous drop, if known, is drawn in a lighter dashed style.
   - The map fits all stops, and clicking a marker shows the place's name and address.
   - Apple Maps (MapKit JS) is used when configured, else MapLibre, with the same choice and fallback as `/live` (`chooseLiveMap`, `LiveMapSwitch`).

## Non-goals

- Truck routing (height, weight, hazmat). Apple has only automobile routing. The planned miles are a good estimate, not a truck-legal route.
- Paying drivers by actual miles (decision 360).
- Combined trips and partials (point 5, group 3).
- Reports by miles, deadhead percentage and dispatcher comparison (point 7, group 4). This group only provides the columns and the numbers they need.
- Changing existing loads' miles. Old loads keep their stored miles. No back-fill job, and the actual miles are filled only for loads delivered after the release. The builder may add a one-off script for recent loads if it is cheap, but it is not required.
- Google Maps, Census geocoder changes. "Find coordinates" in the place form stays as it is.

## Anti-goals

These would make it a failure even if it works:

- A dispatcher's typed miles silently replaced by an estimate or an odometer value.
- A pay amount on an existing settlement changing.
- The Apple key, a load number, a customer's name or a person's name going to Apple. Only the typed search text and coordinates go out.
- The load form becoming slow. Suggestions and the route never block typing or saving. If Apple is slow or down, the form works exactly as today with saved places and straight-line miles.
- Two places for one address in a room because suggestions were picked twice.

## Constraints

- Project rules (`AGENTS.md`), in particular:
  - the layer order (migration with RLS, types, pure logic with tests, actions with guards, screen, seed, e2e);
  - `assertModule` first in every action, `ActionError` only, `recordAuditEvent` on success;
  - every read filtered by the active room's `organization_id`;
  - colours only through tokens;
  - English UI text, short, sentence case;
  - miles as `numeric(10,1)` with `_mi`;
  - `createAdminClient()` only in the allowed folders.
- Apple budget: 25,000 service calls a day per team, shared by MapKit JS, the live ETA and this work. `apple-distance.ts` already keeps a daily cap of 20,000 per process. The new calls go through the same token, cap, 429 back-off and host allow-list. Prefer one Apple client module over a second copy.
- Production holds the company's data. The schema changes only by new migrations (next number after 0043), and applied migrations are never edited.
- `LOAD_LIST_COLUMNS` (`src/lib/loads/list.ts`) only gets the new columns that are stored on the load (actual miles). The computed RPMs come from stored columns, not per-row lookups.
- The status step rules (`advance_load` and `status-machine.ts`) are not changed. Actual miles read the stops' `arrived_at` and `departed_at`, which those rules already stamp.

## Approaches considered

1. **Server-side Apple (chosen, decision 351).**
   - Server actions call the Apple Maps Server API for autocomplete, search or geocode, and directions. The server caches the results and returns them to the browser.
   - Either map draws the returned line.
   - Pros: the key stays on the server, one budget, a cache shared by every user, and it works with the MapLibre fallback. The same road legs give the planned miles.
   - Cons: more server code.
2. **Browser-side MapKit JS search and directions.**
   - Pros: less server code.
   - Cons: works only when MapKit has loaded, gives the server no miles, and is hard to test. Rejected.
3. **Keep the Census geocoder and add a suggestion list from our own places only.**
   - Pros: cheaper.
   - Cons: no suggestions for new addresses and no road route, which is the heart of the request. Rejected.

## How it is built (decided parts)

### Apple client

Extend the server-only Apple module next to `apple-distance.ts`:
- Reuse `signServerToken`, the access-token cache, the daily cap, the back-off and `APPLE_MAPS_HOSTS`.
- Add three calls:
  - **Autocomplete:** typed text → up to 8 suggestions, limited to the US.
  - **Resolve:** a suggestion → structured address and coordinates.
  - **Directions:** an origin, a destination and automobile transport → the distance and the line's points.
- Check every response's shape and plausibility, as `apple-distance.ts` does (miles against the great circle). Never throw to callers: a failure is `null`.
- The exact endpoints and parameters must be checked against Apple's current documentation when planning: `/v1/searchAutocomplete`, `/v1/search` or `/v1/geocode`, `/v1/directions`.

### Road legs cache

New table `route_legs`, with the usual organization, RLS, `set_updated_at` and `prevent_org_change`:
- Keyed by room and the two endpoints rounded to 4 decimals.
- Holds the road miles, a simplified line (encoded or a capped list of points) and when it was fetched.
- A leg older than 90 days is fetched again when next needed. No hard deletes are needed: rows are overwritten in place.

This shares answers between users and server instances, so opening a load card does not call Apple again. The process-memory cache in `apple-distance.ts` cannot do that, because each server instance has its own memory.

### Place from a suggestion

- New action in `src/lib/actions/load-pickers.ts` (or next to it). Guard: `assertModule("loads", "edit")`.
- It resolves the suggestion, normalises the address and looks for a live place in the room with the same line1, city, state and ZIP. The check is done in the action, inside a lock per room and address, not by a unique index, because production may already hold duplicate places. It reuses that place, or inserts a new one and records the audit event.
- Name: the point of interest name Apple returns (for example a warehouse). Otherwise "line1, City, ST".
- Time zone: `timezoneForState(state)`.
- The stop shows the place's zone, as today ("Window start (CT)"). For a state with two zones (the states marked in `src/lib/places/timezone.ts`), the stop also shows a "Change" link. The link opens the place to correct the zone.

Decided (362): a member with loads edit rights, even without places edit rights, can create a place this way.
- Today RLS lets only places edit rights insert into `places`, and `createAdminClient()` is not allowed in `load-pickers.ts`. So a new migration adds a `security definer` function that checks loads edit rights in the active room and inserts the place (or returns the existing one).
- The place is then a normal place, editable only by people with places rights.

Decided (361): a suggestion that is only a city or a ZIP (no street) does not create a place. Picking it narrows the search: its text goes into the field, and the list shows addresses and businesses there. Only an address or a business creates a place, so miles and the map always run to the door. `places.address_line1` stays required.

### Miles on save

`saveLoad` today computes `estimateLoadedMiles` and `estimateEmptyMiles` from coordinates (straight line × 1.2). It becomes:
- road legs from `route_legs`, or from Apple on a miss;
- each missing leg falls back to straight line × 1.2;
- the same "typed value is kept" comparison as today.

Who computes the estimate (builder check, decided):
- **The server owns the estimate.** The form no longer computes straight-line miles itself.
- When the stops change, the form asks a server action for the road miles. The call waits for a pause in editing and uses the same time budget, and the form shows the result in the miles fields (`miles-fields.tsx`) as "est.".
- **"Estimated" follows whether a person touched the field, not whether two numbers match.** The form already sends `*_touched`.
  - If the field was not touched, `saveLoad` ignores the posted number, computes the road miles again and stores them as estimated.
  - If the field was touched, the typed number is stored and is not estimated.
  - A small difference between the form's preview and the saved value (a cache miss, Apple down) is therefore harmless.
- **Recalculation on save happens only for loads that are not delivered yet.** On a delivered, invoiced or cancelled load, a stop edit keeps the stored miles, so a settlement draft built from `loaded_mi` and `empty_mi` cannot change because of this work.


Apple calls while saving must have a short time budget, like the live ETA's 2.5 s. When the budget runs out, the rest of the legs use the fallback, so saving is never slow.

### Actual miles from the odometer

- Two new columns on `loads`:
  - `actual_loaded_mi` and `actual_empty_mi`, `numeric(10,1)`;
  - `actual_mi_source`, either `odometer` or `manual`, or a pair of flags.
- When the load becomes delivered, a server step asks Samsara for the truck's odometer near the needed moments. This uses the vehicle stats history (OBD odometer, else GPS odometer), the same values the sync reads in `src/lib/telematics/samsara.ts`.
- A reading counts only if it is within a set window of the moment, for example 30 minutes. The difference must be positive and plausible against the planned miles, for example between 0.5× and 3×.
- If it fails, the fields stay empty. It never blocks delivering.
- A late retry (for example in the telematics sync cron) fills loads delivered in the last 7 days that still have no actual miles and no manual value.
- The Samsara history endpoint and its limits must be checked against Samsara's documentation when planning.

### Route map component

- A shared map component used in the load card and the form. It takes the stops (coordinates, type, sequence, name) and the legs (line or null).
- It reuses the `/live` map stack: `chooseLiveMap`, `mapkit-loader.ts`, `map-theme.ts` and the marker styles. The route uses the `--route` token. A dashed leg means "straight line, no road route".
- In the form, "Show route" calls a server action with the stops' place ids. The action returns the legs, and the map renders below the stops editor. The map stays hidden until the button is pressed.

### Where numbers show

- **Load card:** miles line "Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi". When actual miles exist, the actual line follows ("Actual 1,262 + 91 = 1,353 mi"). Then "RPM $2.41 loaded · $2.26 all-mile (actual)". The route map block "Route" comes after the stops.
- **Loads list:** optional columns "Total mi", "All-mile RPM", "Actual mi". They are hidden by default and chosen in "Columns".

## Left to the builder

- Exact Apple and Samsara endpoints, parameters, response parsing and rate limits, checked against current documentation.
- The line format in `route_legs` and how much to simplify it.
- The pause before suggestions, the suggestion count and the exact markup of the combined picker (it extends `ComboBox`).
- The odometer window and the plausibility bounds, as named constants with tests.
- The column names for the actual miles source.
- Seed: a few demo loads with actual miles and road legs (fictional data), so the card and list show the new numbers locally without Apple keys.
- e2e: suggestions and directions are faked on the server (the same approach as the existing Apple tests use for `fetch`). No real Apple calls in tests.
- Documentation: `docs/deployment.md` notes the new Apple calls under the same keys. If `TMS_ROAD_ETA=off` turns the live ETA off, the builder decides whether a similar switch covers these calls. Recommended: one switch for all server Apple calls.
