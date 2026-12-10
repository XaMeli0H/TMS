// The loads screens end to end (Phase 2, Task 8): the list with its tabs,
// totals and export; the create dialog; the card's next step, status dialog
// with an entered time, step back and cancel; two pages on one load; the
// edit of a load on the road; and what people with other rights see. Against
// the production build and the seeded local stack (scripts/seed-data/loads.ts);
// `npm run e2e` resets and seeds first.
//
// Reruns, and any order of the spec files:
// - loads a test creates carry a reference of this run (unique());
// - the tab counts and footer totals are always exact. The seeded loads are
//   DEMO_LOADS, the twelve weeks of history (scripts/seed-data/history.ts),
//   the Planner's six (scripts/seed-data/planner.ts) and the live
//   demo's three (scripts/seed-data/live.ts); whether
//   the database is fresh is decided apart from the numbers under test: no
//   load with the e2e reference prefix (E2E-, from unique()) exists. Fresh:
//   every tab's count and footer equal the seeded loads'. Used: every tab
//   equals its seeded loads plus the E2E- loads the same tab finds; a
//   difference fails and says to reset (npm run e2e) when an earlier run
//   left a seeded load moved;
// - tests that change SEEDED loads (the five-stop load's next step and its last
//   window, a Needs billing load's billing) put back the SEED's values (status,
//   the planned 12:00 window, the planned billing) in a `finally`, and bring
//   the load to them first; each run adds history lines to those loads but
//   leaves their status, billing and windows as the seed made them. Cancelling
//   cannot be undone, so the cancel test cancels a load it creates.
// - nothing here depends on D-101 or D-102 (the master-data checks move D-101's
//   truck and terminate D-102 for a while); the new load uses D-109.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { HISTORY_LOADS } from "../scripts/seed-data/history";
import { LIVE_FLEET, LIVE_LOADS } from "../scripts/seed-data/live";
import { DEMO_LOADS, OTHER_ROOM_LOADS } from "../scripts/seed-data/loads";
import { addDays, DEMO_MASTER_DATA } from "../scripts/seed-data/master-data";
import { plannerLoads } from "../scripts/seed-data/planner";
import { formatDayTime, todayIn, utcToZonedLocal, zonedTimeToUtc } from "../src/lib/format/datetime";
import { formatMiles } from "../src/lib/format/distance";
import { formatCents } from "../src/lib/format/money";
import { BILLING_TRANSITIONS, billingNoteRequired } from "../src/lib/loads/billing";
import { zoneLabel } from "../src/lib/loads/card";
import { estimateLoadedMiles } from "../src/lib/loads/miles";
import { ACTIVE_STATUSES, BILLING_STATUSES } from "../src/lib/loads/model";
import { timezoneForState } from "../src/lib/places/timezone";
import type { BillingStatus, LoadStatus } from "../src/types/database";
import { alertWith, dateTimeValue, expectAccessibleBasics, fillDateTime, expectRefused, HOMES, parseCsv, pressStep, signIn, unique, watchPage } from "./helpers";

const ROOM_TZ = "America/Chicago";
const EASTERN = "America/New_York";
const STALE = "Someone else changed this record. Reload it and try again.";
const STEP_LABELS = ["Mark assigned", "Start trip", "Arrived at shipper", "Loaded", "Departed shipper", "Arrived at receiver", "Departed receiver", "Mark delivered"];
const STEP_BUTTON = new RegExp(`^(${STEP_LABELS.join("|")})$`);
const RESTORE_NOTE = "Put back by the end-to-end check.";
const FIVE_STOP = DEMO_LOADS.find((l) => l.stops.length === 5)!;
const STATUS_ORDER = ["Booked", "Assigned", "En route to shipper", "At shipper", "Loaded", "En route to receiver", "At receiver", "Delivered"];
/** The five-stop load's status as the seed leaves it ("En route to receiver"). */
const FIVE_STOP_STATUS = STATUS_ORDER[["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered"].indexOf(FIVE_STOP.target)];

// ── Page helpers ────────────────────────────────────────────────────────────

const rows = (page: Page) => page.locator("tr[data-row]");
/** The grid's footer total ("1–14 of 14"). */
async function gridTotal(page: Page): Promise<number> {
  // An empty list shows no range at all (B5); the Pages links are always there once the footer is.
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible();
  const range = page.getByText(/^\d+–\d+ of \d+$/);
  if ((await range.count()) === 0) return 0;
  const text = await range.first().innerText();
  return Number(/of (\d+)/.exec(text)![1]);
}
/** The number on a tab of the "Views" strip ("Needs billing8" → 8). */
async function tabCount(page: Page, label: string): Promise<number> {
  const text = await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: new RegExp(`^${label}\\d+$`) }).innerText();
  return Number(text.replace(/\D/g, ""));
}
/** The totals line of the footer ("7 loads · $12,350 linehaul · …"). */
const footer = (page: Page) => page.getByText(/^\d[\d,]* loads? · /);

