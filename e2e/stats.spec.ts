// Reports › Stats end to end (Phase 6b): the owner's tiles are the loads
// list's All tab for the days the loads were entered (Sunday to Saturday),
// the Loads entered chart's table adds up to them, and the Weekly linehaul of
// this week is the Delivered tab's linehaul for the same delivery days; a
// weekly chart's CSV is its table; a person without the reports right has no
// Stats tab and no page; another room's loads never reach the numbers.
// Against the production build and the seeded stack. Other specs enter and
// deliver loads too (E2E- references, today): every expectation here is read
// from the list at the moment of the check, never assumed from the seed.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_ROOMS } from "../scripts/seed-data/foundation";
import { todayIn } from "../src/lib/format/datetime";
import type { DateRange } from "../src/lib/reports/period";
import { resolveWeeks, parseStatsState, weekPair } from "../src/lib/reports/stats";
import { expectRefused, HOMES, parseCsv, signIn, watchPage } from "./helpers";

const TZ = DEMO_ROOMS.find((r) => r.key === "demo")!.timezone;
const tile = (page: Page, label: string) => page.getByRole("region", { name: label, exact: true }).locator("[data-kpi-value]");
/** The loads list's totals line ("7 loads · $12,350 linehaul · $13,980 total · 6,210 loaded mi"). */
const listFooter = (page: Page) => page.getByText(/^\d[\d,]* loads? · /);

/** "$21,670.50" → 2167050. */
function cents(text: string): number {
  const m = /^\$([\d,]+)(?:\.(\d{2}))?$/.exec(text.trim());
  expect(m, `an amount: "${text}"`).not.toBeNull();
  return Number(m![1].replace(/,/g, "")) * 100 + Number(m![2] ?? "0");
}
const num = (text: string) => Number(text.trim().replace(/,/g, ""));

/** The list's footer for `url`: count and linehaul in cents; zero when the tab has no loads (no footer line). */
async function listSums(page: Page, url: string): Promise<{ loads: number; linehaul: number }> {
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  if ((await listFooter(page).count()) === 0) return { loads: 0, linehaul: 0 };
  const text = (await listFooter(page).innerText()).trim();
  const m = /^([\d,]+) loads? · (\$[\d,.]+) linehaul · /.exec(text);
  expect(m, `a footer line: "${text}"`).not.toBeNull();
  return { loads: num(m![1]), linehaul: cents(m![2]) };
}

const enteredUrl = (r: DateRange) => `/loads?tab=all&f.entered=${r.from}..${r.to}`;
const deliveredUrl = (r: DateRange) => `/loads?tab=delivered&f.delivered=${r.from}..${r.to}`;

/** A chart's table: its column headers and its rows (row header, cells). */
async function chartTable(page: Page, name: string): Promise<{ headers: string[]; rows: { head: string; cells: string[] }[] }> {
  const table = page.getByRole("table", { name, exact: true });
  const headers = await table.locator("thead th").evaluateAll((ths) => ths.map((th) => (th.textContent ?? "").trim()));
  const rows = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => ({ head: (tr.querySelector("th")?.textContent ?? "").trim(), cells: [...tr.querySelectorAll("td")].map((td) => (td.textContent ?? "").trim()) })),
  );
  return { headers: headers.slice(1), rows };
}

/** The sum over all rows of the columns of week `prefix` ("Last week: " or "This week: "), without their Total column. */
function weekSum(t: { headers: string[]; rows: { cells: string[] }[] }, prefix: string, read: (s: string) => number): number {
  const cols = t.headers.map((h, i) => [h, i] as const).filter(([h]) => h.startsWith(prefix) && h !== `${prefix}Total`).map(([, i]) => i);
  expect(cols.length, `columns of ${prefix} in ${JSON.stringify(t.headers)}`).toBeGreaterThan(0);
  return t.rows.reduce((a, r) => a + cols.reduce((b, i) => b + read(r.cells[i]), 0), 0);
}

