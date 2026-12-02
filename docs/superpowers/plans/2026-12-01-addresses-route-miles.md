# Addresses, route map, road miles and RPM: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apple address suggestions in a stop's Place field, a road route map, road planned miles, odometer actual miles, total miles and all-mile RPM.

**Architecture:**
- **Apple:** every call goes through the server. One shared Apple client (token, daily cap, back-off) serves the live ETA, search and directions.
- **Road legs:** cached per room in `route_legs`.
- **Planned miles:** the server owns them, and the form asks the server for them.
- **Actual miles:** filled from Samsara odometer history after delivery, by a best-effort step and a sweep in the telematics cron. A person can always override them.

**Tech stack:** Next.js 16 App Router, Supabase (Postgres, RLS), TypeScript, Vitest, Playwright, MapKit JS and MapLibre (both already in use).

**Spec:** `docs/superpowers/specs/2026-12-01-addresses-route-miles-design.md` (approved, decision 363). Read it before any task.

## Global constraints

- `AGENTS.md` applies in full. Before any Next.js code, read the relevant page in `node_modules/next/dist/docs/` (Next 16; `after()` for task 9).
- **No commits and no pushes.** At the end of each task, list the changed paths in the task report. The coordinator makes the snapshot.
- The base is commit b3eb644 and later on `feat/date-field`. The new migration is `supabase/migrations/20261201100000_0044_route_miles.sql`. Applied migrations are never edited.
- Miles are `numeric(10,1)` with the `_mi` suffix. Money is integer cents. Times are `timestamptz`.
- Server actions:
  - the guard is the first line;
  - only `ActionError(code)` is thrown;
  - `recordAuditEvent` runs on success;
  - every read is filtered by the active room's `organization_id`.
- `createAdminClient()` is used only in `src/lib/telematics/` (odometer) and `scripts/`.
- UI text is English, short, sentence case, with no exclamation marks. Colours come from `src/app/globals.css` tokens only. The route line uses `--route`.
- No new runtime dependency.
- No real Apple or Samsara calls in tests. Inject `fetch`, as `apple-distance.test.ts` does.
- Pay never changes: `src/lib/payroll/calc.ts` keeps reading `loaded_mi` and `empty_mi` (decision 360).
- Named constants:
  - `ROUTE_LEG_TTL_DAYS = 90`
  - `ROUTE_BUDGET_MS = 2500`
  - `SUGGEST_MIN_CHARS = 3`
  - `SUGGEST_LIMIT = 8`
  - `ODOMETER_WINDOW_MIN = 30`
  - `ODOMETER_MIN_RATIO = 0.5`
  - `ODOMETER_MAX_RATIO = 3`
  - `ACTUAL_SWEEP_DAYS = 7`
  - `LINE_MAX_POINTS = 300`

## Review focus

1. **Apple down or slow while saving.** The save still finishes within about 3 s, with straight-line × 1.2 legs, and stays "est.". Test: task 6, `saves with fallback legs when Apple times out`.
2. **The same Apple address picked twice, also at the same moment.** One place, not two. Test: task 1, an RLS or SQL case calling `create_place_from_suggestion` twice with the same address returns the same id, plus the lock.
3. **A delivered load whose stop is edited.** Untouched miles keep the stored value and the stored estimated flag. Test: task 6, `keeps stored miles on a delivered load`.
4. **An odometer that resets, or a reading far from the moment.** No actual miles are written. Tests: task 9, `rejects negative difference`, `rejects reading outside window`, `rejects implausible ratio`.
5. **A typed actual value.** The sweep never overwrites it, and clearing the field hands it back to the odometer. Test: task 9, `sweep skips manual`, and task 10, `clearing actual miles returns to automatic`.

---

### Task 1: Migration 0044, types and RLS cases

**Files:**
- Create: `supabase/migrations/20261201100000_0044_route_miles.sql`
- Modify: `src/types/database.ts` (regenerate or hand-add the new columns, table and functions, as the file is maintained today)
- Modify: `scripts/qa-rls.cases.mjs`

