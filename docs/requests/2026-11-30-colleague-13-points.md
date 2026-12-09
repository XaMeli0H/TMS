# Colleague requests: 13 points and additions (status)

The owner forwarded this list from a colleague. It was re-sent and saved here on 2026-11-30 (decision 327). Each point keeps the colleague's text, followed by its status in TMS on 2026-11-30.

The status comes from a quick read of the code and migrations, not a full audit. Status words:
- **Done**: the point is in production.
- **Built**: the point is finished and checked, but not released yet.
- **Partly**: some items are in production, and the items still missing are listed.
- **Not started**: nothing is built yet.

## Order and open decisions (updated 2026-12-01)

Order: decision 358 replaces the order by number (329) and the end-of-queue places of 15 and 16 (352, 353). The points go in groups of related work, each with its own design, plan and release:
1. 2 + 4: addresses, the route map, road miles and RPM (one set of Apple calls). Built 2026-12-01 (migration 0044), `npm run qa` green; released 2026-12-02 (version 3.0).
2. 17 + 18 + 15: status in the row, the Fleet board, hiding and order in the fleet lists. Built 2026-12-01 (migration 0045), `npm run qa` green 2026-12-02; released 2026-12-02 (version 3.0).
3. 3 + 5: the load form (search, duplicate, FCFS, rate confirmation) and partial loads in one trip. Built 2026-12-02 (migration 0046), checks green 2026-12-02; released 2026-12-02 (version 3.0).
4. 8 + 12 + 7: charges, accounting, then reports (they use 4 and 8). Built 2026-12-02 (migration 0047), checks green 2026-12-02; released 2026-12-02 (version 3.0).
5. 10 + 14 + 13: documents, folders, the load's comment thread. Built 2026-12-03 (migration 0048); e2e, qa:rls and unit tests green 2026-12-04; released 2026-12-04 (version 3.1).
6. 9 + 11: brokers, then notifications. Built 2026-12-04 (migration 0049); migration 0050 for the permit expiry in the documents view; lint, typecheck, unit tests and build green, qa:rls green and e2e 173/174 on 2026-12-06 (one local Supabase glitch, accepted by the owner, decision 452); released 2026-12-08 (version 3.2).
7. 6 + 16: the dispatch board and the live unit card with Samsara. Built 2026-12-07 (migrations 0051 home time and driver board state, 0052 photo requests and the video library link); unit tests, lint and typecheck green; qa:rls and e2e run before the release (results in `docs/NIGHT.md`); released 2026-12-08 (version 3.2).

Open decisions: none on 2026-12-02.

Decided 2026-12-02: the rate confirmation is read by the Claude API (Haiku), paid per document; the fields fill a draft that the dispatcher checks and saves (decision 381). A trip of several loads has one shared order of stops over all its loads; planned miles, the driver's route and the trip's RPM follow that order (decision 382).

Points 15 to 18 in short, so that none is lost:
- 15. Settings › Fleet lists: hide built-in names, drag to set the order.
- 16. Live map unit card: a bigger photo, "Open Samsara", "Request video" (Samsara video library), "Request new photo" if the Samsara API allows it.
- 17. Lists jump to another tab after a status change (all master data lists); a status menu in the row; on Trucks and Trailers a status for several selected units at once.
- 18. Fleet board: hidden units and a tab for them, an Edit mode with an eye and a manual order, 50/100/150/all rows a page (for every list), loose trailers as a tab and a show/hide button for their section.

## 1. Dispatcher & driver management (Done)

- All active dispatchers and drivers available when creating a new load.
- A separate dashboard per dispatcher with their drivers and loads.
- Management sees all dispatchers, drivers and activity.
- Reassign drivers and loads between dispatchers.
- Team drivers on the same truck.
- Show driver, truck, trailer number and equipment type.

Status: released 2026-11-30 (migration 0042, spec `docs/superpowers/specs/2026-11-30-dispatchers-design.md`).

## 2. Location and maps when adding a load (Done)

