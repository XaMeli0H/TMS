// Zones end to end (feedback item 3): a place can be a Yard, Shop or Restricted
// zone; a trailer has a home yard, shown in the trailers list and on the Fleet
// trailers tab; the Live "All trucks" list says when a truck is inside a zone.
//
// Everything a test creates is archived in afterAll, so a 5000 m yard never
// lingers around a live truck for other specs. Map tiles are refused (the
// schematic map shows), and, like live.spec.ts, the seed and one telematics
// sweep run first so the trucks have positions.
import { spawnSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { signIn, syncTelematics, unique } from "./helpers";

const TILES = "https://tiles.openfreemap.org/**";
const rows = (page: Page) => page.locator("tr[data-row]");

const madePlaces: string[] = [];
const madeTrailers: string[] = [];

function refreshLiveLoads(): void {
  const r = spawnSync("npm", ["run", "--silent", "seed"], { encoding: "utf8", env: process.env, timeout: 240_000 });
  if (r.status === 0) return;
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-3).join(" / ");
  throw new Error(`The live loads could not be brought up to date: npm run seed failed (${r.error?.message ?? said}). Run npm run seed against the local stack, then run the checks again.`);
}

/** Creates a place through the dialog and returns its name. Coordinates and radius are optional. */
async function createZone(page: Page, kind: "Yard" | "Restricted", at?: { lat: string; lng: string; radius?: string }): Promise<string> {
  const name = unique("zone-yard");
  madePlaces.push(name);
  await page.goto("/places?new=1");
  const dialog = page.getByRole("dialog", { name: "New place" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Address").fill("100 Test Yard Rd");
  await dialog.getByLabel("City").fill("Joliet");
  await dialog.getByLabel("State").selectOption({ label: "IL · Illinois" });
  await dialog.getByLabel("Zone", { exact: true }).selectOption({ label: kind });
  if (at) {
    await dialog.getByLabel("Latitude").fill(at.lat);
    await dialog.getByLabel("Longitude").fill(at.lng);
    if (at.radius) await dialog.getByLabel("Geofence radius").fill(at.radius);
  }
  await dialog.getByRole("button", { name: "Save" }).click();
  if (at) await expect(dialog).toHaveCount(0);
  return name;
}

/** Opens the record's panel from its list and archives it through the confirmation. */
async function archiveFromList(page: Page, path: string, query: string, panelName: string, title: string): Promise<void> {
  await page.goto(`${path}?tab=all&q=${encodeURIComponent(query)}`);
  const row = rows(page).filter({ hasText: query });
  if ((await row.count()) === 0) return; // never created, or already archived
  await row.first().getByRole("link").first().click();
  const panel = page.getByRole("complementary", { name: panelName });
  await panel.getByRole("link", { name: "Archive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  refreshLiveLoads();
  await syncTelematics();
});

test.beforeEach(async ({ page }) => {
  await page.route(TILES, (r) => r.abort());
});

test.afterAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, "owner");
  const failures: string[] = [];
  for (const name of [...madePlaces].reverse()) {
    try {
      await archiveFromList(page, "/places", name, name, `Archive place ${name}`);
    } catch (e) {
      failures.push(`place ${name}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  for (const unit of [...madeTrailers].reverse()) {
    try {
      await archiveFromList(page, "/trailers", unit, `Trailer ${unit}`, `Archive trailer ${unit}`);
    } catch (e) {
      failures.push(`trailer ${unit}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  await context.close();
  if (failures.length > 0) throw new Error(`Cleanup failed, archive these by hand: ${failures.join(" | ")}`);
});

test.describe("zones", () => {
  test("a yard needs coordinates and then shows in the Zones tab", async ({ page }) => {
    await signIn(page, "owner");
    const name = await createZone(page, "Yard");
    const dialog = page.getByRole("dialog", { name: "New place" });
    await expect(dialog).toContainText("A zone needs coordinates.");

    await dialog.getByLabel("Latitude").fill("41.52");
    await dialog.getByLabel("Longitude").fill("-88.08");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const panel = page.getByRole("complementary", { name });
    await expect(panel.getByRole("heading", { level: 2 }).getByText("Yard", { exact: true })).toBeVisible();

    await page.goto(`/places?tab=zones&q=${encodeURIComponent(name)}`);
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  });

  test("a trailer's home yard shows in the list and on the Fleet trailers tab", async ({ page }) => {
    await signIn(page, "owner");
    const yard = await createZone(page, "Yard", { lat: "41.52", lng: "-88.08" });

    const unit = unique("zt").toUpperCase().slice(0, 20);
    madeTrailers.push(unit);
    await page.goto("/trailers?new=1");
    const form = page.getByRole("dialog", { name: "New trailer" });
    await form.getByLabel("Unit number").fill(unit);
    await form.getByLabel("Home yard").selectOption({ label: yard });
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);

    await page.goto(`/trailers?tab=all&q=${encodeURIComponent(unit)}`);
    await expect(rows(page).filter({ hasText: unit })).toContainText(yard);

    // The yard-grouped block under the board is retired (Fleet layout, 2026-12-07): the trailers tab
    // lists the loose trailers with their Yard column. The tab has no search; the seed leaves few loose trailers.
    await page.goto("/fleet?tab=trailers");
    await expect(rows(page).filter({ hasText: unit })).toContainText(yard);
  });

  test("a truck inside a zone says so in the All trucks list", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/live?layer=all");
    const trucks = page.locator("a[data-free-truck]").filter({ hasNotText: /No position yet|In restricted zone|In \S/ });
    await expect(trucks.first(), "a truck with a position that is in no zone yet").toBeVisible();
    const href = await trucks.first().getAttribute("href");
    expect(href, "the truck's own link").toBeTruthy();
    const row = page.locator(`a[data-free-truck][href="${href}"]`);
    await row.click();
    const maps = page.locator("li", { has: row }).getByRole("link", { name: "Open in Google Maps" });
    await expect(maps).toBeVisible();
    const query = new URL((await maps.getAttribute("href"))!).searchParams.get("query")!;
    const [lat, lng] = query.split(",");

    const name = await createZone(page, "Yard", { lat, lng, radius: "5000" });

    await page.goto("/live?layer=all");
    await expect(row).toContainText(`In ${name}`);
  });
});