**Interfaces, produces:**
- **`loads` columns:**
  - `actual_loaded_mi numeric(10,1)` and `actual_empty_mi numeric(10,1)`, each null or between 0 and 10000;
  - `actual_mi_manual boolean not null default false`;
  - `actual_mi_checked_at timestamptz`, the last odometer attempt, so the sweep does not retry for ever.
- **`load_list` view:** redefined from its latest definition in `20261130120000_0042_dispatchers.sql`. The same columns, plus `empty_mi`, `empty_mi_estimated`, `actual_loaded_mi`, `actual_empty_mi` and `actual_mi_manual` at the end. `create or replace view` only allows new columns at the end.
- **Table `route_legs`:**
  - columns: `id`, `organization_id`, `from_lat numeric(8,4)`, `from_lng numeric(8,4)`, `to_lat numeric(8,4)`, `to_lng numeric(8,4)`, `road_mi numeric(10,1)` (null means Apple had no route), `line jsonb` (an array of `[lat,lng]`, at most `LINE_MAX_POINTS`), `fetched_at timestamptz not null`, `created_at`, `updated_at`;
  - unique on `(organization_id, from_lat, from_lng, to_lat, to_lng)`;
  - RLS: select for `view_org_ids('loads')`, insert and update for `edit_org_ids('loads')`, no delete;
  - triggers `set_updated_at` and `prevent_org_change`.
- **`create_place_from_suggestion(p_org uuid, p_place jsonb) returns table (id uuid, created boolean)`:**
  - `security definer`, `search_path ''`;
  - raises 42501 unless `p_org in (select public.edit_org_ids('loads'))`;
  - `p_place` keys are `name`, `address_line1`, `city`, `state`, `zip`, `lat`, `lng` and `timezone`;
  - takes `pg_advisory_xact_lock(hashtext(p_org::text || '|' || normalized address))`, where the normalized address is lower-case, has single spaces and is trimmed: line1, city, state and the first 5 characters of the ZIP;
  - returns the oldest live place with the same normalized address, or inserts one.
- **Loads update policy:** the existing one already allows the manual actual miles for loads edit rights. Check this; if it does not, add `set_load_actual_miles(p_org, p_load_id, p_loaded, p_empty)` with the same guard.

- [ ] **Step 1: Write the RLS cases**

The cases go in `qa-rls.cases.mjs`, in the file's own style:
- `route_legs`: a member of another room sees and writes nothing.
- A view-only member can select but not insert.
- `create_place_from_suggestion`:
  - a member with loads edit rights and no places rights gets a place;
  - a loads view-only member gets 42501;
  - two calls with the same address in different case and spacing return the same `id`, and the second has `created = false`.

- [ ] **Step 2:** Write the migration. Check it with `npm run db:reset`, which the e2e and QA runs are free to use from b3eb644 on.

Expected: the reset finishes with no error.

- [ ] **Step 3:** Run `npm run qa:rls`.

Expected: all cases pass, the new ones included.

- [ ] **Step 4:** Update `src/types/database.ts`. Run `npm run typecheck`.

Expected: no errors.

---

### Task 2: Shared Apple client

**Files:**
- Create: `src/lib/maps/apple-client.ts`
- Modify: `src/lib/maps/apple-distance.ts` (it keeps its exports; move the token, daily cap, back-off, `appleGet` and `retryAfterMs` out of it)
- Test: `src/lib/maps/apple-client.test.ts`. The existing `apple-distance.test.ts` must pass unchanged.

**Interfaces, produces:**
- `export interface AppleCallOptions { fetch?: typeof fetch; now?: () => number; env?: Env; signal?: AbortSignal; requestTimeoutMs?: number; dailyCalls?: number }`
- `export type AppleResult = { ok: true; body: unknown } | { ok: false; status: string }`
  - `status` is one of `"off"`, `"429"`, `"daily_budget"`, `"timeout"`, an HTTP code or `"bad_body"`.
- `export async function appleCall(path: string, query: Record<string, string>, o?: AppleCallOptions): Promise<AppleResult>`
  - never throws;
  - one daily counter and one back-off per process, shared with `roadMiles`;
  - only `APPLE_MAPS_HOSTS`;
  - a 401 drops the cached access token.
