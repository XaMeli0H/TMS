// Home on a phone (colleague point 13; the "phone" project, iPhone 15 Pro):
// the owner lands on it after sign-in, the groups stack in one column inside
// the screen, and every row is a touch target of at least 44 px. Reads only.
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers";

test("phone: Home is the first page, fits the screen, and its rows are tall enough to tap", async ({ page }) => {
  await signIn(page, "owner");
  await expect(page).toHaveURL("/home");
  await expect(page.getByRole("heading", { level: 2, name: "What needs attention today" })).toBeVisible();

  const vw = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);

  const groups = page.locator("main section[data-attention]");
  expect(await groups.count()).toBeGreaterThan(0);
  // One column: every group starts at the same left edge.
  const lefts = await groups.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);

  const rows = groups.first().getByRole("listitem").getByRole("link");
  for (const box of await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);

  // The Menu screen carries Home for the phone (the tab bar keeps its four destinations).
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Menu" }).click();
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Home", exact: true })).toBeVisible();
});
