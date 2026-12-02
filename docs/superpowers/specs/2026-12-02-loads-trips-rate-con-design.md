# Load search, duplicate, FCFS, rate confirmation draft, trips (group 3: points 3, 5)

Date: 2026-12-02. Requests: `docs/requests/2026-11-30-colleague-13-points.md`, sections 3 and 5. Owner decisions 381 (rate confirmation read by the Claude API, Haiku, paid per document; the result is a draft the dispatcher checks and saves) and 382 (a trip has one shared order of stops; planned miles, the route and RPM follow it). Owner's note of 2026-12-02: one Anthropic API key for all rooms, old and new, set by the platform admin.

## Why

A dispatcher builds every load by hand from the broker's rate confirmation: customer, reference, rate, every stop with address and window. Many loads repeat (same lanes), and some are partials carried together on one truck. Today a repeat load is typed again, a FCFS stop is faked with a window, and two partials on one truck each count the same road twice, so pay per mile, RPM and the miles reports overstate the trip.

Success:
- a new load from a rate confirmation takes a check and a save, not ten minutes of typing;
- a repeat load is one click;
- two or three partials on one truck show one route, one trip mileage, trip revenue and RPM, and each load keeps its own number, broker, documents and billing;
- the sum of the loads' miles equals the miles the truck drives.

Anti-goals:
- a load saved from the document without a person checking it;
- a document-reading cost the company cannot see or cap;
- the API key visible to rooms, in logs or in the browser;
- a trip edit that changes the miles, and so the pay, of a load already driven.

## Approaches

1. **Chosen: the trip as its own room record, loads keep their own rows.** `trips` groups 2 to 5 loads; a separate order table holds the shared stop order; each load's `loaded_mi` and `empty_mi` become its share of the trip's legs. Pay, billing, reports and the driver app keep reading per-load columns and stay correct.
2. One load with several brokers. Breaks billing (one invoice per broker), documents and the load number per broker.
3. Trips as a tag only (same trip number, nothing shared). Easy, but miles double-count, which is what point 5 asks to fix.

For the rate confirmation: the Anthropic TypeScript SDK (`@anthropic-ai/sdk`, new runtime dependency) with the PDF sent as a document block and structured output (`output_config.format` with a JSON schema). Model `claude-haiku-5-5` (decision 381). No storage staging: the browser sends the file to a server action and keeps it to attach after the save.

## Point 3

### A. Search by dispatcher

`dispatcher_name` joins the loads list search columns (`src/lib/loads/list.ts`, `search`). The hint becomes "Search by load, customer, city, driver, dispatcher or unit, then press Enter". The trip number (part E) also joins the search.

### B. Duplicate load

- The load card gets "Duplicate" for a user with loads "edit".
- It opens the new-load form filled from the source load: customer, load type, dispatcher, sales rep, commodity, weight, notes, charges, and the stops (type, place, FCFS, reference, notes) in order.
- Not copied: the broker's number, driver, truck, trailer, appointment dates, status, documents, actual miles, the trip. Stop dates are empty and required, as on a new load (my call: a repeated lane almost never repeats the date).
- Planned miles are recalculated from the stops as on any new load.
- Nothing is saved until "Save": the existing create action does the save and the audit. The source load of an archived or another room's id is not found (the form opens empty with "Load to copy not found").

### C. FCFS stops

- `load_stops.fcfs boolean not null default false`.
- In the stops editor each stop has "Appointment" or "FCFS". For FCFS the window means the receiving hours: start required, end optional, in the place's time zone as today.
- The card, the list's stop text, the driver app and the planner show "FCFS 8:00 AM–3:00 PM" instead of the appointment window.
- Lateness warnings (`warnings.ts`) treat a FCFS stop as late only after the window's end (or the start's day end without an end). A builder task: find each place that reads the window as an appointment.

### D. Load draft from a rate confirmation

The key:
- One platform secret `anthropic_api_key` in Vault, for all rooms. New service-role functions `set_platform_secret`, `get_platform_secret`, `has_platform_secret` (the room secret functions of 0009 are the pattern).
- New platform page "Settings" (`/platform/settings`) with "Anthropic API key": shows set or not set, "Replace", "Remove". The value is never shown back. Guard `requirePlatform()`, audit event on change (never the value).
- Without a key the button below is hidden in every room.

