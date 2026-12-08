// The master-data screens end to end (Phase 1, Task 7): trucks, trailers,
// drivers and their equipment, customers and places, for people with
// different rights, against the production build and the seeded local stack
// (scripts/seed-data/master-data.ts). Run with `npm run e2e`, which resets and
// seeds first.
//
// Reruns. Every test also passes on a database an earlier run has used:
// - rows a test creates have unique names (unique()), and the trucks it makes
//   are archived again at its end, so the tab counts stay the seed's;
// - counts are read relative to what the page shows (seeded rows by number,
//   the badge against the grid's own total), never as a bare literal that a
//   leftover could move;
// - the tests that must change a seeded row (truck 1032's vendor, truck 1040,
//   D-101's truck, D-102's termination) first bring the rows they depend on
//   to the seed's state (values taken from DEMO_MASTER_DATA, not "whatever was
//   there"), through the screens, and put the seed's state back in a
//   `finally`, so a failure at any line leaves the next run passing.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../scripts/seed-data/master-data";
import { todayIn } from "../src/lib/format/datetime";
import { alertWith, enterRoomAsPlatformAdmin, ensureHooked, expectAccessibleBasics, expectRefused, HOMES, parseCsv, pickUnit, PROFILE, sidebarGroups, signIn, unique, USERS, watchPage } from "./helpers";

const TZ = "America/Chicago"; // Demo Carrier's zone (scripts/seed-data/foundation.ts)
const SEEDED_TRUCKS = DEMO_MASTER_DATA.trucks.map((t) => t.unit_number);
const SEEDED_ACTIVE_TRUCKS = DEMO_MASTER_DATA.trucks.filter((t) => t.status === "active").map((t) => t.unit_number);

/** A unit number no other run has used: upper case, at most 20 characters. */
const uniqueUnit = (prefix: string) => unique(prefix).toUpperCase().slice(0, 20);

/** The grid's rows (tr[data-row]) and the footer's total ("1–14 of 14"). */
const rows = (page: Page) => page.locator("tr[data-row]");
async function gridTotal(page: Page): Promise<number> {
  // An empty list shows no range at all (B5); the Pages links are always there once the footer is.
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible();
  const range = page.getByText(/^\d+–\d+ of \d+$/);
  if ((await range.count()) === 0) return 0;
  const text = await range.first().innerText();
  return Number(/of (\d+)/.exec(text)![1]);
}
/** The number on a tab of the "Views" strip ("Active10" → 10). */
async function tabCount(page: Page, label: string): Promise<number> {
  const text = await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: new RegExp(`^${label}\\d+$`) }).innerText();
  return Number(text.replace(/\D/g, ""));
}
/** The first cells (unit numbers) of the rows shown. */
async function firstCells(page: Page): Promise<string[]> {
  // The row link's cell, not td:first-child: lists with bulk status (trucks, trailers) start with a checkbox cell.
  return rows(page).evaluateAll((trs) => trs.map((tr) => (tr.querySelector("td > a")?.closest("td") as HTMLElement | null)?.innerText.trim() ?? ""));
}

/** Opens a list searched for `q` (all non-archived rows) and returns the one row containing `text`. */
async function rowOf(page: Page, path: string, q: string, text = q): Promise<Locator> {
  await page.goto(`${path}?tab=all&q=${encodeURIComponent(q)}`);
  const row = rows(page).filter({ hasText: text });
  await expect(row).toHaveCount(1);
  return row;
}
/** Opens a record's panel from its row; returns the panel. */
async function openPanel(page: Page, row: Locator, title: string | RegExp): Promise<Locator> {
  await row.getByRole("link").first().click();
  const panel = page.getByRole("complementary", { name: title });
  await expect(panel).toBeVisible();
  return panel;
}

const driverName = (number: string) => {
  const d = DEMO_MASTER_DATA.drivers.find((x) => x.fields.driver_number === number)!;
  return `${d.fields.first_name} ${d.fields.last_name}`;
};
/** A seeded driver's panel (searched by number on the All tab). */
async function driverPanel(page: Page, number: string): Promise<Locator> {
  return openPanel(page, await rowOf(page, "/drivers", number), driverName(number));
}
/** The text of the driver's Truck or Trailer cell in the drivers grid. */
async function driverCell(page: Page, number: string, column: "Truck" | "Trailer"): Promise<string> {
  const row = await rowOf(page, "/drivers", number);
  const headers = (await page.locator("thead th").allInnerTexts()).map((t) => t.trim());
  return (await row.locator("td").nth(headers.indexOf(column)).innerText()).trim();
}