- Maps for accurate location and address search.
- Search by ZIP, city, state or full address.
- Address suggestions for pickup and delivery.
- The full route on the map, with all stops.

What exists:
- Places, which are saved addresses with a time zone. A stop picks only a saved place (search by name, city or ZIP); coordinates come from the "Find coordinates" button (Census geocoder, off unless `TMS_GEOCODER=census`).
- Apple Maps (decision 263 chose Apple, not Google) on the live map and for the live ETA road miles. Correction 2026-12-01: the load's miles are not from Apple; they are the straight line × 1.2 (`src/lib/loads/miles.ts`).
- The live map of trucks.

Missing:
- address suggestions while typing;
- the route of a load drawn on a map.

Decided (2026-12-01, brainstorming in progress):
- 347: Apple address suggestions right in the stop's Place field: saved places first, Apple addresses below; picking an address creates the place by itself (address, coordinates, time zone) and puts it in the stop.
- 348: the route map in the load card; in the load form behind a "Show route" button.
- 350: the route follows Apple's roads; a leg Apple does not answer is a dashed straight line; without Apple keys (MapLibre) straight lines.
- My calls, to confirm in the design: a new place is named by Apple's name, else "street, city, ST"; its time zone comes from the state, and in a two-zone state the stop shows the zone with a "Change" link.
- 351: the Apple calls (suggestions, address coordinates, road route) go through our server (Apple Maps Server API), as the live ETA does: the key stays on the server, one daily budget, a cache; any map draws the line.
- 361: a city or ZIP suggestion only narrows the search; a place is created only from an exact address or a business.
- 362: a member with loads edit rights can create a place from a suggestion without places rights.
- Built together with point 4 (group 1, decision 358). Design: `docs/superpowers/specs/2026-12-01-addresses-route-miles-design.md` (written 2026-12-01; next: builder check, the owner's approval, then the plan). The code starts from commit b3eb644 (date field) on `feat/date-field`.

Status: built 2026-12-01, released 2026-12-02 in version 3.0 (migration 0044, spec `docs/superpowers/specs/2026-12-01-addresses-route-miles-design.md`; decisions 359–364).

## 3. Load creation and search (Done)

- The broker's load number on every load.
- A unique internal load ID, generated automatically.
- Search by load number, driver, dispatcher, broker, truck or location.
- Duplicate a load.
- Multiple pickups and deliveries, and 2–3 loads combined in one trip.
- Appointment dates, times and time zones, and FCFS.
- Upload a rate confirmation and fill in the load from it (document recognition).

What exists:
- The broker's number (`customer_ref`) and the internal number (`load_number`), generated automatically.
- Search by load number, broker's number, customer, driver, truck, trailer and city.
- Multiple stops.
- Appointment windows in the place's time zone.
- Rate confirmation upload.

Missing:
- search by dispatcher;
- "Duplicate load";
- FCFS;
- filling the load from the rate confirmation;
- combining loads in one trip (point 5).

Status: built 2026-12-02, released 2026-12-02 in version 3.0 (migration 0046, spec `docs/superpowers/specs/2026-12-02-loads-trips-rate-con-design.md`; decisions 381–383). Search by dispatcher; "Duplicate" copies a load with its stops and without their dates; a stop can be FCFS (opening time and optional closing time); "Fill from rate confirmation" reads a PDF or photo through the Claude API into a draft the dispatcher checks and saves (a platform admin sets the key on Platform › Settings; 100 reads per room a day).

## 4. Automatic mileage and RPM (Done)

- Empty and loaded miles from maps or truck routing.
- Estimated and actual miles shown separately, with manual actual miles.
- Total miles.
- Loaded RPM and all-mile RPM.
- Recalculate when a route, stop or rate changes.

Formulas:
- Total miles = empty miles + loaded miles.
- All-mile RPM = total gross ÷ total miles.

What exists:
- Loaded and empty miles, with an "estimated" flag: a straight line between the places × 1.2, or typed by hand (Apple only gives the ETA on /live).
- Rate per mile on loaded miles: (linehaul + fuel surcharge) ÷ loaded miles.

Missing:
- total miles on the load;
- all-mile RPM;
- estimated and actual miles as two separate values;
- automatic recalculation when a stop changes (to check).

Decided (2026-12-01, group 1 with point 2):
- 359: actual miles come from the Samsara odometer at the stops' times (departure from the first pickup, arrival at the last delivery; empty miles from the truck's previous delivery), and a dispatcher can type or correct them; a typed value is never overwritten.
- 360: driver pay per mile stays on the planned miles (`loaded_mi`, `empty_mi`), as today; actual miles are for RPM and reports only.
- My calls, to confirm in the design: planned miles become Apple road miles (a leg without an answer falls back to the straight line × 1.2); both RPMs use the actual miles when they are complete, else the planned ones, and say which; total miles, all-mile RPM and actual miles are optional columns in the loads list.
- Design: the same file as point 2.

