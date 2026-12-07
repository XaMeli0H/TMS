// The live map and Settings → Telematics end to end (Phase 3, Task 9), for
// people with different rights, against the production build and the seeded
// local stack: the Demo Carrier room's simulator connection and its three live
// loads (scripts/seed-data/live.ts): LIVE-LATE, LIVE-RISK and LIVE-ONTIME, one
// in each risk group while their simulated trucks drive.
//
// Nothing leaves the machine. Map tiles are refused in the browser by every
// test (tiles.openfreemap.org), so the map shows its schematic fallback; the
// app server runs with a preload that refuses every outbound fetch and counts
// the refusals (e2e/support/block-external.mjs). The settings check that saves
// a fake Samsara token asserts both: the token is in no page, and the app's
// attempt to list Samsara's vehicles was refused and counted.
//
// Reruns, and any order of the spec files:
// - `beforeAll` first runs the seed (`npm run seed`: the stack check, then
//   the seed's own steps, local only), whose telematics step re-creates the
//   three live loads when they are older than two hours, then the cron sweep
//   once; so the groups asserted below were made fresh for this run whatever
//   the age of the last seed (LIVE-RISK leaves At risk about 6 h 15 min after
//   it), and positions and drivers' hours are fresh;
// - only simulator rooms are ever enabled when a sweep runs: the Samsara
//   connection is saved switched off, and the seed's simulator connection is
//   put back in a `finally`, before any other test can sweep;
// - the checks read the live loads by their drivers (D-113–D-115), whom no
//   other spec touches, and assert patterns, never minutes or miles;
// - the unit card checks use the seed's trucks whose story no other spec
//   changes: 1045 (LIVE-LATE's truck, no trailer of its own: the simulator
//   hooks the free trailer 27730 to it), 1035 (on its load with its trailer,
//   and its camera still) and 1038 (between loads, its trailer standing at the
//   demo yard), with the simulator's trailers from the beforeAll sync; never
//   1039, whose driver D-109 other specs give loads.
import { spawnSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { LIVE_LOADS, liveDriverName } from "../scripts/seed-data/live";
import { formatDayTime } from "../src/lib/format/datetime";
import { expectRefused, HOMES, PROFILE, signIn, syncTelematics, watchPage } from "./helpers";
import { blockedHosts } from "./support/blocked";

const ROOM_TZ = "America/Chicago";
const TILES = "https://tiles.openfreemap.org/**";
const FAKE_TOKEN = "samsara-e2e-DO-NOT-RENDER-7f3a";
const SCHEMATIC = "Map tiles are unavailable. Positions are drawn schematically.";

const live = (ref: string) => LIVE_LOADS.find((l) => l.ref === ref)!;
const GROUP_LABEL = { late: "Late", at_risk: "At risk", on_time: "On time" } as const;

/** A risk group of the list: its section, named by its heading ("Late · 2"). */
const group = (page: Page, label: string) => page.getByRole("region", { name: new RegExp(`^${label} · \\d+$`) });
/** The list item of a live load, found by its driver (the item's sub line names him). */
const itemOf = (page: Page, ref: string) => page.locator("a[data-live-item]").filter({ hasText: liveDriverName(live(ref).driver) });

/**
 * Brings the live loads up to date through the seed itself (`npm run seed`:
 * scripts/check-stack.ts refuses anything but this checkout's local stack,
 * then every idempotent step; the telematics step refreshes live loads older
 * than two hours). Fails first, with what to do, when it cannot run.
 */
function refreshLiveLoads(): void {
  const r = spawnSync("npm", ["run", "--silent", "seed"], { encoding: "utf8", env: process.env, timeout: 240_000 });
  if (r.status === 0) return;
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-3).join(" / ");
  throw new Error(`The live loads could not be brought up to date: npm run seed failed (${r.error?.message ?? said}). Run npm run seed against the local stack, then run the checks again.`);
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  refreshLiveLoads();
  await syncTelematics();
});

test.beforeEach(async ({ page }) => {
  await page.route(TILES, (r) => r.abort());
});

