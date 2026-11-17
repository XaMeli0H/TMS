// Import › Loads (history) end to end (docs/superpowers/specs/2026-11-18-import-load-history-design.md):
// the fictional fixture (src/lib/imports/fixtures/load-history.csv, the demo
// seed's customers, drivers and units) is uploaded with its old load numbers
// made unique for this run; the preview shows four New rows and one Error
// (a day that does not exist); Apply writes the four; the loads are under
// Delivered (and Cancelled) with the Imported mark and no status steps;
// Reports for March 2026 count them; Needs billing, Ready to bill and the
// payroll week leave them out; Undo in History archives them.
//
// Against the production build and the seeded stack. March 2026 holds no
// seeded delivery (the seed's history is the last 12 weeks), so the period's
// sums are this file's.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { signIn, watchPage } from "./helpers";

const rows = (page: Page) => page.locator("tr[data-row]");
const card = (page: Page) => page.getByRole("complementary");

test("load history: upload, preview with one bad row, apply, Delivered with the Imported mark, reports, out of the queues, undo", async ({ page }) => {
  test.slow();
  const health = watchPage(page);
  const run = Date.now().toString(36).toUpperCase().slice(-6);
  const old = (n: number) => `H${run}-${n}`;
  const csv = (await readFile("src/lib/imports/fixtures/load-history.csv", "utf8")).replace(/^H-(\d{4})/gm, (_, n) => old(Number(n)));
  const fileName = `history-${run}.csv`;
  await signIn(page, "owner");

  // The section is offered with a blank file.
  await page.goto("/import");
  await expect(page.getByRole("link", { name: "Download a blank file: Loads (history)" })).toBeVisible();

  await page.locator("#import-file").setInputFiles({ name: fileName, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Upload and check" }).click();
  const preview = page.getByRole("form", { name: "Preview" });
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(preview.getByRole("heading", { name: `3. Check: Loads (history) from ${fileName}` })).toBeVisible();
  for (const [label, count] of [["new", 4], ["conflict", 0], ["error", 1]] as const) {
    await expect(preview.locator(`[data-count="${label}"]`)).toContainText(String(count));
  }
  await expect(preview.locator('[data-count="fill"]')).toHaveCount(0);
  await expect(preview.locator('tr[data-row="5"]')).toHaveAttribute("data-label", "error");
  await expect(preview.locator('tr[data-row="5"]')).toContainText("Delivery date: Enter a real date");
  await expect(preview.getByRole("checkbox", { name: "Write row 5" })).toBeDisabled();
  await expect(preview.locator('tr[data-row="2"]')).toContainText(`${old(1001)} · Joliet, IL to Denver, CO`);

  await page.getByRole("button", { name: "Apply chosen rows" }).click();
  await expect(page.locator("[data-import-result]")).toHaveText("4 created · 1 error", { timeout: 120_000 });
  const result = page.getByRole("table", { name: "Result" });
  await expect(result.locator('tr[data-row="2"]')).toContainText(/Load 26\d{2}-\d{5}/);

  // Delivered: the three delivered loads, found by their old numbers; the card is marked and read-only.
  await page.goto(`/loads?tab=delivered&q=H${run}-`);
  await expect(rows(page)).toHaveCount(3);
  await page.goto(`/loads?tab=cancelled&q=${old(1005)}`);
  await expect(rows(page)).toHaveCount(1);
  await page.goto(`/loads?tab=delivered&q=${old(1001)}`);
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  await expect(card(page).locator("[data-imported]")).toHaveText("Imported");
  await expect(card(page).locator("[data-imported-note]")).toContainText(`Imported from your previous system as ${old(1001)}.`);
  for (const action of ["Update status", "Edit", "Cancel load"]) await expect(card(page).getByRole("link", { name: action })).toHaveCount(0);
  const ours = (await card(page).getByRole("heading", { level: 2 }).innerText()).match(/\d{4}-\d{5,}/)![0];
  expect(ours.startsWith("2603-")).toBe(true);

  // Reports for March 2026 count the three delivered loads and their money.
  await page.goto("/reports?from=2026-03-01&to=2026-03-31");
  const indicators = page.getByRole("region", { name: "Indicators" });
  await expect(indicators).toBeVisible();
  await expect(indicators).toContainText(/\$5,705(\.00)?\b/);

  // Out of the queues: Needs billing, Ready to bill, the payroll week of March 3.
  await page.goto(`/loads?tab=needs_billing&q=H${run}-`);
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await page.goto(`/accounting?tab=ready&q=${ours}`);
  await expect(page.getByRole("heading", { level: 1, name: "Accounting" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await page.goto("/payroll?week=2026-03-03");
  await expect(page.getByRole("heading", { level: 1, name: "Payroll" })).toBeVisible();
  await expect(page.locator("section[aria-labelledby=payroll-unsettled]")).toHaveCount(0);

  // History: Undo archives the four loads.
  await page.goto("/import/runs");
  const runRow = page.locator("tr[data-run]").filter({ hasText: fileName });
  await expect(runRow).toContainText("Loads (history)");
  await expect(runRow).toContainText("4 created · 1 error");
  await runRow.getByRole("button", { name: "Undo" }).click();
  await runRow.getByRole("button", { name: "Undo upload" }).click();
  await expect(runRow.locator("[data-undo-result]")).toContainText("4 archived", { timeout: 60_000 });
  await page.goto(`/loads?tab=all&q=H${run}-`);
  await expect(page.getByRole("heading", { level: 1, name: "Loads" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  health.expectClean();
});
