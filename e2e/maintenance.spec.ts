// Maintenance end to end (Phase 8, task 5): a problem reported from a truck's
// card, scheduled, put in service (the load on that truck warns about it and
// the load form's truck picker marks it), completed with costs, stepped back
// with a note and completed again, with its history; the refusals on the way
// (a step back without a note, a completion without a date or before the
// report); the tabs' totals and the export; the truck card's 12 months; a
// person without the maintenance right; another room.
//
// Against the production build and the seeded stack: the seed
// (scripts/seed-data/maintenance.ts) gives Demo Carrier repair orders in
// every state, three completed ones on truck 1031, none on truck 1036, and
// Other Carrier one of its own.
//
// Reruns, and any order of the spec files: the reported problem carries a
// unique text and is completed before the test ends (so the load on truck
// 1036, SNI-448033, warns only while the test runs); the totals are read on
// truck 1031, which no test reports on.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { todayIn } from "../src/lib/format/datetime";
import { expectRefused, HOMES, parseCsv, signIn, unique, usDate, watchPage, type Who } from "./helpers";

const ROOM_TZ = "America/Chicago";
const LOAD_ON_1036 = "SNI-448033"; // en route to the receiver with D-106, who holds truck 1036

const rows = (page: Page) => page.locator("tr[data-row]");
const panel = (page: Page, name: string | RegExp) => page.getByRole("complementary", { name });
const roPanel = (page: Page) => panel(page, /^RO-\d{4}-\d{4,}/);
const history = (page: Page) => roPanel(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "History" }) }).getByRole("listitem");
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function signedInPage(browser: Browser, who: Who): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, who);
  return page;
}

