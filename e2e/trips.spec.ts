// Trips end to end (migration 0046): loads with one crew combined in a trip from
// the loads grid's selection bar, the trip panel (`/loads?trip=<id>`) with its
// shared stop order, loads and totals, "Move down" on a stop, and the seeded
// trip (scripts/seed-steps/trips.ts: loads 3148201 and JBH-60231 of Demo Carrier).
//
// Against the production build and the seeded local stack. Reruns and any order
// of the spec files: the loads the combine test needs it creates itself (driver
// D-109, references of this run), and the seeded trip is only read, never moved,
// so the loads list's seeded footer miles stay as the seed made them.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays } from "../scripts/seed-data/master-data";
import { todayIn } from "../src/lib/format/datetime";
import { fillDateTime, signIn, unique, watchPage } from "./helpers";

const EASTERN = "America/New_York";
/** The seeded trip's loads, in trip order (scripts/seed-steps/trips.ts). */
const SEEDED_TRIP = ["3148201", "JBH-60231"];
const TRIP_TITLE = /^Trip T-\d{4}-\d{5}$/;

const panel = (page: Page) => page.getByRole("complementary");
const panelTitle = (page: Page) => panel(page).getByRole("heading", { name: TRIP_TITLE });
const tripStops = (page: Page) => panel(page).getByRole("list", { name: "Trip stops" }).getByRole("listitem");
const totals = (page: Page) => panel(page).getByTestId("trip-totals");

/** "4,887 mi loaded" in a text → 4887. */
function loadedMiles(text: string): number {
  const m = /([\d,]+) mi loaded/.exec(text);
  expect(m, `loaded miles in "${text}"`).not.toBeNull();
  return Number(m![1].replace(/,/g, ""));
}

/** Creates a load of D-109 through the New load dialog (the same lane and times as e2e/loads.spec.ts). The second load of a run shows the crew as busy on the first ("· on …"). Returns the card's address. */
async function createCrewLoad(page: Page, ref: string): Promise<string> {
  await page.goto("/loads");
  await page.getByRole("link", { name: "New load" }).click();
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  const pick = async (scope: Locator, label: string, typed: string, option: string | RegExp) => {
    const box = scope.getByRole("combobox", { name: label, exact: true });
    await box.fill(typed);
    await expect(page.getByRole("option", { name: option }).first()).toBeVisible();
    await box.press("ArrowDown");
    await box.press("Enter");
    await expect(box).toHaveValue(option);
  };
  await pick(dialog, "Customer", "tq", "TQL");
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).first().fill(ref);
  const pickup = dialog.getByRole("group", { name: /^Stop 1 of 2/ });
  await pick(pickup, "Place", "grove", "Buckeye Home Goods");
  const eastToday = todayIn(EASTERN);
  await fillDateTime(pickup.getByLabel("Window start (Eastern time)"), `${addDays(eastToday, 2)}T07:00`);
  await fillDateTime(pickup.getByLabel("Window end (Eastern time)"), `${addDays(eastToday, 2)}T14:00`);
  const delivery = dialog.getByRole("group", { name: /^Stop 2 of 2/ });
  await pick(delivery, "Place", "portland", "Columbia River Lumber");
  await fillDateTime(delivery.getByLabel("Window start (Pacific time)"), `${addDays(todayIn("America/Los_Angeles"), 4)}T08:00`);
  await expect(dialog.getByLabel("Loaded miles")).toHaveValue("2443.6");
  await pick(dialog, "Driver", "Whitlock", /^Andre Whitlock\b/);
  await expect(dialog.getByRole("combobox", { name: "Truck" })).toHaveValue(/^1039\b/);
  await dialog.getByLabel("Amount ($)").first().fill("6,500");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  return page.url();
}

