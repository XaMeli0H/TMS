# Group 7: dispatch board (point 6) and live map unit card (point 16)

Date: 2026-12-06. Decisions: 358 (queue), 453 (home time is a dated period), 454 (build "Request new photo" now), 455 (extend the planner, no new screen). Source: `docs/requests/2026-11-30-colleague-13-points.md`, points 6 and 16.

## Intent

Dispatchers run the fleet from the planner ("My board"). They need to see each driver's state at a glance: free, on a load and at which step, broken down or at home. They also need to see where the driver is now, without opening the live map. Today the planner shows only the week's loads as bars. "Home" doesn't exist anywhere, so a dispatcher can book a load on a driver who is at home.

On the live map, the colleague wants the camera photo large enough to read. They want a jump into Samsara (the web app, and the video library, which they call the most useful), and a fresh photo on demand. A live stream inside TMS isn't wanted.

## Goals

1. The planner row of each driver shows a colour status and the current location. All statuses use one colour scheme, shared by the row chip, the load bars and the legend.
2. Home time is a dated period, "home from … to …", set by a dispatcher. It is drawn as a grey bar on the week, and loads can't be assigned on those days. Once the end date passes, the status becomes Available on its own (453).
3. The unit card on the live map:
   - the photo opens full size on click;
   - an "Open Samsara" button;
   - a "Request video" button that opens the Samsara video library;
   - a "Request new photo" button (454).

## Non-goals and anti-goals

- No new dispatch board screen (455).
- No stored driver status that jobs or triggers keep up to date. The status is always computed from the facts, so it can't drift from the loads.
- No live stream and no video player in TMS.
- No recurring home time and no approval flow. Home time is a plain period that a dispatcher edits.
- Anti-goal: a dispatcher must never be able to book a load on a driver's home days through any path, whether the planner, the load form, a trip, or the phone. A screen-only check would be a failure.

## Constraints

All the rules in `AGENTS.md` apply. In particular:
- schema changes only through new migrations (next number is 0051);
- RLS through helper functions;
- `archived_at`, never a hard delete;
- guard first, `ActionError`, `recordAuditEvent`;
- `useFormAction` in forms;
- an explicit `organization_id` filter on every read;
- colours only through tokens;
- English UI text in sentence case;
- dates come from `todayIn(tz)` in the room's zone.

The assignment rule lives in two places, the database (`assign_load`, last replaced in 0042) and `src/lib/loads/assign-rules.ts`. Both change together.

The production room on truckwise.us is the company's. Nothing in this work writes there outside a normal release.

## Approaches (decided)

- **Point 6, chosen (455):** extend the planner. The row gets the chip and the location, and home time is a grey bar in the same week grid. Filters, queue and assignment stay as they are.
- **Rejected:** a separate "Dispatch board" table. It would be a second screen with nearly the same data and filters.
- **Rejected:** a status column kept current by triggers. It would drift from the loads.
- **Point 16** has one sensible way: everything lives inside the existing unit card (`src/components/live/unit-card.tsx`), using the existing Samsara connection and stills.

## Point 6: design

### Home time data

