// Fleet board, spec 2026-12-07: truck tags, keyboard drag of rows, column resize and
// the full-height grid. Against the seeded local stack.
//
// Reruns and neighbours. The tag test works on a truck it creates itself and archives
// the tag and the truck again at its end. The row test moves a row and moves it back.
// The column test resets the Fleet columns to the default at its end. One worker runs
// the specs in turn, so nothing here is seen by another spec.
import { expect, test, type Page } from "@playwright/test";
import { pressInDrag, signIn, unique } from "./helpers";

const rows = (page: Page) => page.locator("tr[data-row]");

/** Creates an active truck through the New truck form. */
async function createTruck(page: Page, unit: string): Promise<void> {
  await page.goto("/trucks?new=1");
  const form = page.getByRole("dialog", { name: "New truck" });
  await form.getByLabel("Unit number").fill(unit);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
}

/** Archives a truck of this run through its panel. */
async function archiveTruck(page: Page, unit: string): Promise<void> {
  await page.goto(`/trucks?tab=all&q=${encodeURIComponent(unit)}`);
  await rows(page).filter({ hasText: unit }).getByRole("link").first().click();
  const panel = page.getByRole("complementary", { name: `Truck ${unit}` });
  await panel.getByRole("link", { name: "Archive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Archive truck ${unit}` });
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
}

/** The units of the board's rows in screen order, read from the drag handles' names ("Drag 1031"). */
async function boardOrder(page: Page): Promise<string[]> {
  const labels = await rows(page).getByRole("button", { name: /^Drag / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  return labels.map((l) => l.replace(/^Drag /, ""));
}

/** Moves a row with the keyboard: focus the handle, Space, the arrow n times, Space. */
async function keyboardMove(page: Page, unit: string, key: "ArrowDown" | "ArrowUp", times: number): Promise<void> {
  const handle = page.getByRole("button", { name: `Drag ${unit}`, exact: true });
  await handle.focus();
  await pressInDrag(page, "Space");
  for (let i = 0; i < times; i++) await pressInDrag(page, key);
  await pressInDrag(page, "Space");
}

/** The width in px of a header's <col>, matched by the header's position (the colgroup may have a leading column). */
async function colWidth(page: Page, header: string): Promise<number> {
  return page.getByRole("columnheader", { name: header, exact: true }).evaluate((th) => {
    const table = th.closest("table")!;
    const cols = [...table.querySelectorAll("col")];
    const heads = [...(th.parentElement as HTMLTableRowElement).children];
    const col = cols[cols.length - heads.length + heads.indexOf(th)] as HTMLElement | undefined;
    return col?.style.width ? parseFloat(col.style.width) : th.getBoundingClientRect().width;
  });
}

test.describe("fleet board: tags, row order, columns, height", () => {
  test("a tag made in Edit board is a chip, filters the board and is gone once archived", async ({ page }) => {
    await signIn(page, "owner");
    const unit = unique("tg").toUpperCase().slice(0, 20);
    const tag = unique("qa").slice(0, 24);
    await createTruck(page, unit);
    try {
      await page.goto(`/fleet?edit=1&q=${encodeURIComponent(unit)}`);
      const row = rows(page).filter({ hasText: unit });
      await expect(row).toHaveCount(1);

      await row.getByRole("button", { name: `Edit tags of ${unit}` }).click();
      const picker = page.getByRole("dialog", { name: `Tags of ${unit}` });
      await picker.getByLabel("Tag name").fill(tag);
      await picker.getByRole("radio", { name: "Violet" }).check({ force: true });
      await picker.getByRole("button", { name: "Add tag" }).click();
      const box = picker.getByRole("checkbox", { name: tag });
      await expect(box).toBeVisible();
      const tagId = await box.getAttribute("value");
      expect(tagId, "the new tag's id").toBeTruthy();
      await box.check();
      await picker.getByRole("button", { name: "Save tags" }).click();
      await expect(picker).toHaveCount(0);
      await expect(row.getByText(tag, { exact: true })).toBeVisible();

      // The Tag filter by link shows only that truck.
      await page.goto(`/fleet?f.tag=${tagId}`);
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toContainText(unit);

      // Archived in Manage tags: no chip, and the old link is ignored, not an error.
      await page.goto(`/fleet?edit=1&q=${encodeURIComponent(unit)}`);
      await page.getByRole("button", { name: "Manage tags" }).click();
      const manage = page.getByRole("dialog", { name: "Manage tags" });
      const tagRow = manage.getByRole("group", { name: tag, exact: true });
      const question = tagRow.getByText(`Archive ${tag}? It comes off every truck and cannot be restored.`);
      // Escape on the question takes back only the question: the dialog and the tag stay.
      await tagRow.getByRole("button", { name: "Archive" }).click();
      await expect(question).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(question).toHaveCount(0);
      await expect(manage).toBeVisible();
      await expect(tagRow.getByRole("button", { name: "Archive" })).toBeFocused();
      await tagRow.getByRole("button", { name: "Archive" }).click();
      // Archiving asks first; the second Archive confirms.
      await tagRow.getByRole("button", { name: "Archive" }).click();
      await expect(manage.getByRole("group", { name: tag, exact: true })).toHaveCount(0);
      await manage.getByRole("button", { name: "Close" }).click();
      await expect(rows(page).filter({ hasText: unit }).getByText(tag, { exact: true })).toHaveCount(0);

      await page.goto(`/fleet?f.tag=${tagId}`);
      await expect(rows(page).first()).toBeVisible();
      await expect.poll(() => rows(page).count()).toBeGreaterThan(1);
    } finally {
      await archiveTruck(page, unit);
    }
  });

  test("a truck moved down two places with the keyboard stays there after a reload", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/fleet?edit=1");
    await expect(rows(page).first()).toBeVisible();
    const before = await boardOrder(page);
    expect(before.length, "at least three trucks on the board").toBeGreaterThanOrEqual(3);
    const moved = before[0];
    const expected = [before[1], before[2], before[0], ...before.slice(3)];
    try {
      await keyboardMove(page, moved, "ArrowDown", 2);
      await expect.poll(async () => {
        await page.reload();
        await expect(rows(page).first()).toBeVisible();
        return boardOrder(page);
      }, { timeout: 30_000 }).toEqual(expected);
    } finally {
      // Put the truck back where the seed had it.
      await page.goto("/fleet?edit=1");
      await expect(rows(page).first()).toBeVisible();
      if ((await boardOrder(page)).join("|") !== before.join("|")) {
        await keyboardMove(page, moved, "ArrowUp", 2);
        await expect.poll(async () => {
          await page.reload();
          await expect(rows(page).first()).toBeVisible();
          return boardOrder(page);
        }, { timeout: 30_000 }).toEqual(before);
      }
    }
  });

  test("a column widened with the keyboard keeps its width after a reload", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/fleet?edit=1");
    await expect(page.getByRole("columnheader", { name: "Status", exact: true })).toBeVisible();
    const start = await colWidth(page, "Status");
    try {
      const handle = page.getByRole("separator", { name: "Resize Status" });
      await handle.focus();
      // The arrows save once, a moment after the last press: a reload before that save lands would drop the width.
      // Only the save of the widths counts: another call of the page (the theme cookie) must not end the wait.
      const saved = page.waitForResponse((r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/fleet" &&
        (r.request().postData() ?? "").includes('"widths"'),
      );
      // Each press widens the column at once: wait for that width before the next press.
      let widened = start;
      for (let i = 0; i < 3; i++) {
        const before = widened;
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => colWidth(page, "Status")).toBeGreaterThan(before);
        widened = await colWidth(page, "Status");
      }
      await saved;

      await expect.poll(async () => {
        await page.reload();
        await expect(page.getByRole("columnheader", { name: "Status", exact: true })).toBeVisible();
        return colWidth(page, "Status");
      }, { timeout: 30_000 }).toBeGreaterThan(start);
      expect(await colWidth(page, "Status")).toBeCloseTo(widened, 0);
    } finally {
      // Back to the declared widths.
      await page.goto("/fleet");
      await page.getByText("Columns", { exact: true }).click();
      await page.getByRole("button", { name: "Reset to default" }).click();
      await expect.poll(async () => {
        await page.reload();
        return colWidth(page, "Status");
      }, { timeout: 30_000 }).toBeCloseTo(start, 0);
    }
  });

  test("the board has no trailers block and the grid reaches the bottom of the window", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, "owner");
    await page.goto("/fleet");
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Hide trailers" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show trailers" })).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby="fleet-unattached"]')).toHaveCount(0);

    const box = await page.locator("[data-grid-root]").boundingBox();
    expect(box, "the grid is on the page").not.toBeNull();
    const bottom = box!.y + box!.height;
    expect(bottom).toBeLessThanOrEqual(800 + 1);
    expect(bottom).toBeGreaterThanOrEqual(800 - 40);
  });
});