test.describe("the dispatcher (dispatch and loads, an ordinary employee)", () => {
  test("sees Live map; the list holds the three groups with the live loads in theirs; the schematic map draws the trucks", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "dispatch");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Live map" })).toBeVisible();
    await nav.getByRole("link", { name: "Live map" }).click();
    await expect(page).toHaveURL(/\/live$/);
    await expect(page.getByRole("heading", { level: 1, name: "Live map" })).toBeVisible();
    for (const k of ["Active", "Late", "At risk", "Free trucks today", "Linehaul this week"]) await expect(page.getByText(k, { exact: true }).first()).toBeVisible();

    for (const label of ["Late", "At risk", "On time"]) {
      await expect(group(page, label)).toBeVisible();
      await expect(group(page, label).locator("a[data-live-item]").first()).toBeVisible();
    }
    for (const l of LIVE_LOADS) await expect(group(page, GROUP_LABEL[l.group]).locator("a[data-live-item]").filter({ hasText: liveDriverName(l.driver) }), l.ref).toHaveCount(1);
    // Each live item shows its buffer and miles left (patterns: the numbers move with the clock).
    await expect(itemOf(page, "LIVE-RISK")).toContainText(/\+\dh \d\dm/);
    await expect(itemOf(page, "LIVE-RISK")).toContainText(/\d mi$/);
    await expect(itemOf(page, "LIVE-LATE")).toContainText(/−\d+h \d\dm/);

    // Tiles are refused: the schematic, with a marker for every active load that has a position (the three live trucks at least).
    await expect(page.getByTestId("map-fallback")).toContainText(SCHEMATIC);
    expect(await page.getByTestId("truck-marker").count()).toBeGreaterThanOrEqual(3);
    for (const unit of LIVE_LOADS.map((l) => l.truck)) await expect(page.locator(`[data-testid="truck-marker"][data-unit="${unit}"]`)).toHaveCount(1);
    // A truck is named by its plate (the seed's fictional P<unit>TM), the unit number after it.
    for (const unit of LIVE_LOADS.map((l) => l.truck)) {
      await expect(page.locator(`[data-testid="truck-marker"][data-unit="${unit}"]`)).toHaveAttribute("aria-label", new RegExp(`^Truck P${unit}TM · unit ${unit}( · |$)`));
    }
    await expect(page.getByText(/^Positions as of /)).toBeVisible();
    // Refused tiles are the test's own doing (the tile host, and Chromium's echo of a failed load); nothing else may fail.
    expect(health.problems.filter((p) => !p.includes("tiles.openfreemap.org") && !/Failed to load resource: net::ERR_FAILED/.test(p))).toEqual([]);
  });

  test("choosing the at-risk load opens its card with the trip strip, the route and the driver's hours", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/live");
    await itemOf(page, "LIVE-RISK").click();
    await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
    await expect(itemOf(page, "LIVE-RISK")).toHaveAttribute("aria-current", "true");

    const trip = page.getByRole("region", { name: "Trip" });
    await expect(trip).toBeVisible();
    // The miles cell names its stop ("To Memphis, TN"), fix wave 1115 item 1.
    await expect(trip.getByText(/^To [^,]+, [A-Z]{2}( \(next stop\))?$/)).toBeVisible();
    for (const label of ["Driving time", "Rest required"]) await expect(trip.getByText(label, { exact: true })).toBeVisible();
    await expect(trip.getByText(/^ETA · appointment closes /)).toBeVisible();
    await expect(trip).toContainText(/\d mi/);
    await expect(trip).toContainText("None"); // one driving day: no 10-hour break on the way
    await expect(page.getByTestId("route-travelled")).toHaveCount(1);
    await expect(page.getByTestId("route-remaining")).toHaveCount(1);

    const card = page.getByRole("complementary");
    await expect(card).toContainText("ref LIVE-RISK");
    await expect(card).toContainText(/At risk · \+\d+h \d\dm/); // the list's form (fix wave C-3)
    await expect(card).toContainText(/ETA .*\d{1,2}:\d\d [AP]M \(estimate\)/);
    for (const tile of ["Drive", "Shift", "Cycle"]) await expect(card.getByRole("term").filter({ hasText: new RegExp(`^${tile}$`) })).toBeVisible();
    // The beforeAll sync made the hours fresh: the driver is driving, as of this hour.
    await expect(card).toContainText(/Driving · as of /);
  });

  test("the minute refresh keeps the selection and the list's scroll; offline shows the pill and the schematic, never an error page", async ({ page, context }) => {
    await signIn(page, "dispatch");
    await page.clock.install();
    await page.goto("/live");
    await itemOf(page, "LIVE-ONTIME").click();
    await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
    const url = page.url();
    await expect(itemOf(page, "LIVE-ONTIME")).toHaveAttribute("aria-current", "true");

    // The list's scroll box (the item's nearest scrollable ancestor): scrolled as far as it goes, up to 40 px, then compared after the refresh.
    const scrollBox = (scrollTo: number | null) =>
      itemOf(page, "LIVE-ONTIME").evaluate((a, to) => {
        let el: HTMLElement | null = a.parentElement;
        while (el && !["auto", "scroll"].includes(getComputedStyle(el).overflowY)) el = el.parentElement;
        if (!el) throw new Error("the list has no scroll box");
        if (to !== null) el.scrollTo(0, to);
        return el.scrollTop;
      }, scrollTo);
    const scrolled = await scrollBox(40);
    // It really scrolled: an unchanged 0 after the refresh would prove nothing.
    expect(scrolled).toBeGreaterThan(0);
    await page.evaluate(() => {
      (window as unknown as { refreshes: number }).refreshes = 0;
      window.addEventListener("tms:live-refresh", () => ((window as unknown as { refreshes: number }).refreshes += 1));
    });
    const refetched = page.waitForRequest((r) => new URL(r.url()).pathname === "/live" && r.method() === "GET" && r.headers()["rsc"] === "1");
    await page.clock.fastForward(61_000);
    await expect.poll(() => page.evaluate(() => (window as unknown as { refreshes: number }).refreshes)).toBeGreaterThanOrEqual(1);
    await refetched;
    await expect(page).toHaveURL(url);
    await expect(itemOf(page, "LIVE-ONTIME")).toHaveAttribute("aria-current", "true");
    expect(await scrollBox(null)).toBe(scrolled);

    await context.setOffline(true);
    try {
      await expect(page.getByText("Offline", { exact: true })).toBeVisible();
      await expect(page.getByTestId("map-fallback")).toContainText("You are offline. Positions are drawn schematically.");
      await expect(page.getByRole("heading", { level: 1, name: "Live map" })).toBeVisible();
      await expect(itemOf(page, "LIVE-ONTIME")).toHaveAttribute("aria-current", "true");
    } finally {
      await context.setOffline(false);
    }
    await expect(page.getByText("Offline", { exact: true })).toHaveCount(0);
  });

  test("the Free trucks layer shows only free trucks", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/live");
    await page.getByRole("navigation", { name: "Map layers" }).getByRole("link", { name: "Free trucks" }).click();
    await expect(page).toHaveURL(/[?&]layer=free/);
    // Fix wave C-4: the side panel lists the free trucks.
    await expect(page.getByRole("heading", { level: 2, name: /^Free trucks \(\d+\)$/ })).toBeVisible();
    const markers = page.getByTestId("truck-marker");
    await expect(markers.first()).toBeVisible();
    expect(await markers.evaluateAll((els) => els.map((e) => e.getAttribute("data-layer")))).toEqual(expect.arrayContaining(["free"]));
    expect(new Set(await markers.evaluateAll((els) => els.map((e) => e.getAttribute("data-layer"))))).toEqual(new Set(["free"]));
    // The live trucks are on loads: not on this layer.
    for (const unit of LIVE_LOADS.map((l) => l.truck)) await expect(page.locator(`[data-testid="truck-marker"][data-unit="${unit}"]`)).toHaveCount(0);
  });

  test("a simulated truck's unit card shows its fuel level from the sync", async ({ page }) => {
    // The beforeAll sync wrote the simulator's vitals (fuel and engine) on every truck with a position, the live trucks among them.
    const plate = `P${live("LIVE-RISK").truck}TM`;
    await signIn(page, "dispatch");
    await page.goto("/live?layer=all");
    const href = await page.locator("a[data-free-truck]").filter({ hasText: plate }).getAttribute("href");
    expect(href).toMatch(/^\/live\?(.*&)?truck=[0-9a-f-]{36}(&|$)/);
    expect(href).toContain("layer=all");
    await page.goto(href!);
    const card = page.getByRole("complementary");
    await expect(card.getByRole("heading", { level: 2 })).toContainText(plate);
    const where = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Where" }) });
    await expect(where.locator("[data-unit-vitals]")).toContainText(/(Low fuel|Fuel) \d{1,3}%/);
  });

  test("a unit card's Trailer section says whether the trailer is with the truck", async ({ page }) => {
    // The simulator's trailers (seed sync): 1031-1037 hold their trailers on a load, 1038 is parked between loads, 1045 has none and shows another one moving with it.
    await signIn(page, "dispatch");
    const trailerSection = async (unit: string) => {
      await page.goto("/live?layer=all");
      const href = await page.locator("a[data-free-truck]").filter({ hasText: `P${unit}TM` }).getAttribute("href");
      expect(href).toMatch(/^\/live\?(.*&)?truck=[0-9a-f-]{36}(&|$)/);
      await page.goto(href!);
      const card = page.getByRole("complementary");
      await expect(card.getByRole("heading", { level: 2 })).toContainText(`P${unit}TM`);
      return card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Trailer" }) });
    };

    const free = await trailerSection(live("LIVE-LATE").truck);
    const moving = free.locator('[data-trailer-state="moving_with"]');
    await expect(moving).toHaveText("Samsara sees 27730 moving with the truck");
    await expect(moving.getByRole("link", { name: "27730" })).toHaveAttribute("href", /^\/trailers\?id=[0-9a-f-]{36}$/);
    await expect(free.locator("[data-trailer-state]")).toHaveCount(1);

    const loaded = await trailerSection("1035");
    await expect(loaded.locator('[data-trailer-state="with_truck"]')).toHaveText("With the truck");

    const parked = await trailerSection("1038");
    const away = parked.locator('[data-trailer-state="away"]');
    await expect(away).toHaveText(/^Not with the truck · /);
    await expect(away).toContainText("Joliet, IL");
  });

  test("a unit card shows the truck's road camera still, served by the app", async ({ page }) => {
    // The simulator gives every truck with a position a still with the demo picture behind the route: a trip start
    // while it moves, a trip end while it stands (1035 stands at Memphis on its load). It sits in the card's last
    // section, Camera.
    await signIn(page, "dispatch");
    await page.goto("/live?layer=all");
    const href = await page.locator("a[data-free-truck]").filter({ hasText: "P1035TM" }).first().getAttribute("href");
    expect(href).toMatch(/^\/live\?(.*&)?truck=[0-9a-f-]{36}(&|$)/);
    await page.goto(href!);
    const card = page.getByRole("complementary");
    await expect(card.getByRole("heading", { level: 2 })).toContainText("P1035TM");
    const camera = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Camera" }) });
    await expect(camera.getByText(/^Road camera · trip (start|end) · /)).toBeVisible();
    const img = camera.getByRole("img", { name: "Road camera still" });
    await expect(img).toBeVisible();
    // next/image may make the address absolute once the page is live (it re-sets src to catch an early error).
    const src = new URL((await img.getAttribute("src"))!, page.url());
    expect(src.origin).toBe(new URL(page.url()).origin);
    expect(src.pathname).toMatch(/^\/live\/still\/[0-9a-f-]{36}$/);
    expect(src.searchParams.get("t")).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
    // The simulator's marker: the route answers with a redirect to the demo picture, which is served as a PNG.
    const redirect = await page.request.get(src.href, { maxRedirects: 0 });
    expect(redirect.status()).toBe(302);
    const location = redirect.headers()["location"];
    expect(location.endsWith("/demo/camera-still.png")).toBe(true);
    const picture = await page.request.get(location);
    expect(picture.status()).toBe(200);
    expect(picture.headers()["content-type"]).toContain("image/png");
  });

  test("the road camera still opens full size; Request new photo asks the simulator, and the card picks the photo up (point 16)", async ({ page }) => {
    // 1036 is on no other camera check. The simulator answers a request on the card's next check (every 20 s):
    // the request is closed then, so a rerun asks again.
    test.setTimeout(90_000);
    await signIn(page, "dispatch");
    await page.goto("/live?layer=all");
    const href = await page.locator("a[data-free-truck]").filter({ hasText: "P1036TM" }).first().getAttribute("href");
    await page.goto(href!);
    const card = page.getByRole("complementary");
    const camera = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Camera" }) });

    // The thumbnail opens the picture over the card; Escape closes it. No Samsara links on the simulator.
    await camera.getByRole("button", { name: "Show the road camera still full size" }).click();
    const dialog = page.getByRole("dialog", { name: "Road camera" });
    await expect(dialog.getByRole("img", { name: "Road camera still, full size" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Open in a new tab" })).toHaveAttribute("target", "_blank");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(camera.getByRole("link", { name: "Open Samsara" })).toHaveCount(0);
    await expect(camera.getByRole("link", { name: "Request video" })).toHaveCount(0);

    const ask = camera.getByRole("button", { name: "Request new photo" });
    await expect(ask).toBeEnabled();
    await ask.click();
    await expect(camera.getByText(/^Photo requested · \d+ min$/)).toBeVisible();
    await expect(ask).toBeDisabled();
    // The card's check fulfils it: the new still is the requested one, and the button is back.
    await expect(camera.getByText(/^Road camera · on request · /)).toBeVisible({ timeout: 60_000 });
    await expect(camera.getByText(/^Photo requested/)).toHaveCount(0);
    await expect(ask).toBeEnabled();
  });

  test("the loads list's Active tab carries the ETA buffer with the miles left", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto(`/loads?tab=active&q=${encodeURIComponent("LIVE-RISK")}`);
    await expect(page.getByRole("columnheader", { name: "ETA buffer" })).toBeVisible();
    const row = page.locator("tr[data-row]").filter({ hasText: liveDriverName(live("LIVE-RISK").driver) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/\+\dh \d\dm/);
    await expect(row).toContainText(/\d mi left/);
  });

  test("is refused Settings → Telematics (room admins only), never with a server error", async ({ page }) => {
    await signIn(page, "dispatch");
    await expectRefused(page, "/settings/telematics", { redirectTo: HOMES.dispatch });
  });
});

test("accounting (loads view, no dispatch) has no Live map and is sent home from /live", async ({ page }) => {
  await signIn(page, "accounting");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Loads", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Live map", includeHidden: true })).toHaveCount(0);
  await expectRefused(page, "/live", { redirectTo: HOMES.accounting });
  await expectRefused(page, "/live?layer=free", { redirectTo: HOMES.accounting });
});

