// The Planner board end to end (Phase 9), for people with different rights,
// against the production build and the seeded local stack: the demo room's
// loads (scripts/seed-data/loads.ts, this week) and the Planner's next week
// (scripts/seed-data/planner.ts): D-103's overlapping pair, D-105's load
// across the week's end, two booked loads without a driver.
//
// Reruns, and any order of the spec files:
// - one check writes: the dispatcher assigns PLN-50105 (no driver, next week)
//   to D-107 from the board and then unassigns it again on the card, so the
//   load is booked without a driver afterwards, as seeded (D-107 is used by
//   no other spec; the seed's planner loads leave D-107 free next week);
//   everything else only reads and opens the card;
// - the next week is counted from today in the room's zone, as the seed counts
//   it (`npm run e2e` resets and seeds first, the same day);
// - bars are found by their driver's row and their route (each Planner lane is
//   unique in its row and in the Unassigned list), never by load number (the
//   database issues those);
// - D-101, D-102 and D-110 are moved by the master-data checks for a while:
//   nothing here depends on their rows.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../scripts/seed-data/master-data";
import { daysToNextMonday } from "../scripts/seed-data/planner";
import { todayIn } from "../src/lib/format/datetime";
import { plannerWeek } from "../src/lib/planner/week";
import { addDays } from "../src/lib/reports/period";
import { expectAccessibleBasics, expectRefused, HOMES, PROFILE, signIn, watchPage } from "./helpers";

const ROOM_TZ = "America/Chicago";

const place = (name: string) => {
  const p = DEMO_MASTER_DATA.places.find((x) => x.name === name)!;
  return `${p.city}, ${p.state}`;
};
const route = (from: string, to: string) => `${place(from)} → ${place(to)}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const driverName = (number: string) => {
  const d = DEMO_MASTER_DATA.drivers.find((x) => x.fields.driver_number === number)!;
  return `${d.fields.first_name} ${d.fields.last_name}`;
};

/** The Planner's lanes (scripts/seed-data/planner.ts). */
const PAIR_A = route("Bluegrass Appliance Plant", "Peachtree Beverage DC"); // PLN-50101, D-103
const PAIR_B = route("Circle City Paper Co", "Raritan Consumer Goods"); // PLN-50102, D-103
const ACROSS = route("Northwoods Paper Mill", "Heartland Distribution"); // PLN-50103, D-105
const FREE_A = route("Motor City Parts Depot", "Heartland Distribution"); // PLN-50105, no driver
const FREE_B = route("Northwoods Paper Mill", "Motor City Parts Depot"); // PLN-50106, no driver

const today = () => todayIn(ROOM_TZ);
const thisWeek = () => plannerWeek(undefined, today(), ROOM_TZ);
const nextMonday = () => addDays(today(), daysToNextMonday(today()));

const row = (page: Page, driverNumber: string) => page.locator(`li[data-planner-row="${driverNumber}"]`);
const bar = (page: Page, driverNumber: string, lane: string) => row(page, driverNumber).getByRole("link", { name: new RegExp(escape(lane)) });
const unassigned = (page: Page) => page.getByRole("region", { name: /^Unassigned/ });

/**
 * The Planner with exactly these search parameters. Dispatchers (2026-11-30): a
 * dispatcher's board opens on their own drivers ("My board"); the checks that
 * need every driver open `?dispatcher=all`, which the week links keep.
 */
async function expectPlannerAt(page: Page, params: Record<string, string>) {
  const at = () => {
    const u = new URL(page.url());
    return `${u.pathname}?${[...u.searchParams].filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`).sort().join("&")}`;
  };
  await expect.poll(at).toBe(`/planner?${Object.entries(params).map(([k, v]) => `${k}=${v}`).sort().join("&")}`);
}