/** The open load card (the list's detail panel). */
const card = (page: Page) => page.getByRole("complementary");
/** The card's heading: the load number, then its status (and billing once delivered). */
const cardHeading = (page: Page) => card(page).getByRole("heading", { level: 2 });
/** The card's "Status history" lines. */
const historyItems = (page: Page) => card(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Status history" }) }).getByRole("listitem");
/** A stop row of the card, by its place name. */
const stopRow = (page: Page, placeName: string) => card(page).locator("li[data-stop]").filter({ hasText: placeName });

/** The rows a search for `ref` finds in `tab` (search covers the customer reference, a hidden column). */
async function searchRef(page: Page, ref: string, tab = "all"): Promise<Locator> {
  await page.goto(`/loads?tab=${tab}&q=${encodeURIComponent(ref)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  await expect(page.getByText(`Search: ${ref}`)).toBeVisible();
  return rows(page);
}

/** Opens the card of the load with customer reference `ref` from the All tab (or `tab`); returns its URL. */
async function openLoad(page: Page, ref: string, tab = "all"): Promise<string> {
  const row = await searchRef(page, ref, tab);
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  await expect(cardHeading(page)).toBeVisible();
  return page.url();
}

/** The status label the card shows. */
async function cardStatus(page: Page): Promise<string> {
  const text = await cardHeading(page).innerText();
  const statuses = ["Booked", "Assigned", "En route to shipper", "At shipper", "Loaded", "En route to receiver", "At receiver", "Delivered", "Cancelled"];
  return statuses.filter((s) => text.includes(s)).sort((a, b) => b.length - a.length)[0];
}

/** The billing label the card shows (delivered loads). */
async function cardBilling(page: Page): Promise<BillingStatus> {
  const text = await cardHeading(page).innerText();
  const b = BILLING_STATUSES.find((x) => text.includes(x.label));
  expect(b, `billing in "${text}"`).toBeDefined();
  return b!.value;
}

/** Picks an option of an async picker by typing, ArrowDown and Enter. */
async function pick(scope: Locator, label: string, typed: string, option: string | RegExp): Promise<void> {
  const box = scope.getByRole("combobox", { name: label, exact: true });
  await box.fill(typed);
  await expect(scope.page().getByRole("option", { name: option }).first()).toBeVisible();
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue(typeof option === "string" ? option : /.+/);
}

/** "YYYY-MM-DDTHH:mm" of an instant in `tz`. */
const local = (ms: number, tz: string) => utcToZonedLocal(new Date(ms).toISOString(), tz);

/**
 * Creates a load through the New load dialog: TQL, the Groveport place two
 * days ahead 07:00–14:00, the Portland place four days ahead, linehaul
 * $6,500, and the driver when given. Returns the new card's load number.
 */
async function createLoad(
  page: Page,
  ref: string,
  opts: { driver?: { search: string; name: string }; customer?: { search: string; name: string; warnings: string[] } } = {},
): Promise<string> {
  await page.goto("/loads");
  await page.getByRole("link", { name: "New load" }).click();
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  await pick(dialog, "Customer", opts.customer?.search ?? "tq", opts.customer?.name ?? "TQL");
  // 0049: a risky customer's lines show under the field; they warn and never block.
  const warnings = dialog.getByRole("note", { name: "Customer warnings" }).getByRole("listitem");
  if (opts.customer) await expect(warnings).toHaveText(opts.customer.warnings);
  else await expect(warnings).toHaveCount(0);
  // The load's own Reference comes first; each stop has one too.
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).first().fill(ref);

  const pickup = dialog.getByRole("group", { name: /^Stop 1 of 2/ });
  await pick(pickup, "Place", "grove", "Buckeye Home Goods");
  const eastToday = todayIn(EASTERN);
  await fillDateTime(pickup.getByLabel("Window start (Eastern time)"), `${addDays(eastToday, 2)}T07:00`);
  await fillDateTime(pickup.getByLabel("Window end (Eastern time)"), `${addDays(eastToday, 2)}T14:00`);
  const delivery = dialog.getByRole("group", { name: /^Stop 2 of 2/ });
  await pick(delivery, "Place", "portland", "Columbia River Lumber");
  await fillDateTime(delivery.getByLabel("Window start (Pacific time)"), `${addDays(todayIn("America/Los_Angeles"), 4)}T08:00`);

  // Loaded miles: the server's route estimate (without Apple keys locally, the straight-line leg).
  await expect(dialog.getByLabel("Loaded miles")).toHaveValue("2443.6");
  await expect(dialog.getByText("Estimate from the route").first()).toBeVisible();

  if (opts.driver) {
    await pick(dialog, "Driver", opts.driver.search, opts.driver.name);
    await expect(dialog.getByRole("combobox", { name: "Truck" })).toHaveValue("1039");
    await expect(dialog.getByRole("combobox", { name: "Trailer" })).toHaveValue("27729");
  }
  await dialog.getByLabel("Amount ($)").first().fill("6,500");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  await expect(cardHeading(page)).toBeVisible();
  return cardNumber(page);
}

/** The load number at the head of the open card ("2611-00028"). */
async function cardNumber(page: Page): Promise<string> {
  const text = await cardHeading(page).innerText();
  const n = /^\s*(\d{4}-\d{5})\b/.exec(text)?.[1];
  expect(n, `a load number at the head of "${text}"`).toBeDefined();
  return n!;
}

/** The value of the card's "Total" charge line. */
const cardTotal = (page: Page) =>
  card(page)
    .locator("div")
    .filter({ has: page.getByRole("term").filter({ hasText: /^Total$/ }) })
    .last()
    .getByRole("definition");

/** Opens "Update status" on the open card and returns the dialog. */
async function openStatusDialog(page: Page): Promise<Locator> {
  await card(page).getByRole("link", { name: "Update status" }).click();
  const dialog = page.getByRole("dialog", { name: "Update status" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Steps the open card back once, with a note. */
async function stepBack(page: Page, note: string): Promise<void> {
  const dialog = await openStatusDialog(page);
  await dialog.getByLabel("Note", { exact: true }).fill(note);
  await dialog.getByRole("button", { name: /^Step back to / }).click();
  await expect(dialog).toHaveCount(0);
}

/** Presses the card's quick next-step button `label` and waits until the card has moved on. */
async function quickStep(page: Page, label: string): Promise<boolean> {
  // A step too fast for its leg asks to confirm the time first (decision 12): pressStep confirms now.
  return pressStep(page, card(page).getByRole("button", { name: label, exact: true }), historyItems(page));
}

/**
 * Sets the open card's billing status through the dialog, one allowed move at a time (with a note
 * where one is needed, and the POD override where Ready to bill has no accepted POD). Billed and
 * paid are not moves (Phase 5): only the invoice reaches them.
 */
async function moveBilling(page: Page, target: BillingStatus): Promise<void> {
  for (let guard = 0; guard < 5; guard++) {
    const now = await cardBilling(page);
    if (now === target) return;
    // The shortest way along BILLING_TRANSITIONS.
    const prev = new Map<BillingStatus, BillingStatus>();
    const queue: BillingStatus[] = [now];
    while (queue.length) {
      const b = queue.shift()!;
      for (const n of BILLING_TRANSITIONS[b]) {
        if (prev.has(n) || n === now) continue;
        prev.set(n, b);
        queue.push(n);
      }
    }
    let next = target;
    while (prev.get(next) !== now) next = prev.get(next)!;
    const dialog = await openStatusDialog(page);
    const label = BILLING_STATUSES.find((b) => b.value === next)!.label;
    await dialog.getByLabel("Billing").selectOption({ label: billingNoteRequired(now, next) ? `Back to ${label}` : label });
    // Phase 5: Ready to bill without an accepted POD goes through only with the override and its note.
    const override = next === "ready_to_bill" && (await dialog.getByText("This load has no accepted POD.").isVisible());
    if (override) await dialog.getByLabel("Bill without an accepted POD").check();
    if (billingNoteRequired(now, next) || override) await dialog.getByLabel("Note (required)").fill(RESTORE_NOTE);
    await dialog.getByRole("button", { name: "Change billing" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText(label);
  }
  throw new Error(`billing did not reach ${target}`);
}

// ── The seed's own numbers ──────────────────────────────────────────────────

const placeCoords = (name: string) => {
  const p = [...DEMO_MASTER_DATA.places, ...LIVE_FLEET.places].find((x) => x.name === name)!;
  return { lat: Number(p.lat), lng: Number(p.lng), timezone: p.timezone || timezoneForState(p.state)! };
};
const centsOf = (dollars: string) => Math.round(Number(dollars.replace(/,/g, "")) * 100);
/** A seeded load of the demo room as the list sees it: where it is and what its footer adds. */
type Seeded = { ref: string; status: LoadStatus; billing: BillingStatus; linehaulCents: number; totalCents: number; loadedTenths: number };
const tenthsOf = (places: string[]) => Math.round(estimateLoadedMiles(places.map(placeCoords)).miles! * 10);
/** Every load the seed leaves in the demo room: DEMO_LOADS, the history, the Planner's next week (Phase 9; its days do not change what the list counts) and the three live loads. */
const SEEDED: Seeded[] = [
  ...[...DEMO_LOADS, ...HISTORY_LOADS.demo, ...plannerLoads(todayIn(ROOM_TZ))].map((l) => ({
    ref: l.ref,
    status: l.target,
    billing: l.billing,
    linehaulCents: l.charges.filter((c) => c.kind === "linehaul").reduce((a, c) => a + centsOf(c.dollars), 0),
    totalCents: l.charges.reduce((a, c) => a + centsOf(c.dollars), 0),
    loadedTenths: tenthsOf(l.stops.map((s) => s.place)),
  })),
  ...LIVE_LOADS.map((l) => ({
    ref: l.ref,
    status: "en_route_to_receiver" as const,
    billing: "not_ready" as const,
    linehaulCents: centsOf(l.linehaul),
    totalCents: centsOf(l.linehaul) + centsOf(l.fuel),
    loadedTenths: tenthsOf([l.from, l.to]),
  })),
];
const TAB_RULES: Record<string, (l: Pick<Seeded, "status" | "billing">) => boolean> = {
  Active: (l) => ACTIVE_STATUSES.includes(l.status),
  Booked: (l) => l.status === "booked",
  Delivered: (l) => l.status === "delivered",
  "Needs billing": (l) => l.status === "delivered" && ["not_ready", "missing_paperwork", "ready_to_bill"].includes(l.billing),
  All: () => true,
  Cancelled: (l) => l.status === "cancelled",
};
const TAB_KEYS: Record<string, string> = { Active: "active", Booked: "booked", Delivered: "delivered", "Needs billing": "needs_billing", All: "all", Cancelled: "cancelled" };

/** A footer line's numbers: count, whole dollars of linehaul and total, loaded miles. */
type Footer = { count: number; linehaul: number; total: number; miles: number };
function parseFooter(text: string): Footer {
  const m = /^([\d,]+) loads? · \$([\d,]+) linehaul · \$([\d,]+) total · ([\d,.]+) loaded mi$/.exec(text.trim());
  expect(m, `a footer line: "${text}"`).not.toBeNull();
  const n = (x: string) => Number(x.replace(/,/g, ""));
  return { count: n(m![1]), linehaul: n(m![2]), total: n(m![3]), miles: n(m![4]) };
}

/** The footer line the seeded loads of a tab give, as the list formats it. */
function seededFooter(loads: Seeded[]): string {
  const sum = (f: (l: Seeded) => number) => loads.reduce((a, l) => a + f(l), 0);
  return `${loads.length} ${loads.length === 1 ? "load" : "loads"} · ${formatCents(sum((l) => l.linehaulCents), { cents: "if_any" })} linehaul · ${formatCents(sum((l) => l.totalCents), { cents: "if_any" })} total · ${formatMiles(sum((l) => l.loadedTenths) / 10)} loaded mi`;
}

/** The prefix of every reference a test of this suite gives a load it creates (unique("e2e-…").toUpperCase()). */
const E2E_REF = "E2E-";
const RESET_HINT = "an earlier run left a seeded load moved or a load behind; reset the database (npm run e2e resets and seeds) and run again";

// ── The dispatcher ──────────────────────────────────────────────────────────

test.describe("the dispatcher (edit on loads)", () => {
  test("sees Loads; the tabs and footer totals are the seed's", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    await expect(page).toHaveURL(HOMES.dispatch);
    // People land on Home since colleague point 13; Loads is one click away in the menu.
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Loads", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Loads", exact: true })).toBeVisible();
    await expect(rows(page).first()).toBeVisible();
    await expectAccessibleBasics(page);

    // Fresh or used, decided apart from the counts under test: does any load of an e2e run exist?
    const e2eTotal = async (tab: string) => {
      await page.goto(`/loads?tab=${TAB_KEYS[tab]}&q=${encodeURIComponent(E2E_REF)}`);
      await expect(page.getByText(`Search: ${E2E_REF}`)).toBeVisible();
      return gridTotal(page);
    };
    const fresh = (await e2eTotal("All")) === 0;
    test.info().annotations.push({ type: "database", description: fresh ? "fresh: no load of an earlier e2e run" : "used: counts are the seed's plus the E2E- loads of each tab" });
    await page.goto("/loads?tab=all");
    const counts = Object.fromEntries(await Promise.all(Object.keys(TAB_RULES).map(async (t) => [t, await tabCount(page, t)] as const)));
    // Every tab's count is the seed's (the history adds delivered loads; the Planner's six add four assigned and two booked).
    if (fresh) expect(counts).toEqual(Object.fromEntries(Object.keys(TAB_RULES).map((t) => [t, SEEDED.filter(TAB_RULES[t]).length])));
    for (const tab of Object.keys(TAB_RULES)) {
      const seeded = SEEDED.filter(TAB_RULES[tab]);
      if (fresh) {
        expect(counts[tab], `${tab}: the seeded loads`).toBe(seeded.length);
        await page.goto(`/loads?tab=${TAB_KEYS[tab]}`);
        expect(await gridTotal(page), `${tab}: the grid's total`).toBe(seeded.length);
        await expect(footer(page)).toHaveText(seededFooter(seeded));
        continue;
      }
      const extra = (await e2eTotal(tab)) === 0 ? null : parseFooter(await footer(page).innerText());
      const plus = extra ?? { count: 0, linehaul: 0, total: 0, miles: 0 };
      expect(counts[tab], `${tab}: ${seeded.length} seeded + ${plus.count} E2E- loads (if not: ${RESET_HINT})`).toBe(seeded.length + plus.count);
      await page.goto(`/loads?tab=${TAB_KEYS[tab]}`);
      expect(await gridTotal(page), `${tab}: the grid's total`).toBe(counts[tab]);
      const shown = parseFooter(await footer(page).innerText());
      const want = parseFooter(seededFooter(seeded));
      expect(shown.count, `${tab} footer count (if not: ${RESET_HINT})`).toBe(want.count + plus.count);
      // Whole dollars and miles are rounded per line: allow one unit per summed line.
      expect(Math.abs(shown.linehaul - want.linehaul - plus.linehaul), `${tab} footer linehaul`).toBeLessThanOrEqual(1);
      expect(Math.abs(shown.total - want.total - plus.total), `${tab} footer total`).toBeLessThanOrEqual(1);
      expect(Math.abs(shown.miles - want.miles - plus.miles), `${tab} footer miles`).toBeLessThanOrEqual(1);
    }
    health.expectClean();
  });

  test("creates a load and walks it to delivered: entered times, a refused future time, a step back with a note", async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, "dispatch");
    const ref = unique("e2e-walk").toUpperCase();
    const number = await createLoad(page, ref, { driver: { search: "Whitlock", name: "Andre Whitlock" } });
    expect(number).toMatch(/^\d{4}-\d{5}$/);
    expect(number.slice(0, 4)).toBe(todayIn(ROOM_TZ).slice(2, 4) + todayIn(ROOM_TZ).slice(5, 7));
    // Saved with a driver and a truck: assigned at once.
    await expect(cardHeading(page)).toContainText("Assigned");
    await expect(cardTotal(page)).toHaveText("$6,500.00");
    await expect(historyItems(page)).toHaveCount(1);

    // Closing a dialog leaves the card open, with a clean URL.
    await openStatusDialog(page);
    await page.getByRole("dialog", { name: "Update status" }).getByRole("link", { name: "Close", exact: true }).last().click();
    await expect(page.getByRole("dialog", { name: "Update status" })).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}$/);
    await expect(cardHeading(page)).toBeVisible();

    // Start trip entered 30 minutes back (the first stop's zone), so the arrival 20 minutes ago follows it:
    // a step's time is never before the previous step of the trip (exploratory fix wave, A1-1).
    let dialog = await openStatusDialog(page);
    const startAt = local(Date.now() - 30 * 60_000, EASTERN);
    await fillDateTime(dialog.getByLabel("Time (Eastern time)"), startAt);
    await dialog.getByRole("button", { name: "Start trip" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("En route to shipper");

    // Arrived at shipper, entered in the Groveport place's zone: before the start is refused naming the start,
    // with the entered time kept and the focus on the field; an hour ahead is refused; 20 minutes ago is taken.
    dialog = await openStatusDialog(page);
    const time = dialog.getByLabel("Time (Eastern time)");
    const beforeStart = local(Date.now() - 40 * 60_000, EASTERN);
    await fillDateTime(time, beforeStart);
    await dialog.getByRole("button", { name: "Arrived at shipper" }).click();
    await expect(dialog.getByText(`This time is earlier than the previous step (${formatDayTime(zonedTimeToUtc(startAt, EASTERN)!, EASTERN)}).`)).toBeVisible();
    expect(await dateTimeValue(time)).toBe(beforeStart);
    await expect(time).toBeFocused();
    const ahead = local(Date.now() + 60 * 60_000, EASTERN);
    await fillDateTime(time, ahead);
    await dialog.getByRole("button", { name: "Arrived at shipper" }).click();
    await expect(dialog.getByText("This time is in the future.")).toBeVisible();
    expect(await dateTimeValue(time)).toBe(ahead);
    await expect(cardHeading(page)).toContainText("En route to shipper");
    const entered = local(Date.now() - 20 * 60_000, EASTERN);
    await fillDateTime(time, entered);
    await dialog.getByRole("button", { name: "Arrived at shipper" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("At shipper");
    const at = zonedTimeToUtc(entered, EASTERN)!;
    await expect(stopRow(page, "Buckeye Home Goods")).toContainText(`Arrived ${formatDayTime(at, EASTERN)}`);
    // Entered 20 minutes after it happened: the history says when it was recorded.
    await expect(historyItems(page).filter({ hasText: /^At shipper/ })).toContainText(` · ${formatDayTime(at, EASTERN)}`);
    await expect(historyItems(page).filter({ hasText: /^At shipper/ })).toContainText("recorded");

    expect(await quickStep(page, "Loaded")).toBe(false);
    expect(await quickStep(page, "Departed shipper")).toBe(false);
    // Decision 12: Groveport, OH to Portland, OR seconds after the departure is too fast for the leg: asked, then saved as now.
    const receiver = card(page).getByRole("button", { name: "Arrived at receiver", exact: true });
    await receiver.click();
    const ask = page.getByRole("dialog", { name: "Confirm the time" });
    await expect(ask).toContainText(/This is \d+ min after the departure from Buckeye Home Goods for a [\d,]+-mile leg\. Use the real time\?/);
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("En route to receiver");
    expect(await quickStep(page, "Arrived at receiver")).toBe(true);
    await expect(cardHeading(page)).toContainText("At receiver");
    await expect(historyItems(page).filter({ hasText: /^At receiver/ })).toContainText("(time confirmed)");

    // Step back: a note is required.
    dialog = await openStatusDialog(page);
    await dialog.getByRole("button", { name: "Step back to En route to receiver" }).click();
    await expect(dialog.getByText("Add a note.")).toBeVisible();
    await dialog.getByLabel("Note", { exact: true }).fill("Wrong button");
    await dialog.getByRole("button", { name: "Step back to En route to receiver" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("En route to receiver");

    await quickStep(page, "Arrived at receiver");
    await quickStep(page, "Mark delivered");
    await expect(cardHeading(page)).toContainText("Delivered");
    // Assigned, en route, at shipper, loaded, en route, at receiver, back, at receiver, delivered.
    await expect(historyItems(page)).toHaveCount(9);
    await expect(historyItems(page).filter({ hasText: "Back to En route to receiver" })).toContainText("Wrong button");

    await expect(await searchRef(page, ref, "delivered")).toHaveCount(1);
  });

  test("route miles (spec 2026-12-01): the card shows the route and the miles; actual miles typed by hand", async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page, "dispatch");
    await createLoad(page, unique("e2e-miles").toUpperCase());
    await expect(card(page).getByText("Route", { exact: true })).toBeVisible();
    // The card shows whole miles (formatMiles): the route estimate 2,443.6 reads 2,444.
    await expect(card(page).getByText(/^Loaded 2,444 mi est\. · Empty .* · Total [\d,]+ mi$/)).toBeVisible();

    // Loaded typed with a comma; empty left blank: the all-mile RPM is still an estimate.
    await card(page).getByRole("link", { name: "Edit actual miles" }).click();
    let dialog = page.getByRole("dialog", { name: /^Actual miles of load / });
    await dialog.getByLabel("Loaded miles").fill("2,500");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card(page).getByText("Actual 2,500 + — = — mi")).toBeVisible();
    await expect(card(page).getByText(/^RPM .* \(est\.\)$/)).toBeVisible();

    // Both typed: actual.
    await card(page).getByRole("link", { name: "Edit actual miles" }).click();
    dialog = page.getByRole("dialog", { name: /^Actual miles of load / });
    await expect(dialog.getByLabel("Loaded miles")).toHaveValue("2500");
    await dialog.getByLabel("Empty miles").fill("40");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card(page).getByText("Actual 2,500 + 40 = 2,540 mi")).toBeVisible();
    await expect(card(page).getByText(/^RPM .* \(actual\)$/)).toBeVisible();
  });

  test("Duplicate opens the new-load form with the stops copied and their dates empty; the seeded FCFS stop shows FCFS on its card", async ({ page }) => {
    await signIn(page, "dispatch");
    // Seeded: the last stop of this booked load is first come, first served (scripts/seed-data/loads.ts).
    const seeded = DEMO_LOADS.find((l) => l.stops.some((s) => s.fcfs))!;
    const fcfsStop = seeded.stops.findIndex((s) => s.fcfs);
    expect(seeded.stops.filter((s) => s.fcfs)).toHaveLength(1);
    await openLoad(page, seeded.ref);
    await expect(stopRow(page, seeded.stops[fcfsStop].place)).toContainText("FCFS");
    await expect(stopRow(page, seeded.stops[fcfsStop].place)).not.toContainText("Appointment");
    const appointment = seeded.stops.findIndex((s) => !s.fcfs);
    await expect(stopRow(page, seeded.stops[appointment].place)).toContainText("Appointment");

    await card(page).getByRole("link", { name: "Duplicate", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New load" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/^Copy of \d{4}-\d{5}\./)).toBeVisible();
    for (const [i, s] of seeded.stops.entries()) {
      const group = dialog.getByRole("group", { name: new RegExp(`^Stop ${i + 1} of ${seeded.stops.length}`) });
      await expect(group.getByRole("combobox", { name: "Place", exact: true })).toHaveValue(s.place);
      // The timing is copied; the dates are not.
      await expect(group.getByRole("radio", { name: s.fcfs ? "FCFS" : "Appointment" })).toBeChecked();
      const [from, to] = s.fcfs ? [/^Opens/, /^Closes/] : [/^Window start/, /^Window end/];
      expect(await dateTimeValue(group.getByLabel(from))).toBe("");
      expect(await dateTimeValue(group.getByLabel(to))).toBe("");
    }
    // The reference does not repeat.
    await expect(dialog.getByRole("textbox", { name: "Reference", exact: true }).first()).toHaveValue("");
  });

  test("two pages on the five-stop load: the second press is refused as stale; after a reload it shows the first page's step once", async ({ page, browser }) => {
    await signIn(page, "dispatch");
    const url = await openLoad(page, FIVE_STOP.ref);
    /** Steps the card back (with a note) until it shows the seed's status again. */
    const backToSeed = async () => {
      await page.goto(url);
      for (let i = 0; i < 3 && STATUS_ORDER.indexOf(await cardStatus(page)) > STATUS_ORDER.indexOf(FIVE_STOP_STATUS); i++) await stepBack(page, RESTORE_NOTE);
      expect(await cardStatus(page), `the five-stop load at the seed's status (if not: ${RESET_HINT})`).toBe(FIVE_STOP_STATUS);
    };
    await backToSeed();
    const start = FIVE_STOP_STATUS;
    const ctxB = await browser.newContext();
    const b = await ctxB.newPage();
    try {
      await signIn(b, "owner");
      await b.goto(url);
      await expect(cardHeading(b)).toBeVisible();
      const historyBefore = await historyItems(b).count();
      // Whatever the next step is (the seed leaves it at "Arrived at receiver").
      const stepA = card(page).getByRole("button", { name: STEP_BUTTON });
      await expect(stepA).toHaveCount(1);
      const label = (await stepA.innerText()).trim();
      // A step too fast for its leg asks first (decision 12): confirmed as now.
      await pressStep(page, stepA, historyItems(page));
      const moved = await cardStatus(page);
      expect(moved).not.toBe(start);

      // Page B still shows the old version and presses its button.
      await card(b).getByRole("button", { name: label, exact: true }).click();
      await expect(alertWith(card(b), STALE)).toBeVisible();
      await b.reload();
      await expect(cardHeading(b)).toContainText(moved);
      await expect(historyItems(b)).toHaveCount(historyBefore + 1);
    } finally {
      await ctxB.close();
      // Back to the seed's status, whatever happened above.
      await backToSeed();
    }
  });

  test("editing the five-stop load: reached pickups are fixed; the last delivery's window moves and saves", async ({ page }) => {
    await signIn(page, "dispatch");
    const url = await openLoad(page, FIVE_STOP.ref);
    const last = FIVE_STOP.stops.at(-1)!;
    const lastZone = placeCoords(last.place).timezone;
    const lastName = `Window start (${zoneLabel(lastZone)})`;
    const openEdit = async () => {
      await page.goto(url);
      await card(page).getByRole("link", { name: "Edit", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /^Edit \d{4}-\d{5}/ });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    let dialog = await openEdit();
    for (const n of [1, 2]) {
      const stop = dialog.getByRole("group", { name: new RegExp(`^Stop ${n} of 5: Pickup`) });
      await expect(stop.getByText("Reached")).toBeVisible();
      await expect(stop.getByRole("button", { name: `Remove stop ${n}`, includeHidden: true })).toHaveCount(0);
      await expect(stop.getByRole("combobox", { name: "Place", includeHidden: true })).toHaveCount(0);
    }
    const fifth = dialog.getByRole("group", { name: /^Stop 5 of 5: Delivery/ });
    await expect(fifth.getByRole("button", { name: "Remove stop 5" })).toBeVisible();
    const shown = await dateTimeValue(fifth.getByLabel(lastName));
    expect(shown).toMatch(/T\d\d:\d\d$/);
    // The seed's window: its day as the card shows it (no test moves the day), the seed's planned time.
    const original = shown.slice(0, 11) + last.start;
    const moved = original.slice(0, 11) + "13:30";
    try {
      await fillDateTime(fifth.getByLabel(lastName), moved);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(stopRow(page, last.place)).toContainText(`Appointment ${formatDayTime(zonedTimeToUtc(moved, lastZone)!, lastZone)}`);
    } finally {
      // The seed's window again.
      dialog = await openEdit();
      const field = dialog.getByRole("group", { name: /^Stop 5 of 5: Delivery/ }).getByLabel(lastName);
      if ((await dateTimeValue(field)) !== original) {
        await fillDateTime(field, original);
        await dialog.getByRole("button", { name: "Save" }).click();
        await expect(dialog).toHaveCount(0);
      }
    }
    await page.goto(url);
    await expect(stopRow(page, last.place)).toContainText(`Appointment ${formatDayTime(zonedTimeToUtc(original, lastZone)!, lastZone)}`);
  });

  test("pending charges (0047): added, shown apart from the charges, approved into them, rejected", async ({ page }) => {
    await signIn(page, "dispatch");
    await createLoad(page, unique("e2e-pending").toUpperCase());
    const add = async (kind: string, amount: string) => {
      await card(page).getByRole("button", { name: "Add pending charge" }).click();
      const form = card(page).getByRole("form", { name: "Add pending charge" });
      await form.getByLabel("Kind").selectOption({ label: kind });
      await form.getByLabel("Amount ($)").fill(amount);
      await form.getByRole("button", { name: "Add", exact: true }).click();
      await expect(form).toHaveCount(0);
    };
    await add("Detention", "150");
    await add("Lumper", "50");
    const pending = card(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Pending charges" }) });
    await expect(pending).toContainText("$200.00");
    // The load's own total is untouched while they wait.
    await expect(card(page)).not.toContainText("$6,650.00");
    await pending.getByRole("button", { name: "Approve Detention $150.00" }).click();
    await expect(pending.getByRole("button", { name: "Approve Detention $150.00" })).toHaveCount(0);
    await expect(card(page)).toContainText("$6,650.00");
    await pending.getByRole("button", { name: "Reject Lumper $50.00" }).click();
    await expect(pending.getByRole("button", { name: "Reject Lumper $50.00" })).toHaveCount(0);
    await expect(card(page)).toContainText("$6,650.00");
    await expect(pending).not.toContainText("Pending total");
  });

  test("cancels a booked load with a reason; a delivered load offers no Cancel", async ({ page }) => {
    await signIn(page, "dispatch");
    // A booked load of this run (cancelling cannot be undone, so never a seeded one).
    const ref = unique("e2e-cancel").toUpperCase();
    const number = await createLoad(page, ref);
    await expect(cardHeading(page)).toContainText("Booked");
    await expect(card(page).getByRole("link", { name: "Assign crew" })).toBeVisible();
    await card(page).getByRole("link", { name: "Cancel load", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Cancel load ${number}` });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Reason").fill("Broker cancelled");
    await dialog.getByRole("button", { name: "Cancel load" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("Cancelled");
    await expect(historyItems(page).filter({ hasText: /^Cancelled/ })).toContainText("Broker cancelled");
    // Nothing left to do on it.
    await expect(card(page).getByRole("link", { name: /^(Edit|Cancel(?: load)?|Update status)$/, includeHidden: true })).toHaveCount(0);
    await expect(await searchRef(page, ref, "cancelled")).toHaveCount(1);

    // A delivered load (any seeded one): its card is there, without Cancel.
    const delivered = DEMO_LOADS.find((l) => l.target === "delivered" && l.billing === "paid")!;
    await openLoad(page, delivered.ref, "delivered");
    await expect(cardHeading(page)).toContainText("Delivered");
    await expect(card(page).getByRole("link", { name: /^Cancel(?: load)?$/, includeHidden: true })).toHaveCount(0);
  });

  test("filters by customer and exports exactly the rows the footer counts", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/loads?tab=all");
    await page.getByLabel("Customer filter", { exact: true }).first().click();
    await page.getByRole("link", { name: /^TQL\b.*not selected$/ }).click();
    await expect(page).toHaveURL(/f\.customer=/);
    await expect(page.getByText(/Customer:/)).toBeVisible();
    const total = await gridTotal(page);
    expect(total).toBeGreaterThanOrEqual(DEMO_LOADS.filter((l) => l.customer === "TQL").length);
    await expect(footer(page)).toContainText(`${total} ${total === 1 ? "load" : "loads"} · `);

    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export" }).click();
    const csv = parseCsv(readFileSync(await (await download).path(), "utf8"));
    expect(csv).toHaveLength(total + 1);
    const customer = csv[0].indexOf("Customer");
    expect(customer).toBeGreaterThanOrEqual(0);
    expect(csv.slice(1).every((r) => r[customer] === "TQL")).toBe(true);
    // The crew and the money in columns of their own (exploratory fix A2-4); exact dollars with cents.
    for (const h of ["Driver", "Truck", "Trailer", "Linehaul", "Total"]) expect(csv[0], h).toContain(h);
    expect(csv[0]).not.toContain("Driver · Truck");
    expect(csv[0]).not.toContain("Rate");
    const linehaul = csv[0].indexOf("Linehaul");
    expect(csv.slice(1).every((r) => /^-?\d+\.\d{2}$/.test(r[linehaul]))).toBe(true);
  });
});

// ── What the fix wave changed (final review C-I2, C-I4) ─────────────────────

/** A day and time as every screen shows one: "Tue 11/17 9:00 AM", with the year outside the current one ("Tue 11/17/25 9:00 AM"). */
const DAY_TIME = String.raw`(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}\/\d{1,2}(?:\/\d{2})? \d{1,2}:\d{2} [AP]M`;

test("point 9 (0049): picking a broker with declined credit and a rating of 1 warns on the new load, and the load still saves", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "dispatch");
  const ref = unique("e2e-risk").toUpperCase();
  const number = await createLoad(page, ref, { customer: { search: "redline", name: "Redline Freight Partners", warnings: ["Credit declined", "Rated 1 of 5"] } });
  expect(number).toMatch(/^\d{4}-\d{5}$/);
  // The warning never blocks: the saved card names the risky broker.
  await expect(card(page).getByText("Redline Freight Partners").first()).toBeVisible();
});

test("a time is never shown without its date: the list's pickups, a card's stops and its status history", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?tab=all");
  await expect(rows(page).first()).toBeVisible();
  const headers = (await page.locator("thead th").allInnerTexts()).map((t) => t.trim());
  const pickup = headers.findIndex((h) => h.startsWith("Pickup"));
  expect(pickup, `a Pickup column in ${JSON.stringify(headers)}`).toBeGreaterThanOrEqual(0);
  const n = await rows(page).count();
  expect(n).toBeGreaterThan(0);
  // Each cell ("Groveport, OH" then "Wed 11/18 7:00 AM–2:00 PM"): at least one day and time, and no time left over once
  // every day-and-time (with a same-day window's end, "–2:00 PM") is taken out: no time without its date.
  for (let i = 0; i < n; i++) {
    const text = (await rows(page).nth(i).locator("td").nth(pickup).innerText()).replace(/\s+/g, " ");
    expect(text, `row ${i + 1}'s pickup`).toMatch(new RegExp(DAY_TIME));
    expect(text.replace(new RegExp(`${DAY_TIME}(?:–\\d{1,2}:\\d{2} [AP]M)?`, "g"), ""), `row ${i + 1}'s pickup: "${text}"`).not.toMatch(/\d{1,2}:\d{2}/);
  }

  // The five-stop load: its first pickup was reached, its last delivery is ahead.
  await openLoad(page, FIVE_STOP.ref);
  await expect(stopRow(page, FIVE_STOP.stops[0].place)).toContainText(new RegExp(`Arrived ${DAY_TIME}`));
  await expect(stopRow(page, FIVE_STOP.stops.at(-1)!.place)).toContainText(new RegExp(`Appointment ${DAY_TIME}`));
  // A card that shows more than one zone names the zone after each time ("Wed 11/18 7:00 AM EST"; exploratory fix A2-1).
  await expect(historyItems(page).first()).toContainText(new RegExp(` · ${DAY_TIME}(?: [A-Z]{2,4})? · `));
});

test("the load form's driver picker marks a driver who is not active, lists him after the active ones, and does not let him be chosen", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?new=1");
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  // "D-11" finds the live drivers D-113–D-115 and D-116 (active), pre-hire D-110 and suspended D-111 (terminated D-112 is not offered).
  const box = dialog.getByRole("combobox", { name: "Driver", exact: true });
  await box.fill("D-11");
  // The picker's own list (the page's selects have options too).
  const options = page.locator(`[id="${await box.getAttribute("aria-controls")}"]`).getByRole("option");
  const active = DEMO_MASTER_DATA.drivers.concat(LIVE_FLEET.drivers).filter((d) => d.fields.driver_number.startsWith("D-11") && d.fields.status === "active");
  await expect(options).toHaveCount(active.length + 2);
  const texts = await options.allInnerTexts();
  const at = (text: string) => texts.findIndex((t) => t.includes(text));
  const suspended = at("Hector Salinas · suspended");
  const preHire = at("Brian Kowalski · pre-hire");
  expect(suspended, JSON.stringify(texts)).toBeGreaterThanOrEqual(active.length);
  expect(preHire, JSON.stringify(texts)).toBeGreaterThanOrEqual(active.length);
  for (const d of active) {
    const i = at(`${d.fields.first_name} ${d.fields.last_name}`);
    expect(i, `${d.fields.driver_number} among the first, unmarked`).toBeLessThan(active.length);
    expect(texts[i]).not.toMatch(/ · (suspended|pre-hire|inactive|terminated)/);
  }
  // Company rules (2026-11-16): a driver who is not active is listed with the reason and cannot be chosen,
  // neither by a click nor by the keyboard (the server refuses him too: driver_not_active).
  for (const i of [suspended, preHire]) {
    await expect(options.nth(i)).toHaveAttribute("aria-disabled", "true");
    await expect(options.nth(i)).toContainText("Can't assign: not active");
  }
  await expect(options.nth(suspended)).toContainText("Hector Salinas · suspended · CDL expired");
  await options.nth(suspended).click({ force: true });
  await expect(box).toHaveValue("D-11");
  await expect(options.nth(suspended)).toBeVisible();
  // Nothing saved: the dialog closes without a write.
  await page.goto("/loads");
  await expect(dialog).toHaveCount(0);
});

/** The option list of the picker `box` (the page's selects have options too). */
async function pickerOptions(page: Page, box: Locator): Promise<Locator> {
  return page.locator(`[id="${await box.getAttribute("aria-controls")}"]`).getByRole("option");
}

test("company rules: a driver whose CDL has expired is listed with the reason and cannot be chosen", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?new=1");
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  // D-116 Nolan Prewitt: active, CDL expired three days ago (seed cdl: -3).
  const box = dialog.getByRole("combobox", { name: "Driver", exact: true });
  await box.fill("Prewitt");
  const option = await pickerOptions(page, box);
  await expect(option).toHaveCount(1);
  // The reason is said once, under the name (not "Nolan Prewitt · CDL expired" over it too).
  await expect(option).toContainText("Nolan Prewitt");
  await expect(option).not.toContainText("Nolan Prewitt · CDL expired");
  await expect(option).toContainText("Can't assign: CDL expired");
  await expect(option).toHaveAttribute("aria-disabled", "true");
  // Enter on it chooses nothing; the list stays open on it.
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(option).toBeVisible();
  await expect(box).toHaveValue("Prewitt");
  await option.click({ force: true });
  await expect(box).toHaveValue("Prewitt");
  await page.goto("/loads");
  await expect(dialog).toHaveCount(0);
});

test("decision 11: a truck out of service or for sale and a trailer inactive or for sale cannot be chosen; a truck on hold warns", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?new=1");
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  // The seed's units (scripts/seed-data/master-data.ts): 1042 out of service, 1044 for sale, 1043 on hold; 27733 inactive, 27734 for sale.
  const truck = dialog.getByRole("combobox", { name: "Truck" });
  for (const [unit, reason] of [["1042", "out of service"], ["1044", "for sale"]]) {
    await truck.fill(unit);
    const option = (await pickerOptions(page, truck)).filter({ hasText: new RegExp(`^${unit}`) });
    await expect(option).toHaveCount(1);
    await expect(option).toContainText(`Can't assign: ${reason}`);
    await expect(option).toHaveAttribute("aria-disabled", "true");
  }
  await truck.fill("1043");
  const onHold = (await pickerOptions(page, truck)).filter({ hasText: /^1043/ });
  await expect(onHold).toContainText("On hold");
  await expect(onHold).not.toHaveAttribute("aria-disabled", "true");
  await onHold.click();
  await expect(dialog.getByText("Truck 1043: On hold")).toBeVisible();
  const trailer = dialog.getByRole("combobox", { name: "Trailer" });
  for (const [unit, reason] of [["27733", "inactive"], ["27734", "for sale"]]) {
    await trailer.fill(unit);
    const option = (await pickerOptions(page, trailer)).filter({ hasText: new RegExp(`^${unit}`) });
    await expect(option).toContainText(`Can't assign: ${reason}`);
    await expect(option).toHaveAttribute("aria-disabled", "true");
  }
  await page.goto("/loads");
  await expect(dialog).toHaveCount(0);
});

test("decision 13: the Dispatcher and Sales rep pickers list only members with the loads right", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?new=1");
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  for (const name of ["Dispatcher", "Sales rep"]) {
    const box = dialog.getByRole("combobox", { name });
    await box.fill("");
    await box.press("ArrowDown");
    const options = await pickerOptions(page, box);
    // Sam Brennan is an active member without Loads (seed: nomodules); Elena Marsh has loads view.
    await expect(options.filter({ hasText: "Elena Marsh" })).toHaveCount(1);
    await expect(options.filter({ hasText: "Sam Brennan" })).toHaveCount(0);
    await box.press("Escape");
  }
  await page.goto("/loads");
  await expect(dialog).toHaveCount(0);
});

test("company rules: a banned place is listed with the reason and cannot be chosen as a stop", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/loads?new=1");
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  const pickup = dialog.getByRole("group", { name: /^Stop 1 of 2/ });
  const box = pickup.getByRole("combobox", { name: "Place" });
  // The seed's banned place (Laredo, TX).
  await box.fill("Border Gateway");
  const option = await pickerOptions(page, box);
  await expect(option).toHaveCount(1);
  await expect(option).toContainText("Border Gateway Warehouse");
  // The reason is said once, under the place.
  await expect(option).toContainText("Laredo, TX 78045");
  await expect(option).not.toContainText("78045 · banned");
  await expect(option).toContainText("Can't use: banned");
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await option.click({ force: true });
  await expect(box).toHaveValue("Border Gateway");
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue("Border Gateway");
  await page.goto("/loads");
  await expect(dialog).toHaveCount(0);
});