/**
 * In the driver's open panel: Assign (or Change) the truck, choose `unit`, tick
 * "Take it from …" when asked to, and Assign. Returns the dialog's alert text
 * when the server refused, else null (the dialog closed). A driver's trailer is
 * not assigned any more: it is the one hooked to the driver's truck (hooks are
 * set on the truck card, see ensureHooked in helpers.ts and trailer-hooks.spec.ts).
 */
async function assignTruck(page: Page, panel: Locator, unit: string, opts: { takeOver: boolean }): Promise<string | null> {
  await panel.getByRole("link", { name: /^(Assign|Change) truck$/ }).click();
  const dialog = page.getByRole("dialog", { name: /^Assign truck to / });
  await expect(dialog).toBeVisible();
  await pickUnit(dialog.getByLabel("Truck", { exact: true }), unit);
  const box = dialog.getByRole("checkbox", { name: /^Take it from / });
  if (opts.takeOver && (await box.count()) > 0) await box.check();
  await dialog.getByRole("button", { name: "Assign" }).click();
  const refusal = dialog.getByRole("alert");
  await expect(async () => {
    expect((await dialog.count()) === 0 || (await refusal.count()) > 0).toBe(true);
  }).toPass();
  return (await dialog.count()) === 0 ? null : (await refusal.innerText()).trim();
}

/** Gives truck `unit` to the seeded driver unless they hold it already (a take-over when someone else does). */
async function ensureHolds(page: Page, number: string, unit: string): Promise<void> {
  if ((await driverCell(page, number, "Truck")) === unit) return;
  const panel = await driverPanel(page, number);
  expect(await assignTruck(page, panel, unit, { takeOver: true })).toBeNull();
  expect(await driverCell(page, number, "Truck")).toBe(unit);
}

/** Releases the truck `number` holds, through the driver's panel (there is no trailer to release: it stays on the truck). */
async function releaseAll(page: Page, number: string): Promise<void> {
  if ((await driverCell(page, number, "Truck")) === "—") return;
  const panel = await driverPanel(page, number);
  await panel.getByRole("button", { name: "Release truck" }).click();
  await expect(panel.getByRole("button", { name: "Release truck" })).toHaveCount(0);
}

/**
 * The seed's holders of the units these tests move: D-101 with truck 1031 (which pulls 27721), D-110 (pre-hire)
 * with nothing, so 1040 is free. The trailer is a hook on the truck now: it is put back through the truck's card.
 */
async function restoreHolders(page: Page): Promise<void> {
  await releaseAll(page, "D-110");
  await ensureHolds(page, "D-101", "1031");
  await ensureHooked(page, "1031", "27721");
}

/**
 * Archive through the panel's confirmation (final review C-I5): Archive is a
 * link that opens the dialog named after the record; its Archive button
 * archives, and the panel then offers Restore.
 */