Status: built 2026-12-01, released 2026-12-02 in version 3.0 (migration 0044, spec `docs/superpowers/specs/2026-12-01-addresses-route-miles-design.md`; decisions 359–364).

## 5. Partial loads and consolidated trips (Done)

- Several partials on one truck and trip, each with its own number, broker, rate confirmation and stops.
- Combined gross and trip mileage over all stops.
- Combined RPM without double-counting miles.
- Revenue per load and per trip.

Status: built 2026-12-02, released 2026-12-02 in version 3.0 (migration 0046, same spec). Select 2 to 5 loads with the same driver and truck on Loads and choose "Combine in trip". The trip panel keeps one order of stops over all its loads (Move up, Move down), the trip's gross, loaded and empty miles and RPM, and each load's share of the miles, split by its own route so no mile is counted twice. Loads can be added to or removed from the trip; actual miles from Samsara are split the same way when the last load is delivered.

## 6. Dispatch board (Done)

- A real-time board of all trucks and their status.
- Colour-coded statuses:
  - Available;
  - Booked;
  - Dispatched;
  - At pickup;
  - Loaded;
  - In transit;
  - At delivery;
  - Delivered;
  - Out of service;
  - Home time.
- Current location, destination, delivery date and next available location.
- Assign upcoming loads before the current one is delivered.
- Filter by dispatcher, equipment type, location and availability date.

What exists:
- The planner, with load statuses.
- Next available place and time.
- Queued loads.
- All four filters, released 2026-11-30.
- The live map, which shows the truck's location.

Built 2026-12-07 (group 7, migration 0051):
- driver statuses Available, Out of service and Home time in the board row, with one colour scheme for all ten statuses and a legend;
- the current location in the board row;
- home time as dated periods (decision 453): "Add home time" in a driver's row, a grey band on those days, Archive to free the days; a driver at home is not offered a load on those days, and a load that lands on home days later is marked as a conflict, not refused (decision 466).

## 7. Revenue and performance reports (Done)

- Gross by day, week, month and year.
- Gross per driver, truck and dispatcher.
- Empty miles, loaded miles and all-mile RPM.
- Deadhead percentage.
- Average gross per truck.
- Dispatcher comparison.
- By broker and customer.
- Custom periods.
- Export to Excel or PDF.

What exists:
- Reports and statistics with periods.
- Rate per mile.
- CSV export, which opens in Excel.

Missing:
- per dispatcher and dispatcher comparison;
- deadhead percentage;
- all-mile RPM;
- PDF.

The other items are to check against the reports screen.

Status: built 2026-12-02, released 2026-12-02 in version 3.0 (migration 0047, spec `docs/superpowers/specs/2026-12-02-charges-profit-reports-design.md`; decisions 391–397). PDF is the printable page (Save as PDF in the print window).

## 8. Additional charges and accessorials (Done)

- Detention.
- Layover.
- TONU.
- Extra stops.
- Extra mileage.
- Tarping.
- Driver assist.
- Permits.
- Other charges.

