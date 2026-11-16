// Import end to end (Phase 12): the trailers file downloads as a real xlsx
// with the room's trailers; a small CSV with one new trailer, one existing
// trailer with an empty plate and one conflicting row shows New, Will fill 1
// field and Conflict with their counts, nothing written yet; Apply writes the
// two, the new trailer is in the list and the plate is filled; Undo in
// History archives the new trailer and empties the plate again. A member
// without the edit right of any importable section has no Import item and no
// page.
//
// Against the production build and the seeded stack. Reruns, and any order of
// the spec files: every trailer here has a unique number and VIN, and the
// existing trailers are made by an import of their own first.
import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { expectRefused, signIn, watchPage } from "./helpers";

const rows = (page: Page) => page.locator("tr[data-row]");

/** A unit number no other run has used: upper case letters and digits, under 20 characters. */
function uniqueUnit(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase().slice(0, 20);
}

/** A VIN no other run has used: 17 characters of the VIN alphabet (no I, O or Q). */
function uniqueVin(): string {
  const alphabet = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
  let v = "1JJV532D";
  while (v.length < 17) v += alphabet[Math.floor(Math.random() * alphabet.length)];
  return v;
}

/** Uploads `csv` as `name` on /import and waits for the preview. */
async function uploadCsv(page: Page, name: string, csv: string): Promise<void> {
  await page.goto("/import");
  await expect(page.getByRole("heading", { level: 1, name: "Import" })).toBeVisible();
  await page.locator("#import-file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Upload and check" }).click();
  await expect(page.getByRole("form", { name: "Preview" })).toBeVisible({ timeout: 60_000 });
}

async function apply(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Apply chosen rows" }).click();
  const result = page.locator("[data-import-result]");
  await expect(result).toBeVisible({ timeout: 120_000 });
  return (await result.innerText()).trim();
}