test("a member without modules has no Live map and is sent to the profile from /live", async ({ page }) => {
  await signIn(page, "nomodules");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Live map", includeHidden: true })).toHaveCount(0);
  expect(HOMES.nomodules).toBe(PROFILE);
  await expectRefused(page, "/live", { redirectTo: PROFILE });
});

// ── The owner: Settings → Telematics ────────────────────────────────────────

/** Opens the settings page and returns its connection form. */
async function openSettings(page: Page) {
  await page.goto("/settings/telematics");
  const form = page.getByRole("form", { name: "Connection" });
  await expect(form).toBeVisible();
  return form;
}

/** Puts the seed's connection back: the simulator, enabled. */
async function restoreSimulator(page: Page): Promise<void> {
  const form = await openSettings(page);
  if ((await form.getByLabel("Provider").inputValue()) === "simulator" && (await form.getByRole("checkbox", { name: "Enabled" }).isChecked())) return;
  await form.getByLabel("Provider").selectOption("simulator");
  await form.getByRole("checkbox", { name: "Enabled" }).check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("status")).toHaveText("Saved");
  const again = await openSettings(page);
  await expect(again.getByLabel("Provider")).toHaveValue("simulator");
  await expect(again.getByRole("checkbox", { name: "Enabled" })).toBeChecked();
}

