// The platform settings page (group 3, point 5): a platform admin saves the
// Anthropic API key every room's rate confirmation read uses, sees that it is
// stored (the "Set" pill; the key itself is never shown back, the field stays
// empty and the page text never holds it), replaces it, and removes it again.
// A fake key: nothing here calls Anthropic. The test ends with the key removed,
// as the seed leaves it, so it does not turn on "Fill from rate confirmation"
// in other specs. Reruns and any order of the spec files: it starts by removing
// a key an earlier run left.
import { expect, test, type Page } from "@playwright/test";
import { enterRoomAsPlatformAdmin, signIn, unique, watchPage } from "./helpers";

const section = (page: Page) => page.getByRole("region", { name: /^Anthropic API key/ });

/** A string that passes the key check (it starts with sk-ant-) and is of this run. */
const fakeKey = () => `sk-ant-${unique("e2e")}`;

async function removeIfSet(page: Page): Promise<void> {
  const remove = section(page).getByRole("button", { name: "Remove", exact: true });
  if ((await remove.count()) === 0) return;
  await remove.click();
  await expect(section(page).getByText("Not set", { exact: true })).toBeVisible();
}

test("a platform admin saves, replaces and removes the Anthropic API key; it is never shown back", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "platform");
  await page.goto("/platform/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  // Without an active room the change has nowhere to be logged: the form says so.
  await section(page).getByLabel("Key", { exact: true }).fill(fakeKey());
  await section(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(section(page).getByRole("alert")).toHaveText("Enter a room first (Platform, Rooms): the change is logged there.");
  await enterRoomAsPlatformAdmin(page, "Demo Carrier");
  await page.goto("/platform/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await removeIfSet(page);

  try {
    // Not set: "Key" and Save.
    await expect(section(page).getByText("Not set", { exact: true })).toBeVisible();
    // A key that is not an Anthropic key is refused and nothing is stored.
    await section(page).getByLabel("Key", { exact: true }).fill("not-a-key");
    await section(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(section(page).getByText("Paste an Anthropic API key. It starts with sk-ant-.")).toBeVisible();
    await expect(section(page).getByText("Not set", { exact: true })).toBeVisible();

    const first = fakeKey();
    await section(page).getByLabel("Key", { exact: true }).fill(first);
    await section(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(section(page).getByRole("status")).toHaveText("Key saved");
    // Stored, and masked: the pill says Set, the field is empty, the key is nowhere on the page.
    await expect(section(page).getByText("Set", { exact: true })).toBeVisible();
    await expect(section(page).getByLabel("New key", { exact: true })).toHaveValue("");
    await expect(section(page).getByLabel("New key", { exact: true })).toHaveAttribute("type", "password");
    await expect(page.getByText(first)).toHaveCount(0);
    expect(await page.content()).not.toContain(first);

    // After a reload it is still stored, and still not shown.
    await page.reload();
    await expect(section(page).getByText("Set", { exact: true })).toBeVisible();
    await expect(section(page).getByLabel("New key", { exact: true })).toHaveValue("");
    expect(await page.content()).not.toContain(first);

    // Replace: the button changes its name, the pill stays Set.
    const second = fakeKey();
    await section(page).getByLabel("New key", { exact: true }).fill(second);
    await section(page).getByRole("button", { name: "Replace", exact: true }).click();
    await expect(section(page).getByRole("status")).toHaveText("Key saved");
    await expect(section(page).getByText("Set", { exact: true })).toBeVisible();
    expect(await page.content()).not.toContain(second);

    // Remove: back to Not set, and it stays removed after a reload.
    await section(page).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(section(page).getByRole("status")).toHaveText("Key removed");
    await expect(section(page).getByText("Not set", { exact: true })).toBeVisible();
    await expect(section(page).getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(section(page).getByText("Not set", { exact: true })).toBeVisible();
  } finally {
    // Whatever failed above, leave the platform without the fake key.
    await page.goto("/platform/settings");
    await removeIfSet(page);
  }
  health.expectClean();
});