- New table `driver_home_time` with the standard columns and triggers:
  - `driver_id` (the room's driver);
  - `starts_on date`, `ends_on date`, with `ends_on >= starts_on`;
  - `note text` (optional, short);
  - `archived_at`, `created_by`.
- Active periods of one driver may not overlap. This is enforced in the database, for example with an exclusion constraint on `daterange(starts_on, ends_on, '[]')`, or by checking it in the write function.
- Days are calendar days in the room's zone. Both ends are included.
- Actions: add, edit, archive. They are guarded by the same module and level as assigning loads on the planner, and every change is audited.
  - Adding or moving a period onto days where the driver already has an assigned load is refused with a clear error that names the load.
  - The dispatcher moves the load first. Nothing is unassigned silently.
- Editing a period that has already ended is allowed. Builder's call whether past periods are read-only.

### Assignment refusal

- New refusal `driver_home_time` in `assign-rules.ts` and in the database:
  - A load can't be given to a driver when its trip days overlap an active home time period of that driver.
  - Trip days run from the first pickup date to the last delivery date, in the room's zone. Without dates, the pickup date alone is used.
- The rule applies on every assignment path that ends in `assign_load`, and on any other path that sets `driver_id` on a load, such as trips and reassignment. The builder lists these paths and covers each one.
- The rule keeps parity between the database and the pure logic.
- The message reads like "Driver is on home time 12/10–12/14".

### Driver status (computed)

A pure function returns one of these statuses for a driver on a given day (today in the room's zone). The first rule that matches wins.

1. **Home time**: today falls inside an active home time period.
2. **Out of service**: the driver's truck is in repair or has status out of service.
3. **A load step**, from the driver's current load (the earliest load in progress, else the earliest assigned one):

   | Load status | Board name |
   | --- | --- |
   | assigned | Booked |
   | en_route_to_shipper | Dispatched |
   | at_shipper | At pickup |
   | loaded | Loaded |
   | en_route_to_receiver | In transit |
   | at_receiver | At delivery |

4. **Delivered**: no load in progress, and one was delivered today.
5. **Available**: everything else.

My calls in this section:
- Home time outranks Out of service, because a driver at home is not waiting on the truck.
- "Booked" names a load that is assigned but not yet started. In TMS, a booked load without a driver lives in the queue, not on a driver row.

### Location in the row

- The row shows the latest `truck_positions.location_label` of the driver's truck, with its age, for example "Joliet, IL · 12 min".
- When there is no truck, no position, or no label, the row shows "No location". Positions older than a day show their date.
- Reading the positions: only the latest position per truck on the board, filtered by the room. It goes through the planner query, not through `LOAD_LIST_COLUMNS`.

### Colours

- One map from status to tone, used by the row chip, the load bars and the legend:
  - load steps keep the tones the loads list already uses;
  - Available uses the success tone;
  - Out of service uses the danger tone;
  - Home time uses the muted or neutral tone;
  - Delivered keeps the existing muted tone.
- Tones come from `src/app/globals.css`. If a token is missing, it is added there.
- The legend lists all ten statuses.

### Planner screen

- Row header: the driver name (as today), the status chip and the location line.
- Home time periods are drawn as grey bars in the week lanes, labelled "Home time" with the dates. They are accessible like load bars.
  - A click opens edit and archive. Without the edit right, the bar is shown read-only.
- Adding home time: the driver row's menu gets "Add home time", with a small form for from, to and note.
- The phone day view (`day.ts`) shows the same status and home time.
- Seed: one or two fictional home time periods on demo drivers, next week, so the grey bar is visible. They must not collide with seeded loads.

## Point 16: design

### Bigger photo

- Clicking the still in the card opens it full size in a dialog, using the image route that already exists (`/live/still/<truck>`).
- The dialog closes with Esc or the close button.
- The caption (camera, kind, age) stays the same.

### Samsara links

- The links show only when the room's telematics provider is Samsara.
- "Open Samsara" opens the Samsara web app in a new tab. The host follows the saved region: US cloud.samsara.com, EU cloud.eu.samsara.com, Canada as Samsara documents it.
- "Request video" opens the Samsara video library (video retrieval) of the company's Samsara organisation. The link carries the Samsara org id, which comes from settings, never from code.
  - If the builder confirms an API call that returns the org id with the saved token (for example `GET /me`), the id is read on test or sync and stored on the connection.
  - Otherwise, Settings › Telematics gets an optional field "Samsara org ID".
  - Without the id, the button is hidden.
- The exact library path is confirmed by the builder against Samsara's web app. If that can't be done offline, I'll ask the owner for one link copied from the browser.

### Request new photo

- Button "Request new photo". It calls a server action that:
  - starts with the live map's guard;
  - sends `POST /cameras/media/retrieval` for the truck's Samsara vehicle, with `startTime = endTime = now`, the road-facing camera, and an image;
  - stores the request with its retrieval id in a new table `truck_photo_requests`: truck, retrieval id, requested at, requested by, state;
  - is audited.
- One open request per truck. While one is open, the card shows "Photo requested" with its age, and the button is disabled.
- Requests that stay open longer than a set time (builder's call, for example 30 minutes) are shown as "No photo yet. The truck may be offline."
- The result is picked up when the card is open, by checking the retrieval, and in the regular telematics sync.
  - The new photo is stored as a camera still with a new kind `requested`. This needs a migration that widens the kind check and the write function from 0037.
  - The card then shows it as the latest still.
- Errors:
  - A token without the "Write Media Retrieval" right gets the message "Your Samsara token can't request photos. Add the Write Media Retrieval permission in Samsara."
  - Rate limits and an offline vehicle use the existing telematics error codes.
- The simulator provider answers a request with a fake photo, so local tests and e2e can run without Samsara.
- Quota: Samsara counts 10 stills as one second of high-resolution video. No extra limit in TMS beyond one open request per truck.

## Left to the builder

- Exact migration split: 0051 for home time and the assignment rule, 0052 for photo requests and the new still kind, or one file.
- Which guard module and level the home time actions and the photo request use. Follow the planner's assignment and the live map's existing actions.
- Component layout inside the row header and the dialog.
- The org id source (API or settings field), as described above.
- Test coverage, following the layer order in `AGENTS.md`:
  - unit tests for the status function, the refusal and the colour map;
  - parity cases for the new refusal;
  - RLS cases for both new tables;
  - e2e for adding home time, the refused assignment, the chip and the photo request on the simulator.

## Calls made after the builder check (my calls, to confirm in review)

1. **Re-dated loads.** The refusal is enforced on every path that sets a driver on a load (assignment, trips, reassignment). If an already assigned load later gets new stop dates that run into home days, the edit is not blocked: a delay on the road is real and must be recordable. Instead the planner marks that bar and the home time bar as a conflict ("Conflicts with home time") until a dispatcher resolves it. The anti-goal reads accordingly: no path may *assign* a driver onto home days.
2. **Which loads block adding home time:** loads of that driver (any driver slot the load has) in statuses assigned through at_receiver, not archived. Delivered and cancelled loads never block.
3. **Trip days** use the same stop times as the planner's `tripSpan` (`src/lib/planner/span.ts`), converted to calendar days in the room's zone; the SQL mirrors that rule and `scripts/qa-loads-parity.ts` gets cases for it (multi-stop, missing delivery date, a span across midnight).
4. **Out of service** reuses what the assignment rules already read: the truck's blocking status (`BLOCKING_UNIT_STATUSES`) or an open repair (`in_repair`, as in `unitWarning`). The chip and the assignment refusal never disagree.
5. **Requested photo storage:** like the existing stills, only the URL with its expiry is stored (0037), no file copy. The result is checked while the card is open (every 20 s for up to 10 minutes) and in the regular sync.
6. **Past periods:** an ended period stays editable and archivable; archived periods are not drawn. The overlap rule covers active periods only.
7. **Phone:** the phone day view shows status and home time read-only; adding and editing is on the desktop planner.
8. **Video library link:** the owner provides one link copied from Samsara's video library; the builder takes the path from it. Without the org id the button is hidden.

## Owner decisions after the check

- 457: the design is approved.
- 456: the owner sends the Samsara video library link later. Ruling: Settings › Telematics gets an optional field "Video library link" (an https address on a Samsara host, checked on save) instead of an org id plus a guessed path; "Request video" opens that link and is hidden while it is empty. The `GET /me` org id lookup is dropped.
- 466: re-dated loads are marked as a conflict, not refused (call 1 stands as the owner's decision).
