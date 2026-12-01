// The personal time zone (migration 0020): a person switches the zone from the
// header's control in two clicks; an EVENT time on a load's history moves with
// it, while the load's STOP times (the place's zone) and the payroll weeks (the
// room's business days) do not. The seeded owner follows the room's zone
// (Central) and is put back to "Same as company" in a `finally`, so the other
// specs see the room's zone.
import { expect, test, type Page } from "@playwright/test";
import { signIn, watchPage } from "./helpers";

/** "Mon 11/16 9:00 AM", with the two-digit year outside the current one. */
const DAY_TIME = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}\/\d{1,2}(?:\/\d{2})? (\d{1,2}):(\d{2}) ([AP])M/;
/** A zone's short name after a time ("CST", "PDT"), which the card adds once it shows more than one zone. */
const ZONE_NAMES = / [A-Z]{2,4}\b/g;

const zoneControl = (page: Page) => page.locator('summary[aria-label="Time zone"]');
const card = (page: Page) => page.getByRole("complementary");
const historyItems = (page: Page) => card(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Status history" }) }).getByRole("listitem");

/** Two clicks: open the header's control, choose `option`; the page re-renders with the new zone's short name. */
async function chooseZone(page: Page, option: string, short: string): Promise<void> {
  await zoneControl(page).click();
  await page.getByRole("group", { name: "Time zone" }).getByRole("button", { name: option }).click();
  await expect(zoneControl(page)).toHaveText(short);
}

/** Hour and minute of the first day-and-time in `text`. */
function clock(text: string): { h: number; m: number } {
  const m = DAY_TIME.exec(text);
  expect(m, `a day and time in "${text}"`).not.toBeNull();
  return { h: (Number(m![1]) % 12) + (m![3] === "P" ? 12 : 0), m: Number(m![2]) };
}

async function readLoad(page: Page, url: string): Promise<{ booked: string; stop: string }> {
  await page.goto(url);
  await expect(card(page).getByRole("heading", { level: 2 })).toBeVisible();
  const booked = (await historyItems(page).filter({ hasText: /^Booked/ }).first().innerText()).replace(/\s+/g, " ");
  const stop = (await card(page).locator("li[data-stop]").first().innerText()).replace(/\s+/g, " ");
  return { booked, stop };
}

async function readWeeks(page: Page): Promise<string[]> {
  await page.goto("/payroll");
  const weeks = page.getByRole("navigation", { name: "Weeks" }).getByRole("link");
  await expect(weeks.first()).toBeVisible();
  return weeks.allInnerTexts();
}

test("a personal zone moves event times only: the history's hour changes, stop windows and pay weeks do not", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "owner");

  // A booked load: its "Booked" line has no stop, so it is an event time (the reader's zone).
  await page.goto("/loads?tab=booked");
  await expect(zoneControl(page)).toBeVisible();
  // A rerun after a failure starts from the room's zone.
  if ((await zoneControl(page).innerText()).trim() !== "CT") await chooseZone(page, "Same as company (Central)", "CT");
  await page.locator("tr[data-row]").first().getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  const url = page.url();

  const before = await readLoad(page, url);
  const weeksBefore = await readWeeks(page);

  try {
    await page.goto(url);
    await chooseZone(page, "Pacific (PT)", "PT");
    const after = await readLoad(page, url);

    // The event time: two hours earlier on the clock in Pacific than in Central, the same minute.
    const [c, p] = [clock(before.booked), clock(after.booked)];
    expect(p.m).toBe(c.m);
    expect((c.h - p.h + 24) % 24).toBe(2);

    // The stop's window stays in its place's zone: the same days and times (the card may now name zones).
    expect(after.stop.replace(ZONE_NAMES, "")).toBe(before.stop.replace(ZONE_NAMES, ""));

    // Pay weeks are the room's business weeks: unchanged.
    expect(await readWeeks(page)).toEqual(weeksBefore);
    await expect(zoneControl(page)).toHaveText("PT");
  } finally {
    await chooseZone(page, "Same as company (Central)", "CT");
  }
  health.expectClean();
});
