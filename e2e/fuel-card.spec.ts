// Fuel card import end to end (migration 0043): a Fleet One report uploaded
// on Accounting › Expenses › Import fuel card makes expenses of the lines
// whose unit is a truck of the room ("01031" is truck 1031), keeps the others
// open under "Lines without a truck", skips what is not fuel or DEF with its
// row and reason, and skips every line on a second upload of the same file;
// Assign makes an open unit's lines expenses of the chosen truck, Dismiss
// drops them. An accounting viewer reads the open lines but cannot upload,
// assign or dismiss; a person without the accounting right has no page.
//
// Against the production build and the seeded stack: the seed
// (scripts/seed-data/fuel-card.ts) leaves one open line of unit 2999 in Demo
// Carrier, which this spec only reads. Reruns and any order of the spec
// files: every upload carries its own invoice numbers, unit labels and stop
// name; every count is of this run's rows.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_ROOMS } from "../scripts/seed-data/foundation";
import { FUEL_CARD_SEED_UNMATCHED } from "../scripts/seed-data/fuel-card";
import { addDays } from "../src/lib/accounting/dates";
import { todayIn } from "../src/lib/format/datetime";
import { expectRefused, HOMES, signIn, watchPage } from "./helpers";

const TZ = DEMO_ROOMS.find((r) => r.key === "demo")!.timezone;
const PATH = "/accounting/expenses/fuel";

/** A short tag of this run, upper case (unit labels are at most 20 characters of A–Z, 0–9 and "-"). */
const tag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();

const HEADER = "Card #,Tran Date,Invoice,Unit,Driver Name,Odometer,Location Name,City,State/ Prov,Fees,Item,Unit Price,Qty,Amt,DB,Currency,";

/** A report of this run: two lines of truck 1031 (one invoice), one line each of two units no truck has, and a snack. */
function report(run: string, day: string) {
  const stop = `E2E Fuel Stop ${run}`;
  const inv = (n: number) => `${Date.now()}${n}`;
  const keep = `K${run}`;
  const drop = `D${run}`;
  const one = inv(1);
  const line = (invoice: string, unit: string, item: string, price: string, qty: string, amt: string) =>
    ["90100", day, invoice, unit, "Test Driver", "0", stop, "SPRINGFIELD", "IL", "0.0", item, price, qty, amt, "Y", "USD/Gallons", ""].join(",");
  const csv = [
    HEADER,
    line(one, "01031", "ULSD", "4.000", "100.00", "400.00"),
    line(one, "01031", "DEFD", "4.000", "5.00", "20.00"),
    line(inv(2), keep, "ULSD", "4.000", "50.00", "200.00"),
    line(inv(3), drop, "ULSD", "4.000", "25.00", "100.00"),
    line(inv(4), keep, "SNCK", "2.000", "1.00", "2.00"),
  ].join("\r\n");
  return { csv, stop, keep, drop };
}

const openUnits = (page: Page) => page.getByRole("region", { name: "Lines without a truck" });
const unitRow = (page: Page, unit: string) => openUnits(page).locator("tbody tr").filter({ has: page.getByRole("cell", { name: unit, exact: true }) });

async function upload(page: Page, csv: string, name: string): Promise<void> {
  await page.getByLabel("Report file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Import", exact: true }).click();
}

test("a Fleet One report becomes expenses; unmatched units wait, then are assigned or dismissed", async ({ page }) => {
  const health = watchPage(page);
  const run = tag();
  const day = addDays(todayIn(TZ), -1);
  const { csv, stop, keep, drop } = report(run, day);
  const file = `fleet-one-${run}.csv`;
  await signIn(page, "owner");

  // From the Expenses tab.
  await page.goto("/accounting/expenses");
  await page.getByRole("link", { name: "Import fuel card" }).click();
  await expect(page).toHaveURL(new RegExp(`${PATH}$`));
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Import fuel card");
  // The seeded open line of unit 2999 is listed.
  await expect(unitRow(page, FUEL_CARD_SEED_UNMATCHED)).toBeVisible();

  // First upload: 1031's two lines are expenses, the two other units wait, the snack is skipped with its row.
  await upload(page, csv, file);
  const status = page.getByRole("status").filter({ hasText: file });
  await expect(status).toContainText("Imported 2 expenses. 2 lines wait for a truck. 1 line skipped.");
  await expect(status).toContainText("Row 6: Item SNCK is not fuel or DEF");
  await expect(unitRow(page, keep)).toBeVisible();
  await expect(unitRow(page, keep)).toContainText("$200.00");
  await expect(unitRow(page, drop)).toBeVisible();

  // The same file again: nothing new.
  await upload(page, csv, file);
  await expect(status).toContainText("Imported 0 expenses. 4 lines were already imported. 1 line skipped.");

  // Assign the kept unit to truck 1031; dismiss the other.
  const keepRow = unitRow(page, keep);
  await keepRow.getByLabel(`Truck for unit ${keep}`).selectOption({ label: "1031" });
  await keepRow.getByRole("button", { name: "Assign" }).click();
  await expect(unitRow(page, keep)).toHaveCount(0);
  await unitRow(page, drop).getByRole("button", { name: "Dismiss" }).click();
  await expect(unitRow(page, drop)).toHaveCount(0);
  await expect(unitRow(page, FUEL_CARD_SEED_UNMATCHED)).toBeVisible();

  // On the Expenses tab: three expenses of this run's stop on truck 1031 that day (diesel, DEF, the assigned line); the dismissed one is not.
  const option = page.getByRole("form", { name: "Filter expenses" }).getByLabel("Truck").locator("option", { hasText: /^1031$/ });
  await page.goto("/accounting/expenses");
  const t1031 = await option.getAttribute("value");
  expect(t1031).toBeTruthy();
  await page.goto(`/accounting/expenses?from=${day}&to=${day}`);
  const ours = page.locator("tr[data-row]").filter({ hasText: stop });
  await expect(ours).toHaveCount(3);
  await page.goto(`/accounting/expenses?truck=${t1031}&from=${day}&to=${day}`);
  await expect(ours).toHaveCount(3);
  await expect(ours.filter({ hasText: "$400.00" })).toHaveCount(1);
  await expect(ours.filter({ hasText: "$20.00" })).toHaveCount(1);
  await expect(ours.filter({ hasText: "$200.00" })).toHaveCount(1);
  health.expectClean();
});

test("a file that is not a Fleet One report is refused and nothing is imported", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto(PATH);
  await upload(page, "Unit,Date,Amount\r\n1031,2026-11-01,10\r\n", "other.csv");
  await expect(page.getByRole("alert").filter({ hasText: "This file is not a Fleet One transaction report." })).toBeVisible();
});

test("an accounting viewer reads the open lines but cannot upload, assign or dismiss", async ({ page }) => {
  await signIn(page, "accounting");
  await page.goto("/accounting/expenses");
  await expect(page.getByRole("link", { name: "Import fuel card" })).toHaveCount(0);
  await page.goto(PATH);
  await expect(unitRow(page, FUEL_CARD_SEED_UNMATCHED)).toBeVisible();
  await expect(page.getByLabel("Report file")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Assign" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
});

test("a person without the accounting right has no fuel card page", async ({ page }) => {
  await signIn(page, "dispatch");
  await expectRefused(page, PATH, { redirectTo: HOMES.dispatch });
});
