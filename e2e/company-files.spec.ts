// The Files section and load comments end to end (0048): a category added to a
// folder, a PDF uploaded into it, opened, linked to a truck and seen on the
// truck's card, moved across to Accounting (which asks first) and removed; the
// folders a Safety viewer sees; a comment written, edited and removed. Against
// the production build and the seeded stack (scripts/seed-steps/company-files.ts).
//
// Reruns: the category, the file and the comment have names of this run; the
// file and the comment are removed at the end, an empty category stays.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_COMMENTS } from "../scripts/seed-data/company-files";
import { buildPdf } from "../scripts/seed-data/documents";
import { signIn, unique, watchPage } from "./helpers";

const TRUCK = "1034";
const rows = (page: Page) => page.locator("tr[data-row]");
const panel = (page: Page) => page.getByRole("complementary");
const folders = (page: Page) => page.getByRole("navigation", { name: "Folders" });
const fileRow = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

test("a file is uploaded into a new category, linked to a truck, moved to Accounting and removed", async ({ page }) => {
  test.slow();
  const health = watchPage(page);
  const category = unique("E2E claims");
  const name = `${unique("E2E company file")}.pdf`;
  await signIn(page, "owner");
  await page.goto("/files?folder=accidents");
  await page.getByRole("button", { name: "Add a category to Accidents" }).click();
  const add = page.getByRole("form", { name: "Add a category" });
  await add.getByLabel("Category name").fill(category);
  await add.getByRole("button", { name: "Save" }).click();
  await expect(folders(page).getByRole("link", { name: category })).toBeVisible();

  const form = page.getByRole("form", { name: "Upload a file" });
  await form.getByLabel("Category", { exact: true }).selectOption({ label: category });
  await form.getByLabel("File", { exact: true }).setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`Demo file: ${name}`)) });
  await form.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(fileRow(page, name)).toContainText(category);

  const href = await fileRow(page, name).getByRole("link", { name: `View ${name}`, exact: true }).getAttribute("href");
  expect(href).toMatch(/^\/files\/company\/[0-9a-f-]{36}$/);
  const redirect = await page.request.get(href!, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  const served = await page.request.get(href!);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toContain("application/pdf");

  // Linked through Edit; the link leads to the truck and the card lists the file.
  await fileRow(page, name).getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  const edit = page.getByRole("form", { name: `Edit ${name}`, exact: true });
  await edit.getByLabel("Linked to").selectOption({ label: "Truck" });
  const box = edit.getByRole("combobox", { name: "Truck", exact: true });
  await box.fill(TRUCK);
  await expect(page.getByRole("option", { name: TRUCK }).first()).toBeVisible();
  await box.press("ArrowDown");
  await box.press("Enter");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(fileRow(page, name).getByRole("link", { name: `Truck ${TRUCK}` })).toBeVisible();

  await page.goto(`/trucks?tab=all&q=${TRUCK}`);
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  const onCard = panel(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Company files" }) });
  await expect(onCard.getByRole("listitem").filter({ hasText: name })).toContainText("Accidents");

  // Another module's folder asks first.
  await page.goto("/files?folder=accidents");
  await fileRow(page, name).getByRole("button", { name: `Move ${name}`, exact: true }).click();
  const move = page.getByRole("form", { name: `Move ${name}`, exact: true });
  await move.getByLabel("Folder", { exact: true }).selectOption({ label: "Factoring" });
  await move.getByRole("checkbox").check();
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect(fileRow(page, name)).toHaveCount(0);
  await page.goto("/files?folder=factoring");
  await expect(fileRow(page, name)).toBeVisible();

  await fileRow(page, name).getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  await page.getByRole("form", { name: `Remove ${name}`, exact: true }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(fileRow(page, name)).toHaveCount(0);
  health.expectClean();
});

test("a Safety viewer sees the safety folders only, and cannot change them", async ({ page }) => {
  await signIn(page, "dispatch");
  await page.goto("/files?folder=ifta");
  await expect(folders(page).getByRole("link", { name: "IFTA" })).toBeVisible();
  await expect(folders(page).getByRole("link", { name: "Factoring" })).toHaveCount(0);
  await expect(fileRow(page, "Demo Carrier IFTA license.pdf")).toBeVisible();
  await expect(page.getByRole("form", { name: "Upload a file" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Edit|Move|Remove) / })).toHaveCount(0);
});

test("a comment is written on a load, edited and removed; the seeded thread stays", async ({ page }) => {
  const health = watchPage(page);
  const body = unique("E2E comment");
  await signIn(page, "dispatch");
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(DEMO_COMMENTS.ref)}`);
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  const section = panel(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Comments" }) });
  for (const c of DEMO_COMMENTS.comments) await expect(section.getByText(c.body)).toBeVisible();

  const add = section.getByRole("form", { name: "Add comment" });
  await add.getByLabel("Comment", { exact: true }).fill(body);
  await add.getByRole("button", { name: "Add comment" }).click();
  const item = section.getByRole("listitem").filter({ hasText: body });
  await expect(item).toBeVisible();
  await expect(add.getByLabel("Comment", { exact: true })).toHaveValue("");

  await item.getByRole("button", { name: "Edit comment" }).click();
  const edit = section.getByRole("form", { name: "Edit comment" });
  await edit.getByLabel("Comment text").fill(`${body} changed`);
  await edit.getByRole("button", { name: "Save" }).click();
  const changed = section.getByRole("listitem").filter({ hasText: `${body} changed` });
  await expect(changed).toContainText("edited");

  await changed.getByRole("button", { name: "Remove comment" }).click();
  await section.getByRole("form", { name: "Remove comment" }).getByRole("button", { name: "Confirm remove" }).click();
  await expect(section.getByText(`${body} changed`)).toHaveCount(0);
  await expect(section.getByText("Comment removed").last()).toBeVisible();
  health.expectClean();
});
