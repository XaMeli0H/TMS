// Truck expenses end to end (Phase 11): an expense added on Accounting ›
// Expenses is in the list and in the totals, edited and archived; the form's
// refusals; the truck card's last 90 days; an accounting viewer reads but
// does not write; a person without the accounting right has no tab and no
// page; another room never sees Demo Carrier's expenses; the Stats Weekly
// tolls of this week is the list's toll total for the same days.
//
// Against the production build and the seeded stack: the seed
// (scripts/seed-data/expenses.ts) gives the demo trucks twelve weeks of
// fuel, DEF, tolls and the rest along the miles of their loads, and the other
// room's truck 1041 its own.
// Reruns, and any order of the spec files: every added expense carries a
// unique vendor; every number is read from the screens at the moment of the
// check.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_ROOMS } from "../scripts/seed-data/foundation";
import { todayIn } from "../src/lib/format/datetime";
import { weekPair } from "../src/lib/reports/stats";
import { expectRefused, HOMES, parseCsv, signIn, unique, watchPage } from "./helpers";

const TZ = DEMO_ROOMS.find((r) => r.key === "demo")!.timezone;
const rows = (page: Page) => page.locator("tr[data-row]");
const totals = (page: Page) => page.locator("[data-expense-totals]");

/** "$21,670.50" or "$21,670" → 2167050. */
function cents(text: string): number {
  const m = /^\$([\d,]+)(?:\.(\d{2}))?$/.exec(text.trim());
  expect(m, `an amount: "${text}"`).not.toBeNull();
  return Number(m![1].replace(/,/g, "")) * 100 + Number(m![2] ?? "0");
}

/** The totals line: "12 expenses · $4,210.35 · …" → count and cents. */
async function totalsOf(page: Page): Promise<{ count: number; cents: number }> {
  const text = (await totals(page).innerText()).trim();
  const m = /^([\d,]+) expenses? · (\$[\d,.]+)/.exec(text);
  expect(m, `a totals line: "${text}"`).not.toBeNull();
  return { count: Number(m![1].replace(/,/g, "")), cents: cents(m![2]) };
}

/** The sum of the Amount column of the rows on the page. */
async function amountColumn(page: Page): Promise<number> {
  const texts = await rows(page).evaluateAll((trs) => trs.map((tr) => (tr.querySelectorAll("td")[8]?.textContent ?? "").trim()));
  return texts.reduce((a, t) => a + cents(t), 0);
}