Reading:
- The new-load form gets "Fill from rate confirmation" (user with loads "edit"). The dispatcher picks one PDF, JPEG or PNG, up to 4 MB (the server action body limit is raised to 4 MB; the Vercel limit is 4.5 MB).
- Server action `readRateConfirmation(formData)`: `assertModule("loads", "edit")` first, then the room; checks the file's bytes (`file-check.ts`); checks the room's daily limit; calls the model; returns the draft. It changes no load, so no load audit; every call is logged (below).
- The model gets the document and a fixed instruction: extract only what is printed, leave a field empty when it is not there, never guess. Output schema (all fields optional): broker name, broker MC number, broker's load number, commodity, weight (lb), total rate and its lines (linehaul, fuel surcharge, other with description), and the stops in order, each with type, company name, address line, city, state, ZIP, date, start time, end time, FCFS, reference number, notes.
- A pure function turns the model's output into the form's draft and validates every value (state codes, ZIP, amounts to cents, weight bounds, dates as MM/DD/YYYY with 12-hour times). A value that fails is dropped and listed.

Filling the form:
- Customer: matched among the room's live customers by MC number, else by name (case and punctuation ignored). Not matched: the field stays empty with "Broker on the document: <name>, MC <n>. Not found in customers".
- Each stop's place: matched among the room's live places by the normalized address (the rule of `create_place_from_suggestion`). Not matched: the stop's place field opens the address search pre-typed with the document's address; the dispatcher picks the suggestion (the existing flow creates the place).
- Times are read as the place's local time.
- The form shows a note above it: "Filled from <file name>. Check every field before saving", plus the list of what was not read or not matched.
- On save the file is attached to the new load as "Rate confirmation" through the existing upload. A failed attach leaves the load saved and says "Load saved. The rate confirmation was not attached".

Cost and limits:
- New table `rate_con_reads`: room, member, time, file size, pages if known, outcome (`ok`, `refused`, `failed`, `limit`), input and output tokens. Service-role insert; read with loads "view" in the room. Standard columns, RLS.
- At most 100 reads per room per day (UTC), counted from that table (my call: about 20 cents a day at Haiku prices for a typical document; a guard against a loop, not a budget).
- The platform Settings page shows reads and tokens per room for the last 30 days.
- Errors: no key, limit reached, model refused, a timeout (30 seconds), a document the model could not read: each a fixed message on the form; the form keeps what was typed.

## Point 5: trips

### E. The trip

New table `trips`:
- `trip_number` (`T` + the load number pattern, issued by the database), `notes`, `archived_at`, standard columns, RLS, triggers;
- `loads.trip_id uuid null` (composite foreign key in the room).

New table `trip_stop_order`: `trip_id`, `stop_id` (unique), `position`; standard columns, RLS. This is the shared order of decision 382.

Rules (checked in pure logic and in the database functions that write them):
- A trip has 2 to 5 loads (my call: the request says 2–3; 5 leaves room without making the screen a list).
- Its loads have the same driver and truck, or none yet.
- A load is in at most one trip; a cancelled or archived load leaves its trip.
- The shared order keeps each load's own order: a load's stops stay in their sequence, so a pickup is always before its delivery.
- Stops already departed are fixed: nothing moves before them, and a new stop goes after them. So the legs already driven never change.

Creating and changing:
- On the loads list, selected loads get "Combine in trip" (user with loads "edit"). The default order is by appointment start.
- The trip panel (`/loads?trip=<id>`) shows the shared order with "Move up" and "Move down", the trip's loads, the route map of the whole chain, the trip's totals, "Add load", "Remove from trip".
- A trip left with one load ends: the load leaves it and the trip is archived.
- Changing the driver or truck on one load of a trip changes it on every load of the trip, in the same save, with an audit event per load.
- Each load keeps its own status, stops, documents, charges, invoice and pay row.
- A database function writes the order and the miles in one transaction, under a lock on the trip.

### F. Miles without double counting

The trip's route is its stops in the shared order; the empty leg is from the truck's previous delivery to the trip's first pickup. Road miles come from the existing route logic (Apple, or the straight line × 1.2).

Each leg's miles go to loads:
- a loaded leg (one or more loads on board) is split equally among the loads on board (my call: simple, and the sum is exact);
- an empty leg (nothing on board) goes to the empty miles of the load picked up at its end.

