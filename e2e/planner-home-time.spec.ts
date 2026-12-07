// Home time on the Planner (0051, colleague point 6), end to end against the
// seeded local stack: scripts/seed-data/planner.ts puts D-113 at home on
// Thursday and Friday of next week (the days of PLN-50105, booked without a
// driver) and D-114 on Saturday and Sunday.
//
// Reruns, and any order of the spec files:
// - one check writes: the dispatcher adds a one-day period for D-114 on next
//   Tuesday and archives it again, so D-114 is left as seeded (no other spec
//   touches D-114's next week; planner.spec.ts assigns PLN-50105 to D-107);
// - the next week is counted from today in the room's zone, as the seed counts it.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_MASTER_DATA } from "../scripts/seed-data/master-data";
import { daysToNextMonday } from "../scripts/seed-data/planner";
import { liveDriverName } from "../scripts/seed-data/live";
import { todayIn } from "../src/lib/format/datetime";
import { addDays } from "../src/lib/reports/period";
import { signIn, usDate, watchPage } from "./helpers";

const ROOM_TZ = "America/Chicago";

const place = (name: string) => {
  const p = DEMO_MASTER_DATA.places.find((x) => x.name === name)!;
  return `${p.city}, ${p.state}`;
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FREE_A = `${place("Motor City Parts Depot")} → ${place("Heartland Distribution")}`; // PLN-50105, no driver

const md = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;
const nextMonday = () => {
  const today = todayIn(ROOM_TZ);
  return addDays(today, daysToNextMonday(today));
};
const row = (page: Page, driverNumber: string) => page.locator(`li[data-planner-row="${driverNumber}"]`);

test.describe("the dispatcher and home time", () => {
  test("sees the seeded period as a band; a driver at home is not offered a load on those days", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const monday = nextMonday();
    await page.goto(`/planner?dispatcher=all&week=${monday}`);

    const band = row(page, "D-113").locator("[data-planner-home]");
    await expect(band).toHaveCount(1);
    await expect(band).toHaveAttribute("aria-label", `Home time ${md(addDays(monday, 3))}–${md(addDays(monday, 4))}`);
    await expect(band).toContainText("Home time");

    // Assign PLN-50105 (Thursday → Friday): D-113 is at home then, the row says why.
    const item = page.getByRole("region", { name: /^Unassigned/ }).locator("li").filter({ has: page.getByRole("link", { name: new RegExp(escape(FREE_A)) }) });
    await item.getByRole("link", { name: /^Assign .+ to a driver$/ }).click();
    await expect(page.locator("[data-planner-assigning]")).toBeVisible();
    await expect(row(page, "D-113").getByText("Assign here")).toHaveCount(0);
    await expect(row(page, "D-113").locator("[data-planner-assign-blocked]")).toHaveText("Can't assign: on home time");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-planner-assigning]")).toHaveCount(0);
    health.expectClean();
  });

  test("adds a day of home time from the driver's row and archives it again", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const monday = nextMonday();
    const tuesday = addDays(monday, 1);
    await page.goto(`/planner?dispatcher=all&week=${monday}`);
    const name = liveDriverName("D-114");
    const bands = row(page, "D-114").locator("[data-planner-home]");
    await expect(bands).toHaveCount(1); // the seeded weekend

    await row(page, "D-114").getByRole("button", { name: `Add home time for ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: `Home time · ${name}` });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("From").fill(usDate(tuesday));
    await dialog.getByLabel("To").fill(usDate(tuesday));
    await dialog.getByLabel("Note").fill("Doctor visit");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    const added = row(page, "D-114").getByRole("button", { name: `Home time ${md(tuesday)}` });
    await expect(added).toBeVisible();
    await expect(bands).toHaveCount(2);

    await added.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Archive" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(added).toHaveCount(0);
    await expect(bands).toHaveCount(1);
    health.expectClean();
  });
});