async function archiveConfirmed(page: Page, panel: Locator, title: string): Promise<void> {
  await panel.getByRole("link", { name: "Archive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
}

/** What archiving a truck does, as the confirmation says it (src/components/masterdata/archive-control.tsx). */
const TRUCK_ARCHIVE_CONSEQUENCE = "If a driver holds it, it is released. It leaves the live map. Restore brings the truck back, not the driver assignment.";

/**
 * A truck on a seeded load under way that no test moves: D-104's own truck
 * (D-104 is on the road in the seed, scripts/seed-data/loads.ts; the tests
 * here move only D-101's, D-102's and D-110's units).
 */
const BUSY_DRIVER = "D-104";
const BUSY_TRUCK = DEMO_MASTER_DATA.assignments.find((a) => a.driverNumber === BUSY_DRIVER && a.assetType === "truck" && a.endedDaysAgo === null)!.unitNumber;

/** The seed's vendor of a truck (DEMO_MASTER_DATA). */
const seedVendor = (unit: string) => DEMO_MASTER_DATA.trucks.find((t) => t.unit_number === unit)!.vendor ?? "";

/** Edits the seeded driver's status (and termination date) through the form. */
async function setDriverStatus(page: Page, number: string, status: "Active" | "Terminated", terminatedOn = ""): Promise<void> {
  const panel = await driverPanel(page, number);
  await panel.getByRole("link", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: `Edit driver ${driverName(number)}` });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Status").selectOption({ label: status });
  await dialog.getByLabel("Terminated").fill(terminatedOn);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Back to the seed's state: D-102 active with truck 1032 (the trailer 27722 stays hooked to the truck: nothing here touches a hook). */
async function restoreD102(page: Page): Promise<void> {
  await page.goto(`/drivers?tab=all&q=D-102`);
  if ((await rows(page).filter({ hasText: "D-102" }).innerText()).includes("Terminated")) await setDriverStatus(page, "D-102", "Active");
  await ensureHolds(page, "D-102", "1032");
}

test.describe("the dispatcher (edit on the master-data modules)", () => {
  test("sees Customers, Places, Drivers, Trucks and Trailers; a member without rights is refused /trucks, never with a server error", async ({ page, browser }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Drivers", "Trucks", "Trailers", "Customers", "Places"]) await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    for (const path of ["/drivers", "/trucks", "/trailers", "/customers", "/places"]) {
      await page.goto(path);
      await expect(rows(page).first()).toBeVisible();
      await expectAccessibleBasics(page);
    }
    health.expectClean();

    const other = await browser.newContext();
    const nomodules = await other.newPage();
    await signIn(nomodules, "nomodules");
    await expectRefused(nomodules, "/trucks", { redirectTo: HOMES.nomodules });
    expect(HOMES.nomodules).toBe(PROFILE);
    await other.close();
  });

  test("trucks: tab counts match the seed; 1031 shows its expired inspection", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/trucks");
    const active = await firstCells(page);
    // Every seeded active truck, none of the others; anything else is a leftover of an earlier run and counted as such.
    expect(active).toEqual(expect.arrayContaining(SEEDED_ACTIVE_TRUCKS));
    for (const u of SEEDED_TRUCKS.filter((u) => !SEEDED_ACTIVE_TRUCKS.includes(u))) expect(active).not.toContain(u);
    const activeExtra = active.filter((u) => !SEEDED_TRUCKS.includes(u)).length;
    expect(await tabCount(page, "Active")).toBe(await gridTotal(page));
    expect((await tabCount(page, "Active")) - activeExtra).toBe(10);

    await page.goto("/trucks?tab=all");
    const all = await firstCells(page);
    expect(all).toEqual(expect.arrayContaining(SEEDED_TRUCKS));
    expect(await tabCount(page, "All")).toBe(await gridTotal(page));
    expect((await tabCount(page, "All")) - all.filter((u) => !SEEDED_TRUCKS.includes(u)).length).toBe(14);

    // 1031: inspection expired 12 days ago (seed offset -12): the grid's pill says so.
    const row = await rowOf(page, "/trucks", "1031");
    await expect(row).toContainText(/12 days ago|Expired/i);
  });

  test("trucks: a duplicate unit number is refused under Unit number, keeping the typed VIN; a new truck opens, archives and restores", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/trucks?new=1");
    let dialog = page.getByRole("dialog", { name: "New truck" });
    await expect(dialog).toBeVisible();
    const vin = "7TMSXA00000001041";
    await dialog.getByLabel("Unit number").fill(" 1041 ");
    await dialog.getByLabel("VIN").fill(vin);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText("Already used by another record in your company.")).toBeVisible();
    await expect(dialog.getByLabel("Unit number")).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByLabel("VIN")).toHaveValue(vin);

    // A unit number of its own (the brief's "1099", unique per run so a rerun does not collide).
    const unit = uniqueUnit("q");
    await page.goto("/trucks?new=1");
    dialog = page.getByRole("dialog", { name: "New truck" });
    await dialog.getByLabel("Unit number").fill(unit);
    await dialog.getByLabel("Make").fill("Volvo");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
    const panel = page.getByRole("complementary", { name: `Truck ${unit}` });
    await expect(panel).toBeVisible();

    await archiveConfirmed(page, panel, `Archive truck ${unit}`);
    await page.goto(`/trucks?tab=archived&q=${unit}`);
    await expect(rows(page).filter({ hasText: unit })).toHaveCount(1);
    await page.goto(`/trucks?tab=all&q=${unit}`);
    await expect(rows(page).filter({ hasText: unit })).toHaveCount(0);

    const archived = await openPanel(page, (await (async () => {
      await page.goto(`/trucks?tab=archived&q=${unit}`);
      return rows(page).filter({ hasText: unit });
    })()), `Truck ${unit}`);
    // Restore needs no confirmation (final review C-I5): one click, and Archive is offered again.
    await archived.getByRole("button", { name: "Restore" }).click();
    await expect(archived.getByRole("link", { name: "Archive", exact: true })).toBeVisible();
    await expect(await rowOf(page, "/trucks", unit)).toContainText(unit);

    // Leave the seed's counts as they were.
    const again = await openPanel(page, await rowOf(page, "/trucks", unit), `Truck ${unit}`);
    await archiveConfirmed(page, again, `Archive truck ${unit}`);
  });

  test("archive asks first: Cancel keeps the truck, the confirmation archives it; a truck on an active seeded load is refused with the load's number", async ({ page }) => {
    await signIn(page, "dispatch");
    const unit = uniqueUnit("arc");
    await page.goto("/trucks?new=1");
    const form = page.getByRole("dialog", { name: "New truck" });
    await form.getByLabel("Unit number").fill(unit);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);
    const panel = page.getByRole("complementary", { name: `Truck ${unit}` });

    // Archive opens the confirmation (archive=1) with what archiving a truck does; Cancel leaves it active.
    await panel.getByRole("link", { name: "Archive", exact: true }).click();
    await expect(page).toHaveURL(/[?&]archive=1/);
    const dialog = page.getByRole("dialog", { name: `Archive truck ${unit}` });
    await expect(dialog).toContainText(TRUCK_ARCHIVE_CONSEQUENCE);
    await dialog.getByRole("link", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]archive=1/);
    await expect(panel.getByRole("button", { name: "Restore" })).toHaveCount(0);
    await expect(await rowOf(page, "/trucks", unit)).toContainText("Active");

    // Confirmed: archived (gone from All, listed under Archived).
    const again = await openPanel(page, await rowOf(page, "/trucks", unit), `Truck ${unit}`);
    await archiveConfirmed(page, again, `Archive truck ${unit}`);
    await page.goto(`/trucks?tab=all&q=${unit}`);
    await expect(rows(page).filter({ hasText: unit })).toHaveCount(0);
    await page.goto(`/trucks?tab=archived&q=${unit}`);
    await expect(rows(page).filter({ hasText: unit })).toHaveCount(1);

    // A truck on a seeded load under way: the dialog names that load and offers only Close; the truck stays.
    const busy = await openPanel(page, await rowOf(page, "/trucks", BUSY_TRUCK), `Truck ${BUSY_TRUCK}`);
    await busy.getByRole("link", { name: "Archive", exact: true }).click();
    const refusal = page.getByRole("dialog", { name: `Archive truck ${BUSY_TRUCK}` });
    const sentence = refusal.getByRole("alert");
    await expect(sentence).toHaveText(/^This truck is on load \d{4}-\d{5}\. Reassign the load first\.$/);
    await expect(refusal.getByRole("button", { name: "Archive", includeHidden: true })).toHaveCount(0);
    const loadNumber = /load (\d{4}-\d{5})/.exec(await sentence.innerText())![1];
    await refusal.getByRole("link", { name: "Close", exact: true }).last().click();
    await expect(refusal).toHaveCount(0);
    await expect(await rowOf(page, "/trucks", BUSY_TRUCK)).toContainText("Active");
    // The load it names is the truck's own load under way.
    await page.goto(`/loads?tab=active&q=${loadNumber}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(loadNumber);
    await expect(rows(page)).toContainText(BUSY_TRUCK);
  });

  test("trucks: a concurrent edit is refused as stale and keeps the second person's input", async ({ page, browser }) => {
    await signIn(page, "dispatch");
    const row = await rowOf(page, "/trucks", "1032");
    const id = await row.getAttribute("data-row-id");
    const editUrl = `/trucks?tab=all&id=${id}&edit=${id}`;
    const ctxB = await browser.newContext();
    const b = await ctxB.newPage();
    await signIn(b, "dispatch");

    await page.goto(editUrl);
    await b.goto(editUrl);
    const dialogA = page.getByRole("dialog", { name: "Edit truck 1032" });
    const dialogB = b.getByRole("dialog", { name: "Edit truck 1032" });
    // Values of this run, so a rerun changes the row again (an unchanged save would not be stale).
    const vendorA = `Vendor A ${unique("a")}`;
    const vendorB = `Vendor B ${unique("b")}`;
    try {
      await dialogA.getByLabel("Vendor").fill(vendorA);
      await dialogA.getByRole("button", { name: "Save" }).click();
      await expect(dialogA).toHaveCount(0);

      await dialogB.getByLabel("Vendor").fill(vendorB);
      await dialogB.getByRole("button", { name: "Save" }).click();
      await expect(alertWith(dialogB, "Someone else changed this record. Reload it and try again.")).toBeVisible();
      await expect(dialogB.getByLabel("Vendor")).toHaveValue(vendorB);

      // The first save stands.
      await page.goto(editUrl);
      await expect(dialogA.getByLabel("Vendor")).toHaveValue(vendorA);
    } finally {
      await ctxB.close();
      // The seed's vendor goes back, whatever happened above.
      await page.goto(editUrl);
      if ((await dialogA.getByLabel("Vendor").inputValue()) !== seedVendor("1032")) {
        await dialogA.getByLabel("Vendor").fill(seedVendor("1032"));
        await dialogA.getByRole("button", { name: "Save" }).click();
        await expect(dialogA).toHaveCount(0);
      }
    }
  });

  test("trucks: the filtered export has a header and exactly the rows the grid shows", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/trucks?q=103");
    await page.locator('summary[aria-label="Ownership filter"]').click();
    await page.getByRole("link", { name: /^Owned\b.*not selected$/ }).click();
    await expect(page).toHaveURL(/f\.ownership=owned/);
    await expect(page.getByText(/Ownership:/)).toBeVisible();
    const total = await gridTotal(page);
    expect(total).toBeGreaterThan(0);
    const shown = await firstCells(page);
    expect(shown.every((u) => u.includes("103"))).toBe(true);

    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export" }).click();
    const file = await (await download).path();
    const csv = parseCsv(readFileSync(file, "utf8"));
    expect(csv[0].join(",")).toMatch(/Unit/);
    expect(csv).toHaveLength(total + 1);
    for (const u of shown) expect(csv.slice(1).some((r) => r[0] === u)).toBe(true);
  });

  test("drivers: D-101 shows truck and trailer (the one hooked to his truck); truck 1040 (held by nobody) goes to pre-hire D-110", async ({ page }) => {
    await signIn(page, "dispatch");
    // From the seed's state, whatever an earlier (failed) run left.
    await restoreHolders(page);
    try {
      expect(await driverCell(page, "D-101", "Truck")).toBe("1031");
      // Read-only column: the trailer hooked to the driver's truck.
      expect(await driverCell(page, "D-101", "Trailer")).toBe("27721");

      const panel = await driverPanel(page, "D-110");
      expect(await assignTruck(page, panel, "1040", { takeOver: false })).toBeNull();
      expect(await driverCell(page, "D-110", "Truck")).toBe("1040");
      // 1040 pulls no trailer, so the driver has none either.
      expect(await driverCell(page, "D-110", "Trailer")).toBe("—");

      const again = await driverPanel(page, "D-110");
      await again.getByRole("button", { name: "Release truck" }).click();
      await expect(again.getByRole("button", { name: "Release truck" })).toHaveCount(0);
      expect(await driverCell(page, "D-110", "Truck")).toBe("—");
    } finally {
      // Back to the seed: 1040 free, D-110 without units, D-101 with his own.
      await restoreHolders(page);
    }
  });

  test("drivers: D-101's truck goes to D-110 only with an explicit take-over; the truck's history lists both", async ({ page }) => {
    await signIn(page, "dispatch");
    // From the seed's state, whatever an earlier (failed) run left: D-101 holds 1031, D-110 nothing.
    await restoreHolders(page);
    try {
      const panel = await driverPanel(page, "D-110");
      const refused = await assignTruck(page, panel, "1031", { takeOver: false });
      expect(refused).toBe("This unit is with another driver. Confirm take over to move it.");
      const dialog = page.getByRole("dialog", { name: /^Assign truck to / });
      await dialog.getByRole("checkbox", { name: `Take it from ${driverName("D-101")}` }).check();
      await dialog.getByRole("button", { name: "Assign" }).click();
      await expect(dialog).toHaveCount(0);

      expect(await driverCell(page, "D-101", "Truck")).toBe("—");
      expect(await driverCell(page, "D-110", "Truck")).toBe("1031");
      // The trailer stays on the truck: it moves with it from D-101 to D-110.
      expect(await driverCell(page, "D-110", "Trailer")).toBe("27721");
      expect(await driverCell(page, "D-101", "Trailer")).toBe("—");
      const truck = await openPanel(page, await rowOf(page, "/trucks", "1031"), "Truck 1031");
      const now = truck.getByRole("listitem").filter({ hasText: /^Driver/ });
      await expect(now).toContainText(driverName("D-110"));
      await expect(truck).toContainText("Driver history");
      await expect(truck.getByRole("link", { name: driverName("D-101") })).not.toHaveCount(0);
    } finally {
      // Back to the seed: 1031 with D-101, D-110 without a truck.
      await restoreHolders(page);
    }
    const after = await driverPanel(page, "D-110");
    await expect(after.getByRole("button", { name: "Release truck" })).toHaveCount(0);
  });

  test("drivers: terminating D-102 today frees his truck: its panel shows no driver and no Release", async ({ page }) => {
    await signIn(page, "dispatch");
    // From the seed's state, whatever an earlier run left: D-102 active with 1032.
    await restoreD102(page);
    try {
      await setDriverStatus(page, "D-102", "Terminated", todayIn(TZ));
      await expect(await rowOf(page, "/drivers", "D-102")).toContainText("Terminated");
      const truck = await openPanel(page, await rowOf(page, "/trucks", "1032"), "Truck 1032");
      const now = truck.getByRole("listitem").filter({ hasText: /^Driver/ });
      await expect(now).toContainText("—");
      await expect(now).not.toContainText(driverName("D-102"));
      await expect(truck.getByRole("button", { name: /^Release/ })).toHaveCount(0);
      // Now in the history (after earlier runs, more than once).
      await expect(truck.getByRole("link", { name: driverName("D-102") }).first()).toBeVisible();
    } finally {
      await restoreD102(page);
    }
  });

  // Dispatchers (2026-11-30). D-106 and D-109 are Dana Whitfield's (Team South); D-106's open
  // PLN-50104 is hers too, his SNI-448033 is Luis Ortega's. Moved to No dispatcher, PLN-50104
  // follows them and SNI-448033 keeps Luis (a load already with the new dispatcher is not
  // counted at all, so the target is not Luis). Every step is undone at the end.
  test("drivers: two drivers change dispatcher with their open loads; a load of another dispatcher keeps its own; all goes back", async ({ page }) => {
    await signIn(page, "dispatch");
    const dispatcherOf = async (number: string) => {
      const row = await rowOf(page, "/drivers?tab=all", number);
      const headers = (await page.locator("thead th").allInnerTexts()).map((t) => t.trim());
      return (await row.locator("td").nth(headers.indexOf("Dispatcher")).innerText()).trim();
    };
    const reassign = async (path: string, labels: string[], to: string, moveLoads: boolean | null, done: string) => {
      await page.goto(path);
      for (const l of labels) await page.getByRole("checkbox", { name: `Select ${l}` }).check();
      const bar = page.getByRole("toolbar", { name: "Selected rows" });
      await expect(bar).toContainText(`${labels.length} selected`);
      await bar.getByRole("button", { name: "Change dispatcher" }).click();
      const dialog = page.getByRole("dialog", { name: "Change dispatcher" });
      const pick = dialog.getByRole("combobox", { name: "New dispatcher" });
      await pick.fill(to.split(" ")[0]);
      await dialog.getByRole("option", { name: new RegExp(to) }).click();
      const box = dialog.getByRole("checkbox", { name: "Also move their open loads" });
      if (moveLoads === null) await expect(box).toHaveCount(0);
      else if (moveLoads) await expect(box).toBeChecked();
      else await box.uncheck();
      await dialog.getByRole("button", { name: "Change dispatcher" }).click();
      await expect(dialog.getByRole("status")).toHaveText(done);
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toHaveCount(0);
    };
    const names = ["D-106", "D-109"].map(driverName);
    expect(await dispatcherOf("D-106")).toBe("Dana Whitfield");
    try {
      await reassign("/drivers?tab=all&q=D-10", names, "No dispatcher", true, "Moved 2 drivers and 1 load. 1 load kept its dispatcher.");
      expect(await dispatcherOf("D-106")).toBe("—");
      expect(await dispatcherOf("D-109")).toBe("—");
    } finally {
      // Back: the drivers without their loads, then PLN-50104 on the loads list.
      await reassign("/drivers?tab=all&q=D-10", names, "Dana Whitfield", false, "Moved 2 drivers.");
      await page.goto("/loads?tab=all&q=PLN-50104");
      await expect(rows(page)).toHaveCount(1);
      const label = (await rows(page).first().getByRole("checkbox").getAttribute("aria-label"))!.replace(/^Select /, "");
      await reassign("/loads?tab=all&q=PLN-50104", [label], "Dana Whitfield", null, "Moved 1 load.");
    }
    expect(await dispatcherOf("D-106")).toBe("Dana Whitfield");
  });

  test("places: a place without coordinates gets its state's zone, says it has no ETA, and is listed as missing coordinates", async ({ page }) => {
    await signIn(page, "dispatch");
    const name = `QA Dock ${unique("p")}`;
    await page.goto("/places?new=1");
    const dialog = page.getByRole("dialog", { name: "New place" });
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("Address").fill("100 Test Dock Rd");
    await dialog.getByLabel("City").fill("Laredo");
    await dialog.getByLabel("State").selectOption({ label: "TX · Texas" });
    await expect(dialog.getByLabel("Time zone").locator("option:checked")).toHaveText("Central");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const panel = page.getByRole("complementary", { name });
    await expect(panel).toContainText("No coordinates. Stops at this place will show no ETA.");
    await expect(panel).toContainText("Central");
    await page.goto(`/places?tab=missing_coordinates&q=${encodeURIComponent(name)}`);
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  });

  test("customers: an MC number typed with its prefix is stored as digits; terms default to Net 30", async ({ page }) => {
    await signIn(page, "dispatch");
    const name = `QA Broker ${unique("c")}`;
    // MC numbers are unique among live customers: one of this run's own (eight digits, above any real docket).
    const mc = String(90_000_000 + Math.floor(Math.random() * 9_999_999));
    await page.goto("/customers?new=1");
    const dialog = page.getByRole("dialog", { name: "New customer" });
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("MC number").fill(`MC-${mc}`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const panel = page.getByRole("complementary", { name });
    await expect(panel).toContainText(`MC ${mc}`);
    await expect(panel).toContainText("Net 30");
  });
});

/** A day and time as every screen shows one: "Tue 11/17 9:00 AM", with the year outside the current one ("Tue 11/17/25 9:00 AM"). */
const DAY_TIME = String.raw`(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}\/\d{1,2}(?:\/\d{2})? \d{1,2}:\d{2} [AP]M`;

test("the Changes feed names the change and the editor in plain English (owner, a truck of this run)", async ({ page }) => {
  await signIn(page, "owner");
  const unit = uniqueUnit("feed");
  await page.goto("/trucks?new=1");
  const form = page.getByRole("dialog", { name: "New truck" });
  await form.getByLabel("Unit number").fill(unit);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  const panel = page.getByRole("complementary", { name: `Truck ${unit}` });
  await panel.getByRole("link", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `Edit truck ${unit}` });
  await edit.getByLabel("Status").selectOption({ label: "Needs repair" });
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  // The truck left the Active tab: the panel closed and the note links to it on its new tab (spec 2026-12-01, A1).
  await page.getByRole("status").getByRole("link", { name: `Truck ${unit}` }).click();
  await expect(page).toHaveURL(/tab=needs_repair/);

  const feed = panel.locator("section").filter({ has: page.getByRole("heading", { name: "Changes" }) });
  const latest = feed.getByRole("listitem").first();
  await expect(latest).toContainText("Changed status from Active to Needs repair");
  await expect(latest).toContainText(new RegExp(`${USERS.owner.name} · ${DAY_TIME}$`));
  await expect(feed.getByRole("listitem").last()).toContainText("Created");
  // Never a raw column or value, never an unnamed editor.
  await expect(feed).not.toContainText(/needs_repair|_id\b|_mi\b/);
  await expect(feed).not.toContainText("Unknown user");

  // Leave the active list as the seed has it.
  await archiveConfirmed(page, panel, `Archive truck ${unit}`);
});

test("a stale tab cannot write into another company: a New truck form opened in Demo Carrier and sent after a switch to Other Carrier is refused, and neither room gets the truck", async ({ browser }) => {
  const ctx = await browser.newContext();
  try {
    const a = await ctx.newPage();
    await signIn(a, "platform");
    await enterRoomAsPlatformAdmin(a, "Demo Carrier");
    const unit = uniqueUnit("stale");
    await a.goto("/trucks?new=1");
    const dialog = a.getByRole("dialog", { name: "New truck" });
    await dialog.getByLabel("Unit number").fill(unit);

    // A second page of the same browser switches the session to Other Carrier.
    const b = await ctx.newPage();
    await enterRoomAsPlatformAdmin(b, "Other Carrier");

    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(alertWith(dialog, "You switched company in another tab. Reload this page.")).toBeVisible();
    // The dialog stays open with the refusal (the page must be reloaded; nothing of the form is read or kept).
    await expect(dialog).toBeVisible();

    // Nothing was written in either room (searched on All, which lists every non-archived truck).
    for (const room of ["Other Carrier", "Demo Carrier"]) {
      if (room === "Demo Carrier") await enterRoomAsPlatformAdmin(b, room);
      await b.goto(`/trucks?tab=all&q=${encodeURIComponent(unit)}`);
      await expect(b.getByText(`Search: ${unit}`)).toBeVisible();
      await expect(b.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.platform.name} · ${room}`);
      await expect(rows(b)).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("accounting (view on loads and customers) sees Customers without editing, and no Trucks", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "accounting");
  await expect(page).toHaveURL(HOMES.accounting);
  await page.goto("/customers");
  await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
  await expect(rows(page).filter({ hasText: "TQL" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "New customer", includeHidden: true })).toHaveCount(0);
  await page.goto("/customers?new=1");
  await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
  await expect(rows(page).filter({ hasText: "TQL" })).toHaveCount(1);
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Customers" })).toBeVisible();
  await expect(nav.locator('a[href^="/trucks"]')).toHaveCount(0);
  expect(await sidebarGroups(page)).not.toContain("Fleet");
  // A record panel opens read-only.
  await openPanel(page, rows(page).filter({ hasText: "TQL" }), "TQL");
  const panel = page.getByRole("complementary", { name: "TQL" });
  await expect(panel).toContainText("Net 30");
  await expect(panel.getByRole("link", { name: "Edit", includeHidden: true })).toHaveCount(0);
  health.expectClean();
});