- `export function appleServerEnabled(env?: Env): boolean`. This is today's `roadEtaEnabled`, kept as an alias. One switch, `TMS_ROAD_ETA=off`, turns off every server Apple call (spec: "Recommended: one switch").
- `export function resetAppleClientState(): void`. `resetRoadMilesState` calls it.

- [ ] **Step 1: Write the tests**

- `appleCall returns off without keys`
- `counts one daily budget across roadMiles and appleCall`: with `dailyCalls: 1`, a `roadMiles` call, then `appleCall` returns `{ ok: false, status: "daily_budget" }`
- `honours 429 back-off`
- `refuses a host outside APPLE_MAPS_HOSTS`

- [ ] **Step 2:** Run `npx vitest run src/lib/maps`. The new tests fail.

- [ ] **Step 3:** Implement. `etaBatch` in `apple-distance.ts` calls `appleCall("/v1/etas", …)`.

- [ ] **Step 4:** Run `npx vitest run src/lib/maps`.

Expected: everything passes, the old `apple-distance` tests included.

---

### Task 3: Apple search and directions

**Files:**
- Create: `src/lib/maps/apple-search.ts` and `src/lib/maps/apple-directions.ts`
- Tests: `src/lib/maps/apple-search.test.ts` and `src/lib/maps/apple-directions.test.ts`, with fixture bodies under `src/lib/maps/fixtures/`

First check the current Apple Maps Server API documentation:
- `/v1/searchAutocomplete`, with `resultTypeFilter`, `limitToCountries=US` and `lang=en-US`;
- resolving a completion, through `completionUrl` or `/v1/search`;
- `/v1/directions`, with `transportType=Automobile`, distance in meters and the route's step paths.

Write what was verified as a comment at the top of each file.

**Interfaces, produces:**
- `export type SuggestionKind = "address" | "area"`
  - `area` is a city, ZIP, county or state with no street (decision 361).
- `export interface AddressSuggestion { kind: SuggestionKind; label: string; detail: string; ref: string }`
  - `ref` is an opaque string the server can resolve, such as the completion's query or URL. It is at most 500 characters and is checked by `isSuggestionRef`.
- `export interface ResolvedAddress { name: string | null; line1: string; city: string; state: string; zip: string | null; lat: number; lng: number }`
- `export function parseAutocomplete(body: unknown): AddressSuggestion[]`
  - pure;
  - drops results outside the US;
  - at most `SUGGEST_LIMIT`.
- `export function parsePlace(body: unknown): ResolvedAddress | null`
  - pure;
  - null without a street line;
  - null when the state fails `isUsState`, when the ZIP does not match `^\d{5}(-\d{4})?$` (the ZIP is dropped, not the place), or when the coordinates are outside the places bounds (`src/lib/places/model.ts`).
- `export async function addressSuggestions(q: string, o?: AppleCallOptions): Promise<AddressSuggestion[]>`
  - returns `[]` below `SUGGEST_MIN_CHARS`, when off, or on failure.
- `export async function resolveSuggestion(ref: string, o?: AppleCallOptions): Promise<ResolvedAddress | null>`
- `export interface RoadLeg { miles: number; line: [number, number][] }`
- `export async function roadLeg(from: LatLng, to: LatLng, o?: AppleCallOptions): Promise<RoadLeg | null>`
  - miles pass `plausibleMiles` from `apple-distance.ts`;
  - the line is simplified to at most `LINE_MAX_POINTS`.
- `export function simplifyLine(points: [number, number][], max: number): [number, number][]`
  - pure;
  - keeps the first and the last point;
  - keeps the order.

- [ ] **Step 1: Write the tests**
  - `parseAutocomplete` with fixtures:
    - a street address gives `kind: "address"`;
    - "Dallas, TX" and "75261" give `kind: "area"`;
    - a Canadian result is dropped;
    - more than 8 are cut to 8.
  - `parsePlace`:
    - a warehouse with a name gives a `name`;
    - a bare street gives `name: null`;
    - a city-only result gives `null`;
    - a bad ZIP gives `zip: null`.
  - `roadLeg`:
    - 1 609 344 m returns 1000.0 miles when plausible;
    - an implausible distance returns `null`;
    - a 429 returns `null`.
  - `simplifyLine`:
    - 1 000 points become at most 300;
    - the first and the last point are kept.