Approved charges count toward gross and RPM. Pending charges are shown separately.

What exists: load charges of kind linehaul, fuel surcharge, detention, lumper, storage and misc.

Missing:
- layover, TONU, extra stop, extra mileage, tarping, driver assist and permit as their own kinds;
- pending and approved status for a charge.

Status: built 2026-12-02, released 2026-12-02 in version 3.0 (migration 0047, spec `docs/superpowers/specs/2026-12-02-charges-profit-reports-design.md`; decisions 391–397).

## 9. Broker and customer database (Done)

- Name, MC number, contacts and email.
- Credit and factoring approval status.
- Internal rating and notes.
- Load history and average rates.
- Payment terms.
- Warnings for restricted or problem brokers.

What exists:
- Customers with MC and DOT numbers, contact, email, billing email, payment terms and notes.
- Status "Do not use".

Built in group 6 (2026-12-04, migration 0049):
- credit and factoring approval (not checked, pending, approved, declined) and a credit limit;
- an internal rating from 1 to 5;
- on the broker card, for the last 90 days and all time: loads, gross, average per load, rate per loaded mile and per mile over all miles, days to pay, open balance;
- warning lines under the customer field of a load: do not use, credit or factoring declined, rated 1, open balance over the limit. They warn and never block.

## 10. Document management (Done)

- Store rate confirmations, BOLs, PODs, permits, receipts and revised rate confirmations.
- Organise documents by load.
- Highlight missing paperwork.
- Drivers upload from their phones.
- Notify accounting when all documents are in.

What exists:
- Load documents: rate confirmation, BOL, POD, lumper receipt and other.
- A review step for each document.
- Upload links for drivers' phones.
- A check for a missing POD at delivery.

Built in group 5:
- the kinds permit and revised rate confirmation;
- the Accounting tab Papers complete and its number in the menu.

Built in group 6: accounting gets a notice in the bell (and a push, if turned on) as soon as the last paper of a Ready to bill load is in; the dispatcher gets one for a missing rate confirmation. A permit has an expiry date and a reminder before it.

## 11. Notifications and reminders (Done)

- Upcoming appointments.
- Possible late pickup or delivery.
- Missing POD or rate confirmation.
- Pending accessorial approvals.
- Driver availability.
- Expiring trip permits.

