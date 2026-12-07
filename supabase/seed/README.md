# Demo data and the first platform admin

## Locally

1. Start the stack and write `.env.local`: `npm run db:start`, then `npm run env:local`.
2. Empty the database and fill it with demo data: `npm run db:reset && npm run seed`.
3. Start the app (`npm run dev`) and sign in at http://localhost:3200/login.
4. For moving trucks on the live map, keep the simulator syncing: `npm run telematics:sync -- --watch` (one sweep a minute against the local app).

Before showing the demo, re-seed: `npm run db:reset && npm run seed`. A run of the end-to-end checks without a reset (`npx playwright test`) leaves its own loads and adds history lines ("Put back by the end-to-end check.") to the seeded loads it walks and puts back.

`npm run seed` only runs against the local stack, and only when `.env.local` points at the stack `npm run db:*` acts on (this checkout's `supabase/config.toml`, or `SUPABASE_WORKDIR`): `scripts/check-stack.ts` runs first and stops on a mismatch. Running it again creates nothing. If someone changed a demo account's rights, archived a demo room or locked an account with an invite link, it puts that back and lists what it restored. A password changed in the app is not restored: run `npm run db:reset && npm run seed` for a clean start.

### Master data

The second step (`scripts/seed-steps/master-data.ts`, data in `scripts/seed-data/master-data.ts`) fills both rooms with fictional fleet and company data. Every row goes through the same form validation as the screens. Dates are counted from the room's today, so expiry warnings stay current.

| Demo Carrier | Content |
| --- | --- |
| Trucks `1031`–`1044` | 10 active, then 1 each needs repair, out of service, on hold, for sale. `1031` inspection expired; `1033` and `1035` due within 30 days |
| Trailers `27721`–`27736` | 14 dry vans (53 ft), 1 reefer, 1 flatbed; 13 active, 1 needs repair, 1 inactive, 1 for sale |
| Teams | Team North (manager: the dispatcher), Team South (manager: the owner) |
| Drivers `D-101`–`D-112` | 9 active, `D-110` pre-hire, `D-111` suspended (CDL expired), `D-112` terminated; `D-104`'s medical card due within 30 days |
| Equipment | `D-101`–`D-109` hold trucks `1031`–`1039`; 2 earlier periods; truck `1040` is free. Drivers hold trucks only: trucks `1031`–`1039` pull trailers `27721`–`27729` (hooks); `1040` and the other trucks have none; `27730` and `27731` are free with hook history |
| Customers | 12: 9 active, 1 potential, 1 inactive, 1 do not use (MC and DOT numbers are made up; the do-not-use one is "Example Freight Brokers") |
| Places | 25 facilities across the US with coordinates and invented street addresses; El Paso is Mountain time; one banned |

Other Carrier has trucks `1041` and `1042` and driver `D-101`, the demo room's numbers on purpose (numbers are unique per room only), one customer and two places.

Running it again creates nothing. Rows are matched by unit number, driver number or name within the room (team names ignoring case, customers also by MC number), and an existing row is never changed: edits made in the app stay. A seeded row someone archived stays archived (the seed says so) and is not created again. A row the database refuses as a duplicate of one made in the app meanwhile is skipped with a note, never half-seeding the room. Equipment history is written only for a driver who has none.

### Loads

The third step (`scripts/seed-steps/loads.ts`, data and plan in `scripts/seed-data/loads.ts`) gives both rooms fictional loads: a week of a small dry-van carrier, and twelve weeks of history before it (`scripts/seed-data/history.ts`). Each load is planned from day offsets of the room's today and local times at its places, then replayed through the status machine, so its stamps and status history are ones the app could have produced; each step is judged at the moment it happened (the 60-day limit on an entered time binds a person typing an old time today). Nothing lies in the future; the week's loads lie within 60 days, the history within 12 weeks and a few days. Every load passes the same validation as the load dialog.

| Demo Carrier | Content |
| --- | --- |
| Booked (8) | No crew yet, pickups over the next 1–5 days |
| On the road (7) | One each for `D-101`–`D-107` with their own truck and the trailer hooked to it: assigned, en route to shipper, at shipper, loaded, two en route to receiver (one with five stops, past its second pickup), at receiver. `D-108` and `D-109` are free |
| Delivered (12) | Billing not ready 4, missing paperwork 2, ready to bill 2, billed 2, paid 2; one hauled by `D-112` before he left; one with detention |
| Cancelled (3) | Each with its reason in the history |

Other Carrier has three loads (booked, en route to receiver, delivered) with its own driver `D-101`, and the same first load number as Demo Carrier on purpose (numbers count per room and month). Two steps in the demo history were entered later than they happened, so the card shows "recorded …".

The history (`scripts/seed-data/history.ts`) is built by a fixed rule from the master data, never a random number: each driver runs a chain of delivered loads between his loads of this week and inside the periods he held his truck (`D-101` on `1041` until it broke down, then `1031`; `D-112` on `1040` until he left; `D-102` and `D-103` from when they got their trucks), one load at a time, the next pickup near the last drop, a day off after six on the road. `D-105`, `D-107` and `D-109` run in the West, the others east of the Rockies. 234 loads over 12 weeks from day −84 to day −3, 16–25 a week, nine brokers (each with its own kind of reference, in ranges the week's loads do not use), spot, contract and dedicated, both dispatchers, a fuel surcharge on most, a few with detention or a lumper, a few delivered late. Per week: about $36,000–$53,000 for 9–11 trucks (a truck mostly $4,000–$7,500 a week), $2.40–$3.10 per loaded mile, 8–16% empty miles. Billing: invoiced the morning after delivery and paid on each broker's terms (most older loads paid, the last four or five weeks billed, a few old ones still unpaid), the three most recent in Ready to bill. Other Carrier gets five: about one every two weeks between its two places, the first booked on Demo Carrier's first history day.

Today's appointment windows move with today's steps when the seed runs earlier in the day than the plan (a step is never in the future): a load at its receiver is shown at its window, whatever the hour of the run.

The seed writes loads with the service key (the app's own functions stamp everything "now" and cannot write a past week). Running it again creates nothing: a load is matched by its customer reference within the room, and an existing one is never changed, whatever happened to it since (edited, moved on, billed, cancelled). A load whose customer, place, driver or unit has been archived since is skipped with a note; in a room that had none of the seed's loads, a load that cannot be written stops the seed with an error instead. A load the seed could not finish writing is removed again; if even that fails the seed names its id, and the next run removes such a load without stops and writes it again.

### Invoices and accounting settings

The last step (`scripts/seed-steps/invoices.ts`) keeps the Phase 5 rule that a load is billed or paid only through an invoice. Each billed or paid demo load gets its invoice, written with the service key from the same snapshot rule as `invoice_create` and dated the day of its billed event; a paid one is paid in full the day of its paid event, with a fictional ACH or check reference.

| Demo Carrier | Content |
| --- | --- |
| Accounting settings | Fictional carrier lines (Demo Carrier LLC, Joliet, IL, a 555 number, placeholder MC and DOT numbers), Remit to a PO box, a footer, 30 days default terms |
| Issued (2) | `UF-2207731`, `SNI-445812` |
| Paid (2) | `E1129044` (ACH), `JBH-59877` (check) |
| Void (1) | `472905562`: its first invoice was voided ("rate confirmation was revised"); the load is back in Ready to bill, so the next invoice is numbered `-2` |

Every billed or paid history load gets its invoice the same way (several hundred; most paid). The step before it files each history load's three papers an invoice needs (company rules: rate confirmation, BOL, POD), real small PDF files in the bucket, filed by the dispatcher and accepted by the billing clerk the morning after delivery (Other Carrier: its owner), so every history invoice is one `invoice_create` would have accepted.

Other Carrier's paid load `KLB-20417` has its paid invoice, and its history its own. Running the seed again creates nothing: a load with any invoice is left alone, a load the screens moved since is skipped with a note, and the settings are written only when the room has none; a history load with any live document gets no papers from the seed.

### Repair orders (Maintenance)

The step after invoices (`scripts/seed-steps/maintenance.ts`, data in `scripts/seed-data/maintenance.ts`) writes fictional repair orders in every state with the service key, numbered by the database (`RO-YYMM-NNNN` of the month reported), with the history each would have had, recorded by the dispatcher (Other Carrier: its owner).

| Demo Carrier | Content |
| --- | --- |
| In service | Truck `1041`: engine derate, urgent (the loads warn about it; no live load uses 1041) |
| Reported | Trailer `27732`: door hinge, urgent; truck `1035`: steer tires, low |
| Scheduled | Truck `1033`: annual inspection, planned 6 days ahead (stepped back once, with a note) |
| Completed | Truck `1031` (3: two within 12 months, one 400 days ago), truck `1034`, trailer `27722` |
| Cancelled | Truck `1037`: cab heater, with a note |

Other Carrier has one reported repair order on its truck `1042`. Running the seed again creates nothing: a unit that already has a repair order with the same problem is left alone.

### Pay (Payroll)

The step after repair orders (`scripts/seed-steps/payroll.ts`, data in `scripts/seed-data/payroll.ts`) gives the demo drivers fictional pay terms (per mile and percent of linehaul; D-110 has none), a few one-off amounts (some waiting, some on a settlement), and settles every week of delivered loads before today's with the pure rule (`src/lib/payroll/calc.ts`): older weeks paid and marked sent, the newest older one approved, last week's drafts (its first driver approved), and one void settlement of D-109 built with an old rate. Today's week is left to Build settlements. Numbers come from the database (`ST-YYMM-NNNN`). With the history that is about twelve weeks of settlements for each driver who drove then.

### Truck expenses

The last step (`scripts/seed-steps/expenses.ts`, data in `scripts/seed-data/expenses.ts`) gives the demo trucks twelve weeks of fuel, DEF, tolls, scales, parking and washes along the miles of their delivered loads (the history and this week's): a fill every 900–1,300 miles at 6.0–6.6 miles a gallon and $3.59–$4.19 a gallon, bought by the driver on the run in the state the truck was in; a truck that stood still bought nothing. Fuel comes to about a quarter to a third of a truck's revenue, so the fuel-adjusted rate on Stats is about $1.70–$2.40 a loaded mile and Net by truck on Reports is positive. Trips still under way have no receipts yet. Other Carrier's truck `1041` has eight weeks of its own. A room that has any expense is left alone.

### Telematics and the live map

The fourth step (`scripts/seed-steps/telematics.ts`, data in `scripts/seed-data/live.ts`) gives Demo Carrier an enabled simulator connection (no token, no outside service), three more trucks and drivers and three loads on the road, then syncs once, so the live map shows moving trucks right away.

| Demo Carrier | Content |
| --- | --- |
| Trucks `1045`–`1047` | Active, held by `D-113`–`D-115` (Owen Castellano, Reggie Thornbury, Nadia Petrakis) |
| Place | Cumberland Bend Distribution, Nashville, TN |
| `LIVE-LATE` | Chicago, IL to Nashville, TN, `D-113` / `1045`: the delivery window closed an hour before the seed: Late |
| `LIVE-RISK` | Minneapolis, MN to Chicago, IL, `D-114` / `1046`: the window closes 30 minutes after the estimated arrival: At risk |
| `LIVE-ONTIME` | Indianapolis, IN to Atlanta, GA, `D-115` / `1047`: the window closes 6 hours after it: On time |

Each truck left its pickup two hours before the seed ran and drives one day's distance (420–520 road miles, no 10-hour break). `LIVE-LATE` stays Late (its one-hour window opened when the truck left the pickup). `LIVE-RISK`'s truck reaches its receiver about 5 h 45 min after the seed and, with nobody stamping the arrival, the load turns Late about 6 h 15 min after it; `LIVE-ONTIME`'s truck arrives about 7 h 20 min after it. Run `npm run seed` again before showing the demo.

Running the seed again within two hours creates nothing; later, it archives the three live loads it left en route and writes them again for the new moment. Each refresh uses three new load numbers, and an edit someone made meanwhile to a live load still en route (notes, windows) is discarded with it. The seed only ever touches its own live loads: a load is one of them when it has the live reference, the live driver and truck the seed gave it, and the seed's own booking time (46 h 25 min before the pickup's departure). Any other load with a `LIVE-…` reference is left alone with a note, and so is a live load someone moved on or gave another crew. A new live load is never written while its truck is on another load under way (the seed skips it with a note).

The groups need fresh positions and hours: a position older than 30 minutes gives no estimate, and a driver's clock older than 30 minutes counts as unknown (the screens say "assumed hours"), so keep `npm run telematics:sync -- --watch` running while you look. A connection someone switched to Samsara or off is put back to the simulator (a saved token stays saved, unused); a provider change drops the stored positions and hours, so `/live` shows no live data until the next sync.

## End-to-end checks

`npm run e2e` checks the stack first (also that no `.env.production.local`, `.env.production` or `.env` names another API URL), then resets and seeds the local database, builds the app and runs Playwright. `npm run qa` ends with it. `npx playwright test` alone runs the checks on the database as it is (they pass on a database an earlier run has used). One environment variable:

- `E2E_PORT` (default 3200): the port the app under test is built for and started on. Use another one when this checkout's port is taken, for example by another worktree.

Playwright always builds and starts the app under test itself; a server already listening on that port fails the run (there is no switch to test a server started by hand). The app under test gets the checked API URL and keys in its environment (playwright.config.ts), which wins over every env file Next reads, and `NEXT_TELEMETRY_DISABLED=1` (also set by `npm run build`). It runs with a preload (`e2e/support/block-external.mjs`) that refuses every request to a host other than `127.0.0.1` or `localhost` like a network failure and counts the refusals in `test-results/blocked-requests.log`: nothing the app does during the checks reaches Samsara or any other outside service. The block proves itself before any test runs: each run makes a random nonce and gives it only to the server it starts; the preload writes a marker with it under `test-results/armed/`, and `e2e/support/global-setup.ts` stops the whole suite, before a page loads, unless the running `next start` on that port wrote this run's marker. The browser's map tiles are refused by the tests themselves.

The live-map checks first run `npm run seed` (local stack only, as above), which re-creates the live loads when they are more than two hours old, so they pass whenever they run; then the telematics sweep once, with `CRON_SECRET` from `.env.local`.

All demo accounts use the password `tms-demo-2026`. It is for the local stack only.

| Account | Who | Room and rights |
| --- | --- | --- |
| `admin@tms.local` | Platform admin | No room. Sees Platform › Rooms and can enter any room |
| `owner@demo.tms.local` | Owner | Demo Carrier: owner, full access |
| `dispatch@demo.tms.local` | Dispatcher | Demo Carrier: edit on Loads, Live map, Customers, Places, Drivers, Trucks, Trailers and Maintenance |
| `accounting@demo.tms.local` | Accounting | Demo Carrier: view on Loads, Customers, Accounting, Reports and Maintenance (sees the Accounting screen, invoices, Reports and repair costs, changes nothing there); edit on Payroll (builds, approves and pays the weekly settlements) |
| `billing@demo.tms.local` | Billing | Demo Carrier: view on Loads, edit on Accounting (billing status, invoices, payments); no Reports, no Maintenance |
| `nomodules@demo.tms.local` | No rights | Demo Carrier: member with no module rights |
| `owner@other.tms.local` | Owner | Other Carrier: owner, full access |

Both rooms use the Central time zone (America/Chicago) and have every module switched on. All names and addresses are made up.

## The first platform admin of a deployment

A new deployment has no users. Apply the settings in `docs/deployment.md` first, then create the first platform admin with the service key of that project:

```sh
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service key> \
PLATFORM_ADMIN_EMAIL=<your email> \
PLATFORM_ADMIN_PASSWORD=<at least 10 characters> \
npm run bootstrap:platform-admin -- --confirm-host <project>.supabase.co
```

- The script prints the target host first. For anything that is not the local stack, it does nothing unless you confirm that exact host: `--confirm-host <host>` or `BOOTSTRAP_PLATFORM_ADMIN_CONFIRM=<host>`. A confirmation that names a different host is refused. There is no `--yes`.
- If the email has no account yet, it creates one with that password and makes it a platform admin.
- If the account exists, it makes it a platform admin and keeps its password. Add `--reset-password` to set the password from `PLATFORM_ADMIN_PASSWORD`; this also unlocks an account that was waiting on an invite link.
- Running it again changes nothing and says so. It never prints the password.
- If it created the account (or set its password) but could not make it a platform admin, it says so: the account exists now. Run it again without `--reset-password` to finish.
- `PLATFORM_ADMIN_NAME` is optional and sets the profile name of a new account.

Then sign in and create the first room under Platform › Rooms.