- [ ] **Step 2:** Run `npx vitest run src/lib/maps`. The new tests fail.
- [ ] **Step 3:** Implement on top of `appleCall`.
- [ ] **Step 4:** Run `npx vitest run src/lib/maps`. Everything passes.

---

### Task 4: Pure route and RPM logic

**Files:**
- Create: `src/lib/loads/route.ts` and `src/lib/loads/route.test.ts`
- Modify: `src/lib/loads/miles.ts` (export `straightLegMiles(a: LatLng, b: LatLng): number`, the great circle × `ROAD_FACTOR` rounded to 0.1, used by both estimates)
- Modify: `src/lib/loads/money.ts` and `src/lib/loads/money.test.ts`

**Interfaces, produces:**
- `export interface RouteStop { lat: number | null; lng: number | null; stop_type: "pickup" | "delivery"; sequence: number; name: string }`
- `export interface PlannedLeg { from: LatLng; to: LatLng; miles: number; line: [number, number][] | null; road: boolean; empty: boolean }`
- `export function legPairs(stops: readonly RouteStop[], lastDrop: LatLng | null): { from: LatLng; to: LatLng; empty: boolean }[]`
  - consecutive stops with coordinates, in order;
  - the empty leg comes first: the last drop to the first pickup, when both are known.
- `export function plannedLegs(pairs: ReturnType<typeof legPairs>, road: (RoadLeg | null)[]): PlannedLeg[]`
  - a leg with no road answer gets `straightLegMiles` and `road: false`.
- `export function plannedMiles(legs: readonly PlannedLeg[], stops: readonly RouteStop[]): { loaded_mi: number | null; empty_mi: number | null }`
  - loaded is null when any stop has no coordinates, as today's `missing`;
  - each total is rounded to 0.1 and capped by `MAX_ESTIMATED_MI`.
- `export interface RpmInput { rate_cents: number; loaded_mi: number | null; empty_mi: number | null; actual_loaded_mi: number | null; actual_empty_mi: number | null }`
- `export interface Rpm { loaded: string | null; loadedActual: boolean; allMile: string | null; allMileActual: boolean; totalMi: number | null; totalActual: boolean }`
- `export function loadRpm(i: RpmInput): Rpm` in `money.ts`
  - every value is actual when present, else planned;
  - a `*Actual` flag is true only when every value it used is actual;
  - all-mile uses empty + loaded; a missing empty counts as 0 only when both empties are null;
  - the format is the same as `loadRatePerMile` (`"$2.41/mi"`).
- `loadRatePerMile` stays for its callers, or becomes `loadRpm(...).loaded`. Pick one and keep the money tests passing.

- [ ] **Step 1: Write the tests**
  - `legPairs`:
    - the empty leg comes first;
    - a stop without coordinates breaks the leg on both sides.
  - `plannedLegs`: falls back to straight miles for a null road leg.
  - `plannedMiles`:
    - sums the loaded legs only;
    - the empty value comes from the empty leg.
  - `loadRpm`:
    - spec example: actual loaded 1262, no actual empty, planned empty 85, rate 300000 cents. The loaded RPM is actual, `"$2.38/mi"`. The all-mile RPM is `"$2.22/mi"` (300000 / 1347) with `allMileActual: false`;
    - everything actual sets every flag to true;
    - no miles gives nulls.