/** Cancels the load, so its crew is free for the spec files that run after this one. */
async function cancelLoad(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await panel(page).getByRole("link", { name: "Cancel load", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Cancel load/ });
  await dialog.getByLabel("Reason").fill("End-to-end test");
  await dialog.getByRole("button", { name: "Cancel load" }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("the dispatcher (edit on loads)", () => {
  test("two loads with one crew are combined in a trip; the panel lists both with totals, and a stop moves down", async ({ page }) => {
    test.setTimeout(240_000);
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const prefix = unique("e2e-trip").toUpperCase();
    const created: string[] = [];
    try {
      created.push(await createCrewLoad(page, `${prefix}-A`));
      created.push(await createCrewLoad(page, `${prefix}-B`));

      // The two loads of this run: both rows checked; one is not enough, two are.
      await page.goto(`/loads?tab=all&q=${encodeURIComponent(prefix)}`);
      await expect(page.getByText(`Search: ${prefix}`)).toBeVisible();
      const rows = page.locator("tr[data-row]");
      await expect(rows).toHaveCount(2);
      const combine = page.getByRole("button", { name: "Combine in trip" });
      await rows.nth(0).getByRole("checkbox").check();
      await expect(combine).toBeDisabled();
      await rows.nth(1).getByRole("checkbox").check();
      await expect(combine).toBeEnabled();
      await combine.click();

      // The trip panel: the title, both loads, four stops, the totals.
      await expect(page).toHaveURL(/[?&]trip=[0-9a-f-]{36}/);
      await expect(panelTitle(page)).toBeVisible();
      // The Loads section: its rows are the list items that carry the load's miles (the stops' do not).
      const loadItems = panel(page).locator("li").filter({ hasText: / mi loaded/ });
      await expect(loadItems).toHaveCount(2);
      await expect(tripStops(page)).toHaveCount(4);
      await expect(totals(page)).toContainText(/Gross .*\$13,000\.00/);
      await expect(totals(page)).toContainText(/mi loaded/);
      await expect(totals(page)).toContainText(/mi empty/);

      // The loads' loaded miles add up to the trip's (each is shown rounded to a whole mile).
      const tripLoaded = loadedMiles(await totals(page).innerText());
      const parts = await loadItems.allInnerTexts();
      const sum = parts.map(loadedMiles).reduce((a, b) => a + b, 0);
      expect(tripLoaded).toBeGreaterThan(0);
      expect(Math.abs(sum - tripLoaded), `loads ${parts.join(" | ")} against trip ${tripLoaded}`).toBeLessThanOrEqual(1);

      // Move down on the first stop: both pickups share a time, so the first pickup can swap with the other load's.
      const before = await tripStops(page).allInnerTexts();
      expect(before[0]).not.toBe(before[1]);
      const first = tripStops(page).first();
      await expect(first.getByRole("button", { name: "Move up" })).toBeDisabled();
      await first.getByRole("button", { name: "Move down" }).click();
      await expect.poll(async () => (await tripStops(page).allInnerTexts())[0]).toBe(before[1].replace(/^\d+/, "1"));
      const after = await tripStops(page).allInnerTexts();
      expect(after[1]).toBe(before[0].replace(/^\d+/, "2"));
      // The order is stored: it survives a reload.
      await page.reload();
      await expect(panelTitle(page)).toBeVisible();
      expect((await tripStops(page).allInnerTexts())[0]).toBe(after[0]);

      // The loads' totals still add up after the move.
      const movedTotal = loadedMiles(await totals(page).innerText());
      const movedSum = (await loadItems.allInnerTexts()).map(loadedMiles).reduce((a, b) => a + b, 0);
      expect(Math.abs(movedSum - movedTotal)).toBeLessThanOrEqual(1);
    } finally {
      for (const url of created) await cancelLoad(page, url);
    }
    health.expectClean();
  });

  test("the seeded trip: its panel lists both loads and four stops in order; a pickup cannot move below its own delivery; the cards link to it", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto(`/loads?tab=all&q=${encodeURIComponent(SEEDED_TRIP[0])}`);
    const row = page.locator("tr[data-row]");
    await expect(row).toHaveCount(1);
    await row.getByRole("link").first().click();
    await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
    const card = page.getByRole("complementary");
    // The card names the trip and each stop's place in it.
    await expect(card.getByText("Trip stop 1 of 4")).toBeVisible();
    await expect(card.getByText("Trip stop 2 of 4")).toBeVisible();
    await card.getByRole("link", { name: /^Trip T-\d{4}-\d{5}$/ }).click();

    await expect(page).toHaveURL(/[?&]trip=[0-9a-f-]{36}/);
    await expect(panelTitle(page)).toBeVisible();
    await expect(tripStops(page)).toHaveCount(4);
    const stops = await tripStops(page).allInnerTexts();
    // The first load's stops come first, then the second's (they do not overlap).
    const numbers = stops.map((s) => /\d{4}-\d{5}/.exec(s)![0]);
    expect(numbers[1]).toBe(numbers[0]);
    expect(numbers[3]).toBe(numbers[2]);
    expect(numbers[2]).not.toBe(numbers[0]);
    expect(stops[0]).toContain("Pickup");
    expect(stops[1]).toContain("Delivery");
    await expect(totals(page)).toContainText(/mi loaded/);
    // A pickup stays ahead of its own delivery; the delivery can go down past the other load's pickup.
    await expect(tripStops(page).nth(0).getByRole("button", { name: "Move down" })).toBeDisabled();
    await expect(tripStops(page).nth(1).getByRole("button", { name: "Move down" })).toBeEnabled();
    // Read only: the order is not changed here (it would recalculate the seeded loads' miles).
    const tripLoaded = loadedMiles(await totals(page).innerText());
    expect(tripLoaded).toBeGreaterThan(0);
  });
});
