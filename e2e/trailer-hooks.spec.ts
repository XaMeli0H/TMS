// Trailer hooks (plan 2026-12-07, task 5): a trailer hooks to a truck, not to a
// driver. The truck card hooks, changes and unhooks, the trailer card hooks to
// a truck (with take-over) and unhooks, the Fleet board shows the truck's
// trailer, and the truck card assigns a co-driver. Against the seeded local
// stack (scripts/seed-data/master-data.ts).
//
// Units. Only ones no other spec relies on: trucks 1040 (active, no trailer, no
// driver) and 1041 (needs repair, no trailer, no driver), free trailers 27735
// and 27736 (the seed has them on no truck), pre-hire driver D-110 and D-116
// (no truck) for the seats of 1040. master-data.spec.ts moves D-110 onto 1040
// for a while but puts it back in a `finally`; the files run in name order, so
// this one comes after it.
//
// Reruns. Each test starts from, and ends in, the seed's state: no trailer on
// 1040 or 1041, nobody in the seats of 1040. Closed hooks stay in the cards'
// history and pile up from test to test and from run to run (a "Trailer 27735"
// link can be there several times), so the checks read the current hook
// through its own controls (the first link of the hook block, the Unhook
// button) and the history only through its newest row; nothing counts history
// rows.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { DEMO_MASTER_DATA } from "../scripts/seed-data/master-data";
import { alertWith, ensureHooked, ensureUnhooked, hookTrailerOnTruckCard, openUnitCard, pickUnit, signIn } from "./helpers";

const TRUCK_A = "1040";
const TRUCK_B = "1041";
const TRAILER_A = "27735";
const TRAILER_B = "27736";

const driverName = (number: string) => {
  const d = DEMO_MASTER_DATA.drivers.find((x) => x.fields.driver_number === number)!;
  return `${d.fields.first_name} ${d.fields.last_name}`;
};
const PRIMARY = driverName("D-110");
const CO = driverName("D-116");

const rows = (page: Page) => page.locator("tr[data-row]");

/**
 * A card's hook block: the section under the heading "Trailer" (truck card) or
 * "Truck" (trailer card). Its first link is the current hook's unit; the Change
 * link and the history (a list, newest first) come after it.
 */
const hookBlock = (panel: Locator, heading: "Trailer" | "Truck") =>
  panel.locator("section").filter({ has: panel.page().getByRole("heading", { name: new RegExp(`^${heading}$`, "i") }) });
/** The block's newest closed hook: the first row of its history. */
const lastHook = (panel: Locator, heading: "Trailer" | "Truck") => hookBlock(panel, heading).getByRole("listitem").first();

/** The seed's state of the units used here: no trailer on either truck, nobody in the seats of 1040. */
async function restoreSeed(page: Page): Promise<void> {
  await ensureUnhooked(page, TRUCK_A);
  await ensureUnhooked(page, TRUCK_B);
  // Seats, through the truck's card: the co-driver, then the driver (closing a seat has no seat rule, so the order is only tidy).
  const panel = await openUnitCard(page, "truck", TRUCK_A);
  for (const name of [CO, PRIMARY]) {
    const release = panel.getByRole("button", { name: `Release truck from ${name}` });
    if ((await release.count()) === 0) continue;
    await release.click();
    await expect(panel.getByRole("button", { name: `Release truck from ${name}` })).toHaveCount(0);
  }
}