- [ ] **Step 2:** Run `npx vitest run src/lib/loads`. The new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/lib/loads`. Everything passes.

---

### Task 5: Route service with the `route_legs` cache

**Files:**
- Create: `src/lib/loads/route-server.ts` (`import "server-only"`) and `src/lib/loads/route-server.test.ts`

**Interfaces:**
- Consumes: `roadLeg` (task 3), `legPairs` and `plannedLegs` (task 4), the `route_legs` table (task 1).
- Produces: `export async function routeFor(supabase: SupabaseClient, organizationId: string, stops: readonly RouteStop[], lastDrop: LatLng | null, o?: { budgetMs?: number; write?: boolean; call?: AppleCallOptions; now?: () => number }): Promise<PlannedLeg[]>`
  - It reads the cached legs of the room in one query, filtered by `organization_id` and the rounded endpoints.
  - A leg older than `ROUTE_LEG_TTL_DAYS` counts as a miss.
  - Misses go to `roadLeg` in parallel, at most 4 at a time, within `budgetMs` (default `ROUTE_BUDGET_MS`). Anything late is treated as no answer and is not written.
  - With `write` (default true), it upserts the answers, including `road_mi = null` for "Apple has no route".
  - It never throws: a database error is logged and treated as a miss.

- [ ] **Step 1: Write the tests** (fake Supabase client, fake fetch)
  - `uses cached legs without calling Apple`
  - `refetches a leg older than 90 days`
  - `writes new legs`
  - `returns straight legs when Apple times out`
  - `filters reads by organization_id`
- [ ] **Step 2:** Run `npx vitest run src/lib/loads/route-server.test.ts`. The tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. The tests pass.

---

### Task 6: Server-owned planned miles in the form and in `saveLoad`

**Files:**
- Create: `src/lib/actions/load-route.ts` and its test
- Modify:
  - `src/lib/actions/loads.ts`: the estimate block at about lines 243–265, and the loading of `before` for its status
  - `src/lib/loads/form-model.ts`
  - `src/lib/loads/form-model.test.ts`
  - `src/components/loads/miles-fields.tsx`
  - `src/components/loads/load-form.tsx`, where the model gets the server estimate

**Interfaces:**
- Produces: `export async function estimateLoadRoute(input: { stops: { place_id: string; stop_type: "pickup" | "delivery" }[]; truck_id: string | null; load_id: string | null }): Promise<{ loaded_mi: number | null; empty_mi: number | null; legs: PlannedLeg[] }>`
  - guard `assertModule("loads", "edit")`, read-only, no audit;
  - it reads the places by id in the room and the truck's last drop as today's options do, excluding `load_id`'s own stops, then calls `routeFor`;
  - at most 20 stops, otherwise it throws `ActionError("invalid")`.
- `form-model.ts`:
  - The client no longer estimates. `reestimate(m, est)` takes `est: { loaded_mi: number | null; empty_mi: number | null } | null`. Untouched fields take `est` values, and `null` means "pending": the field keeps its value and shows the hint `"Calculating…"`.
  - `ESTIMATE_HINT` stays for untouched fields that hold an estimate.
  - The no-coordinates hints stay: they are computed from the places in the model, with no maths.
- `miles-fields.tsx`: when the stops or the truck change, it calls `estimateLoadRoute`, waiting 600 ms after the last change. Only the latest answer is applied. A rejected call keeps the fields as they are and shows the hint `"Could not estimate miles"`.
- `saveLoad`:
  - if `before` exists and its status is `delivered` or `cancelled`, or its billing status is not `none`, an untouched field keeps `before.load.*_mi` and its stored `*_estimated` flag;
  - otherwise an untouched field is recomputed with `routeFor` (budget `ROUTE_BUDGET_MS`), the posted number is ignored, and `*_estimated = value !== null`;
  - a touched field stores the posted number with `*_estimated = false`;
  - `*_touched` is read from the form (`loaded_mi_touched`, `empty_mi_touched`). Use the billing status value from `src/lib/loads/billing.ts`.

- [ ] **Step 1: Write the tests**
  - `form-model.test.ts`:
    - an untouched field follows `est`;
    - a touched field never changes;
    - `est` null keeps the value with "Calculating…";
    - clearing a typed field returns it to the latest `est`.
  - `loads` action test, in the style of the existing action tests:
    - `stores road miles for untouched fields`
    - `keeps typed miles`
    - `keeps stored miles on a delivered load`
    - `saves with fallback legs when Apple times out`, finishing in under 3000 ms with a fake clock
  - `load-route` test:
    - the guard runs first;
    - more than 20 stops throws `invalid`;
    - another room's place id is ignored.
- [ ] **Step 2:** Run `npx vitest run src/lib/loads src/lib/actions`. The new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`, then `npm run typecheck`. Everything passes.

---

### Task 7: Suggestions in the Place field and a place from a suggestion

**Files:**
- Modify:
  - `src/components/ui/combobox.tsx` and its test
  - `src/lib/actions/load-pickers.ts`
  - `src/components/loads/stops-editor.tsx`
  - `src/lib/loads/pickers.ts` (option builders)