async function openStats(page: Page, query = ""): Promise<void> {
  await page.goto(`/reports/stats${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "This week against last week" })).toBeVisible();
}

/** Tiles against the All tab by entry days, and the Loads entered table against the tiles. */
async function expectTilesMatchList(page: Page): Promise<{ thisWeek: number; lastWeek: number }> {
  const { thisWeek, lastWeek } = weekPair(todayIn(TZ));
  await openStats(page);
  const shown = { thisWeek: num(await tile(page, "Loads this week").innerText()), lastWeek: num(await tile(page, "Loads last week").innerText()) };
  if (shown.thisWeek + shown.lastWeek > 0) {
    const entered = await chartTable(page, "Loads entered");
    expect(weekSum(entered, "This week: ", num), "the chart's this week").toBe(shown.thisWeek);
    expect(weekSum(entered, "Last week: ", num), "the chart's last week").toBe(shown.lastWeek);
    const linehaul = await chartTable(page, "Linehaul entered");
    const lhThis = weekSum(linehaul, "This week: ", cents);
    expect((await listSums(page, enteredUrl(thisWeek))).linehaul, "this week's linehaul entered").toBe(lhThis);
  }
  expect((await listSums(page, enteredUrl(thisWeek))).loads, "this week: the All tab by entry day").toBe(shown.thisWeek);
  expect((await listSums(page, enteredUrl(lastWeek))).loads, "last week: the All tab by entry day").toBe(shown.lastWeek);
  return shown;
}

test("the owner's Stats tiles and charts are the loads list's numbers for the same days", async ({ page }) => {
  const problems = watchPage(page);
  await signIn(page, "owner");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  const views = page.getByRole("navigation", { name: "Reports views" });
  await expect(views.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "Stats" }).click();
  await expect(page).toHaveURL(/\/reports\/stats$/);
  await expect(page.getByRole("navigation", { name: "Weeks" }).getByRole("link", { name: "12 weeks" })).toHaveAttribute("aria-current", "page");

  // The seed enters loads in both weeks: the tiles are not both empty.
  const shown = await expectTilesMatchList(page);
  expect(shown.thisWeek + shown.lastWeek).toBeGreaterThan(0);
  // A tile opens its loads: the All tab of its entry days.
  const { thisWeek } = weekPair(todayIn(TZ));
  await openStats(page);
  await page.getByRole("region", { name: "Loads this week", exact: true }).getByRole("link", { name: "Open these loads" }).click();
  await page.waitForURL((u) => u.pathname + u.search === enteredUrl(thisWeek));

  // Weekly linehaul: this week's row is the Delivered tab's linehaul for this week's delivery days.
  await openStats(page);
  const weekly = await chartTable(page, "Weekly linehaul");
  expect(weekly.rows.length).toBe(12);
  const lastRow = weekly.rows.at(-1)!;
  const delivered = await listSums(page, deliveredUrl(thisWeek));
  expect(cents(lastRow.cells[0]), `${lastRow.head}: the Delivered tab's linehaul`).toBe(delivered.linehaul);
  // Delivered count: this week's bars add up to the Delivered tab's count.
  await openStats(page);
  expect(weekSum(await chartTable(page, "Delivered count"), "This week: ", num)).toBe(delivered.loads);

  // Every chart of the three groups is there, drawn or saying it has no data.
  for (const name of [
    "Loads entered", "Linehaul entered", "Delivered by date", "Picked up by date", "Delivered count", "Picked up count",
    "Weekly total miles", "Weekly $ per loaded mile", "Contract vs spot $ per mile", "Weekly linehaul", "Sales distribution", "Weekly maintenance cost",
    "Truck ownership", "Trailer ownership",
  ]) {
    await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("heading", { level: 3, name: /^Trucks by hour, / })).toBeVisible();
  // The seed's completed repairs and owned trucks draw these two.
  await expect(page.getByRole("table", { name: "Weekly maintenance cost", exact: true })).toHaveCount(1);
  await expect(page.getByRole("table", { name: "Truck ownership", exact: true })).toHaveCount(1);

  // Four weeks: the range in the URL, four rows.
  await page.getByRole("navigation", { name: "Weeks" }).getByRole("link", { name: "4 weeks" }).click();
  await expect(page).toHaveURL(/\/reports\/stats\?weeks=4$/);
  expect((await chartTable(page, "Weekly linehaul")).rows.length).toBe(4);
  problems.expectClean();
});

