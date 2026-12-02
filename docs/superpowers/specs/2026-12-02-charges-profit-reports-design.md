# Charges, trip profit and reports (design)

Date: 2026-12-02. Requests: `docs/requests/2026-11-30-colleague-13-points.md`, sections 8, 12 and 7.
Owner decisions: 391 (every approved charge counts in RPM), 392 (the dispatcher sets pending or approved), 393 (commission is a percent of the load's revenue), 394 (a Factored mark and a file, no direct link), 395 (trip costs from the truck's cost per mile over the last 4 weeks).
Status: approved (decision 397, 2026-12-02).

## Why

- Extra charges that a broker has not agreed to yet look like money already earned.
- Nobody sees what a trip leaves after the driver, fuel and tolls.
- Managers cannot compare dispatchers on every figure the company uses.

## Goals

1. Seven new charge kinds, and pending charges kept apart from earned money.
2. An estimated profit per load and per trip.
3. A dispatcher's commission for a period.
4. A Factored mark on an invoice, and a CSV file for the factor.
5. Reports: full dispatcher comparison, average per truck, all-mile RPM, month and year, print to PDF.

Not goals: a direct link to a factor; paying the commission through payroll; repairs in trip profit; a PDF library.
It has failed if a pending charge reaches an invoice, a settlement, gross or RPM.

## Approaches

1. **Chosen: pending charges in their own table.** `load_charges` keeps meaning "approved". Invoices, pay and all existing sums stay correct without a change. Approving moves the row. Cost: one more small list on the load.
2. A status column on `load_charges`. One list, but about a dozen database functions need a new filter, and one missed filter overbills a broker.
3. Pending charges as notes with an amount. Cheapest, but no total and no approval history.

## A. Charge kinds

- New kinds: `layover`, `tonu`, `extra_stop`, `extra_mileage`, `tarping`, `driver_assist`, `permit`. Labels: Layover, TONU, Extra stop, Extra mileage, Tarping, Driver assist, Permit. "Other charges" is the existing `misc`.
- They work everywhere a kind is listed: load form, load card, invoice, QuickBooks item names, history import, rate confirmation reading, payroll and loads CSV.
- Driver pay does not change: it uses linehaul, fuel surcharge and detention only, as today (my call).

## B. Pending charges

- Table `load_pending_charges`: load, kind, amount, description, status (`pending`, `approved`, `rejected`), who and when decided. Linehaul and fuel surcharge cannot be pending.
- The load card shows "Pending charges" under the approved total, with their own total. Buttons: Add, Approve, Reject (loads edit).
- Approve adds the row to `load_charges` in one transaction. A second Approve on the same row does nothing.
- After the invoice is issued, Approve is refused: "This load is already invoiced. Void the invoice to add a charge." The row stays pending (my call).
- The load form keeps its charges as they are: what is typed there is approved. All stored charges stay approved.
- The loads list gets a "Pending charges" filter, not a new column. Each decision is written to the load history.

## C. RPM

- Load card, load form and trip panel: RPM uses all approved charges except lumper (my call: lumper is money paid to a warehouse and returned, not earned). Reports already divide all charges by miles; they drop lumper from RPM too, so both agree. Gross keeps lumper.
- Past periods will show slightly different RPM. Stored data does not change.

## D. TONU on a cancelled load

- Today a cancelled load cannot be invoiced and is outside revenue. An approved TONU charge on a cancelled load becomes billable; its invoice holds only the TONU lines.
- TONU counts in gross, by customer, dispatcher, driver and truck. It adds no load, no miles and nothing to RPM.

## E. Dispatcher commission

- Table `dispatcher_commission_terms`: member, percent with two decimals (0 to 100), valid from a date. Rows are never edited; a new percent is a new row with its own date. Set in Settings, Team.
- Commission of a load = percent valid on its delivery day × its approved charges, rounded to the cent. TONU uses the cancellation day.
- Shown in the Dispatchers report and in trip profit. It is a figure, not a payout.

## F. Estimated trip profit

Profit = approved charges − lumper − driver pay − commission − truck costs.

- Driver pay: the settlement line when there is one, else computed from the current pay terms. Team loads count both drivers.
- Truck costs: the truck's fuel, tolls and other expenses over the 28 days ending on the delivery day (today if not delivered), divided by its delivered loaded + empty miles of those days, times the load's miles. Repairs are excluded.
- If the truck drove under 500 miles in that window, the whole fleet's cost per mile is used, marked "fleet average". With no expenses at all, the line reads "No expense data" and profit is not shown. A missing profit is never shown as zero.
- Shown on the load card, the trip panel and the Dispatchers report. Every place says "Estimated".
- Visible only with both reports view and payroll view, because it reveals pay (my call). The database refuses it too.

## G. Factored invoices

- An issued invoice can be marked Factored: date, factor name, fee, advance. The factor name and usual fee percent are set in Settings, Accounting. The mark can be removed with a reason until the invoice is paid.
- Factored is a mark, not a status: the invoice stays issued, then paid. Accounting gets the filters Factored, Not factored.
- CSV of up to 100 chosen invoices: number, date, due date, customer, MC number, load number, reference, amount, fee, advance.
- Voiding a factored invoice is refused until the mark is removed.
- A paid invoice's fee is shown in accounting; it is not taken from trip profit (my call).

## H. Reports

- Every tab gets: gross, loaded, empty and total miles, deadhead %, loaded RPM, all-mile RPM, loads.
- The Dispatchers tab adds average per load, commission, estimated profit and pending charges.
- A new tile: average gross per truck (trucks with a delivered load in the period).
- Trend gets Day, Week, Month, Year. New periods: This year, Last year. Already there: by broker or customer, custom periods, CSV.
- "Print" opens a page for the browser's Save as PDF, the same way invoices work.
- An unknown empty mile value counts as 0 with a note of how many loads lack it, as today.

## Security and data

- One new migration, 0047. Row security, organization guards, audit and `updated_at` as in AGENTS.md. No backfill.
- Every read is filtered by the active room. New report functions check rights inside the database.

## Tests

- Unit: RPM, commission, profit (no miles, no expenses, team, trip), CSV, periods, actions.
- qa:rls: pending charges stay out of invoice, pay and reports; two approvals at once; profit refused without payroll view; other room refused.
- e2e: add, approve and reject a charge; TONU invoice; mark Factored and download; dispatcher comparison and print page.

## Builder check

Skipped as a separate helper (thrifty mode); the final Opus review reads the spec with the code.
