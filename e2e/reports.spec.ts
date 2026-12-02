// Reports end to end (Phase 6, task 4): the owner's indicators for a period
// are the sums of the Delivered tab of the loads list for the same delivery
// days (its footer, and its own CSV export added up here); the customer and
// dispatcher rows add up to the indicators and lead to their own loads; the
// breakdown's CSV is the table; a person without the reports right has no
// menu item and no page; another room's loads never reach these numbers.
// Against the production build and the seeded stack. The other specs deliver
// loads too (E2E- references, delivered today): every expectation here is read
// from the list at the moment of the check, never assumed from the seed.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_ROOMS } from "../scripts/seed-data/foundation";
import { todayIn } from "../src/lib/format/datetime";
import { addDays, presetPeriod, rangeLabel, type DateRange } from "../src/lib/reports/period";
import { expectRefused, HOMES, parseCsv, signIn, watchPage } from "./helpers";

const TZ = DEMO_ROOMS.find((r) => r.key === "demo")!.timezone;
const tile = (page: Page, label: string) => page.getByRole("region", { name: label, exact: true }).locator("[data-kpi-value]");
const breakdownRows = (page: Page) => page.locator("tbody tr[data-row]");
/** The loads list's totals line ("7 loads · $12,350 linehaul · $13,980 total · 6,210 loaded mi"). */
const listFooter = (page: Page) => page.getByText(/^\d[\d,]* loads? · /);

type Sums = { loads: string; linehaul: string; revenue: string; miles: string };

/** "$21,670.50" → 2167050. */
function cents(text: string): number {
  const m = /^\$([\d,]+)(?:\.(\d{2}))?$/.exec(text.trim());
  expect(m, `an amount: "${text}"`).not.toBeNull();
  return Number(m![1].replace(/,/g, "")) * 100 + Number(m![2] ?? "0");
}

/** The TONU of cancelled loads inside the revenue (0047), which the Delivered tab does not have; 0 without any. */
async function tonuCents(page: Page): Promise<number> {
  const line = page.getByText(/^Revenue includes TONU of cancelled loads: /);
  return (await line.count()) === 0 ? 0 : cents((await line.innerText()).replace(/^.*: /, ""));
}

/** The report's sums as the Delivered tab has them: revenue without the TONU, in cents. */
const withoutTonu = (s: Sums, tonu: number) => ({ ...s, revenue: cents(s.revenue) - tonu });

/** The report's four summed indicators, as shown. */
async function reportSums(page: Page): Promise<Sums> {
  return {
    loads: (await tile(page, "Loads").innerText()).trim(),
    linehaul: (await tile(page, "Linehaul").innerText()).trim(),
    revenue: (await tile(page, "Revenue").innerText()).trim(),
    miles: (await tile(page, "Loaded miles").innerText()).trim(),
  };
}

/**
 * The Delivered tab of the loads list for the delivery days of `r` (plus
 * `extra` filters): its footer's sums, and the same count and total added up
 * from its CSV export, which must agree with the footer.
 */
async function deliveredSums(page: Page, r: DateRange, extra = ""): Promise<Sums> {
  const url = `/loads?tab=delivered&f.delivered=${r.from}..${r.to}${extra}`;
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  const text = (await listFooter(page).innerText()).trim();
  const m = /^([\d,]+) loads? · (\$[\d,.]+) linehaul · (\$[\d,.]+) total · ([\d,]+) loaded mi$/.exec(text);
  expect(m, `a footer line: "${text}"`).not.toBeNull();
  const res = await page.request.get(url.replace("/loads?", "/loads/export?"));
  expect(res.status()).toBe(200);
  const csv = parseCsv(await res.text());
  const total = csv[0].indexOf("Total");
  expect(total, `a Total column in ${JSON.stringify(csv[0])}`).toBeGreaterThanOrEqual(0);
  const rows = csv.slice(1).filter((x) => x.length > 1);
  expect(String(rows.length), "the export's rows are the footer's count").toBe(m![1].replace(/,/g, ""));
  const exported = rows.reduce((a, x) => a + Math.round(Number(x[total]) * 100), 0);
  expect(exported, "the export's totals add up to the footer's").toBe(cents(m![3]));
  return { loads: m![1], linehaul: m![2], revenue: m![3], miles: m![4] };
}