test.describe("the dispatcher (dispatch and loads)", () => {
  test("finds Planner under Live map: My board with their own drivers; All shows every driver and the dispatchers' strip, today marked, the counts on top", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Live map" })).toBeVisible();
    await nav.getByRole("link", { name: "Planner" }).click();
    await expect(page).toHaveURL(/\/planner$/);
    // Dispatchers (2026-11-30): Luis Ortega dispatches Team North; his board shows only them.
    await expect(page.getByRole("heading", { level: 1, name: "My board" })).toBeVisible();
    const filters = page.getByRole("search", { name: "Board filters" });
    await expect(filters.getByLabel("Dispatcher")).toHaveValue("me");
    for (const n of ["D-103", "D-105"]) await expect(row(page, n), n).toContainText(driverName(n));
    for (const n of ["D-107", "D-108", "D-116"]) await expect(row(page, n), n).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Dispatchers" })).toHaveCount(0);
    // All dispatchers: the whole board, titled Planner, with the dispatchers' strip.
    await filters.getByLabel("Dispatcher").selectOption("all");
    await filters.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/[?&]dispatcher=all/);
    await expect(page.getByRole("heading", { level: 1, name: "Planner" })).toBeVisible();
    const strip = page.getByRole("region", { name: "Dispatchers" });
    for (const name of ["Luis Ortega", "Dana Whitfield", "No dispatcher"]) await expect(strip.getByRole("link", { name }), name).toBeVisible();
    await expectAccessibleBasics(page);
    for (const k of ["Drivers", "No load this week", "Unassigned loads"]) await expect(page.getByText(k, { exact: true }).first()).toBeVisible();

    const week = thisWeek();
    await expect(page.getByRole("heading", { level: 2, name: week.label })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Week" }).getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
    await expect(page.locator('[aria-current="date"]')).toContainText("Today");

    // Every driver who is not terminated has a row, with nothing or not; the terminated one has none.
    for (const n of ["D-103", "D-105", "D-107", "D-108", "D-109", "D-111"]) await expect(row(page, n), n).toContainText(driverName(n));
    await expect(row(page, "D-112")).toHaveCount(0);
    // D-107 delivers today (at the receiver): a bar on this week.
    await expect(row(page, "D-107").locator("a[data-planner-bar]").first()).toBeVisible();
    // Suspended D-111 has never had a load.
    await expect(row(page, "D-111")).toContainText("Free this week");
    await expect(unassigned(page)).toBeVisible();

    // A strip row opens that dispatcher's drivers: Dana Whitfield has Team South.
    await strip.getByRole("link", { name: "Dana Whitfield" }).click();
    await expect(page).toHaveURL(/[?&]dispatcher=[0-9a-f-]{36}/);
    await expect(row(page, "D-107")).toContainText(driverName("D-107"));
    await expect(row(page, "D-103")).toHaveCount(0);
    health.expectClean();
  });

  test("week navigation moves the URL and the board: next week's pair on two lanes, the load across the week's end, the loads without a driver", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/planner?dispatcher=all");
    const weekNav = page.getByRole("navigation", { name: "Week" });
    await weekNav.getByRole("link", { name: "Next week" }).click();
    const monday = nextMonday();
    await expectPlannerAt(page, { dispatcher: "all", week: monday });
    await expect(page.getByRole("heading", { level: 2, name: plannerWeek(monday, today(), ROOM_TZ).label })).toBeVisible();
    await expect(weekNav.getByRole("link", { name: "This week" })).not.toHaveAttribute("aria-current", "true");
    await expect(page.locator('[aria-current="date"]')).toHaveCount(0);

    // D-103 is double-booked on Tuesday: two bars, two lanes.
    await expect(bar(page, "D-103", PAIR_A)).toHaveCount(1);
    await expect(bar(page, "D-103", PAIR_B)).toHaveCount(1);
    const lanes = [await bar(page, "D-103", PAIR_A).getAttribute("data-lane"), await bar(page, "D-103", PAIR_B).getAttribute("data-lane")];
    expect(lanes[0]).not.toBe(lanes[1]);
    // D-105 picks up on Sunday and delivers the next Monday.
    await expect(bar(page, "D-105", ACROSS)).toHaveAttribute("data-continues", "after");
    await expect(bar(page, "D-105", ACROSS)).toHaveAccessibleName(/, continues into the next week$/);
    // Two booked loads without a driver, with their pickup windows.
    for (const lane of [FREE_A, FREE_B]) await expect(unassigned(page).getByRole("link", { name: new RegExp(escape(lane)) }), lane).toHaveCount(1);
    await expect(unassigned(page).getByRole("link", { name: new RegExp(escape(FREE_A)) })).toContainText(/Pickup \w{3} \d+\/\d+(\/\d+)? 6:00 AM/);
    // Nothing for D-108 that week.
    await expect(row(page, "D-108")).toContainText("Free this week");

    // The week after: the end of D-105's load, coming from the week before.
    await weekNav.getByRole("link", { name: "Next week" }).click();
    await expectPlannerAt(page, { dispatcher: "all", week: addDays(monday, 7) });
    await expect(bar(page, "D-105", ACROSS)).toHaveAttribute("data-continues", "before");
    await expect(bar(page, "D-103", PAIR_A)).toHaveCount(0);

    // Back twice: this week has no parameter.
    await weekNav.getByRole("link", { name: "Previous week" }).click();
    await expectPlannerAt(page, { dispatcher: "all", week: monday });
    await weekNav.getByRole("link", { name: "Previous week" }).click();
    await expectPlannerAt(page, { dispatcher: "all" });
    await expect(weekNav.getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");

    // A week that is not a Monday, or not a date, is this week.
    for (const bad of [addDays(monday, 2), "2026-02-30", "soon"]) {
      await page.goto(`/planner?week=${bad}`);
      await expect(page.getByRole("heading", { level: 2, name: thisWeek().label }), bad).toBeVisible();
    }
  });

  test("a bar opens the shared load card; closing it keeps the week", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const monday = nextMonday();
    await page.goto(`/planner?dispatcher=all&week=${monday}`);
    await bar(page, "D-103", PAIR_A).click();
    await expect(page).toHaveURL(new RegExp(`[?&]id=[0-9a-f-]{36}`));
    await expect(page).toHaveURL(new RegExp(`[?&]week=${monday}`));
    await expect(bar(page, "D-103", PAIR_A)).toHaveAttribute("aria-current", "true");
    const card = page.getByRole("complementary");
    await expect(card).toContainText("ref PLN-50101");
    await expect(card).toContainText(driverName("D-103"));
    await card.getByRole("link", { name: "Close" }).click();
    await expectPlannerAt(page, { dispatcher: "all", week: monday });
    await expect(page.getByRole("complementary")).toHaveCount(0);

    // An unassigned load opens the same card (where a driver is assigned).
    await unassigned(page).getByRole("link", { name: new RegExp(escape(FREE_B)) }).click();
    await expect(page.getByRole("complementary")).toContainText("ref PLN-50106");
    health.expectClean();
  });

  test("assigns a load from the board: Assign, Assign here on a free driver, the card's crew dialog confirms; the bar appears and the list shrinks", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const monday = nextMonday();
    await page.goto(`/planner?dispatcher=all&week=${monday}`);
    const items = unassigned(page).locator("a[data-planner-unassigned]");
    await expect(items.first()).toBeVisible();
    const before = await items.count();
    const item = unassigned(page).locator("li").filter({ has: page.getByRole("link", { name: new RegExp(escape(FREE_A)) }) });
    const start = item.getByRole("link", { name: /^Assign .+ to a driver$/ });
    const banner = page.locator("[data-planner-assigning]");

    // Assign puts the board in the assigning state (in the URL); Escape leaves it.
    await start.click();
    await expect(page).toHaveURL(new RegExp(`[?&]assigning=[0-9a-f-]{36}`));
    await expect(banner.getByRole("status")).toContainText(new RegExp(`^Choose a driver for .+ · ${escape(FREE_A)} · Pickup `));
    await expect(item).toHaveAttribute("data-assigning", "true");
    await page.keyboard.press("Escape");
    await expectPlannerAt(page, { dispatcher: "all", week: monday });
    await expect(banner).toHaveCount(0);

    // Again, and D-107 (free next week) takes it: the crew dialog of the load card, the driver chosen.
    await start.click();
    await expect(banner).toBeVisible();
    // Company rules (2026-11-16): a driver the server would refuse is not offered, the row says why
    // (suspended D-111; D-116, active with an expired CDL).
    await expect(row(page, "D-111").getByText("Assign here")).toHaveCount(0);
    await expect(row(page, "D-111").locator("[data-planner-assign-blocked]")).toHaveText("Can't assign: not active");
    await expect(row(page, "D-116").getByText("Assign here")).toHaveCount(0);
    await expect(row(page, "D-116").locator("[data-planner-assign-blocked]")).toHaveText("Can't assign: CDL expired");
    const name = driverName("D-107");
    const here = row(page, "D-107").getByRole("link", { name: new RegExp(`^Assign .+ to ${escape(name)}$`) });
    await expect(here).toHaveText("Assign here");
    await here.click();
    const dialog = page.getByRole("dialog", { name: /^Crew of load / });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Driver", exact: true })).toHaveValue(new RegExp(`^${escape(name)}`));
    await dialog.getByRole("button", { name: "Assign" }).click();

    // Back on the same week, the assigning state gone: the bar in D-107's row, one load fewer on the side.
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`[?&]week=${monday}`));
    await expect(page).not.toHaveURL(/[?&](assigning|assign|assign_driver)=/);
    await expect(banner).toHaveCount(0);
    await expect(bar(page, "D-107", FREE_A)).toHaveCount(1);
    await expect(unassigned(page).getByRole("link", { name: new RegExp(escape(FREE_A)) })).toHaveCount(0);
    await expect(items).toHaveCount(before - 1);
    await expect(unassigned(page).getByRole("heading")).toContainText(`· ${before - 1}`);

    // Put it back as seeded (reruns): the card's crew dialog, the driver cleared.
    await bar(page, "D-107", FREE_A).click();
    await page.getByRole("complementary").getByRole("link", { name: "Change" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Clear Driver" }).click();
    await dialog.getByRole("button", { name: "Assign" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(unassigned(page).getByRole("link", { name: new RegExp(escape(FREE_A)) })).toHaveCount(1);
    await expect(bar(page, "D-107", FREE_A)).toHaveCount(0);
    health.expectClean();
  });

  test("an assigning id that names no load of the week says so; Close removes it (QA ops, OPS-8)", async ({ page }) => {
    await signIn(page, "dispatch");
    const monday = nextMonday();
    await page.goto(`/planner?dispatcher=all&week=${monday}&assigning=00000000-0000-4000-8000-000000000000`);
    const notice = page.locator("[data-planner-assigning-missing]");
    await expect(notice).toContainText("This load is not on this week's board. It may be on another week, or it was not found.");
    await expect(page.locator("[data-planner-assigning]")).toHaveCount(0);
    await expect(row(page, "D-103").getByText("Assign here")).toHaveCount(0);
    await notice.getByRole("link", { name: "Close" }).click();
    await expectPlannerAt(page, { dispatcher: "all", week: monday });
    await expect(notice).toHaveCount(0);
  });
});