So each load's `loaded_mi` and `empty_mi` are its shares, and the loads' sum is the trip's miles. Pay per mile, the payroll week and the miles reports keep reading the load columns and now count each mile once.

In a trip, the load's own miles fields are read-only with "From trip T-2612-00004". The dispatcher may type the trip's loaded or empty total on the trip panel; it is split in the same proportion as the computed shares. The shares are recalculated whenever the order, a stop or the membership changes, but only for loads not yet delivered (the departed-stops rule keeps delivered loads' legs unchanged anyway).

Actual miles (0044): the odometer reads the whole chain (first pickup's departure to the last delivery's arrival, and the empty leg before it) once per trip, and splits it in the planned shares' proportion. A typed actual value is entered for the trip and split the same way.

### G. Revenue and RPM

- Trip gross = the sum of its loads' charges; trip RPM loaded = the loads' rate basis over the trip's loaded miles; all-mile RPM over loaded plus empty. Actual miles when complete, else planned, labelled as today.
- The trip panel shows each load's gross, miles share and RPM, and the trip's totals.
- The load card shows "Trip T-…" with a link to the panel and the trip's RPM next to the load's.
- The loads list gets an optional "Trip" column. Reports by trip are not in this group (point 7 is in group 4).

### H. Edge rules (my calls after the builder check)

- **The driver and the shared order.** `advance_load` and the status machine are not changed: the shared order is the plan, not a lock on the driver. The driver app shows "Trip stop 2 of 5" on each stop of a trip load. A stop departed out of the planned order leaves the planned miles as planned; the actual miles come from the odometer.
- **"Fixed" means frozen loads.** A load whose miles are frozen today (`frozenOf` in `src/lib/actions/loads.ts`: delivered, cancelled or billing started) keeps its planned miles. A recalculation gives the trip's other miles to the loads not frozen, so the sum still equals the trip. A typed trip total is allowed only while no load of the trip is frozen.
- **Actual miles of a trip** are read once, after the trip's last delivery, and split in the planned shares' proportion. 0044 already lets the actual columns change on a billed load.
- **Crew.** Driver, truck and trailer are shared by the trip's loads that are not delivered. A change on one load goes to the others that are not delivered; delivered loads keep theirs (a driver swap mid-trip). "Combine in trip" needs the loads' crews to agree or be empty, and copies the crew onto the empty ones, with an audit event per load.
- **Leaving a trip.** A load that leaves (removed, cancelled, archived, or the trip ends) gets its standalone miles back from its own stops, unless it is frozen. The trip's remaining loads are recalculated. This runs in the app's save path (the routing code runs in the app), not in a trigger.
- **A stop added in the load's own form** goes into the shared order right after that load's previous stop (before its next one when it is the first). The load save then rewrites the trip order and the miles under the trip lock. A removed stop leaves the order.
- **Busy warnings.** Loads of the same trip are not "busy" for each other: the form's busy lists and `warnings.ts` skip loads with the same `trip_id`.

## Migration 0046

- `load_stops.fcfs`
- `trips`, `trip_stop_order`, `loads.trip_id`
- the trip number issue, the order and miles function, the trip lock
- `rate_con_reads`
- `set_platform_secret`, `get_platform_secret`, `has_platform_secret`
- `load_list` recreated with `trip_id` and `trip_number` appended, stops' FCFS in the stop text
- `audit_required_rights` with the new pairs

All additions to a database with data. Deploy: migrations first, then the app; the key is set after the release on the platform page (`docs/deployment.md` note).

## Non-goals

- Reading a document without a person saving the result; reading BOLs or PODs.
- Matching or creating customers automatically from the document.
- Trips on the planner and the live map (they show the loads as today).
- Trip reports (group 4).
- A per-room API key.

## Left to the builder

- Component split; where the trip panel's map reuses the load route map.
- The exact JSON schema and instruction text (prompt kept in one file, with tests on the parser using recorded model outputs, never live calls in tests).
- The Anthropic client in `src/lib/documents/` (the only folder allowed both the admin client and the document check); a fake model in tests.
- Each place that reads an appointment window (FCFS).
- e2e: duplicate a load; a FCFS stop on the card; combine two loads and see the trip miles equal the sum of the loads' miles; the platform key page with a fake model (no live call).