- Test: `src/lib/actions/load-pickers.test.ts`, created or extended

**Interfaces:**
- `ComboOption` gains:
  - `group?: string`: a heading shown before the first option of each new group;
  - `refine?: boolean`: choosing it puts `label` into the input and searches again, instead of selecting.
- `searchLoadPlaces(q)` keeps its name. It returns the saved places (no `group`, as today), then up to `SUGGEST_LIMIT` Apple suggestions with `group: "Addresses from Apple Maps"`:
  - an address gets the value `"apple:" + ref`;
  - an area gets `refine: true`.
  - Apple is asked only from `SUGGEST_MIN_CHARS`. An Apple failure leaves only the saved places, never an error.
- `export async function placeFromSuggestion(ref: string): Promise<ComboOption>`:
  - guard `assertModule("loads", "edit")`;
  - `isSuggestionRef`, then `resolveSuggestion`;
  - a null answer throws `ActionError("address_not_found")`;
  - the name is `resolved.name ?? \`${line1}, ${city}, ${state}\``;
  - the time zone is `timezoneForState(state)`;
  - it calls the RPC `create_place_from_suggestion`;
  - if `created`, it calls `recordAuditEvent({ organizationId, entityType: "place", entityId: id, action: "create", payload: { name, source: "apple_suggestion" } })`;
  - it returns `placeOption(...)` of the place.
- `stops-editor.tsx`: an `onChange` with an `apple:` value calls `placeFromSuggestion` and sets the row's place to the result, showing the label "Adding address…" meanwhile. On an error the row keeps its old place and shows "Could not add this address".
  - Next to the zone line, a two-zone state (the list in `src/lib/places/timezone.ts`) shows a "Change" link to the place's edit page for users with places edit rights, and plain text for others.

- [ ] **Step 1: Write the tests**
  - Combobox:
    - a group heading appears once per group;
    - choosing a `refine` option sets the input text and starts a new search without calling `onChange`.
  - Pickers:
    - saved places come before the Apple ones;
    - an Apple failure returns the saved places only;
    - below 3 characters there is no Apple call.
  - `placeFromSuggestion`:
    - the guard comes first;
    - `address_not_found` for a city-only answer;
    - an audit row only when `created`;
    - the room comes from the session.
- [ ] **Step 2:** Run `npx vitest run src/components/ui src/lib/actions`. The new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`, then `npm run typecheck`. Everything passes.

---

### Task 8: Route map in the card and behind "Show route" in the form

**Files:**
- Create: `src/components/loads/route-map.tsx` (client) and `src/components/loads/route-map.test.tsx`
- Modify:
  - `src/components/loads/load-card.tsx`: a "Route" section after `LoadStops`
  - the card's page loader, which calls `routeFor(..., { write: false })` after its `requireModule("loads", "view")`, so view-only users read the cache and never write
  - `src/components/loads/load-form.tsx`: a "Show route" button under the stops editor that calls `estimateLoadRoute` and renders `RouteMap` with the returned legs

**Interfaces:**
- `export function RouteMap(p: { stops: RouteStop[]; legs: PlannedLeg[] }): ReactNode`
  - It picks Apple or MapLibre through `chooseLiveMap`, as `/live` does, and reuses `mapkit-loader.ts` and `map-theme.ts`.
  - Markers are numbered, with "P" or "D".
  - A road leg is a solid `--route` line, and `road: false` is dashed. The empty leg is dashed in a lighter style.
  - It fits all points. Clicking a marker shows the name.
  - With fewer than 2 points it shows the text "Not enough stops with coordinates to draw a route".
- The card section is titled "Route". If a cache read finds no legs, the card shows straight legs (`plannedLegs` with all null) and does not call Apple. The card never spends Apple calls on view.

- [ ] **Step 1: Write the test**

`route-map.test.tsx` checks the pure part: build the features from the props (export `routeFeatures(stops, legs)`). It asserts:
- the dashed flag for `road: false`;
- the marker labels "1 P" and "2 D";
- the empty-state text.

- [ ] **Step 2:** Run `npx vitest run src/components/loads/route-map.test.tsx`. It fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`, `npm run typecheck` and `npm run lint`. Everything passes.