// ── Other rights ────────────────────────────────────────────────────────────

test("accounting (loads view only) sees loads and cards but no New load, Edit, Update status, Cancel or next step", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "accounting");
  await expect(page).toHaveURL(HOMES.accounting);
  // People land on Home since colleague point 13; Loads is one click away in the menu.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Loads", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "New load", includeHidden: true })).toHaveCount(0);

  // An active load and a delivered one: the card is there, its controls are not.
  for (const [ref, tab] of [[DEMO_LOADS.find((l) => l.target === "at_receiver")!.ref, "active"], [DEMO_LOADS.find((l) => l.target === "delivered" && l.billing === "not_ready")!.ref, "needs_billing"]] as const) {
    const url = await openLoad(page, ref, tab);
    await expect(card(page).getByRole("heading", { level: 3, name: "Stops" })).toBeVisible();
    await expect(card(page).getByRole("link", { name: /^(Edit|Cancel(?: load)?|Update status|Assign crew|Assign|Change)$/, includeHidden: true })).toHaveCount(0);
    await expect(card(page).getByRole("button", { name: STEP_BUTTON, includeHidden: true })).toHaveCount(0);
    // Dialog URLs typed by hand render no dialog: the card stays, nothing opens.
    for (const param of ["status=1", "cancel=1", "assign=1"]) {
      await page.goto(`${url}&${param}`);
      await expect(cardHeading(page)).toBeVisible();
      await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
    }
  }
  await page.goto("/loads?new=1");
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
  health.expectClean();
});