test("accounting (loads view, no dispatch) has no Planner and is sent home from /planner", async ({ page }) => {
  await signIn(page, "accounting");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Loads", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Planner", includeHidden: true })).toHaveCount(0);
  await expectRefused(page, "/planner", { redirectTo: HOMES.accounting });
  await expectRefused(page, `/planner?week=${nextMonday()}`, { redirectTo: HOMES.accounting });
});

test("a member without modules has no Planner and is sent to the profile", async ({ page }) => {
  await signIn(page, "nomodules");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Planner", includeHidden: true })).toHaveCount(0);
  expect(HOMES.nomodules).toBe(PROFILE);
  await expectRefused(page, "/planner", { redirectTo: PROFILE });
});

test("another room's owner sees only that room's drivers", async ({ page }) => {
  await signIn(page, "otherOwner");
  await page.goto("/planner");
  await expect(page.getByRole("heading", { level: 1, name: "Planner" })).toBeVisible();
  const own = OTHER_ROOM_MASTER_DATA.drivers.map((d) => `${d.fields.first_name} ${d.fields.last_name}`);
  await expect(page.locator("li[data-planner-row]")).toHaveCount(own.length);
  for (const name of own) await expect(page.getByRole("list", { name: "Drivers" })).toContainText(name);
  for (const n of ["D-103", "D-105", "D-107"]) await expect(page.getByText(driverName(n))).toHaveCount(0);
  // Its own D-101 is on the road this week (KLB-20533), the demo room's lanes are nowhere.
  await expect(row(page, "D-101").locator("a[data-planner-bar]").first()).toBeVisible();
  await page.goto(`/planner?week=${nextMonday()}`);
  await expect(page.getByRole("link", { name: new RegExp(escape(PAIR_A)) })).toHaveCount(0);
  await expect(unassigned(page).getByRole("link", { name: new RegExp(escape(FREE_A)) })).toHaveCount(0);
});