test.describe("trailer hooks (dispatcher: edit on trucks and drivers)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, "dispatch");
    await restoreSeed(page);
  });
  test.afterEach(async ({ page }) => {
    await restoreSeed(page);
  });

  test("a truck card hooks a free trailer and changes it to another; the Fleet board shows the new one", async ({ page }) => {
    // 1. Hook a free trailer.
    const panel = await openUnitCard(page, "truck", TRUCK_A);
    await expect(panel.getByText("No trailer hooked")).toBeVisible();
    expect(await hookTrailerOnTruckCard(page, panel, TRUCK_A, TRAILER_A, { takeOver: false })).toBeNull();
    await expect(panel.getByRole("button", { name: `Unhook trailer ${TRAILER_A}` })).toBeVisible();
    await expect(hookBlock(panel, "Trailer").getByRole("link").first()).toHaveText(`Trailer ${TRAILER_A}`);
    await expect(panel.getByText("No trailer hooked")).toHaveCount(0);

    // 2. Change it to another trailer: the dialog says which one goes, does not offer the one already hooked, and asks no take-over for a free one.
    await panel.getByRole("link", { name: "Change trailer" }).click();
    const dialog = page.getByRole("dialog", { name: `Hook trailer to ${TRUCK_A}` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(`Trailer ${TRAILER_A} will be unhooked.`)).toBeVisible();
    const select = dialog.getByLabel("Trailer", { exact: true });
    await expect(select.locator("option", { hasText: TRAILER_A })).toHaveCount(0);
    await pickUnit(select, TRAILER_B);
    await expect(dialog.getByRole("checkbox", { name: /^Take it from truck / })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Hook", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(panel.getByRole("button", { name: `Unhook trailer ${TRAILER_B}` })).toBeVisible();
    await expect(panel.getByRole("button", { name: `Unhook trailer ${TRAILER_A}` })).toHaveCount(0);
    // The old hook is the newest row of the card's history.
    await expect(lastHook(panel, "Trailer").getByRole("link")).toHaveText(`Trailer ${TRAILER_A}`);

    // 3. The Fleet board's row shows the new trailer, and its edit mode offers the same dialog.
    await page.goto(`/fleet?edit=1&q=${TRUCK_A}`);
    const row = rows(page).filter({ hasText: TRUCK_A });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(TRAILER_B);
    await expect(row).not.toContainText(TRAILER_A);
    await row.getByRole("link", { name: `Change trailer on truck ${TRUCK_A}` }).click();
    const boardDialog = page.getByRole("dialog", { name: `Hook trailer to ${TRUCK_A}` });
    await expect(boardDialog).toBeVisible();
    await expect(boardDialog.getByText(`Trailer ${TRAILER_B} will be unhooked.`)).toBeVisible();
    await boardDialog.getByRole("link", { name: "Cancel" }).click();
    await expect(boardDialog).toHaveCount(0);

    // The trailer that went is loose now: the Fleet "Trailers not on a truck" tab lists it, the one on the truck is not there, and a loose trailer has no Driver column.
    await page.goto("/fleet?tab=trailers");
    await expect(rows(page).filter({ hasText: TRAILER_A })).toHaveCount(1);
    await expect(rows(page).filter({ hasText: TRAILER_B })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Driver" })).toHaveCount(0);
  });

  test("a trailer card hooks to a truck: a trailer on another truck needs the take-over; Unhook frees it", async ({ page }) => {
    await ensureHooked(page, TRUCK_A, TRAILER_A);

    // 4. On the trailer card: hook to the other truck. Without the take-over the server refuses and the dialog stays.
    const panel = await openUnitCard(page, "trailer", TRAILER_A);
    await expect(hookBlock(panel, "Truck").getByRole("link").first()).toHaveText(`Truck ${TRUCK_A}`);
    await panel.getByRole("link", { name: "Change truck" }).click();
    const dialog = page.getByRole("dialog", { name: `Hook ${TRAILER_A} to a truck` });
    await expect(dialog).toBeVisible();
    const select = dialog.getByLabel("Truck", { exact: true });
    // The truck it is on now is not offered.
    await expect(select.locator("option", { hasText: new RegExp(`^${TRUCK_A}( |$)`) })).toHaveCount(0);
    await pickUnit(select, TRUCK_B);
    await dialog.getByRole("button", { name: "Hook", exact: true }).click();
    await expect(alertWith(dialog, "This trailer is on another truck.")).toBeVisible();

    // With the take-over it moves: the card names the new truck, the old truck has none, the new one has it.
    await pickUnit(dialog.getByLabel("Truck", { exact: true }), TRUCK_B);
    await dialog.getByRole("checkbox", { name: `Take it from truck ${TRUCK_A}` }).check();
    await dialog.getByRole("button", { name: "Hook", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(panel.getByRole("button", { name: `Unhook from truck ${TRUCK_B}` })).toBeVisible();
    // The truck it left is the newest row of the card's history.
    await expect(lastHook(panel, "Truck").getByRole("link")).toHaveText(`Truck ${TRUCK_A}`);
    await expect(await openUnitCard(page, "truck", TRUCK_A)).toContainText("No trailer hooked");
    const truckB = await openUnitCard(page, "truck", TRUCK_B);
    await expect(truckB.getByRole("button", { name: `Unhook trailer ${TRAILER_A}` })).toBeVisible();

    // 5. Unhook from the trailer card.
    const again = await openUnitCard(page, "trailer", TRAILER_A);
    await again.getByRole("button", { name: `Unhook from truck ${TRUCK_B}` }).click();
    await expect(again.getByText("Not hooked to a truck")).toBeVisible();
    await expect(again.getByRole("link", { name: "Hook to truck" })).toBeVisible();
    await expect(await openUnitCard(page, "truck", TRUCK_B)).toContainText("No trailer hooked");
  });

  test("a truck card assigns a driver and then a co-driver", async ({ page }) => {
    const panel = await openUnitCard(page, "truck", TRUCK_A);
    // The co-driver seat is offered only once the truck has a driver.
    await expect(panel.getByRole("link", { name: "Assign co-driver" })).toHaveCount(0);
    await panel.getByRole("link", { name: "Assign driver", exact: true }).click();
    const first = page.getByRole("dialog", { name: `Assign driver to ${TRUCK_A}` });
    await expect(first).toBeVisible();
    await pickUnit(first.getByLabel("Driver", { exact: true }), PRIMARY);
    await first.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(first).toHaveCount(0);
    await expect(panel.getByRole("listitem").filter({ hasText: /^Driver/ })).toContainText(PRIMARY);

    // 6. The co-driver.
    await panel.getByRole("link", { name: "Assign co-driver" }).click();
    const second = page.getByRole("dialog", { name: `Assign co-driver to ${TRUCK_A}` });
    await expect(second).toBeVisible();
    await pickUnit(second.getByLabel("Driver", { exact: true }), CO);
    await second.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(second).toHaveCount(0);
    await expect(panel.getByRole("listitem").filter({ hasText: /^Co-driver/ })).toContainText(CO);
    await expect(panel.getByRole("listitem").filter({ hasText: /^Driver/ })).toContainText(PRIMARY);
    // Both seats are filled: neither link is offered.
    await expect(panel.getByRole("link", { name: /^Assign (co-)?driver$/ })).toHaveCount(0);
  });
});