Built in group 6 (2026-12-04, migration 0049): a bell in the top bar with the unread count and a Needs attention page; Web Push on phones and computers that turn it on (on iPhone after adding TMS to the home screen), with a switch per kind in Settings › Profile. A push carries a title and a short line only (a load number, a city), never amounts or names. Kinds and who gets them:
- appointment soon (window opens within 2 hours), late risk (12 hours ahead, from the truck's position and road time), rate confirmation missing (1 hour after booking), driver available soon (load ends within 2 hours): the load's dispatcher;
- POD missing (24 hours after delivery), all papers in (at once), pending charge added (at once) and still waiting after 24 hours: accounting, and the dispatcher for charges;
- files and permits expiring: safety.
A sweep runs every minute (pg_cron, `supabase/cloud/schedule-notifications.sql`); notices caused by an action go out at once. A notice that is no longer true leaves the bell by itself.

## 12. Accounting and load settlement (Done)

- Invoiced, paid, unpaid and factored loads.
- Driver pay.
- Dispatcher commission.
- Fuel, tolls, permits and other trip expenses.
- Estimated trip profit.
- No duplicate invoices.
- Integration with accounting and factoring systems.

What exists:
- Invoices and payments.
- Driver settlements.
- Expenses with the fuel card import.
- QuickBooks export.
- Unique invoice numbers.

Missing:
- dispatcher commission;
- factored status (to check);
- trip profit;
- factoring integration.

Status: built 2026-12-02, released 2026-12-02 in version 3.0 (migration 0047, spec `docs/superpowers/specs/2026-12-02-charges-profit-reports-design.md`; decisions 391–397). Factoring is a mark with the company, fee and advance, and a CSV file for the factor; there is no direct connection to a factoring system.

## 13. User access and system (Partly)

- Separate permissions for dispatchers, management, accounting and safety.
- Full load edit history: who changed what, and when.
- Internal notes and communication history per load.
- Fast interface with little manual entry.
- Mobile access.
- Custom dashboard and report filters.

What exists:
- Rights per module (view or edit) for each member.
- An audit log and load history.
- Load notes.
- Phone layouts.

Built in group 5: a thread of comments on a load.

Missing: a custom dashboard. It was not in any group's design so far.

## 14. Safety and company files in folders (Done)

Added on 2026-12-01: the owner forwarded a follow-up from the safety side.

- Safety (company audit) files are split into these folders:
  1. Company documentation
  2. Accidents
  3. Drivers qualification files
  4. Hours of service
  5. Vehicle maintenance record
  6. Drug and alcohol
  7. IFTA
- Inside each folder, a "+" lets the user create their own categories.
- Besides the company audit files, there is one category for accounting and another for factoring.
- The user chooses where things go freely. A file is then pinned, so that it links to its place, for example to a driver, a truck or a load.
- Open question from a colleague: can folders be put in a custom order?

What exists:
- Room files (migration 0035): files attached to a driver, a truck or another record, each with a fixed kind from a set list (`src/lib/documents/room-file-kinds.ts`).
- Load documents with their own kinds (point 10).

Built in group 5:
- folders across the company;
- categories that users create;
- a custom folder order;
- pinning a file in a folder to a driver, a truck or a load.

Decided 2026-12-02: company audit folders are seen by Safety rights, accounting and factoring folders by Accounting rights, owners and admins see all; the rule covers only the new folders (decision 406). A new Files section; existing files stay where they are (decision 411). Design: `docs/superpowers/specs/2026-12-02-files-documents-comments-design.md`.

## 15. Fleet lists: hide built-in names and set the order (Done)

Queue: group 2 with 17 and 18 (decision 358).

Added on 2026-12-01: a follow-up from a colleague, with a screenshot of Settings › Fleet lists.

- A checkbox on each built-in name (trailer types, ownership) to show or hide it in the forms.
- A drag handle on every row, built-in and the room's own, to set the room's own order.

What exists:
- Built-in names are fixed in code (`EQUIPMENT_TYPES`, `OWNERSHIP_OPTIONS`) and always come first.
- The room's own names (migration 0032, table `fleet_options`) can be renamed and archived; an archived name leaves the forms, and units that have it keep it.

Missing:
- hiding a built-in name for the room;
- a custom order of all names in a list.

Status: built 2026-12-01 (migration 0045, spec `docs/superpowers/specs/2026-12-01-status-board-fleet-lists-design.md`; decisions 354, 355, 370, 371); released 2026-12-02 in version 3.0.

## 16. Live map unit card: bigger photo and Samsara buttons (Done)

Queue: group 7 with 6 (decision 358).

Added on 2026-12-01: a follow-up from a colleague, with a screenshot of the truck card on the live map.

- A bigger camera photo.
- A button "Open Samsara" that opens the Samsara web app (cloud.samsara.com).
- A button "Request video" that opens the Samsara video library (video retrieval report). The colleague calls this the most useful one.
- Nice to have: "Request new photo", so TMS asks Samsara for a fresh camera still.
- Live stream from the camera is not needed in TMS.

What exists:
- The card shows the truck's last camera still (migration 0037, `src/lib/telematics/stills.ts`), with its camera, event and age.
- Buttons "Open in Google Maps", "Copy coordinates", "Open truck", "Create place here", "Report a problem".

Missing:
- a larger photo (for example, open it full size on a click);
- links to Samsara (the video library link carries the company's Samsara org id: it comes from settings, not from code);
- a request for a new photo (to check what the Samsara API allows). In Samsara itself the camera view has a camera button next to "View Live Stream" that takes a new photo; that is the model.

Built 2026-12-07 (group 7, migration 0052):
- a click on the camera still opens it full size in a dialog (with "Open in a new tab");
- "Open Samsara" opens the Samsara web app of the room's region;
- "Request video" opens the room's Video Library link, pasted by an admin in Settings › Telematics (decision 456); without a link the button is hidden;
- "Request new photo" (decision 454) asks Samsara's media retrieval for a road-facing image now; the card shows "Photo requested · N min", checks every 20 seconds for up to 10 minutes, and after 30 minutes says the truck may be offline. The Samsara token needs the Write Media Retrieval permission. Needs dispatch edit rights.
- On the simulator the two Samsara links are hidden and "Request new photo" answers with the demo picture.

Changed 2026-12-09, after the owner's note that the photo in the card was still small: the still is now as wide as the card (288×162 in the desktop card instead of 160×90; the full width of a phone sheet, at most 420px), with a corner mark showing that a click opens it full size. It goes out with version 3.3.

## 17. Changing a status jumps to another tab (Done)

Added on 2026-12-01: reported by the owner while changing the status of 20 trucks.

- On Trucks › Active, open a truck, Edit, change Status (for example to Inactive), Save: the list switches to the Inactive tab with the truck open. To go on, the user goes back to Active by hand. About 13 seconds per unit instead of about 4.
- With 100 to 500 trucks this is a real cost.

Cause: after an edit, `savedRecordHref` (`src/lib/masterdata/form.ts`) moves the list to a tab that holds the saved record. The rule was meant for a new record, so it does not vanish (m8), but it also fires on an edit. The same helper serves drivers, trucks, trailers, customers, places, teams and safety.

Missing:
- staying on the current tab after an edit;
- a faster way to change a status (in the row, or for several rows at once).

Decided (354): stay on the current tab after an edit (the row leaves the tab, a short note "Truck 038 moved to Inactive" with a link), plus a status menu right in the list row, without the form. In every master data list that uses `savedRecordHref`. A status for several rows at once was left out by 354.

Added later on 2026-12-01 by the owner: on Trucks and on Trailers, select several units (for example five active ones) and set one status for all of them (Inactive, In service and so on). This is now in scope of point 17 (group 2). Other lists keep the status in the row only, until asked.

Status: built 2026-12-01 (migration 0045, spec `docs/superpowers/specs/2026-12-01-status-board-fleet-lists-design.md`; decisions 354, 355, 370, 371); released 2026-12-02 in version 3.0.

## 18. Fleet board: hide units, own order, more rows per page (Done)

Added on 2026-12-01: reported by the owner, with screenshots of /fleet.

- After trucks become Inactive, the Fleet board still shows every truck.
- A tab for units that are out of the way (for example inactive ones, or the ones hidden by hand).
- An Edit mode on the board: an eye on each row to show or hide a unit whatever its status, and moving units up or down to set the room's own order.
- More than 50 rows on a page: a choice of 50, 100, 150 or all.
- "Trailers not on a truck" also as a tab of its own, and a show/hide button for that section under the trucks, so it can be seen apart, together as now, or not at all.

What exists:
- Tabs All, With driver, No driver, Owner-operators (`src/lib/fleet/board.ts`), sorted by a column; 50 rows a page.

Missing:
- hiding a unit from the board;
- a manual order;
- a page size choice;
- a tab for loose trailers and a show/hide button for their section.

Decided (355): both the status and an eye. Inactive and For sale go to a "Hidden" tab by default; in the Edit mode the eye brings any unit back to the board or hides an active one, and the hand choice wins over the status. My calls: the page size choice is for every list, not only Fleet; the show/hide choice for the loose trailers is remembered per user.

Status: built 2026-12-01 (migration 0045, spec `docs/superpowers/specs/2026-12-01-status-board-fleet-lists-design.md`; decisions 354, 355, 370, 371); released 2026-12-02 in version 3.0.
