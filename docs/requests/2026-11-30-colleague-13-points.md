# Colleague requests: 13 points and additions (status)

The owner forwarded this list from a colleague. It was re-sent and saved here on 2026-11-30 (decision 327). Each point keeps the colleague's text, followed by its status in TMS on 2026-11-30.

The status comes from a quick read of the code and migrations, not a full audit. Status words:
- **Done**: the point is in production.
- **Partly**: some items are in production, and the items still missing are listed.
- **Not started**: nothing is built yet.

## Order and open decisions (updated 2026-12-01)

Order: decision 329, all points in turn, from point 2 up to point 14. Points 15 to 18 were added on 2026-12-01; point 15 goes after point 14 (decision 352), point 16 after point 15 (decision 353); the place of 17 and 18 is not decided yet.

Open decisions in "Decisions" (the owner answers them there):
- 357: where points 17 and 18 go in the queue.

Points 15 to 18 in short, so that none is lost:
- 15. Settings › Fleet lists: hide built-in names, drag to set the order.
- 16. Live map unit card: a bigger photo, "Open Samsara", "Request video" (Samsara video library), "Request new photo" if the Samsara API allows it.
- 17. Lists jump to another tab after a status change (all master data lists); a faster status change.
- 18. Fleet board: hidden units and a tab for them, an Edit mode with an eye and a manual order, 50/100/150/all rows a page (for every list), loose trailers as a tab and a show/hide button for their section.

## 1. Dispatcher & driver management (Done)

- All active dispatchers and drivers available when creating a new load.
- A separate dashboard per dispatcher with their drivers and loads.
- Management sees all dispatchers, drivers and activity.
- Reassign drivers and loads between dispatchers.
- Team drivers on the same truck.
- Show driver, truck, trailer number and equipment type.

Status: released 2026-11-30 (migration 0042, spec `docs/superpowers/specs/2026-11-30-dispatchers-design.md`).

## 2. Location and maps when adding a load (Partly)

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
- Next steps: the full design in `docs/superpowers/specs/`, a builder check, the owner's approval, then the plan. The code starts from commit b3eb644 (date field) on `feat/date-field`.

## 3. Load creation and search (Partly)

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

## 4. Automatic mileage and RPM (Partly)

- Empty and loaded miles from maps or truck routing.
- Estimated and actual miles shown separately, with manual actual miles.
- Total miles.
- Loaded RPM and all-mile RPM.
- Recalculate when a route, stop or rate changes.

Formulas:
- Total miles = empty miles + loaded miles.
- All-mile RPM = total gross ÷ total miles.

What exists:
- Loaded and empty miles, with an "estimated" flag, from Apple Maps or typed by hand.
- Rate per mile on loaded miles: (linehaul + fuel surcharge) ÷ loaded miles.

Missing:
- total miles on the load;
- all-mile RPM;
- estimated and actual miles as two separate values;
- automatic recalculation when a stop changes (to check).

## 5. Partial loads and consolidated trips (Not started)

- Several partials on one truck and trip, each with its own number, broker, rate confirmation and stops.
- Combined gross and trip mileage over all stops.
- Combined RPM without double-counting miles.
- Revenue per load and per trip.

## 6. Dispatch board (Partly)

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

Missing:
- driver statuses Available, Out of service and Home time;
- the current location in the board row;
- one colour scheme for all statuses.

## 7. Revenue and performance reports (Partly)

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

## 8. Additional charges and accessorials (Partly)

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

## 9. Broker and customer database (Partly)

- Name, MC number, contacts and email.
- Credit and factoring approval status.
- Internal rating and notes.
- Load history and average rates.
- Payment terms.
- Warnings for restricted or problem brokers.

What exists:
- Customers with MC and DOT numbers, contact, email, billing email, payment terms and notes.
- Status "Do not use".

Missing:
- credit and factoring approval;
- a rating;
- average rate;
- a warning when a problem broker is picked on a load (to check).

## 10. Document management (Partly)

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

Missing:
- the kinds permit and revised rate confirmation;
- a notice to accounting when all documents are in.

## 11. Notifications and reminders (Not started)

- Upcoming appointments.
- Possible late pickup or delivery.
- Missing POD or rate confirmation.
- Pending accessorial approvals.
- Driver availability.
- Expiring trip permits.

## 12. Accounting and load settlement (Partly)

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

Missing: a communication history (a thread of comments) on a load.

## 14. Safety and company files in folders (Not started)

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

Missing:
- folders across the company;
- categories that users create;
- a custom folder order;
- pinning a file in a folder to a driver, a truck or a load.

## 15. Fleet lists: hide built-in names and set the order (Not started)

Queue: after point 14 (decision 352).

Added on 2026-12-01: a follow-up from a colleague, with a screenshot of Settings › Fleet lists.

- A checkbox on each built-in name (trailer types, ownership) to show or hide it in the forms.
- A drag handle on every row, built-in and the room's own, to set the room's own order.

What exists:
- Built-in names are fixed in code (`EQUIPMENT_TYPES`, `OWNERSHIP_OPTIONS`) and always come first.
- The room's own names (migration 0032, table `fleet_options`) can be renamed and archived; an archived name leaves the forms, and units that have it keep it.

Missing:
- hiding a built-in name for the room;
- a custom order of all names in a list.

## 16. Live map unit card: bigger photo and Samsara buttons (Not started)

Queue: after point 15 (decision 353).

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

## 17. Changing a status jumps to another tab (Not started)

Added on 2026-12-01: reported by the owner while changing the status of 20 trucks.

- On Trucks › Active, open a truck, Edit, change Status (for example to Inactive), Save: the list switches to the Inactive tab with the truck open. To go on, the user goes back to Active by hand. About 13 seconds per unit instead of about 4.
- With 100 to 500 trucks this is a real cost.

Cause: after an edit, `savedRecordHref` (`src/lib/masterdata/form.ts`) moves the list to a tab that holds the saved record. The rule was meant for a new record, so it does not vanish (m8), but it also fires on an edit. The same helper serves drivers, trucks, trailers, customers, places, teams and safety.

Missing:
- staying on the current tab after an edit;
- a faster way to change a status (in the row, or for several rows at once).

Decided (354): stay on the current tab after an edit (the row leaves the tab, a short note "Truck 038 moved to Inactive" with a link), plus a status menu right in the list row, without the form. In every master data list that uses `savedRecordHref`. A status for several rows at once is not in scope for now.

## 18. Fleet board: hide units, own order, more rows per page (Not started)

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