test("a weekly chart's export is its table", async ({ page }) => {
  await signIn(page, "owner");
  await openStats(page);
  const table = await chartTable(page, "Weekly linehaul");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export Weekly linehaul" }).click();
  const file = await download;
  const range = resolveWeeks(parseStatsState({}), todayIn(TZ));
  expect(file.suggestedFilename()).toBe(`stats-linehaul-${range.from}-to-${range.to}.csv`);
  const csv = parseCsv(readFileSync(await file.path(), "utf8")).filter((r) => r.length > 1);
  expect(csv[0]).toEqual(["Week of", "Linehaul"]);
  expect(csv.slice(1).map((r) => r[0])).toEqual(range.weeks);
  expect(csv.slice(1).map((r) => Math.round(Number(r[1]) * 100))).toEqual(table.rows.map((r) => cents(r.cells[0])));
});

test("the monthly and fleet charts export too, and a range longer than 53 weeks says where it starts (QA MON-8)", async ({ page }) => {
  await signIn(page, "owner");
  await openStats(page);
  for (const [name, first] of [
    ["Fuel cost by month", "Month"],
    ["Gallons by month", "Month"],
    ["Average price per gallon by month", "Month"],
    ["Truck ownership", "Month"],
    ["Trailer ownership", "Month"],
  ] as const) {
    const link = page.getByRole("link", { name: `Export ${name}`, exact: true });
    if ((await link.count()) === 0) continue; // an empty chart offers no export
    const res = await page.request.get((await link.getAttribute("href"))!);
    expect(res.status(), name).toBe(200);
    expect(parseCsv(await res.text())[0][0], name).toBe(first);
  }
  const hours = page.getByRole("link", { name: /^Export Trucks by hour, / });
  if ((await hours.count()) > 0) {
    const res = await page.request.get((await hours.getAttribute("href"))!);
    expect(res.status()).toBe(200);
    expect(parseCsv(await res.text())[0][0]).toBe("Hour");
  }
  expect((await page.request.get("/reports/stats/export?chart=fuel_month")).status()).toBe(200);
  expect((await page.request.get("/reports/stats/export?chart=nope")).status()).toBe(400);

  const today = todayIn(TZ);
  await openStats(page, `?from=2020-01-01&to=${today}`);
  const range = resolveWeeks(parseStatsState({ from: "2020-01-01", to: today }), today);
  expect(range.clipped).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: "A range is at most 53 weeks: this one starts on" })).toBeVisible();
});

test("billing (no Reports right) has no Stats page and no export", async ({ page }) => {
  await signIn(page, "billing");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" })).toHaveCount(0);
  await expectRefused(page, "/reports/stats", { redirectTo: HOMES.billing });
  await expectRefused(page, "/reports/stats?weeks=52&day=2026-01-01", { redirectTo: HOMES.billing });
  const csv = await page.request.get("/reports/stats/export?chart=linehaul", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  expect(new URL(csv.headers().location ?? "", "http://x").pathname).toBe(HOMES.billing);
});

test("another room's loads never reach the numbers: each owner's tiles are their own list", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await signIn(other, "otherOwner");
  await expectTilesMatchList(other);
  // A room parameter in the URL changes nothing: the room is the session's.
  await openStats(other, "?room=demo&p_org=demo");
  const sales = other.getByRole("table", { name: "Sales distribution", exact: true });
  if (await sales.count()) await expect(sales).not.toContainText("Dana Whitfield");
  await other.context().close();

  await signIn(page, "owner");
  await expectTilesMatchList(page);
});
