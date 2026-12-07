// Card sections, spec 2026-12-07: a person arranges the sections of the truck card (hide, move with the
// keyboard, collapse) and the arrangement is theirs after a reload. Against the seeded local stack.
//
// Reruns and neighbours. The layout and the collapsed sections are saved per user (user_table_prefs, key
// "card-truck"), and other specs open truck cards as the owner, one after another. So the test restores
// everything in a `finally`: Details is expanded again, the layout is reset, and the default state is
// asserted. It works on the seeded truck 1031 and changes nothing on the truck itself.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const UNIT = "1031";

const panelOf = (page: Page) => page.getByRole("complementary", { name: `Truck ${UNIT}` });

/** Opens the card of the seeded truck from its row and returns the card's address. */
async function openCard(page: Page): Promise<string> {
  await page.goto(`/trucks?tab=all&q=${UNIT}`);
  const row = page.locator("tr[data-row]").filter({ hasText: UNIT });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  await expect(panelOf(page)).toBeVisible();
  return page.url();
}

/** The titles of the card's sections in screen order (each section's own heading; a collapsed one has just that). */
async function titles(page: Page): Promise<string[]> {
  const panel = panelOf(page);
  const buttons = await panel.getByRole("button", { name: /^(Collapse|Expand) / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  return buttons.map((l) => l.replace(/^(Collapse|Expand) /, ""));
}

/** Reloads the card until `read` gives `expected` (the save is a server action followed by a refresh). */
async function expectAfterReload<T>(page: Page, read: () => Promise<T>, expected: T): Promise<void> {
  await expect.poll(async () => {
    await page.reload();
    await expect(panelOf(page).getByRole("button", { name: "Customize" })).toBeVisible();
    return read();
  }, { timeout: 30_000 }).toEqual(expected);
}

/** The layout rows' keys in the order the layout list shows them. */
async function layoutOrder(page: Page): Promise<string[]> {
  return panelOf(page).locator("[data-section-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-section-row") ?? ""));
}

/** Moves a section's row with the keyboard: focus the handle, Space, the arrow n times, Space. */
async function keyboardMove(page: Page, title: string, key: "ArrowDown" | "ArrowUp", times: number): Promise<void> {
  const handle = panelOf(page).getByRole("button", { name: `Drag ${title}`, exact: true });
  await handle.focus();
  await page.keyboard.press("Space");
  for (let i = 0; i < times; i++) {
    await page.waitForTimeout(150);
    await page.keyboard.press(key);
  }
  await page.waitForTimeout(150);
  await page.keyboard.press("Space");
}

test.describe("card sections: the truck card", () => {
  test("hide, move with the keyboard and collapse stay after a reload, and Reset brings the defaults back", async ({ page }) => {
    await signIn(page, "owner");
    const url = await openCard(page);
    const panel = panelOf(page);
    await expect(panel.getByRole("button", { name: "Customize" })).toBeVisible();

    const original = await titles(page);
    expect(original[0], "Details is first by default").toBe("Details");
    expect(original, "the default card has Maintenance and Drivers").toEqual(expect.arrayContaining(["Maintenance", "Drivers"]));
    await expect(panel.getByRole("button", { name: "Collapse Details" })).toHaveAttribute("aria-expanded", "true");

    try {
      // Customize: hide Maintenance, lift Drivers to the top with the keyboard, Done.
      await panel.getByRole("button", { name: "Customize" }).click();
      await expect(panel.getByRole("button", { name: "Drag Drivers", exact: true })).toBeVisible();
      await panel.getByRole("button", { name: "Hide Maintenance" }).click();
      await expect(panel.getByRole("button", { name: "Show Maintenance" })).toBeVisible();

      const rowsBefore = await layoutOrder(page);
      const at = rowsBefore.indexOf("drivers");
      expect(at, "Drivers is in the layout list").toBeGreaterThan(0);
      await keyboardMove(page, "Drivers", "ArrowUp", at);
      await expect.poll(() => layoutOrder(page).then((o) => o[0])).toBe("drivers");

      await panel.getByRole("button", { name: "Done" }).click();
      // Done saves and leaves layout mode: the normal card shows Customize again, Drivers first, no Maintenance.
      await expect(panel.getByRole("button", { name: "Customize" })).toBeVisible();
      await expect.poll(() => titles(page).then((t) => t[0])).toBe("Drivers");
      expect(await titles(page)).not.toContain("Maintenance");

      // Collapse Details: only its heading stays, and the button now says Expand.
      await panel.getByRole("button", { name: "Collapse Details" }).click();
      await expect(panel.getByRole("button", { name: "Expand Details" })).toHaveAttribute("aria-expanded", "false");

      // After a reload: Drivers first, Details collapsed, Maintenance absent.
      await expectAfterReload(page, async () => {
        const t = await titles(page);
        const details = await panel.getByRole("button", { name: "Expand Details" }).count();
        return { first: t[0], maintenance: t.includes("Maintenance"), detailsCollapsed: details === 1 };
      }, { first: "Drivers", maintenance: false, detailsCollapsed: true });

      // Customize and Reset: the default order and Maintenance come back (Reset leaves layout mode).
      await panel.getByRole("button", { name: "Customize" }).click();
      await panel.getByRole("button", { name: "Reset" }).click();
      await expect(panel.getByRole("button", { name: "Customize" })).toBeVisible();
      await expectAfterReload(page, async () => {
        const t = await titles(page);
        return { first: t[0], maintenance: t.includes("Maintenance") };
      }, { first: "Details", maintenance: true });
    } finally {
      // Leave the owner's truck card as the seed has it: Details expanded, default layout.
      await page.goto(url);
      await expect(panelOf(page).getByRole("button", { name: "Customize" })).toBeVisible();
      const expand = panelOf(page).getByRole("button", { name: "Expand Details" });
      if (await expand.count()) {
        await expand.click();
        await expect(panelOf(page).getByRole("button", { name: "Collapse Details" })).toBeVisible();
        // The collapse save is in the background: let it reach the server before the layout is saved.
        await expectAfterReload(page, () => panelOf(page).getByRole("button", { name: "Collapse Details" }).count(), 1);
      }
      await panelOf(page).getByRole("button", { name: "Customize" }).click();
      await panelOf(page).getByRole("button", { name: "Reset" }).click();
      await expect(panelOf(page).getByRole("button", { name: "Customize" })).toBeVisible();
      await expectAfterReload(page, async () => {
        const t = await titles(page);
        const collapsed = await panelOf(page).getByRole("button", { name: /^Expand / }).count();
        return { order: t, collapsed };
      }, { order: original, collapsed: 0 });
    }
  });
});