test("the other room's owner sees their own truck 1041 and nothing of Demo Carrier's trucks, drivers or places", async ({ page }) => {
  await signIn(page, "otherOwner");
  const own = OTHER_ROOM_MASTER_DATA.trucks.find((t) => t.unit_number === "1041")!;
  const row = await rowOf(page, "/trucks", "1041");
  await expect(row).toContainText(own.make!);
  await page.goto("/trucks?tab=all");
  const units = await firstCells(page);
  for (const u of SEEDED_TRUCKS.filter((u) => !OTHER_ROOM_MASTER_DATA.trucks.some((t) => t.unit_number === u))) expect(units).not.toContain(u);
  // The same number in two rooms: only this room's truck, with this room's VIN.
  await openPanel(page, rows(page).filter({ hasText: "1041" }), "Truck 1041");
  await expect(page.getByRole("complementary", { name: "Truck 1041" })).toContainText(own.vin!);

  // Their own driver and places first (the page is the real list, not an error shell), then none of Demo Carrier's.
  await page.goto("/drivers?tab=all");
  const ownDriver = OTHER_ROOM_MASTER_DATA.drivers[0].fields;
  await expect(rows(page).filter({ hasText: `${ownDriver.first_name} ${ownDriver.last_name}` })).toHaveCount(1);
  expect(await gridTotal(page)).toBe(OTHER_ROOM_MASTER_DATA.drivers.length);
  const body = page.locator("main");
  for (const d of DEMO_MASTER_DATA.drivers) await expect(body).not.toContainText(`${d.fields.first_name} ${d.fields.last_name}`);
  await page.goto("/places?tab=all");
  for (const p of OTHER_ROOM_MASTER_DATA.places) await expect(rows(page).filter({ hasText: p.name })).toHaveCount(1);
  for (const p of DEMO_MASTER_DATA.places) await expect(rows(page).filter({ hasText: p.name })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Demo Carrier");
});
