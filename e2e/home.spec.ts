// Home end to end (colleague point 13, "What needs attention today"): after
// sign-in a person with a group on the screen lands on /home; every group
// shows its number and at most five rows; a row leads to the card or the
// filtered list it names; a person sees only the groups their modules give;
// a person with none has no Home at all. Against the production build and the
// seeded stack. Other specs change loads, invoices and repairs while this
// runs, so group numbers are read from the screen, never assumed from the seed.
import { expect, test, type Page } from "@playwright/test";
import { ATTENTION_KEYS, ATTENTION_ROW_LIMIT, type AttentionKey } from "../src/lib/home/attention";
import { expectRefused, HOMES, PROFILE, signIn, watchPage } from "./helpers";

const groups = (page: Page) => page.locator("main section[data-attention]");

/** The keys of the groups on the screen, in screen order. */
async function shownKeys(page: Page): Promise<AttentionKey[]> {
  await expect(page.getByRole("heading", { level: 2, name: "What needs attention today" })).toBeVisible();
  return (await groups(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-attention") ?? ""))) as AttentionKey[];
}

test("the owner lands on Home: groups in the decided order, each with its number, at most five rows and a link to the full list", async ({ page }) => {
  const watch = watchPage(page);
  await signIn(page, "owner");
  await expect(page).toHaveURL(HOMES.owner);
  expect(HOMES.owner).toBe("/home");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");

  const keys = await shownKeys(page);
  // The seed always leaves the owner something to look at (overdue invoices and expiring papers at least).
  expect(keys.length).toBeGreaterThan(0);
  expect(keys).toEqual(ATTENTION_KEYS.filter((k) => keys.includes(k)));

  for (const key of keys) {
    const group = page.locator(`section[data-attention="${key}"]`);
    const count = Number((await group.locator("[data-attention-count]").innerText()).replace(/,/g, ""));
    const rows = await group.getByRole("listitem").count();
    expect(count, `${key}: an empty group is not shown`).toBeGreaterThan(0);
    expect(rows, `${key}: rows`).toBe(Math.min(count, ATTENTION_ROW_LIMIT));
    const all = group.getByRole("link", { name: /^Open / });
    await expect(all).toHaveCount(1);
    if (count > ATTENTION_ROW_LIMIT) await expect(all).toHaveText(new RegExp(` · ${count - ATTENTION_ROW_LIMIT} more$`));
  }
  watch.expectClean();
});

test("a row on Home opens what it names: an overdue invoice is found in Billed, a load row opens the load's card", async ({ page }) => {
  const watch = watchPage(page);
  await signIn(page, "owner");
  const keys = await shownKeys(page);

  expect(keys, "the seed has invoices past due").toContain("invoices_overdue");
  const invoice = page.locator('section[data-attention="invoices_overdue"]').getByRole("listitem").first().getByRole("link");
  const number = /INV-\d{4}-\d{5}/.exec(await invoice.innerText())?.[0];
  expect(number).toBeTruthy();
  await invoice.click();
  await page.waitForURL((u) => u.pathname === "/accounting" && u.searchParams.get("tab") === "billed" && u.searchParams.get("q") === number);
  await expect(page.locator("tbody tr").filter({ hasText: number! })).toHaveCount(1);

  // Any group built from loads: its row opens that load's card on the loads list.
  await page.goto("/home");
  const loadRow = page.locator('main section[data-attention] a[href^="/loads?id="]').first();
  if ((await loadRow.count()) > 0) {
    const loadNumber = /\d{4}-\d{5}/.exec(await loadRow.innerText())?.[0];
    expect(loadNumber).toBeTruthy();
    await loadRow.click();
    await page.waitForURL((u) => u.pathname === "/loads" && u.searchParams.has("id"));
    await expect(page.getByRole("complementary").filter({ hasText: loadNumber! })).toBeVisible();
  }
  watch.expectClean();
});

test("billing (Loads and Accounting only) sees money and paper groups, never repairs or free drivers", async ({ page }) => {
  const watch = watchPage(page);
  await signIn(page, "billing");
  await expect(page).toHaveURL("/home");
  const keys = await shownKeys(page);
  expect(keys).toContain("invoices_overdue");
  for (const hidden of ["repairs_stuck", "drivers_free"] as const) expect(keys, hidden).not.toContain(hidden);
  // Nothing on her screen leads into a module she cannot open.
  const hrefs = await page.locator("main section[data-attention] a").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  for (const href of hrefs) expect(href).toMatch(/^\/(loads|accounting)(\?|$)/);
  watch.expectClean();
});

test("a person with no modules has no Home: no menu item, and /home sends them to the profile", async ({ page }) => {
  await signIn(page, "nomodules");
  await expect(page).toHaveURL(PROFILE);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true })).toHaveCount(0);
  await expectRefused(page, "/home", { redirectTo: PROFILE });
});