/** The card of the load with this customer reference (All tab). */
async function openLoad(page: Page, ref: string): Promise<Locator> {
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(ref)}`);
  await expect(page.getByText(`Search: ${ref}`)).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  const card = page.getByRole("complementary");
  await expect(card.getByRole("heading", { level: 2 })).toBeVisible();
  return card;
}

/** A truck's card from the Trucks list. */
async function truckCard(page: Page, unit: string): Promise<Locator> {
  await page.goto(`/trucks?tab=all&q=${unit}`);
  const row = rows(page).filter({ hasText: unit });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  const card = panel(page, `Truck ${unit}`);
  await expect(card).toBeVisible();
  return card;
}

/** Waits for the repair order's state pill. */
async function expectState(page: Page, label: string): Promise<void> {
  await expect(roPanel(page).getByRole("heading", { level: 2 })).toContainText(label);
}

test("a problem reported from a truck card is scheduled, put in service, warned about on its load, completed with costs, and keeps its history", async ({ page, browser }) => {
  const health = watchPage(page);
  const today = todayIn(ROOM_TZ);
  const problem = `${unique("E2E")} coolant leak at the water pump`;
  await signIn(page, "dispatch");

  // Report it from truck 1036's card: the form opens with the truck chosen.
  const truck = await truckCard(page, "1036");
  await expect(truck.getByRole("heading", { level: 3, name: "Maintenance" })).toBeVisible();
  await truck.getByRole("link", { name: "Report a problem" }).click();
  const dialog = page.getByRole("dialog", { name: "Report a problem" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Unit")).toHaveValue(/^truck:/);
  await expect(dialog.getByLabel("Unit").locator("option:checked")).toHaveText("Truck 1036");
  await expect(dialog.getByLabel("Reported on")).toHaveValue(usDate(today));
  await dialog.getByLabel("Problem").fill(problem);
  await dialog.getByLabel("Reported by").fill("Kevin Brandt");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expectState(page, "Reported");
  await expect(roPanel(page)).toContainText(problem);
  await expect(roPanel(page)).toContainText("Truck 1036");
  const roNumber = /RO-\d{4}-\d{4,}/.exec(await roPanel(page).getByRole("heading", { level: 2 }).innerText())![0];

  // Scheduling needs a planned date: refused, then added with Edit.
  await roPanel(page).getByRole("button", { name: "Schedule" }).click();
  await expect(roPanel(page).getByRole("alert")).toHaveText("Enter the planned date first.");
  await roPanel(page).getByRole("link", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `Edit ${roNumber}` });
  await edit.getByLabel("Planned date").fill(today);
  await edit.getByLabel("Vendor or shop").fill("Lakeside Truck Center");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await roPanel(page).getByRole("button", { name: "Schedule" }).click();
  await expectState(page, "Scheduled");
  await roPanel(page).getByRole("button", { name: "Start service" }).click();
  await expectState(page, "In service");

  // In service: the load on truck 1036 warns, for the dispatcher and for a loads viewer without the maintenance right.
  const warning = `Truck 1036 has an open repair: ${problem}`;
  const load = await openLoad(page, LOAD_ON_1036);
  await expect(load.getByRole("list", { name: "Warnings" })).toContainText(warning);
  const clerk = await signedInPage(browser, "billing");
  const clerkLoad = await openLoad(clerk, LOAD_ON_1036);
  await expect(clerkLoad.getByRole("list", { name: "Warnings" })).toContainText(warning);
  await clerk.context().close();
  // The load form's truck picker warns about it under the option (decision 11): "In repair: <the problem>" for a dispatcher.
  await page.goto("/loads?new=1");
  const form = page.getByRole("dialog", { name: "New load" });
  await expect(form).toBeVisible();
  const box = form.getByRole("combobox", { name: "Truck" });
  await box.fill("1036");
  const options = page.locator(`[id="${await box.getAttribute("aria-controls")}"]`).getByRole("option");
  await expect(options.filter({ hasText: /^1036 · / }).filter({ hasText: `In repair: ${problem}` })).toHaveCount(1);

  // Complete: a date is required, and not before the report.
  await page.goto(`/maintenance?tab=all&q=${encodeURIComponent(roNumber)}`);
  await rows(page).getByRole("link", { name: roNumber }).click();
  await expectState(page, "In service");
  await roPanel(page).getByRole("button", { name: "Complete" }).click();
  const complete = roPanel(page).getByRole("form", { name: `Complete ${roNumber}` });
  await complete.getByLabel("Completed on").fill("");
  await complete.getByLabel("Parts ($)").fill("120.50");
  await complete.getByLabel("Labor ($)").fill("80");
  await complete.getByRole("button", { name: "Complete repair" }).click();
  await expect(complete.getByText("Enter the date the work was completed.")).toBeVisible();
  await complete.getByLabel("Completed on").fill(plusDays(today, -1));
  await complete.getByRole("button", { name: "Complete repair" }).click();
  await expect(complete.getByText("The completion date can't be before the problem was reported.")).toBeVisible();
  await complete.getByLabel("Completed on").fill(today);
  await complete.getByRole("button", { name: "Complete repair" }).click();
  await expectState(page, "Completed");
  await expect(roPanel(page)).toContainText("$200.50");

  // A step back needs a note.
  await roPanel(page).getByRole("button", { name: "Step back" }).click();
  const back = roPanel(page).getByRole("form", { name: `Step back ${roNumber}` });
  await back.getByRole("button", { name: "Step back" }).click();
  await expect(back.getByText("Add a note.")).toBeVisible();
  await expectState(page, "Completed");
  await back.getByLabel("Note").fill("Shop invoice was for another unit");
  await back.getByRole("button", { name: "Step back" }).click();
  await expectState(page, "In service");
  await roPanel(page).getByRole("button", { name: "Complete" }).click();
  const again = roPanel(page).getByRole("form", { name: `Complete ${roNumber}` });
  await expect(again.getByLabel("Parts ($)")).toHaveValue("120.50");
  await again.getByLabel("Labor ($)").fill("95.25");
  await again.getByRole("button", { name: "Complete repair" }).click();
  await expectState(page, "Completed");
  await expect(roPanel(page)).toContainText("$215.75");

  // The history, newest first, with who did it and the step back's note.
  await expect(history(page)).toHaveCount(6);
  const items = await history(page).allInnerTexts();
  expect(items.map((t) => t.split(" · ")[0])).toEqual(["Completed", "Back to In service", "Completed", "In service", "Scheduled", "Reported"]);
  expect(items.every((t) => t.includes("Luis Ortega"))).toBe(true);
  expect(items[1]).toContain("Shop invoice was for another unit");

  // Closed: the load no longer warns, and the truck's card lists it as completed.
  const after = await openLoad(page, LOAD_ON_1036);
  await expect(after.getByText(warning)).toHaveCount(0);
  const card = await truckCard(page, "1036");
  await expect(card.getByRole("list", { name: "Completed repairs" })).toContainText(roNumber);
  await expect(card.getByRole("list", { name: "Open repairs" })).toHaveCount(0);
  health.expectClean();
});

test("tabs count and total each tab; the export has the same rows; a truck card sums its last 12 months", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "owner");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Maintenance" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Maintenance" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Views" }).getByRole("link");
  await expect(tabs).toHaveText([/^Open\d+$/, /^Completed\d+$/, /^Cancelled\d+$/, /^All\d+$/]);
  const n = async (label: string) => Number((await tabs.filter({ hasText: label }).innerText()).replace(/\D/g, ""));
  expect(await n("All")).toBe((await n("Open")) + (await n("Completed")) + (await n("Cancelled")));
  // The seeded open ones: truck 1041 in service, trailer 27732 urgent.
  await expect(rows(page).filter({ hasText: "Truck 1041" }).filter({ hasText: "In service" })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: "Trailer 27732" }).filter({ hasText: "Urgent" })).toHaveCount(1);

  // Truck 1031's completed work (seed): $426.40, $780.00 and $180.00.
  // The filters are chips in one row (fix wave 1115, item 3): the Unit menu's options are links.
  await page.locator('summary[aria-label="Unit filter"]').click();
  await page.getByRole("group", { name: "Unit filter" }).getByRole("link", { name: /^Truck 1031\s*not selected$/ }).click();
  await expect(page).toHaveURL(/unit=truck%3A/);
  await expect(page.getByText("0 repair orders · $0.00")).toBeVisible();
  await tabs.filter({ hasText: "Completed" }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByText("3 repair orders · $1,386.40")).toBeVisible();
  const href = await page.getByRole("link", { name: "Export" }).getAttribute("href");
  expect(href).toMatch(/^\/maintenance\/export\?tab=completed&unit=truck%3A/);
  const csv = await page.request.get(href!);
  expect(csv.status()).toBe(200);
  const table = parseCsv(await csv.text());
  expect(table).toHaveLength(4);
  expect(table.slice(1).map((r) => r[1])).toEqual(["Truck 1031", "Truck 1031", "Truck 1031"]);
  expect(table.slice(1).map((r) => r[table[0].indexOf("Total")]).sort()).toEqual(["180.00", "426.40", "780.00"]);

  // Its card: the last 12 months leave the clutch adjustment of 400 days ago out.
  const card = await truckCard(page, "1031");
  await expect(card).toContainText("Last 12 months: $1,206.40 · 2 repairs");
  health.expectClean();
});

test("a person without the maintenance right has no menu item and no page", async ({ page }) => {
  await signIn(page, "billing");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Maintenance" })).toHaveCount(0);
  await expectRefused(page, "/maintenance", { redirectTo: HOMES.billing });
  const csv = await page.request.get("/maintenance/export?tab=all", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  expect(new URL(csv.headers().location ?? "", "http://x").pathname).toBe(HOMES.billing);
});

test("another room's owner sees only their own repair orders and cannot open one of Demo Carrier's", async ({ page, browser }) => {
  const dispatch = await signedInPage(browser, "dispatch");
  await dispatch.goto("/maintenance?tab=all&q=1041");
  const own = rows(dispatch).filter({ hasText: "Engine derate" });
  await expect(own).toHaveCount(1);
  const href = await own.getByRole("link").first().getAttribute("href");
  const id = /[?&]id=([0-9a-f-]{36})/.exec(href!)![1];
  await dispatch.context().close();

  await signIn(page, "otherOwner");
  await page.goto("/maintenance?tab=all");
  await expect(page.getByRole("heading", { level: 1, name: "Maintenance" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Windshield chip on the driver side.");
  await expect(page.getByText("Engine derate")).toHaveCount(0);
  await page.goto(`/maintenance?tab=all&id=${id}`);
  await expect(panel(page, "Not found")).toBeVisible();
  await expect(page.getByText("Engine derate")).toHaveCount(0);
});