test("trailers: download, preview with New, Will fill and Conflict, apply, undo", async ({ page }) => {
  test.slow();
  const health = watchPage(page);
  await signIn(page, "dispatch");

  // The menu has Import; the trailers file is a real workbook of the room's trailers.
  await page.goto("/trailers");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Import" }).click();
  await expect(page).toHaveURL(/\/import$/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download your data: Trailers" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^trailers-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await readFile(await download.path())) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const sheet = wb.getWorksheet("Trailers")!;
  expect(sheet.getCell(1, 2).value).toBe("Unit number");
  expect(sheet.getCell(2, 2).value).toBe("unit_number");
  expect(sheet.getColumn(1).hidden).toBe(true);
  expect(sheet.actualRowCount).toBeGreaterThan(2);

  // Two trailers to work with, made by an import of their own: X with a VIN and no plate, Y with neither.
  const x = uniqueUnit("IX");
  const y = uniqueUnit("IY");
  const vinX = uniqueVin();
  await uploadCsv(page, `setup-${x}.csv`, `Trailer #,Type,VIN,Plate\r\n${x},Dry van,${vinX},\r\n${y},Reefer,,\r\n`);
  await expect(page.locator('tr[data-row][data-label="new"]')).toHaveCount(2);
  expect(await apply(page)).toBe("2 created");

  // The real file: N is new, X gets its plate (an empty field filled), and the third row names Y by its unit and X by its VIN.
  const n = uniqueUnit("IN");
  const plate = uniqueUnit("P").slice(0, 8);
  const fileName = `trailers-${n}.csv`;
  await uploadCsv(page, fileName, `Unit,Type,Length (ft),Plate number,VIN\r\n${n},Flatbed,48,,\r\n${x},,,${plate},\r\n${y},,,,${vinX}\r\n`);
  const preview = page.getByRole("form", { name: "Preview" });
  await expect(preview.locator('tr[data-row="2"]')).toHaveAttribute("data-label", "new");
  await expect(preview.locator('tr[data-row="2"]')).toContainText("New");
  await expect(preview.locator('tr[data-row="3"]')).toHaveAttribute("data-label", "fill");
  await expect(preview.locator('tr[data-row="3"]')).toContainText("Will fill 1 field");
  await expect(preview.locator('tr[data-row="3"]')).toContainText("Fills: Plate number");
  await expect(preview.locator('tr[data-row="4"]')).toHaveAttribute("data-label", "conflict");
  // The conflict names the section's own keys and the trailers they belong to.
  await expect(preview.locator('tr[data-row="4"]')).toContainText(`Unit number ${y} belongs to ${y}; VIN ${vinX} belongs to ${x}.`);
  await expect(preview.getByRole("checkbox", { name: "Write row 4" })).toBeDisabled();
  await expect(preview.getByRole("checkbox", { name: "Write row 4" })).not.toBeChecked();
  await expect(preview.getByRole("checkbox", { name: "Write row 2" })).toBeChecked();
  for (const [label, count] of [["new", 1], ["fill", 1], ["update", 0], ["same", 0], ["conflict", 1], ["error", 0]] as const) {
    await expect(preview.locator(`[data-count="${label}"]`)).toContainText(String(count));
  }
  // Nothing is written by the preview.
  const before = await page.context().newPage();
  await before.goto(`/trailers?tab=all&q=${n}`);
  await expect(rows(before).filter({ hasText: n })).toHaveCount(0);
  await before.close();

  // The conflicting row is counted as a conflict, not as "skipped".
  expect(await apply(page)).toBe("1 created · 1 filled · 1 conflict");
  const result = page.getByRole("table", { name: "Result" });
  await expect(result.locator('tr[data-row="4"]')).toHaveAttribute("data-outcome", "conflict");
  await expect(result.locator('tr[data-row="4"]')).toContainText(`VIN ${vinX} belongs to ${x}`);
  await page.goto(`/trailers?tab=all&q=${n}`);
  await expect(rows(page).filter({ hasText: n })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: n })).toContainText("Flatbed");
  await page.goto(`/trailers?tab=all&q=${x}`);
  await expect(rows(page).filter({ hasText: x })).toContainText(plate);

  // History: the upload with its result; Undo archives N and empties X's plate again.
  await page.goto("/import/runs");
  const run = page.locator("tr[data-run]").filter({ hasText: fileName });
  await expect(run).toContainText("1 created · 1 filled · 1 conflict");
  await expect(run).toContainText("Trailers");
  await run.getByRole("button", { name: "Undo" }).click();
  await run.getByRole("button", { name: "Undo upload" }).click();
  await expect(run.locator("[data-undo-result]")).toContainText("1 archived, 1 put back", { timeout: 60_000 });
  // Who undid it and when, and the word "Undone" said once.
  await expect(run.locator("[data-undone-by]")).toContainText(/^Undone by .+ · /);
  await expect(run).not.toContainText("Undone Undone");
  await expect(run.getByRole("button", { name: "Undo" })).toHaveCount(0);

  await page.goto(`/trailers?tab=archived&q=${n}`);
  await expect(rows(page).filter({ hasText: n })).toHaveCount(1);
  await page.goto(`/trailers?tab=all&q=${n}`);
  await expect(rows(page).filter({ hasText: n })).toHaveCount(0);
  await page.goto(`/trailers?tab=all&q=${x}`);
  await expect(rows(page).filter({ hasText: x })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: x })).not.toContainText(plate);
  health.expectClean();
});

test("a member without the edit right of any importable section has no Import item and no page", async ({ page }) => {
  // Accounting: customers view only, no edit on trucks, trailers, drivers, customers or places.
  await signIn(page, "accounting");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Import" })).toHaveCount(0);
  await expectRefused(page, "/import", { notFound: true });
  await expectRefused(page, "/import/runs", { notFound: true });
  const res = await page.request.get("/import/trailers/download");
  expect(res.status()).toBe(404);
});
