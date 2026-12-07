// The operations screens on a phone (docs/mobile.md), on the "phone" project (iPhone 15 Pro):
// the live map with its list as a bottom sheet, the planner's day, week and unassigned views with
// assigning, and a load of our own ("QAM-ops-…") walked through the card's dialogs, a document upload,
// the driver upload link and the Unconfirmed uploads queue. The live map and the planner only read;
// the load test creates its own load, assigns a seeded driver who is free this week, and cancels the
// load at the end, which lets him go again.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { buildPdf, buildPng } from "../../scripts/seed-data/documents";
import { addDays } from "../../scripts/seed-data/master-data";
import { daysToNextMonday } from "../../scripts/seed-data/planner";
import { todayIn } from "../../src/lib/format/datetime";
import { fillDateTime, signIn, unique, watchPage } from "../helpers";

/** Neither the page nor <main> scrolls sideways. */
async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return {
      doc: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null,
    };
  });
  expect(m.doc, `${what}: the page is wider than the screen`).toBeLessThanOrEqual(m.vw);
  if (m.main) expect(m.main.scroll, `${what}: <main> scrolls sideways`).toBeLessThanOrEqual(m.main.client);
}

/** A touch target: at least 44×44 and inside the screen (measured once a sheet's slide-in has settled). */
async function expectTouchTarget(page: Page, target: Locator, what: string): Promise<void> {
  await expect(target).toBeVisible();
  const vp = page.viewportSize()!;
  await expect
    .poll(
      async () => {
        const b = await target.boundingBox();
        return b ? b.y + b.height : Infinity;
      },
      { message: `${what} is above the screen's bottom` },
    )
    .toBeLessThanOrEqual(vp.height + 0.5);
  const box = (await target.boundingBox())!;
  expect(box.height, `${what} is 44px tall`).toBeGreaterThanOrEqual(44);
  expect(box.width, `${what} is 44px wide`).toBeGreaterThanOrEqual(44);
}

/** The sheet's height once its move has settled. */
async function settled(sheet: Locator, px?: number): Promise<void> {
  let last = -1;
  await expect
    .poll(async () => {
      const h = (await sheet.boundingBox())!.height;
      const still = h === last;
      last = h;
      return still && (px === undefined || Math.abs(h - px) < 1);
    })
    .toBe(true);
}

const card = (page: Page) => page.locator("aside[data-detail-view]");