async function openExpenses(page: Page, query = ""): Promise<void> {
  await page.goto(`/accounting/expenses${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Accounting" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Expenses" })).toHaveAttribute("aria-current", "page");
}

async function truckId(page: Page, unit: string): Promise<string> {
  const option = page.getByRole("form", { name: "Filter expenses" }).getByLabel("Truck").locator("option", { hasText: new RegExp(`^${unit}$`) });
  const value = await option.getAttribute("value");
  expect(value).toBeTruthy();
  return value!;
}

test("an expense added on the Expenses tab is in the list and in its totals, is edited and archived", async ({ page }) => {
  const health = watchPage(page);
  const today = todayIn(TZ);
  const vendor = `${unique("E2E")} Fuel Stop`;
  await signIn(page, "owner");

  // From Accounting: the Expenses tab, after Void.
  await page.goto("/accounting");
  const views = page.getByRole("navigation", { name: "Views" });
  await expect(views.getByRole("link")).toHaveText([/^Ready to bill/, /^Papers complete/, /^Billed/, /^Paid/, /^Void/, "Expenses"]);
  await views.getByRole("link", { name: "Expenses" }).click();
  await expect(page).toHaveURL(/\/accounting\/expenses$/);
  expect(await rows(page).count()).toBeGreaterThan(0);

  // Truck 1031, today: the totals before.
  const t1031 = await truckId(page, "1031");
  const filtered = `?truck=${t1031}&from=${today}&to=${today}`;
  await openExpenses(page, filtered);
  // The totals line is there with no rows too ("0 expenses · $0.00").
  const before = await totalsOf(page);

  // The form refuses fuel without gallons and a day after today.
  await page.getByRole("link", { name: "Add expense" }).click();
  const add = page.getByRole("dialog", { name: "Add expense" });
  await add.getByLabel("Kind").selectOption("fuel");
  await add.getByLabel("Truck").selectOption(t1031);
  await add.getByLabel("Amount ($)").fill("412.35");
  await add.getByLabel("Vendor").fill(vendor);
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add.getByText("Enter the gallons of a fuel purchase.")).toBeVisible();
  await add.getByLabel("Gallons").fill("118.25");
  await add.getByLabel("Date").fill("2099-01-01");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add.getByText("The date can't be after today.")).toBeVisible();
  // QA MON-3, MON-6: a day more than 5 years back, and gallons or an amount of zero, each say so.
  await add.getByLabel("Date").fill("1900-01-01");
  await add.getByLabel("Gallons").fill("0");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add.getByText(/^Enter a date from [A-Z][a-z]{2} \d{1,2}, \d{4} to [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/)).toBeVisible();
  await expect(add.getByText("Enter an amount greater than zero.")).toBeVisible();
  await add.getByLabel("Gallons").fill("118.25");
  await add.getByLabel("Date").fill(today);
  await add.getByLabel("State").selectOption("IL");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toHaveCount(0);

  // In the list, with its price per gallon; in the totals.
  const row = rows(page).filter({ hasText: vendor });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("$412.35");
  await expect(row).toContainText("$3.49");
  await expect(row).toContainText("IL");
  const after = await totalsOf(page);
  expect(after.count).toBe(before.count + 1);
  expect(after.cents).toBe(before.cents + 41235);
  expect(after.cents).toBe(await amountColumn(page));
  // Fuel's gallons beside fuel's own price; DEF's gallons, when any, apart.
  await expect(totals(page)).toContainText(/ gal fuel · \$[\d,.]+\/gal/);
  await expect(totals(page)).not.toContainText("/gal fuel");

  // The export is the filtered list.
  const href = await page.getByRole("link", { name: "Export" }).getAttribute("href");
  expect(href).toContain(`/accounting/expenses/export?truck=${t1031}`);
  const csv = await page.request.get(href!);
  expect(csv.status()).toBe(200);
  const table = parseCsv(await csv.text());
  expect(table[0].slice(0, 10)).toEqual(["Date", "Truck", "Driver number", "Driver", "Kind", "Vendor", "State", "Gallons", "$/gal", "Amount"]);
  expect(table.length - 1).toBe(after.count);
  expect(table.find((r) => r[5] === vendor)?.[9]).toBe("412.35");

  // Edit: the amount changes, the totals follow.
  await row.getByRole("link", { name: /^Edit / }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense" });
  await expect(edit.getByLabel("Vendor")).toHaveValue(vendor);
  await edit.getByLabel("Amount ($)").fill("400.00");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await expect(rows(page).filter({ hasText: vendor })).toContainText("$400.00");
  expect((await totalsOf(page)).cents).toBe(before.cents + 40000);

  // The truck card shows the last 90 days and links to the list.
  await page.goto("/trucks?tab=all&q=1031");
  const truckRow = rows(page).filter({ hasText: "1031" });
  await expect(truckRow).toHaveCount(1);
  await truckRow.getByRole("link").first().click();
  const card = page.getByRole("complementary", { name: "Truck 1031" });
  const block = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Expenses, last 90 days" }) });
  await expect(block).toContainText("Fuel");
  await block.getByRole("link", { name: "Open these expenses" }).click();
  await expect(page).toHaveURL(new RegExp(`/accounting/expenses\\?truck=${t1031}&from=`));
  await expect(rows(page).filter({ hasText: vendor })).toHaveCount(1);

  // Archive: gone from the list and the totals.
  await openExpenses(page, filtered);
  await rows(page).filter({ hasText: vendor }).getByRole("button", { name: /^Archive / }).click();
  await expect(rows(page).filter({ hasText: vendor })).toHaveCount(0);
  expect(await totalsOf(page)).toEqual(before);
  health.expectClean();
});

test("an accounting viewer reads expenses but has no Add, Edit or Archive", async ({ page }) => {
  await signIn(page, "accounting");
  await openExpenses(page);
  expect(await rows(page).count()).toBeGreaterThan(0);
  await expect(page.getByRole("link", { name: "Add expense" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Archive / })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Edit / })).toHaveCount(0);
  // A dialog in the URL does not open for a viewer.
  await openExpenses(page, "?new=1");
  await expect(page.getByRole("dialog", { name: "Add expense" })).toHaveCount(0);
});

test("a person without the accounting right has no Accounting, no Expenses page or export, and no expenses on a truck card", async ({ page }) => {
  await signIn(page, "dispatch");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Accounting" })).toHaveCount(0);
  await expectRefused(page, "/accounting/expenses", { redirectTo: HOMES.dispatch });
  const csv = await page.request.get("/accounting/expenses/export", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  await page.goto("/trucks?tab=all&q=1031");
  await rows(page).filter({ hasText: "1031" }).getByRole("link").first().click();
  const card = page.getByRole("complementary", { name: "Truck 1031" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { level: 3, name: "Expenses, last 90 days" })).toHaveCount(0);
});

test("another room's owner sees only their own expenses", async ({ page }) => {
  await signIn(page, "otherOwner");
  await openExpenses(page);
  await expect(rows(page).filter({ hasText: "Bloomington Fuel Co-op" }).first()).toBeVisible();
  await expect(page.getByText("Prairie Fuel Stop #12")).toHaveCount(0);
  await expect(page.getByText("Lakeside Truck Wash")).toHaveCount(0);
  const csv = parseCsv(await (await page.request.get("/accounting/expenses/export")).text());
  expect(csv.slice(1).every((r) => r[1] === "1041")).toBe(true);
});

test("this week's Weekly tolls on Stats is the toll total of the Expenses list for the same days", async ({ page }) => {
  await signIn(page, "owner");
  const { thisWeek } = weekPair(todayIn(TZ));
  await openExpenses(page, `?kind=toll&from=${thisWeek.from}&to=${thisWeek.to}`);
  const listed = (await totalsOf(page)).cents;

  await page.goto("/reports/stats");
  await expect(page.getByRole("heading", { level: 3, name: "Weekly tolls", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Weekly tolls", exact: true });
  if (listed === 0) {
    // No tolls in the whole range draws no table; this week's row is zero otherwise.
    if ((await table.count()) === 0) return;
  }
  const last = await table.locator("tbody tr").last().evaluate((tr) => (tr.querySelector("td")?.textContent ?? "").trim());
  expect(cents(last), "this week's tolls on Stats").toBe(listed);
  // The other expense charts are there too.
  for (const name of ["Weekly fuel cost", "Weekly fuel-adjusted $ per loaded mile", "Fuel cost by month", "Gallons by month", "Average price per gallon by month"]) {
    await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  }
});