---

### Task 9: Actual miles from the Samsara odometer

**Files:**
- Create: `src/lib/loads/actual-miles.ts` and its test (pure)
- Create: `src/lib/telematics/odometer.ts` and its test
- Modify:
  - `src/lib/telematics/types.ts` (an optional driver method)
  - `src/lib/telematics/samsara.ts` and `samsara.test.ts`
  - `src/lib/telematics/sync-core.ts` (a sweep call at the end of `runSweep`)
  - `src/lib/actions/loads.ts` (`advanceLoad`: on reaching `delivered`, `after(() => fillActualMiles(...))`)

First check the current Samsara documentation for the vehicle stats history endpoint (`/fleet/vehicles/stats/history`, types `obdOdometerMeters` and `gpsOdometerMeters`, the time window and its limits). Note the result at the top of `odometer.ts`.

**Interfaces, produces:**
- `TelematicsDriver.getOdometerHistory?(opts: { vehicleId: string; start: string; end: string; deadline?: Deadline }): Promise<{ at: string; miles: number; source: "obd" | "gps" }[]>`
- `export function odometerAt(readings: readonly { at: string; miles: number; source: "obd" | "gps" }[], at: string, windowMin = ODOMETER_WINDOW_MIN): number | null`
  - The nearest OBD reading within the window, else the nearest GPS reading, else null.
  - Never a mix of OBD and GPS for one difference: see `actualMiles`.
- `export function actualMiles(i: { loadedStart: number | null; loadedEnd: number | null; emptyStart: number | null; emptyEnd: number | null; plannedLoaded: number | null; plannedEmpty: number | null }): { actual_loaded_mi: number | null; actual_empty_mi: number | null }`
  - Each difference must be positive.
  - When the planned value is known, the difference must be within `[ODOMETER_MIN_RATIO, ODOMETER_MAX_RATIO] × planned`.
  - The result is rounded to 0.1.
- The moments:
  - loaded: the first pickup's `departed_at` to the last delivery's `arrived_at`;
  - empty: the same truck's previous delivered load's last delivery `departed_at` to this load's first pickup `arrived_at`.
  - The previous load is the latest by its last delivery `departed_at` before this load's first pickup `arrived_at`. Without one, the empty value is null.
- `export async function fillActualMiles(admin: SupabaseClient, organizationId: string, loadId: string, o?: { driver?: TelematicsDriver; now?: () => number }): Promise<"filled" | "skipped" | "failed">`
  - It skips when `actual_mi_manual`, when the load has no truck, when the truck has no telematics vehicle id, or when the room has no connection.
  - It always sets `actual_mi_checked_at`.
  - It writes only the values it found and never touches manual ones.
  - The update is filtered by `organization_id` and `id`, and checks the row count.
- `export async function fillRecentActualMiles(admin: SupabaseClient, o?: { now?: () => number }): Promise<number>`
  - It covers loads delivered within `ACTUAL_SWEEP_DAYS` with no manual value where an actual value is missing, and `actual_mi_checked_at` is null or older than 6 hours.
  - At most 50 per run, read in pages in an explicit order.

- [ ] **Step 1: Write the tests**
  - `actual-miles.test.ts`:
    - `computes loaded and empty`
    - `rejects negative difference`
    - `rejects implausible ratio`, with planned 500 and odometer difference 2000
    - `null empty without previous delivery`
  - `odometerAt`:
    - `rejects reading outside window`
    - `prefers obd`
  - `odometer.test.ts` (fake admin and fake driver):
    - `sweep skips manual`
    - `writes only found values`
    - `stamps checked_at on failure`
  - `samsara.test.ts`: parses the history fixture into readings.
- [ ] **Step 2:** Run `npx vitest run src/lib/loads/actual-miles.test.ts src/lib/telematics`. The new tests fail.
- [ ] **Step 3:** Implement.

`after()` comes from `next/server`; read its Next 16 page first. `advanceLoad` needs no new guard (it has its own). The fill is a background system write, like the telematics sync, so it has no audit row.

- [ ] **Step 4:** Run `npx vitest run` and `npm run typecheck`. Everything passes.