test("phone: the live map's list is a sheet over the map; a load is shown on the map and opened full screen", async ({ page }) => {
  // An empty map style instead of the tile server's: the test needs no network.
  await page.route("https://tiles.openfreemap.org/**", (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
  const watch = watchPage(page);
  await signIn(page, "dispatch");
  await page.goto("/live");
  const frame = page.locator("[data-live-frame]");
  const sheet = page.locator("[data-live-sheet]");
  const handle = page.locator("[data-sheet-handle]");
  await expect(frame).toHaveAttribute("data-snap", "half");
  await expectNoSidewaysScroll(page, "/live");
  // The map fills the frame's width under the sheet; the handle and the layer bar are touch-sized.
  const map = page.getByTestId("live-map").or(page.getByTestId("map-fallback"));
  await expect(map).toBeVisible();
  const vp = page.viewportSize()!;
  expect((await map.boundingBox())!.width).toBeGreaterThan(vp.width - 2);
  await expectTouchTarget(page, handle, "the sheet's handle");
  const layers = page.getByRole("navigation", { name: "Map layers" });
  for (const name of ["Loads", "Free trucks", "All trucks"]) await expectTouchTarget(page, layers.getByRole("link", { name }), `the ${name} layer`);

  // The handle cycles the heights; the full sheet leaves the layer bar in reach.
  await handle.click();
  await expect(frame).toHaveAttribute("data-snap", "full");
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeGreaterThan((await layers.boundingBox())!.y + 40);
  await handle.click();
  await expect(frame).toHaveAttribute("data-snap", "peek");
  await expect(handle).toHaveAccessibleName("Show the list");
  await settled(sheet, 52);
  // A drag of the handle up lets the sheet settle on a height.
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + 10);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(h.x + h.width / 2, h.y + 10 - i * 30);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await expect(frame).toHaveAttribute("data-snap", "half");

  // All trucks: search a truck, choose it: the sheet drops to peek and the truck is chosen in the URL.
  await layers.getByRole("link", { name: "All trucks" }).click();
  await expect(page).toHaveURL(/[?&]layer=all/);
  const search = sheet.getByRole("searchbox", { name: "Search trucks" });
  await expect(search).toBeVisible();
  await search.fill("1038");
  const truck = sheet.locator("a[data-free-truck]");
  await expect(truck).toHaveCount(1);
  await truck.click();
  await expect(page).toHaveURL(/[?&]truck=[0-9a-f-]{36}/);
  await expect(frame).toHaveAttribute("data-snap", "peek");
  await expect(truck).toHaveAttribute("aria-current", "true");
  await expect(search).toHaveValue("1038");

  // Loads: a load chosen in the list is shown on the map first, with Open load; the card opens full screen; Back returns.
  await layers.getByRole("link", { name: "Loads" }).click();
  await expect(page).not.toHaveURL(/[?&]layer=all/);
  await handle.click();
  await expect(frame).toHaveAttribute("data-snap", "half");
  const item = sheet.locator("a[data-live-item]").first();
  const number = (await item.locator("[data-live-number]").innerText()).trim();
  await item.click();
  await expect(page).toHaveURL(/[?&]view=map/);
  await expect(frame).toHaveAttribute("data-snap", "peek");
  const focus = page.locator("[data-map-focus]");
  await expect(focus).toContainText(number);
  const open = focus.getByRole("link", { name: "Open load" });
  await expectTouchTarget(page, open, "Open load");
  // The strip sits above the sheet.
  expect((await focus.boundingBox())!.y + 20).toBeLessThan((await sheet.boundingBox())!.y);
  await open.click();
  await expect(card(page)).toBeVisible();
  await expect(page).not.toHaveURL(/[?&]view=map/);
  await expect(card(page).getByRole("heading", { level: 2 })).toContainText(number);
  expect((await card(page).boundingBox())!.width).toBeGreaterThan(vp.width - 2);
  await card(page).getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(/[?&]view=map/);
  await expect(card(page)).toHaveCount(0);
  await expect(focus).toContainText(number);
  // Clearing the choice leaves the map without a selected load.
  await focus.getByRole("link", { name: "Clear the selected load" }).click();
  await expect(page).not.toHaveURL(/[?&](id|view)=/);
  await expectNoSidewaysScroll(page, "/live after the choices");
  watch.expectClean();
});

test("phone: the planner opens on a day; Week scrolls inside its box; assigning shows Assign here and the refusals", async ({ page }) => {
  const watch = watchPage(page);
  await signIn(page, "dispatch");
  // The seed's unassigned loads are in the next week (scripts/seed-data/planner.ts); on a Sunday this week has none.
  const today = todayIn("America/Chicago");
  await page.goto(`/planner?week=${addDays(today, daysToNextMonday(today))}`);
  const views = page.getByRole("navigation", { name: "Planner view" });
  await expect(views.getByRole("link", { name: "Day" })).toHaveAttribute("aria-current", "true");
  const day = page.locator("[data-planner-day]");
  await expect(day).toBeVisible();
  await expect(page.getByTestId("planner-scroll")).toBeHidden();
  await expectNoSidewaysScroll(page, "/planner (day)");

  // Another day: its chip is current, the URL names it, the drivers are listed for it.
  const chips = page.getByRole("navigation", { name: "Day" }).getByRole("link");
  await expect(chips).toHaveCount(7);
  await expectTouchTarget(page, chips.nth(3), "a day chip");
  await chips.nth(3).click();
  await expect(page).toHaveURL(/[?&]day=\d{4}-\d{2}-\d{2}/);
  await expect(chips.nth(3)).toHaveAttribute("aria-current", "true");
  await expect(day.locator("li[data-planner-day-row]").first()).toBeVisible();

  // Week: the matrix scrolls sideways inside its own box; the page does not.
  await views.getByRole("link", { name: "Week" }).click();
  await expect(page).toHaveURL(/[?&]view=week/);
  const board = page.getByTestId("planner-scroll");
  await expect(board).toBeVisible();
  await expect(day).toHaveCount(0);
  const m = await board.evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
  }));
  expect(m.scroll).toBeGreaterThan(m.client);
  await expectNoSidewaysScroll(page, "/planner (week)");
  // The driver column stays while the week scrolls.
  const name = page.locator("li[data-planner-row]").first().locator("> div").first();
  const before = (await name.boundingBox())!.x;
  await board.evaluate((el) => el.scrollBy({ left: 300 }));
  await expect.poll(async () => (await name.boundingBox())!.x).toBe(before);

  // Unassigned: start assigning one; the day's drivers come with Assign here, or the reason a driver is refused.
  await views.getByRole("link", { name: /^Unassigned/ }).click();
  await expect(page).toHaveURL(/[?&]view=unassigned/);
  const side = page.getByRole("region", { name: /^Unassigned/ });
  await expect(side).toBeVisible();
  const start = side.getByRole("link", { name: /^Assign .+ to a driver$/ }).first();
  await expectTouchTarget(page, start, "Assign on an unassigned load");
  await start.click();
  await expect(page).toHaveURL(/[?&]assigning=[0-9a-f-]{36}/);
  await expect(page).not.toHaveURL(/[?&]view=/);
  await expect(page.locator("[data-planner-assigning]")).toBeVisible();
  await expect(day).toBeVisible();
  const here = day.locator("[data-planner-day-assign]").first();
  await expect(here).toBeVisible();
  await expect(here).toHaveAccessibleName(/^Assign \d{4}-\d{5} to .+/);
  // A row of the day's list (status and location lines since point 6 make rows taller): it is scrolled to first.
  await here.scrollIntoViewIfNeeded();
  await expectTouchTarget(page, here, "Assign here");
  await expect(day.locator("[data-planner-day-blocked]").first()).toHaveText(/^Can't assign: /);
  // Assign here opens the load's own crew dialog with that driver; closing it changes nothing.
  await here.click();
  const dialog = page.getByRole("dialog", { name: /^Crew of load / });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Driver", exact: true })).not.toHaveValue("");
  await expectTouchTarget(page, dialog.getByRole("button", { name: "Assign" }), "the dialog's Assign");
  // The footer's Close (the header's × has the same name).
  await dialog.getByRole("link", { name: "Close" }).last().click();
  await expect(dialog).toHaveCount(0);
  watch.expectClean();
});