/** The breakdown's rows as shown: name, loads, revenue in cents. */
async function breakdown(page: Page): Promise<{ name: string; loads: number; revenue: number; href: string | null }[]> {
  const out = [];
  for (const row of await breakdownRows(page).all()) {
    const name = (await row.getByRole("rowheader").innerText()).trim();
    const cells = await row.getByRole("cell").allInnerTexts();
    const link = row.getByRole("rowheader").getByRole("link");
    out.push({ name, loads: Number(cells[0].replace(/,/g, "")), revenue: cents(cells[1]), href: (await link.count()) ? await link.getAttribute("href") : null });
  }
  return out;
}

async function openReports(page: Page, query: string): Promise<void> {
  await page.goto(`/reports${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Indicators" })).toBeVisible();
}

test("the owner's indicators for a period are the Delivered tab's sums for the same delivery days", async ({ page }) => {
  const problems = watchPage(page);
  await signIn(page, "owner");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  // The default period is this month, and it says so.
  await expect(page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "This month" })).toHaveAttribute("aria-current", "page");

  // Last 90 days: the seeded deliveries (the history goes 12 weeks back) and whatever other specs delivered today.
  const today = todayIn(TZ);
  const last90 = presetPeriod("last_90", today);
  await page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "Last 90 days" }).click();
  await expect(page).toHaveURL(/\/reports\?period=last_90$/);
  await expect(page.getByRole("heading", { level: 2, name: rangeLabel(last90) })).toBeVisible();
  const shown = await reportSums(page);
  const tonu = await tonuCents(page);
  // The seed's cancelled load with a TONU.
  expect(tonu).toBeGreaterThanOrEqual(25_000);
  expect(Number(shown.loads)).toBeGreaterThanOrEqual(10);
  // The chart's table carries the same numbers: its buckets add up to the indicators.
  const trend = page.getByRole("table", { name: "Revenue by week" });
  const trendCells = await trend.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent ?? "")));
  expect(trendCells.reduce((a, [n]) => a + Number(n.replace(/,/g, "")), 0)).toBe(Number(shown.loads));
  expect(trendCells.reduce((a, [, r]) => a + cents(r), 0)).toBe(cents(shown.revenue));

  // The customer rows add up to the indicators.
  const customers = await breakdown(page);
  expect(customers.length).toBeGreaterThan(1);
  expect(customers.reduce((a, r) => a + r.loads, 0)).toBe(Number(shown.loads));
  expect(customers.reduce((a, r) => a + r.revenue, 0)).toBe(cents(shown.revenue));
  await expect(page.locator("tfoot")).toContainText(shown.revenue);

  // "Open these loads" is the Delivered tab of the same days, and its sums are the report's.
  await expect(page.getByRole("link", { name: "Open these loads" })).toHaveAttribute("href", `/loads?tab=delivered&f.delivered=${last90.from}..${last90.to}`);
  expect(withoutTonu(await deliveredSums(page, last90), 0)).toEqual(withoutTonu(shown, tonu));

  // A customer's row leads to its loads of the period, and they are the row's.
  // Never Schneider's: its revenue has the seed's TONU, nor another row a spec gave one (the numbers of TQL: E2E loads).
  const top = customers.find((c) => c.href && c.name !== "Schneider" && c.name !== "TQL")!;
  expect(top.href).toMatch(new RegExp(`^/loads\\?tab=delivered&f\\.customer=[0-9a-f-]{36}&f\\.delivered=${last90.from}\\.\\.${last90.to}$`));
  const ofTop = await deliveredSums(page, last90, top.href!.replace(/^.*?(&f\.customer=[^&]+).*$/, "$1"));
  expect([Number(ofTop.loads), cents(ofTop.revenue)]).toEqual([top.loads, top.revenue]);
  await openReports(page, "?period=last_90");
  await breakdownRows(page).getByRole("link", { name: top.name, exact: true }).click();
  await page.waitForURL((u) => u.pathname + u.search === top.href);
  await expect(listFooter(page)).toContainText(`${top.loads} ${top.loads === 1 ? "load" : "loads"} · `);

  // Dispatchers: the same check for each dispatcher who has a row link.
  await openReports(page, "?period=last_90&by=dispatchers");
  const dispatchers = await breakdown(page);
  expect(dispatchers.reduce((a, r) => a + r.revenue, 0)).toBe(cents(shown.revenue));
  let left = 0;
  for (const d of dispatchers.filter((x) => x.href)) {
    const sums = await deliveredSums(page, last90, d.href!.replace(/^.*?(&f\.dispatcher=[^&]+).*$/, "$1"));
    expect(Number(sums.loads), d.name).toBe(d.loads);
    left += d.revenue - cents(sums.revenue);
    expect(d.revenue, d.name).toBeGreaterThanOrEqual(cents(sums.revenue));
  }
  // What the rows have above their delivered loads is the TONU of the rows with a link.
  expect(left).toBeLessThanOrEqual(tonu);

  // A custom range through the form: the last 7 days, read the right way round when entered backwards.
  await openReports(page, "");
  const week = { from: addDays(today, -6), to: today };
  const form = page.getByRole("form", { name: "Custom range" });
  await form.getByLabel("From").fill(week.to);
  await form.getByLabel("To").fill(week.from);
  await form.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(new RegExp(`from=${week.to}&to=${week.from}`));
  await expect(page.getByRole("heading", { level: 2, name: rangeLabel(week) })).toBeVisible();
  // Shorter than 15 days: by day.
  await expect(page.getByRole("heading", { level: 2, name: "Revenue by day" })).toBeVisible();
  const weekShown = await reportSums(page);
  expect(Number(weekShown.loads)).toBeGreaterThan(0);
  const weekTonu = await tonuCents(page);
  expect(withoutTonu(await deliveredSums(page, week), 0)).toEqual(withoutTonu(weekShown, weekTonu));

  problems.expectClean();
});

test("the breakdown's export is the table, in the table's order", async ({ page }) => {
  await signIn(page, "owner");
  await openReports(page, "?period=last_90&by=drivers&sort=name");
  const rows = await breakdown(page);
  const names = rows.map((r) => r.name);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en-US")));
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export" }).click();
  const file = await download;
  const today = todayIn(TZ);
  const last90 = presetPeriod("last_90", today);
  expect(file.suggestedFilename()).toBe(`report-drivers-${last90.from}-to-${last90.to}.csv`);
  const csv = parseCsv(readFileSync(await file.path(), "utf8")).filter((r) => r.length > 1);
  expect(csv[0]).toEqual(["Driver", "Loads", "Revenue", "Revenue share %", "Loaded miles", "Revenue per loaded mile", "On-time loads", "Loads with arrival and window", "On-time %", "Empty miles", "Loads with empty miles", "Total miles", "Deadhead %", "Revenue per mile"]);
  expect(csv.slice(1).map((r) => [r[0], Number(r[1]), Math.round(Number(r[2]) * 100)])).toEqual(rows.map((r) => [r.name, r.loads, r.revenue]));
  const shares = csv.slice(1).reduce((a, r) => a + Number(r[3]) * 10, 0);
  expect(Math.abs(shares - 1000)).toBeLessThanOrEqual(csv.length); // tenths of a percent, each rounded
});

test("Trucks: Net is revenue less fuel, tolls, other expenses and repairs, in the table and its export (owner decision 2026-11-17)", async ({ page }) => {
  await signIn(page, "owner");
  await openReports(page, "?period=last_90&by=trucks");
  const table = page.getByRole("table", { name: "Trucks" });
  const heads = (await table.getByRole("columnheader").allInnerTexts()).map((t) => t.replace(/[↑↓]/g, "").trim().toUpperCase());
  expect(heads).toEqual(expect.arrayContaining(["FUEL", "TOLLS", "OTHER EXPENSES", "MAINTENANCE", "NET"]));
  await expect(table.getByRole("columnheader", { name: /^Net/ })).toHaveAttribute("title", "Revenue less fuel, tolls, other expenses and repairs.");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export" }).click();
  const csv = parseCsv(readFileSync(await (await download).path(), "utf8")).filter((r) => r.length > 1);
  const col = (name: string) => csv[0].indexOf(name);
  expect(csv[0].slice(-5)).toEqual(["Fuel", "Tolls", "Other expenses", "Maintenance", "Net"]);
  const cents = (v: string) => Math.round(Number(v || "0") * 100);
  for (const r of csv.slice(1)) {
    const want = cents(r[col("Revenue")]) - cents(r[col("Fuel")]) - cents(r[col("Tolls")]) - cents(r[col("Other expenses")]) - cents(r[col("Maintenance")]);
    expect(cents(r[col("Net")]), r[0]).toBe(want);
  }
});

test("Empty miles is over every delivered load and says how many have them (owner decision 2026-11-17)", async ({ page }) => {
  await signIn(page, "owner");
  await openReports(page, "?period=last_90");
  const region = page.getByRole("region", { name: "Empty miles", exact: true });
  const value = (await region.locator("[data-kpi-value]").innerText()).trim();
  if (value === "—") await expect(region).toContainText("No empty miles recorded");
  else {
    expect(value).toMatch(/^\d+\.\d%$/);
    const note = region.getByText(/^\d[\d,]* of [\d,]+ loads? (has|have) empty miles$/);
    if ((await note.count()) === 0) await expect(region).not.toContainText(" with empty miles");
  }
});

test("billing (no Reports right) has no Reports menu item, and the page and its export send her home", async ({ page, browser }) => {
  // The accounting clerk has the right (seed): the item is there for her.
  const clerk = await (await browser.newContext()).newPage();
  await signIn(clerk, "accounting");
  await expect(clerk.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" })).toBeVisible();
  await clerk.context().close();

  await signIn(page, "billing");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Accounting" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" })).toHaveCount(0);
  await expectRefused(page, "/reports", { redirectTo: HOMES.billing });
  await expectRefused(page, "/reports?period=last_90&by=dispatchers", { redirectTo: HOMES.billing });
  const csv = await page.request.get("/reports/export?period=last_90", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  expect(new URL(csv.headers().location ?? "", "http://x").pathname).toBe(HOMES.billing);
});

test("another room's loads never reach the numbers: each owner sees exactly their own Delivered tab", async ({ page, browser }) => {
  const last90 = presetPeriod("last_90", todayIn(TZ));

  // The other room: its own seeded deliveries (Kestrel Lane Brokerage) and nothing of Demo Carrier.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, "otherOwner");
  await openReports(other, "?period=last_90");
  const otherShown = await reportSums(other);
  expect(await deliveredSums(other, last90)).toEqual(otherShown);
  await openReports(other, "?period=last_90");
  const otherCustomers = (await breakdown(other)).map((r) => r.name);
  expect(otherCustomers).toEqual(["Kestrel Lane Brokerage"]);
  // A room parameter in the URL changes nothing: the room is the session's.
  await openReports(other, "?period=last_90&room=demo&p_org=demo");
  expect(await reportSums(other)).toEqual(otherShown);
  await other.context().close();

  // Demo Carrier: its own Delivered tab, and no row of the other room's customer.
  await signIn(page, "owner");
  await openReports(page, "?period=last_90");
  const shown = await reportSums(page);
  const tonu = await tonuCents(page);
  const names = (await breakdown(page)).map((r) => r.name);
  expect(names).not.toContain("Kestrel Lane Brokerage");
  expect(withoutTonu(await deliveredSums(page, last90), 0)).toEqual(withoutTonu(shown, tonu));
});

test("Dispatchers: the comparison with commission and estimated profit, the trend by month, and the printable page with the same totals", async ({ page, browser }) => {
  const problems = watchPage(page);
  await signIn(page, "owner");
  await openReports(page, "?period=last_90&by=dispatchers");
  const table = page.getByRole("table", { name: "Dispatchers" });
  const heads = (await table.getByRole("columnheader").allInnerTexts()).map((t) => t.replace(/[↑↓]/g, "").trim().toUpperCase());
  expect(heads).toEqual(expect.arrayContaining(["EMPTY MI", "TOTAL MI", "DEADHEAD", "ALL-MILE RPM", "AVERAGE PER LOAD", "PENDING CHARGES", "COMMISSION", "ESTIMATED PROFIT"]));
  // The seed's commission terms: somebody earned one.
  const at = heads.indexOf("COMMISSION") - 1; // the name is a row header, not a cell
  const total = (await page.locator("tfoot").getByRole("cell").allInnerTexts()).map((t) => t.trim());
  expect(cents(total[at])).toBeGreaterThan(0);

  await page.getByRole("navigation", { name: "Trend" }).getByRole("link", { name: "Month" }).click();
  await expect(page).toHaveURL(/[?&]trend=month/);
  await expect(page.getByRole("heading", { level: 2, name: "Revenue by month" })).toBeVisible();

  await page.getByRole("link", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/print\?/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Report");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  const printed = page.getByRole("table", { name: "Dispatchers" }).getByRole("row", { name: /^Total/ });
  expect((await printed.getByRole("cell").allInnerTexts()).map((t) => t.trim())).toEqual(total);
  await expect(page.getByRole("table", { name: "Revenue by month" })).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("link", { name: "Back to reports" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  problems.expectClean();

  // Reports without the right to pay would not show the money; billing (no Reports at all) has no print page either.
  const billing = await (await browser.newContext()).newPage();
  await signIn(billing, "billing");
  await expectRefused(billing, "/reports/print", { redirectTo: HOMES.billing });
  await billing.context().close();
});