test("billing (loads view, accounting edit): on a Needs billing load only Billing is offered, never Billed or Paid; Ready to bill leads to Create invoice", async ({ page }) => {
  await signIn(page, "billing");
  await expect(page).toHaveURL(HOMES.billing);
  // The first Needs billing load of the list, whatever earlier runs left (each run puts its load back).
  await page.goto("/loads?tab=needs_billing");
  await expect(rows(page).first()).toBeVisible();
  await rows(page).first().getByRole("link").first().click();
  await expect(cardHeading(page)).toBeVisible();
  const url = page.url();
  // Its customer reference, from the card's lane line ("TQL · ref 3146630 · …").
  const sub = await card(page).getByText(/ · ref [^ ·]+/).first().innerText();
  const loadRef = /ref ([^ ·]+)/.exec(sub)?.[1] ?? null;
  // Put back afterwards: the seed's billing for a seeded load, else (a load of an e2e run) what it had.
  const seededBilling = SEEDED.find((l) => l.ref === loadRef)?.billing;
  const start = seededBilling ?? (await cardBilling(page));
  try {
    // Only billing: no next step, no step back, no time.
    await expect(card(page).getByRole("link", { name: /^(Edit|Cancel(?: load)?)$/, includeHidden: true })).toHaveCount(0);
    const dialog = await openStatusDialog(page);
    await expect(dialog.getByLabel("Billing")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Change billing" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Step back to |^Mark |^Arrived |^Departed /, includeHidden: true })).toHaveCount(0);
    await expect(dialog.getByLabel(/^Time \(/)).toHaveCount(0);
    // Phase 5: Billed and Paid are never offered by hand; only the invoice sets them.
    const offered = await dialog.getByLabel("Billing").locator("option").allInnerTexts();
    expect(offered.filter((o) => /Billed|Paid/.test(o)), JSON.stringify(offered)).toEqual([]);
    // The footer's Close (the header has an icon link of the same name).
    await dialog.getByRole("link", { name: "Close", exact: true }).last().click();
    await expect(dialog).toHaveCount(0);

    await moveBilling(page, "ready_to_bill");
    await expect(cardHeading(page)).toContainText("Ready to bill");
    // The way on to Billed is the invoice: the card's Billing section offers Create invoice.
    await expect(card(page).getByRole("region", { name: "Billing" }).getByRole("button", { name: "Create invoice" })).toBeVisible();
    // Still in Needs billing until it is invoiced.
    expect(loadRef).not.toBeNull();
    await expect(await searchRef(page, loadRef!, "needs_billing")).toHaveCount(1);
  } finally {
    // Back to the billing status it had (corrections backwards carry a note).
    await page.goto(url);
    await moveBilling(page, start);
  }
});

test("a member without modules has no Loads and is sent home from /loads, never with a server error", async ({ page }) => {
  await signIn(page, "nomodules");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("link", { name: "Profile" }).or(nav.getByRole("link", { name: "Settings" })).first()).toBeVisible();
  await expect(nav.locator('a[href^="/loads"]')).toHaveCount(0);
  await expectRefused(page, "/loads", { redirectTo: HOMES.nomodules });
  await expectRefused(page, "/loads?new=1", { redirectTo: HOMES.nomodules });
});

test("the other room's owner sees exactly their own loads, numbered from the same first number as Demo Carrier", async ({ page, browser }) => {
  // Its three loads of this week and its little history (scripts/seed-data/history.ts).
  const otherLoads = [...OTHER_ROOM_LOADS, ...HISTORY_LOADS.other];
  await signIn(page, "otherOwner");
  for (const l of otherLoads) await expect(await searchRef(page, l.ref)).toHaveCount(1);
  for (const l of [...DEMO_LOADS.slice(0, 6), ...HISTORY_LOADS.demo.slice(0, 3)]) await expect(await searchRef(page, l.ref)).toHaveCount(0);
  await page.goto("/loads?tab=all&sort=load");
  await expect(rows(page)).toHaveCount(otherLoads.length);
  expect(await tabCount(page, "All")).toBe(otherLoads.length);
  // Dispatchers Task 6: an editor's list starts with the selection checkbox, so read the "Load" column.
  const firstLoad = async (p: Page) => {
    const headers = (await p.locator("thead th").allInnerTexts()).map((t) => t.trim());
    return (await rows(p).first().locator("td").nth(headers.indexOf("Load")).innerText()).trim();
  };
  const otherFirst = await firstLoad(page);

  const ctx = await browser.newContext();
  const demo = await ctx.newPage();
  try {
    await signIn(demo, "dispatch");
    await demo.goto("/loads?tab=all&sort=load");
    const demoFirst = await firstLoad(demo);
    expect(otherFirst).toMatch(/^\d{4}-\d{5}$/);
    expect(otherFirst).toBe(demoFirst);
    // The other room's load id typed into the demo room: no card of it.
    await openLoad(page, OTHER_ROOM_LOADS[0].ref);
    const otherId = new URL(page.url()).searchParams.get("id");
    await demo.goto(`/loads?id=${otherId}`);
    // Fix wave E-3: the load's own sentence, the same as for an id that names no load.
    await expect(card(demo).getByText("This load was not found. It may have been removed, or it belongs to another company.")).toBeVisible();
    // QA ops, OPS-8: ?edit= behaves like ?id=: the same sentence for another room's id and a malformed one.
    for (const edit of [otherId, "not-a-uuid"]) {
      await demo.goto(`/loads?edit=${edit}`);
      await expect(demo.getByRole("dialog", { name: "Load not found" })).toContainText("This load was not found. It may have been removed, or it belongs to another company.");
    }
    // Both new and edit: new wins and edit leaves the URL.
    await demo.goto(`/loads?new=1&edit=${otherId}`);
    await expect(demo).toHaveURL(/\/loads\?new=1$/);
    await expect(demo.getByRole("dialog", { name: "New load" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

// Dispatchers (2026-11-30): the seed's one team load (scripts/seed-data/history.ts, TEAM_LOAD):
// D-101 Marcus Delaney with D-120 Lena Ortiz in the co seat. Only reads.
test("the team load names both drivers in the list and has a bar in each driver's row on the Planner", async ({ page }) => {
  const team = HISTORY_LOADS.demo.find((l) => l.coDriver)!;
  await signIn(page, "dispatch");
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(team.ref)}`);
  const row = page.locator("tr[data-row]");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Marcus Delaney / Lena Ortiz");

  // The Planner's week (Monday to Sunday) of its pickup, every dispatcher's drivers.
  const pickup = addDays(todayIn(ROOM_TZ), team.stops[0].day);
  const monday = addDays(pickup, -((new Date(`${pickup}T12:00:00Z`).getUTCDay() + 6) % 7));
  await page.goto(`/planner?dispatcher=all&week=${monday}`);
  const from = DEMO_MASTER_DATA.places.find((p) => p.name === team.stops[0].place)!;
  const lane = new RegExp(`${from.city}, ${from.state} → `.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  for (const n of ["D-101", "D-120"]) await expect(page.locator(`li[data-planner-row="${n}"]`).getByRole("link", { name: lane }).first(), n).toBeVisible();
});