test("phone: a load of our own through status, a document, the driver link and the queue", async ({ page, browser }) => {
  test.slow();
  const ref = unique("QAM-ops");
  const watch = watchPage(page);
  await signIn(page, "owner");

  // A new load, made in the New load sheet.
  await page.goto("/loads");
  await page.getByRole("link", { name: "New load" }).click();
  const form = page.getByRole("dialog", { name: "New load" });
  await expect(form).toBeVisible();
  const pick = async (scope: Locator, label: string, typed: string, option: string | RegExp) => {
    const box = scope.getByRole("combobox", { name: label, exact: true });
    await box.fill(typed);
    await expect(page.getByRole("option", { name: option }).first()).toBeVisible();
    await box.press("ArrowDown");
    await box.press("Enter");
  };
  await pick(form, "Customer", "tq", "TQL");
  await form.getByRole("textbox", { name: "Reference", exact: true }).first().fill(ref);
  const pickup = form.getByRole("group", { name: /^Stop 1 of 2/ });
  await pick(pickup, "Place", "grove", "Buckeye Home Goods");
  const east = todayIn("America/New_York");
  await fillDateTime(pickup.getByLabel("Window start (Eastern time)"), `${east}T00:00`);
  await fillDateTime(pickup.getByLabel("Window end (Eastern time)"), `${addDays(east, 1)}T14:00`);
  const delivery = form.getByRole("group", { name: /^Stop 2 of 2/ });
  await pick(delivery, "Place", "portland", "Columbia River Lumber");
  await fillDateTime(delivery.getByLabel("Window start (Pacific time)"), `${addDays(todayIn("America/Los_Angeles"), 4)}T08:00`);
  await form.getByLabel("Amount ($)").first().fill("6,500");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(card(page)).toBeVisible();
  const loadNumber = /\d{4}-\d{5}/.exec(await card(page).getByRole("heading", { level: 2 }).innerText())![0];
  const loadUrl = page.url();
  let cancelled = false;
  try {
    // Assign crew: the driver free this week (seed: Andre Whitlock, truck 1039).
    await card(page).getByRole("link", { name: "Assign", exact: true }).click();
    const crew = page.getByRole("dialog", {
      name: `Crew of load ${loadNumber}`,
    });
    await expect(crew).toBeVisible();
    await pick(crew, "Driver", "andre", /Andre Whitlock/);
    await expect(crew.getByRole("combobox", { name: "Truck" })).toHaveValue(/^1039\b/);
    const assign = crew.getByRole("button", { name: "Assign" });
    await expectTouchTarget(page, assign, "the crew's Assign");
    await assign.click();
    await expect(crew).toHaveCount(0);

    // One status step in the Update status sheet (a too-fast step asks to confirm the time first).
    await card(page).getByRole("link", { name: "Update status" }).click();
    const status = page.getByRole("dialog", { name: "Update status" });
    await expect(status).toBeVisible();
    const step = status.getByRole("button", {
      name: /^(Mark assigned|Start trip|Arrived at shipper)$/,
    });
    await expectTouchTarget(page, step, "the next step");
    // The step's button spans the sheet on a phone.
    expect((await step.boundingBox())!.width).toBeGreaterThan((await status.boundingBox())!.width - 40);
    await expectTouchTarget(page, status.getByRole("link", { name: "Close" }).last(), "the status sheet's Close");
    const label = (await step.innerText()).trim();
    await step.click();
    const ask = page.getByRole("dialog", { name: "Confirm the time" });
    await expect.poll(async () => (await ask.isVisible()) || (await status.count()) === 0).toBe(true);
    if (await ask.isVisible()) await ask.getByRole("button", { name: "Save with this time" }).click();
    await expect(status).toHaveCount(0);
    await expect(card(page)).toContainText(label === "Mark assigned" ? "Assigned" : label === "Start trip" ? "En route to shipper" : "At shipper");

    // A document from the card: the phone's Choose file fills the form's own input; Upload sends it.
    const upload = card(page).getByRole("form", { name: "Upload a document" });
    await upload.getByLabel("Kind").selectOption({ label: "BOL" });
    await expect(upload.getByText("Take photo")).toBeVisible();
    const bol = `${unique("qam-ops-bol")}.pdf`;
    await upload.getByLabel("Choose file").setInputFiles({
      name: bol,
      mimeType: "application/pdf",
      buffer: Buffer.from(buildPdf(`BOL ${loadNumber}`)),
    });
    await expect(upload.getByRole("list", { name: "Ready to send" })).toContainText(bol);
    await upload.getByRole("button", { name: "Upload" }).click();
    await expect(upload.getByText(`Uploaded ${bol}`)).toBeVisible();
    await expect(card(page).getByRole("listitem").filter({ hasText: bol })).toContainText("Pending");

    // The driver upload link, issued on the card and opened on a phone without a session.
    await card(page).getByRole("button", { name: "Copy driver upload link" }).click();
    const linkField = card(page).locator("input[readonly]");
    await expect(linkField).toBeVisible();
    const url = await linkField.inputValue();
    const driverContext = await browser.newContext({
      ...test.info().project.use,
    });
    const driver = await driverContext.newPage();
    const driverWatch = watchPage(driver);
    await driver.goto(url);
    await expect(driver.getByRole("heading", { level: 1, name: `Load ${loadNumber}` })).toBeVisible();
    await expectNoSidewaysScroll(driver, "the driver upload page");
    await driver.getByText("POD", { exact: true }).click();
    await expectTouchTarget(driver, driver.getByText("Take photo"), "Take photo");
    const photo = `${unique("qam-ops-photo")}.png`;
    await driver.getByLabel("Take photo").setInputFiles({
      name: photo,
      mimeType: "image/png",
      buffer: Buffer.from(buildPng()),
    });
    const extra = `${unique("qam-ops-extra")}.pdf`;
    await driver.getByLabel("Choose files").setInputFiles({
      name: extra,
      mimeType: "application/pdf",
      buffer: Buffer.from(buildPdf("extra")),
    });
    const ready = driver.getByRole("list", { name: "Ready to send" });
    await expect(ready.getByRole("listitem")).toHaveCount(2);
    // A second thought: the extra file is taken off the list before sending.
    await ready.getByRole("button", { name: `Remove ${extra}` }).click();
    await expect(ready.getByRole("listitem")).toHaveCount(1);
    const send = driver.getByRole("button", { name: "Send" });
    await expectTouchTarget(driver, send, "Send");
    await send.click();
    await expect(driver.getByRole("heading", { name: "Received" })).toBeVisible();
    await expect(driver.getByRole("list", { name: "Files" })).toContainText(photo);
    await expect(driver.getByRole("list", { name: "Files" })).not.toContainText(extra);
    driverWatch.expectClean();
    await driverContext.close();

    // Billing reviews on a phone: the queue's card rows; the BOL accepted, the photo rejected with a reason.
    const clerkContext = await browser.newContext({
      ...test.info().project.use,
    });
    const clerk = await clerkContext.newPage();
    const clerkWatch = watchPage(clerk);
    await signIn(clerk, "billing");
    await clerk.goto("/loads/documents");
    await expect(clerk.getByRole("heading", { level: 1, name: "Unconfirmed uploads" })).toBeVisible();
    await expectNoSidewaysScroll(clerk, "/loads/documents");
    const bolRow = clerk.getByRole("row").filter({ hasText: bol });
    await expect(bolRow).toContainText(loadNumber);
    expect((await bolRow.boundingBox())!.width).toBeLessThanOrEqual(clerk.viewportSize()!.width);
    const accept = bolRow.getByRole("button", { name: "Accept" });
    await expectTouchTarget(clerk, accept, "Accept");
    await accept.click();
    await expect(bolRow).toHaveCount(0);
    const photoRow = clerk.getByRole("row").filter({ hasText: photo });
    await expect(photoRow).toContainText("Driver link");
    await photoRow.getByRole("button", { name: "Reject" }).click();
    const reason = photoRow.getByLabel("Reason");
    await reason.fill("Blurry, send it again");
    const reject = photoRow.getByRole("form", { name: `Reject ${photo}` }).getByRole("button", { name: "Reject" });
    await expectTouchTarget(clerk, reject, "the reject form's Reject");
    await reject.click();
    await expect(photoRow).toHaveCount(0);
    clerkWatch.expectClean();
    await clerkContext.close();

    // The card shows both reviews; then the load is cancelled (its driver is free again).
    await page.reload();
    await expect(card(page).getByRole("listitem").filter({ hasText: bol })).toContainText("Accepted");
    await expect(card(page).getByRole("listitem").filter({ hasText: photo })).toContainText("Reason: Blurry, send it again");
    await card(page).getByRole("link", { name: "Cancel load" }).click();
    const cancel = page.getByRole("dialog", {
      name: `Cancel load ${loadNumber}`,
    });
    await expect(cancel).toBeVisible();
    await cancel.getByLabel("Reason").fill("Phone check, not a real load");
    const confirm = cancel.getByRole("button", { name: "Cancel load" });
    await expectTouchTarget(page, confirm, "Cancel load");
    await confirm.click();
    await expect(cancel).toHaveCount(0);
    await expect(card(page).getByRole("heading", { level: 2 })).toContainText("Cancelled");
    cancelled = true;
    watch.expectClean();
  } finally {
    // A failed run still lets the seeded driver go: the load is cancelled on the way out.
    if (!cancelled) {
      await page.goto(loadUrl);
      const link = card(page).getByRole("link", { name: "Cancel load" });
      if (await link.isVisible().catch(() => false)) {
        await link.click();
        const d = page.getByRole("dialog", { name: /^Cancel load / });
        await d.getByLabel("Reason").fill("Phone check, not a real load");
        await d.getByRole("button", { name: "Cancel load" }).click();
        await expect(d).toHaveCount(0);
      }
    }
  }
});
