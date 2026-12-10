// The phone shell (docs/mobile.md), on the "phone" project (iPhone 15 Pro, playwright.config.ts):
// sign in on a phone, the tab bar for three roles, the Menu screen, a load opened full screen and
// closed with Back, the New load sheet with its Save in reach, and no sideways scrolling on the
// main pages. Reads only; creates nothing.
import { expect, test, type Page } from "@playwright/test";
import { menuItemName, menuItemsFor, phoneTabsFor, signIn, standingOf, type Who } from "../helpers";

/** The tab bar: the <nav> named Main that is visible on a phone (the sidebar's is not displayed). */
const tabBar = (page: Page) => page.getByRole("navigation", { name: "Main" });

async function tabLabels(page: Page): Promise<string[]> {
  return (await tabBar(page).getByRole("link").allInnerTexts()).map((t) => t.trim());
}

/** Neither the page nor <main> scrolls sideways. */
async function expectNoSidewaysScroll(page: Page, path: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { doc: document.documentElement.scrollWidth, vw: window.innerWidth, main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null };
  });
  expect(m.doc, `${path}: the page is wider than the screen`).toBeLessThanOrEqual(m.vw);
  if (m.main) expect(m.main.scroll, `${path}: <main> scrolls sideways`).toBeLessThanOrEqual(m.main.client);
}

for (const who of ["owner", "dispatch", "accounting"] as const satisfies readonly Who[]) {
  test(`phone: the tab bar of ${who} holds the first four permitted destinations and Menu`, async ({ page }) => {
    await signIn(page, who);
    const expected = phoneTabsFor(standingOf(who));
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThanOrEqual(4);
    await expect(tabBar(page)).toBeVisible();
    expect(await tabLabels(page)).toEqual([...expected, "Menu"]);
    // The sidebar is not on a phone.
    await expect(page.getByRole("button", { name: /^(Collapse|Expand) menu$/ })).toBeHidden();

    // Menu holds every item of the sidebar, Sign out and the theme.
    await tabBar(page).getByRole("link", { name: "Menu" }).click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(tabBar(page).getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "page");
    const menu = page.getByRole("navigation", { name: "Menu" });
    for (const label of menuItemsFor(standingOf(who))) await expect(menu.getByRole("link", { name: menuItemName(label) })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Dark|Light) theme$/ })).toBeVisible();
  });
}

test("phone: a load opens full screen, Back returns to the list, New load is a sheet with Save in reach", async ({ page }) => {
  await signIn(page, "owner");
  await tabBar(page).getByRole("link", { name: "Loads" }).click();
  await expect(page).toHaveURL(/\/loads/);
  await expect(tabBar(page).getByRole("link", { name: "Loads" })).toHaveAttribute("aria-current", "page");
  const vp = page.viewportSize()!;

  // A card row: tap anywhere on it.
  const row = page.locator("tbody tr[data-row]").first();
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.width).toBeGreaterThan(vp.width - 2);
  await row.click({ position: { x: box!.width - 24, y: 12 } });
  await expect(page).toHaveURL(/[?&]id=/);
  const card = page.locator("aside[data-detail-view]");
  await expect(card).toBeVisible();
  const cardBox = await card.boundingBox();
  expect(cardBox!.x).toBeLessThanOrEqual(1);
  expect(cardBox!.width).toBeGreaterThan(vp.width - 2);
  await expect(page.locator("header[data-topbar]")).toBeHidden();
  await card.getByRole("link", { name: "Back" }).click();
  await expect(page).not.toHaveURL(/[?&]id=/);
  await expect(card).toHaveCount(0);
  await expect(page.locator("header[data-topbar]")).toBeVisible();

  // New load: a full-height sheet; Save sits inside the screen without scrolling.
  await page.getByRole("link", { name: "New load" }).click();
  const sheet = page.getByRole("dialog", { name: "New load" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute("data-sheet", "full");
  // Measured once the sheet's slide-in has settled.
  await expect.poll(async () => (await sheet.boundingBox())?.y).toBe(0);
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox!.height).toBeGreaterThan(vp.height - 2);
  const save = sheet.getByRole("button", { name: "Save" });
  await expect(save).toBeVisible();
  const saveBox = await save.boundingBox();
  expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(vp.height);
  expect(saveBox!.height).toBeGreaterThanOrEqual(44);
  await sheet.getByRole("link", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
});

test("phone: no main page scrolls sideways", async ({ page }) => {
  test.slow();
  await signIn(page, "owner");
  const routes = [
    "/home",
    "/loads",
    "/loads/documents",
    "/live",
    "/planner",
    "/drivers",
    "/trucks",
    "/trailers",
    "/customers",
    "/places",
    "/accounting",
    "/payroll",
    "/safety",
    "/maintenance",
    "/reports",
    "/settings/profile",
    "/settings/team",
    "/settings/company",
    "/import",
    "/menu",
  ];
  for (const path of routes) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await expectNoSidewaysScroll(page, path);
  }
});