test("the owner tests and syncs the simulator, sees the trucks matched; a pasted Samsara token is never shown and Samsara is never reached", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, "owner");
  try {
    await restoreSimulator(page);
    const form = await openSettings(page);
    await expect(form.getByLabel("Provider")).toHaveValue("simulator");
    await expect(form.getByRole("checkbox", { name: "Enabled" })).toBeChecked();
    await expect(form.getByRole("button", { name: "Save" })).toBeVisible();
    await expect(form).toContainText("It needs no token and calls no outside service.");

    // Test connection (it rests 15 seconds per room: a press inside the rest is told so and tried again).
    await expect(async () => {
      await page.getByRole("button", { name: "Test connection" }).click();
      const lines = page.getByRole("status").filter({ hasText: "vehicles found" });
      await expect(lines).toBeVisible({ timeout: 5_000 });
      await expect(lines).toContainText("Truck locations: available");
      await expect(lines).toContainText("Driver hours: available");
    }).toPass({ timeout: 45_000, intervals: [2_000] });

    // Sync now (a 20-second cooldown after any run: a press inside it says "Synced a moment ago" and is tried again).
    await expect(async () => {
      await page.reload();
      await page.getByRole("button", { name: "Sync now" }).click();
      await expect(page.getByRole("status").filter({ hasText: /^Synced: \d+ truck positions?, \d+ driver clocks?\.$/ })).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000, intervals: [3_000] });
    // The status line shows this minute (or the one before, when the minute turned meanwhile).
    const minutes = [Date.now(), Date.now() - 60_000].map((t) => formatDayTime(new Date(t).toISOString(), ROOM_TZ).slice(-5));
    await page.reload();
    await expect(page.getByText(/^Last sync /)).toContainText(new RegExp(`(${minutes.join("|")})$`));

    // The simulator matches every truck of the room by its own vehicle (the screen says "Simulator", not a match rule).
    await expect(page.getByRole("row", { name: /^1041 Simulator 1041 / })).toBeVisible();
    for (const unit of LIVE_LOADS.map((l) => l.truck)) await expect(page.getByRole("row", { name: new RegExp(`^${unit} Simulator ${unit} `) })).toBeVisible();

    // Samsara with a fake token, saved switched OFF: no sweep may ever pick this room while it is on Samsara.
    const refusedBefore = blockedHosts().length;
    const samsara = await openSettings(page);
    await samsara.getByLabel("Provider").selectOption("samsara");
    await samsara.getByLabel("Region").selectOption("us");
    await samsara.getByLabel("API token").fill(FAKE_TOKEN);
    await samsara.getByRole("checkbox", { name: "Enabled" }).uncheck();
    await samsara.getByRole("button", { name: "Save" }).click();
    await expect(samsara.getByRole("status")).toHaveText("Saved");
    await expect(samsara.getByLabel("API token")).toHaveValue("");
    await page.reload();
    await expect(page.getByText(/^A token is saved\./)).toBeVisible();
    await expect(page.getByLabel("API token")).toHaveValue("");
    // The trucks section asked Samsara for its vehicles while the page rendered: refused here, and, this connection being off,
    // the section asks to turn it on to load the list (fix wave C-5: no sync sentence; stream P, P-3: no reload either).
    // The Trailers section asked for Samsara's trailers the same way and says so of its own list.
    const settingsBlock = (name: string) => page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
    await expect(settingsBlock("Trucks").getByText("Turn the connection on to load the vehicle list.")).toBeVisible();
    await expect(settingsBlock("Trailers").getByText("Turn the connection on to load the trailer list.")).toBeVisible();
    const refused = blockedHosts().slice(refusedBefore);
    expect(refused.length, "the app tried Samsara and the block refused it").toBeGreaterThanOrEqual(1);
    expect(new Set(refused)).toEqual(new Set(["api.samsara.com"]));

    // The token is in no page: the settings, the live map, the loads list, the team page with the audit.
    for (const path of ["/settings/telematics", "/live", "/loads", "/settings/team"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.content(), path).not.toContain(FAKE_TOKEN);
    }
  } finally {
    // The seed's connection again, whatever happened above.
    await restoreSimulator(page);
  }
});