---

### Task 10: Manual actual miles, the card numbers and the list columns

**Files:**
- Modify:
  - `src/lib/actions/loads.ts`: a new `setActualMiles`
  - `src/components/loads/load-card.tsx` and `load-charges.tsx`: the miles line and RPM
  - `src/lib/loads/list.ts`: `LOAD_LIST_COLUMNS` gains `empty_mi`, `actual_loaded_mi`, `actual_empty_mi`
  - `src/components/loads/load-columns.tsx` and its test
- Create: `src/components/loads/actual-miles-dialog.tsx`, using `useFormAction`

**Interfaces:**
- `export async function setActualMiles(_prev: FormState, form: FormData): Promise<FormState>`
  - guard `assertModule("loads", "edit")` first;
  - fields `load_id`, `updated_at`, `actual_loaded_mi`, `actual_empty_mi`, each empty or a number from 0 to 10000 with one decimal;
  - both empty sets `actual_mi_manual = false`, clears the values and `actual_mi_checked_at`, and queues `after(() => fillActualMiles(...))` when the load is delivered;
  - any value sets `actual_mi_manual = true`;
  - the update is filtered by room and id with a check of the expected `updated_at`; a stale row gives `ActionError("stale")`, as the other load actions do;
  - audit `{ entityType: "load", action: "update", payload: { actual_loaded_mi, actual_empty_mi, actual_mi_manual } }`.
- Card text, exactly as in the spec's "Where numbers show":
  - `Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi`;
  - when actual values exist, `Actual 1,262 + 91 = 1,353 mi` (a missing part shows "—");
  - `RPM $2.41 loaded · $2.26 all-mile (actual)` or `(est.)` from `loadRpm`;
  - an "Edit actual miles" button for users with edit rights (`hasModuleAccess(session, "loads", "edit")`).
- List: optional columns "Total mi", "All-mile RPM" and "Actual mi", hidden by default, computed from the row's own columns with `loadRpm`. CSV export follows the existing column pattern.

- [ ] **Step 1: Write the tests**
  - Action:
    - the guard comes first;
    - `clearing actual miles returns to automatic`;
    - a typed value sets manual;
    - 10000.1 is rejected as a field error;
    - stale gives `stale`.
  - `load-columns.test.tsx`:
    - the three columns exist and are hidden by default;
    - the all-mile RPM cell for a row with actual loaded and planned empty shows "est.".
  - `load-card.test.tsx`: the miles line text for an estimated load and for an actual load.
- [ ] **Step 2:** Run `npx vitest run src/components/loads src/lib/actions`. The new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`, `npm run typecheck` and `npm run lint`. Everything passes.

---

### Task 11: Seed, e2e and the deployment notes

**Files:**
- Modify: a seed step under `scripts/seed-steps/`, either the loads step or a new `route-miles` step in the existing order. It holds fictional `route_legs` for 3 demo lanes and actual miles on 2 delivered demo loads, one with `actual_mi_manual = true`.
- Modify: `e2e/loads.spec.ts`. The server-side fake of Apple goes through the existing test switch for Apple; if there is none, add `TMS_APPLE_FAKE=1`, read only when `NODE_ENV !== "production"`, which serves the fixtures from task 3.
- Modify: `docs/deployment.md`. It says the new Apple calls use the same keys and that `TMS_ROAD_ETA=off` turns them all off, and it adds the release note for migration 0044 (migrations first, then the app).

- [ ] **Step 1: Write the e2e tests**
  - In a new load, type "Dallas" in a stop and see the heading "Addresses from Apple Maps". Choose the fake address: the stop shows the new place and its zone.
  - Choose the area suggestion: the input text changes and no place is created.
  - The card shows "Route" and the miles line with "Total".
  - "Edit actual miles": type 1,000 and save. The card shows "Actual" and "(actual)" next to the all-mile RPM if the empty value is actual too, else "(est.)".
- [ ] **Step 2:** Run `npm run e2e -- e2e/loads.spec.ts`.

Expected: pass. The run resets the local database, which is free from b3eb644 on.

- [ ] **Step 3:** Run `npm run qa`.

Expected: lint, typecheck, test, build, qa:rls and e2e all pass.
