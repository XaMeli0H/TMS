// Accounting end to end (Phase 5, task 5): a delivered load from its papers
// (rate confirmation, BOL, POD: company rules, 2026-11-16) to a paid invoice; a void and a reissue; a move to Ready to bill refused for a
// missing POD and let through with the override note; the CSV export; what a
// view-only member, a member without Accounting and another room see.
// Against the production build and the seeded stack: the seed
// (scripts/seed-steps/invoices.ts) gives Demo Carrier accounting settings,
// issued, paid and void invoices, and twelve weeks of history invoiced and
// paid (scripts/seed-data/history.ts); every search here is by reference.
//
// Reruns, and any order of the spec files (the loads checks count tabs):
// - the paid invoice is on a load this spec creates (an E2E- reference), so
//   no seeded load leaves Needs billing for good;
// - the void-and-reissue load (UF-2207731) is billed before and after; each
//   run adds one more invoice to it (-2, -3 …), and the number is read, not
//   assumed;
// - the override load (E1135871) is put back to Missing paperwork in a
//   `finally`;
// - the room's Remit to, changed to show an issued invoice keeps its own, is
//   put back in a `finally`;
// - the QuickBooks file takes the seeded billed invoice of SNI-445812 with
//   Include already exported, so a rerun (the invoice already marked) gets
//   the same file.
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { buildPdf } from "../scripts/seed-data/documents";
import { HISTORY_LOADS } from "../scripts/seed-data/history";
import { OTHER_ROOM_LOADS } from "../scripts/seed-data/loads";
import { DEMO_ACCOUNTING_SETTINGS } from "../scripts/seed-steps/invoices";
import { todayIn } from "../src/lib/format/datetime";
import { alertWith, expectRefused, fillDateTime, HOMES, parseCsv, pressStep, signIn, unique, watchPage, type Who } from "./helpers";

const EASTERN = "America/New_York";
const REISSUE_LOAD = "UF-2207731"; // billed in the seed
const OVERRIDE_LOAD = "E1135871"; // missing paperwork, no documents
const POD_REQUIRED = "Accept a POD before billing this load.";
const RATE_CON_MISSING = "Add the rate confirmation before invoicing.";

const rows = (page: Page) => page.locator("tr[data-row]");
const card = (page: Page) => page.getByRole("complementary");
const cardHeading = (page: Page) => card(page).getByRole("heading", { level: 2 });
const billing = (page: Page) => card(page).getByRole("region", { name: "Billing" });
const historyItems = (page: Page) => card(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Status history" }) }).getByRole("listitem");

/** A signed-in browser context of a seeded account. */
async function signedInPage(browser: Browser, who: Who): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, who);
  return page;
}

/** Opens the card of the load with this customer reference (All tab); returns its load number. */
async function openLoad(page: Page, ref: string): Promise<string> {
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(ref)}`);
  await expect(page.getByText(`Search: ${ref}`)).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  await expect(cardHeading(page)).toBeVisible();
  return /\d{4}-\d{5,}/.exec(await cardHeading(page).innerText())![0];
}

/** The Accounting screen's tab with a search; returns its rows. */
async function accountingRows(page: Page, tab: "ready" | "billed" | "paid" | "void", q: string): Promise<Locator> {
  await page.goto(`/accounting?tab=${tab}&q=${encodeURIComponent(q)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Accounting" })).toBeVisible();
  await expect(page.getByText(`Search: ${q}`)).toBeVisible();
  return rows(page);
}

/** Picks an option of an async picker by typing, ArrowDown and Enter. */
async function pick(scope: Locator, label: string, typed: string, option: string): Promise<void> {
  const box = scope.getByRole("combobox", { name: label, exact: true });
  await box.fill(typed);
  await expect(scope.page().getByRole("option", { name: option }).first()).toBeVisible();
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue(option);
}

/** "YYYY-MM-DD" plus `n` days. */
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Creates a load as the dispatcher (TQL, Columbus to Portland, linehaul $2,150), with `driver` assigned at once. */
async function newLoad(page: Page, ref: string, driver?: { search: string; name: string }): Promise<void> {
  await page.goto("/loads");
  await page.getByRole("link", { name: "New load" }).click();
  const dialog = page.getByRole("dialog", { name: "New load" });
  await expect(dialog).toBeVisible();
  await pick(dialog, "Customer", "tq", "TQL");
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).first().fill(ref);
  const pickup = dialog.getByRole("group", { name: /^Stop 1 of 2/ });
  await pick(pickup, "Place", "grove", "Buckeye Home Goods");
  await fillDateTime(pickup.getByLabel("Window start (Eastern time)"), `${plusDays(todayIn(EASTERN), 1)}T07:00`);
  await fillDateTime(pickup.getByLabel("Window end (Eastern time)"), `${plusDays(todayIn(EASTERN), 1)}T14:00`);
  const delivery = dialog.getByRole("group", { name: /^Stop 2 of 2/ });
  await pick(delivery, "Place", "portland", "Columbia River Lumber");
  await fillDateTime(delivery.getByLabel("Window start (Pacific time)"), `${plusDays(todayIn("America/Los_Angeles"), 3)}T08:00`);
  if (driver) await pick(dialog, "Driver", driver.search, driver.name);
  await dialog.getByLabel("Amount ($)").first().fill("2,150");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
}

/**
 * A new load with driver Andre Whitlock and his truck, walked to Delivered
 * with the card's quick steps. Returns its load number.
 */
async function deliveredLoad(page: Page, ref: string): Promise<string> {
  await newLoad(page, ref, { search: "Whitlock", name: "Andre Whitlock" });
  await expect(cardHeading(page)).toContainText("Assigned");
  const number = /\d{4}-\d{5,}/.exec(await cardHeading(page).innerText())![0];
  // Groveport to Portland in seconds: the arrival asks to confirm the time (decision 12); pressStep confirms now.
  for (const step of ["Start trip", "Arrived at shipper", "Loaded", "Departed shipper", "Arrived at receiver", "Mark delivered"]) {
    await pressStep(page, card(page).getByRole("button", { name: step, exact: true }), historyItems(page));
  }
  await expect(cardHeading(page)).toContainText("Delivered");
  return number;
}

/** Moves the open card's billing status through the status dialog (no override). */
async function moveBilling(page: Page, label: string): Promise<Locator> {
  await card(page).getByRole("link", { name: "Update status" }).click();
  const dialog = page.getByRole("dialog", { name: "Update status" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Billing").selectOption({ label });
  await dialog.getByRole("button", { name: "Change billing" }).click();
  return dialog;
}

test("billing takes a delivered load from its papers to a printed, paid invoice", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const ref = unique("e2e-inv").toUpperCase();
  const podName = `${unique("pod")}.pdf`;

  // The dispatcher delivers a load and uploads the three papers an invoice needs (company rules).
  const dispatch = await signedInPage(browser, "dispatch");
  const number = await deliveredLoad(dispatch, ref);
  const form = card(dispatch).getByRole("form", { name: "Upload a document" });
  for (const [kind, name] of [["Rate confirmation", `${unique("rate-con")}.pdf`], ["BOL", `${unique("bol")}.pdf`], ["POD", podName]] as const) {
    await form.getByLabel("Kind").selectOption({ label: kind });
    await form.getByLabel("File").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`${kind} ${number}`)) });
    await form.getByRole("button", { name: "Upload" }).click();
    await expect(form.getByText(`Uploaded ${name}`)).toBeVisible();
  }
  // The dispatcher sees the load's billing but cannot act on it.
  await expect(billing(dispatch)).toContainText("No invoice yet.");
  await expect(billing(dispatch).getByRole("button")).toHaveCount(0);
  await dispatch.context().close();

  const health = watchPage(page);
  await signIn(page, "billing");
  await openLoad(page, ref);
  // Not ready to bill yet: the Billing section points to the status dialog.
  await expect(billing(page)).toContainText("Move this load to Ready to bill to create its invoice.");
  const pod = card(page).getByRole("listitem").filter({ hasText: podName });
  await pod.getByRole("button", { name: "Accept" }).click();
  await expect(card(page).getByRole("listitem").filter({ hasText: podName })).toContainText("Accepted");

  // With the POD accepted, Ready to bill needs no override.
  const dialog = await moveBilling(page, "Ready to bill");
  await expect(dialog).toHaveCount(0);
  await expect(cardHeading(page)).toContainText("Ready to bill");

  // The Accounting screen lists it in Ready to bill with its papers.
  let found = await accountingRows(page, "ready", ref);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(number);
  await expect(found.getByRole("list", { name: `Documents of ${number}` }).getByRole("listitem")).toHaveText(["Rate confirmation ✓", "BOL ✓", "POD ✓"]);
  await expect(found).toContainText("$2,150.00");

  // Create invoice from the card (today's date by default): the load is billed.
  await openLoad(page, ref);
  await billing(page).getByRole("button", { name: "Create invoice" }).click();
  await billing(page).getByRole("form", { name: `Create invoice for ${number}` }).getByRole("button", { name: "Create invoice" }).click();
  const invoiceNumber = `INV-${number}`;
  await expect(billing(page).getByRole("link", { name: invoiceNumber })).toBeVisible();
  await expect(cardHeading(page)).toContainText("Billed");
  await expect(billing(page)).toContainText("Issued");
  await expect(card(page).getByText("Billed: charges, stops and crew are locked. Void the invoice to change them.")).toBeVisible();
  await expect(historyItems(page).first()).toContainText(`Invoice ${invoiceNumber}`);

  // The printable invoice: no app shell, the number, the bill-to, the route, the total and the room's settings.
  await billing(page).getByRole("link", { name: invoiceNumber }).click();
  await expect(page).toHaveURL(/\/accounting\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Invoice ${invoiceNumber}`);
  await expect(page).toHaveTitle(`${invoiceNumber} · Demo Carrier`);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Bill to" })).toContainText("TQL");
  await expect(page.getByRole("region", { name: "From" })).toContainText("Demo Carrier LLC");
  await expect(page.getByRole("region", { name: "Remit to" })).toContainText(DEMO_ACCOUNTING_SETTINGS.remit_to.split("\n")[1]);
  await expect(page.getByRole("region", { name: "Invoice details" })).toContainText(ref);
  await expect(page.getByRole("region", { name: "Route" })).toContainText("Portland, OR");
  await expect(page.getByRole("row", { name: /^Total/ })).toContainText("$2,150.00");
  await expect(page.getByText("Thank you for your business.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
  // Print hides the toolbar.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  const invoiceUrl = page.url();

  // The invoice keeps the Remit to it was issued with: the owner changes the
  // room's Remit to, the reopened invoice still says the old one (put back after).
  const owner = await signedInPage(browser, "owner");
  const setRemitTo = async (text: string) => {
    await owner.goto("/settings/accounting");
    const settings = owner.getByRole("form", { name: "Accounting settings" });
    await settings.getByLabel("Remit to").fill(text);
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(settings.getByRole("status")).toHaveText("Saved");
  };
  const changedRemitTo = `${unique("Changed Factor")}\nPO Box 9`;
  try {
    await setRemitTo(changedRemitTo);
    await page.goto(invoiceUrl);
    await expect(page.getByRole("region", { name: "Remit to" })).toContainText(DEMO_ACCOUNTING_SETTINGS.remit_to.split("\n")[1]);
    await expect(page.getByRole("region", { name: "Remit to" })).not.toContainText(changedRemitTo.split("\n")[0]);
  } finally {
    await setRemitTo(DEMO_ACCOUNTING_SETTINGS.remit_to);
    await owner.context().close();
  }

  // Mark paid from the Billed tab: today, the whole amount, ACH with a reference.
  found = await accountingRows(page, "billed", ref);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(invoiceNumber);
  await found.getByRole("button", { name: "Mark paid" }).click();
  const paid = found.getByRole("form", { name: `Mark ${invoiceNumber} paid` });
  await expect(paid.getByLabel("Amount ($)")).toHaveValue("2150.00");
  await paid.getByLabel("Method").selectOption({ label: "ACH" });
  await paid.getByLabel("Reference").fill(`ACH ${ref}`);
  await paid.getByRole("button", { name: "Mark paid" }).click();
  await expect(rows(page)).toHaveCount(0);
  found = await accountingRows(page, "paid", ref);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(`ACH ${ref}`);

  // The printed invoice now says Paid, and the card is paid.
  await page.goto(invoiceUrl);
  await expect(page.getByRole("status")).toContainText("Paid");
  await expect(page.getByRole("status")).toContainText(`ACH · ACH ${ref}`);
  await openLoad(page, ref);
  await expect(cardHeading(page)).toContainText("Paid");
  await expect(billing(page)).toContainText("Paid");
  await expect(billing(page).getByRole("button")).toHaveCount(0);
  health.expectClean();
});

test("a void with a reason sends the load back to Ready to bill, and the reissued invoice gets the next number", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "billing");
  let found = await accountingRows(page, "billed", REISSUE_LOAD);
  await expect(found).toHaveCount(1);
  // The first cell also holds the tick box for bulk marks, so only its number is read.
  const before = /INV-\d{4}-\d{5,}(?:-\d+)?/.exec(await found.locator("td").first().innerText())?.[0] ?? "";
  const m = /^(INV-\d{4}-\d{5,})(?:-(\d+))?$/.exec(before);
  expect(m, `an invoice number: "${before}"`).not.toBeNull();
  const next = `${m![1]}-${Number(m![2] ?? 1) + 1}`;

  // The CSV of the tab with its search has the invoice.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export", exact: true }).click();
  const csv = parseCsv(readFileSync(await (await download).path(), "utf8"));
  expect(csv[0].slice(0, 8)).toEqual(["Invoice", "Customer", "Load", "Customer ref", "Invoice date", "Due date", "Amount", "Status"]);
  expect(csv.slice(1).map((r) => [r[0], r[3], r[7]])).toEqual([[before, REISSUE_LOAD, "Issued"]]);

  // A void needs a reason.
  await found.getByRole("button", { name: "Void" }).click();
  const voiding = found.getByRole("form", { name: `Void ${before}` });
  await voiding.getByRole("button", { name: "Void invoice" }).click();
  await expect(voiding.getByText("Add a reason.")).toBeVisible();
  await voiding.getByLabel("Reason").fill("Wrong rate on the first invoice");
  await voiding.getByRole("button", { name: "Void invoice" }).click();
  await expect(rows(page)).toHaveCount(0);

  found = await accountingRows(page, "void", REISSUE_LOAD);
  await expect(found.filter({ hasText: before })).toContainText("Wrong rate on the first invoice");

  // Back in Ready to bill: create the new invoice there.
  found = await accountingRows(page, "ready", REISSUE_LOAD);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(/\d+ void invoices?/);
  await found.getByRole("button", { name: "Create invoice" }).click();
  await found.getByRole("form").getByRole("button", { name: "Create invoice" }).click();
  await expect(rows(page)).toHaveCount(0);

  found = await accountingRows(page, "billed", REISSUE_LOAD);
  await expect(found).toHaveCount(1);
  await expect(found.locator("td").first()).toHaveText(new RegExp(`${next}$`));
  // The card shows the new invoice and the voided one.
  await openLoad(page, REISSUE_LOAD);
  await expect(cardHeading(page)).toContainText("Billed");
  await expect(billing(page).getByRole("link", { name: next })).toBeVisible();
  await expect(billing(page)).toContainText(`${before} · Void`);
  await expect(historyItems(page).filter({ hasText: `Invoice ${before} voided: Wrong rate on the first invoice` })).toHaveCount(1);
  health.expectClean();
});

test("Export for QuickBooks: the file of a billed invoice, its In QuickBooks file mark, and the Not exported yet filter", async ({ page }) => {
  const health = watchPage(page);
  const REF = "SNI-445812"; // billed in the seed: Schneider, linehaul $2,250.00 and fuel surcharge $300.00
  await signIn(page, "billing");
  const found = await accountingRows(page, "billed", REF);
  await expect(found).toHaveCount(1);
  const number = /INV-\d{4}-\d{5,}(?:-\d+)?/.exec(await found.locator("td").first().innerText())![0];
  const loadNumber = (await found.locator("td").nth(2).innerText()).trim();

  // Reruns: the invoice may be in a file already, so the export includes the exported ones.
  // The file is the tab with its search: the seed's history leaves well over a
  // hundred invoices on the Billed and Paid tabs (more than one QuickBooks
  // file holds), so the search narrows it to this one invoice and one file.
  await page.getByRole("checkbox", { name: "Include already exported" }).check();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export for QuickBooks" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^quickbooks-invoices-billed-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = readFileSync(await file.path(), "utf8");
  expect(text.startsWith("\uFEFF")).toBe(true);
  expect(text).toContain("\r\n");
  const csv = parseCsv(text);
  expect(csv[0]).toEqual(["InvoiceNo", "Customer", "InvoiceDate", "DueDate", "Terms", "Memo", "Item(Product/Service)", "ItemDescription", "ItemQuantity", "ItemRate", "ItemAmount", "ServiceDate"]);
  // Only this invoice: the search, not the whole tab, went into the file (no "Next file").
  expect([...new Set(csv.slice(1).map((r) => r[0]))]).toEqual([number]);
  const mine = csv.slice(1).filter((r) => r[0] === number);
  // One row per line, each repeating the invoice's columns.
  expect(mine.map((r) => [r[1], r[5], r[6], r[8], r[9], r[10]])).toEqual([
    ["Schneider", `Load ${loadNumber}; Ref ${REF}`, "Linehaul", "1", "2250.00", "2250.00"],
    ["Schneider", `Load ${loadNumber}; Ref ${REF}`, "Fuel surcharge", "1", "300.00", "300.00"],
  ]);
  for (const r of mine) {
    expect(r[2]).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(r[3]).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(r[4]).toMatch(/^(Net \d+|Due on receipt)$/);
  }
  await expect(page.getByRole("status").filter({ hasText: "File downloaded" })).toBeVisible();

  // An accounting editor's download marks the invoice; the filter then leaves it out.
  await expect(rows(page).first()).toContainText("In QuickBooks file");
  await page.goto(`/accounting?tab=billed&qbo=new&q=${encodeURIComponent(REF)}`);
  await expect(page.getByText(`Search: ${REF}`)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "QuickBooks filter" }).getByRole("link", { name: "Not exported yet" })).toHaveAttribute("aria-current", "page");
  await expect(rows(page)).toHaveCount(0);
  await page.goto(`/accounting?tab=billed&q=${encodeURIComponent(REF)}`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("In QuickBooks file");
  health.expectClean();
});

test("a cancelled load is billed for its TONU with the rate confirmation alone; the invoice is marked factored, downloaded for the factor and unmarked", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const ref = unique("e2e-tonu").toUpperCase();
  const dispatch = await signedInPage(browser, "dispatch");
  await newLoad(dispatch, ref);
  await expect(cardHeading(dispatch)).toContainText("Booked");
  const number = /\d{4}-\d{5,}/.exec(await cardHeading(dispatch).innerText())![0];
  await card(dispatch).getByRole("link", { name: "Cancel load", exact: true }).click();
  const cancel = dispatch.getByRole("dialog", { name: `Cancel load ${number}` });
  await cancel.getByLabel("Reason").fill("Broker cancelled");
  await cancel.getByRole("button", { name: "Cancel load" }).click();
  await expect(cardHeading(dispatch)).toContainText("Cancelled");
  // TONU is the only kind a cancelled load takes; a pending one bills nothing yet.
  await card(dispatch).getByRole("button", { name: "Add pending charge" }).click();
  const add = card(dispatch).getByRole("form", { name: "Add pending charge" });
  await expect(add.getByLabel("Kind").locator("option")).toHaveText(["TONU"]);
  await add.getByLabel("Amount ($)").fill("250");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await card(dispatch).getByRole("button", { name: "Approve TONU $250.00" }).click();
  await expect(card(dispatch).getByRole("button", { name: "Approve TONU $250.00" })).toHaveCount(0);
  const upload = card(dispatch).getByRole("form", { name: "Upload a document" });
  const file = `${unique("rate-con")}.pdf`;
  await upload.getByLabel("Kind").selectOption({ label: "Rate confirmation" });
  await upload.getByLabel("File").setInputFiles({ name: file, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`Rate confirmation ${number}`)) });
  await upload.getByRole("button", { name: "Upload" }).click();
  await expect(upload.getByText(`Uploaded ${file}`)).toBeVisible();
  await dispatch.context().close();

  const health = watchPage(page);
  await signIn(page, "billing");
  const ready = await accountingRows(page, "ready", ref);
  await expect(ready).toHaveCount(1);
  await expect(ready).toContainText("$250.00");
  await openLoad(page, ref);
  await billing(page).getByRole("button", { name: "Create invoice" }).click();
  await billing(page).getByRole("form", { name: `Create invoice for ${number}` }).getByRole("button", { name: "Create invoice" }).click();
  const invoice = `INV-${number}`;
  await expect(billing(page).getByRole("link", { name: invoice })).toBeVisible();

  const row = await accountingRows(page, "billed", ref);
  await expect(row).toContainText("$250.00");
  await row.getByRole("button", { name: "Mark factored" }).click();
  const factor = page.getByRole("form", { name: `Mark ${invoice} factored` });
  await factor.getByLabel("Factoring company").fill("Example Factoring Co");
  await factor.getByLabel("Fee ($)").fill("7.50");
  await factor.getByLabel("Advance ($)").fill("242.50");
  await factor.getByRole("button", { name: "Mark factored" }).click();
  await expect(factor).toHaveCount(0);
  await expect(row).toContainText("Example Factoring Co · fee $7.50");

  await row.getByRole("checkbox", { name: `Choose ${invoice}` }).check();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download for factoring (1)" }).click();
  const csv = parseCsv(readFileSync(await (await download).path(), "utf8"));
  expect(csv[0]).toEqual(["invoice_number", "invoice_date", "due_date", "customer", "mc_number", "load_number", "reference", "amount", "fee", "advance"]);
  expect(csv.slice(1).map((r) => [r[0], r[5], r[6], r[7], r[8], r[9]])).toEqual([[invoice, number, ref, "250.00", "7.50", "242.50"]]);

  await row.getByRole("button", { name: "Remove mark" }).click();
  const remove = page.getByRole("form", { name: `Remove the factored mark of ${invoice}` });
  await remove.getByLabel("Reason").fill("Sent by mistake");
  await remove.getByRole("button", { name: "Remove mark" }).click();
  await expect(remove).toHaveCount(0);
  await expect(row).not.toContainText("Example Factoring Co");
  health.expectClean();
});

test("Ready to bill without an accepted POD is refused, and goes through with the override and a note; the invoice still needs the papers", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "billing");
  await openLoad(page, OVERRIDE_LOAD);
  const url = page.url();
  try {
    await expect(cardHeading(page)).toContainText("Missing paperwork");
    const dialog = await moveBilling(page, "Ready to bill");
    await expect(alertWith(dialog, POD_REQUIRED)).toBeVisible();
    await expect(dialog.getByText("This load has no accepted POD.")).toBeVisible();
    await dialog.getByLabel("Bill without an accepted POD").check();
    // The override needs its note.
    await dialog.getByRole("button", { name: "Change billing" }).click();
    await expect(dialog.getByText("Add a note.")).toBeVisible();
    await dialog.getByLabel("Note (required)").fill("Receiver confirmed delivery by email");
    await dialog.getByRole("button", { name: "Change billing" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(cardHeading(page)).toContainText("Ready to bill");
    await expect(historyItems(page).first()).toContainText("Receiver confirmed delivery by email");
    await expect(billing(page).getByRole("button", { name: "Create invoice" })).toBeVisible();
    // Company rules: no invoice without the rate confirmation, BOL and POD, whatever the override said.
    await expect(billing(page).getByText("Add the rate confirmation, BOL and POD before invoicing.")).toBeVisible();
    const accounting = await accountingRows(page, "ready", OVERRIDE_LOAD);
    await expect(accounting.getByRole("list", { name: /^Documents of / }).getByRole("listitem")).toHaveText(["No rate confirmation", "No BOL", "No POD"]);
    // The list says so before any click: Create invoice is off, with the papers it needs (the card still offers it and the database refuses).
    await expect(accounting.getByRole("button", { name: "Create invoice" })).toBeDisabled();
    await expect(accounting.getByText("Add the rate confirmation, BOL and POD before invoicing.")).toBeVisible();
    await page.goto(url);
    await billing(page).getByRole("button", { name: "Create invoice" }).click();
    await billing(page).getByRole("form", { name: /^Create invoice for / }).getByRole("button", { name: "Create invoice" }).click();
    await expect(alertWith(billing(page), RATE_CON_MISSING)).toBeVisible();
    await expect(cardHeading(page)).toContainText("Ready to bill");
  } finally {
    await page.goto(url);
    if ((await cardHeading(page).innerText()).includes("Ready to bill")) {
      const back = await moveBilling(page, "Missing paperwork");
      await expect(back).toHaveCount(0);
    }
    await expect(cardHeading(page)).toContainText("Missing paperwork");
  }
  health.expectClean();
});

test("accounting (view only) sees the screen and the invoices without any action", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "accounting");
  await expect(page).toHaveURL(HOMES.accounting);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Accounting" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Accounting" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Views" }).getByRole("link");
  await expect(tabs).toHaveText([/^Ready to bill\d+$/, /^Papers complete\d+$/, /^Billed\d+$/, /^Paid\d+$/, /^Void\d+$/, "Expenses"]);
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Create invoice" })).toHaveCount(0);
  // QA MON-1: a page past the end shows the last page, never an error.
  for (const url of ["/accounting?page=99", "/accounting?tab=billed&page=2", "/accounting?tab=void&page=999999", "/accounting/expenses?page=99"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: "Accounting" })).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
  // QA MON-5: "_" and "%" are searched literally; a search of nothing to search clears the box.
  await page.goto("/accounting?tab=billed&q=%25%25%25");
  await expect(page.getByText("No matches")).toBeVisible();
  await page.goto("/accounting?tab=billed&q=***");
  await expect(page.getByRole("searchbox", { name: "Search by invoice, load, customer or reference" })).toHaveValue("");
  await expect(page.getByText(/^Search: /)).toHaveCount(0);
  // QA MON-9: at 1024 and 1280 px the amount and the actions stay on screen, on every tab.
  for (const tab of ["ready", "papers", "billed", "paid", "void"]) {
    await page.goto(`/accounting?tab=${tab}`);
    for (const width of [1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      if ((await rows(page).count()) === 0) continue;
      await expect(page.getByRole("columnheader", { name: "Amount" })).toBeInViewport();
      await expect(page.getByRole("columnheader", { name: "Customer" })).toBeInViewport();
      await expect(rows(page).first().getByRole("cell").last()).toBeInViewport();
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/accounting?tab=billed");
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Mark paid|Void)$/ })).toHaveCount(0);
  // Open works: the printable invoice.
  await rows(page).first().getByRole("link", { name: /^Open / }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Invoice INV-/ })).toBeVisible();
  // The card of a billed load: the number links to the invoice, nothing to press.
  await openLoad(page, "SNI-445812");
  await expect(billing(page).getByRole("link", { name: /^INV-/ })).toBeVisible();
  await expect(billing(page).getByRole("button")).toHaveCount(0);
  health.expectClean();
});

test("dispatch (no Accounting) has no Accounting menu item, and its pages send him home", async ({ page, browser }) => {
  // An invoice id, read by someone who may see it.
  const clerk = await signedInPage(browser, "billing");
  await accountingRows(clerk, "paid", "E1129044");
  const href = await rows(clerk).first().getByRole("link", { name: /^Open / }).getAttribute("href");
  expect(href).toMatch(/^\/accounting\/invoices\/[0-9a-f-]{36}$/);
  await clerk.context().close();

  await signIn(page, "dispatch");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Accounting" })).toHaveCount(0);
  await expectRefused(page, "/accounting", { redirectTo: HOMES.dispatch });
  await expectRefused(page, href!, { redirectTo: HOMES.dispatch });
  // The export is refused the same way: a redirect home, never a file.
  const csv = await page.request.get("/accounting/export?tab=paid", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  expect(new URL(csv.headers().location ?? "", "http://x").pathname).toBe(HOMES.dispatch);
});

test("another room's owner cannot open a Demo Carrier invoice and sees only their own", async ({ page, browser }) => {
  const clerk = await signedInPage(browser, "billing");
  await accountingRows(clerk, "paid", "JBH-59877");
  const href = await rows(clerk).first().getByRole("link", { name: /^Open / }).getAttribute("href");
  await clerk.context().close();

  await signIn(page, "otherOwner");
  const res = await page.goto(href!);
  expect(res!.status()).toBe(404);
  await expect(page.getByText("JBH-59877")).toHaveCount(0);
  // Their own screen: their own paid invoices (this week's data and the history's), none of Demo Carrier's.
  await page.goto("/accounting?tab=paid");
  await expect(rows(page)).toHaveCount([...OTHER_ROOM_LOADS, ...HISTORY_LOADS.other].filter((l) => l.billing === "paid").length);
  for (const row of await rows(page).all()) await expect(row).toContainText("Kestrel Lane Brokerage");
  for (const q of ["JBH-59877", "E1129044"]) {
    await page.goto(`/accounting?tab=paid&q=${q}`);
    await expect(rows(page)).toHaveCount(0);
  }
});

/** The top bar's unread count, read from the bell's label ("Notifications" or "Notifications, N unread"). */
async function bellCount(page: Page): Promise<number> {
  const bell = page.getByRole("link", { name: /^Notifications(, \d+ unread)?$/ });
  await expect(bell).toBeVisible();
  const m = /, (\d+) unread$/.exec((await bell.getAttribute("aria-label")) ?? "");
  return m ? Number(m[1]) : 0;
}

test("notices (0049): the last missing paper raises the accounting bell at once; the notice opens the load; Mark all read clears it", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const ref = unique("e2e-note").toUpperCase();

  // The dispatcher delivers a load and uploads two of the three papers.
  const dispatch = await signedInPage(browser, "dispatch");
  const number = await deliveredLoad(dispatch, ref);
  const form = card(dispatch).getByRole("form", { name: "Upload a document" });
  const upload = async (kind: string) => {
    const name = `${unique(kind.toLowerCase().replace(/\s+/g, "-"))}.pdf`;
    await form.getByLabel("Kind").selectOption({ label: kind });
    await form.getByLabel("File").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`${kind} ${number}`)) });
    await form.getByRole("button", { name: "Upload" }).click();
    await expect(form.getByText(`Uploaded ${name}`)).toBeVisible();
  };
  await upload("Rate confirmation");
  await upload("BOL");

  // Billing moves it to Ready to bill with the override (no POD yet).
  const billingPage = await signedInPage(browser, "billing");
  await openLoad(billingPage, ref);
  const dialog = await moveBilling(billingPage, "Ready to bill");
  // The same steps as the override test above: each refusal redraws the form, so wait for it before typing.
  await expect(alertWith(dialog, POD_REQUIRED)).toBeVisible();
  await dialog.getByLabel("Bill without an accepted POD").check();
  await dialog.getByRole("button", { name: "Change billing" }).click();
  await expect(dialog.getByText("Add a note.")).toBeVisible();
  await dialog.getByLabel("Note (required)").fill("Receiver confirmed delivery by phone");
  await dialog.getByRole("button", { name: "Change billing" }).click();
  await expect(dialog).toHaveCount(0);
  await billingPage.context().close();

  const health = watchPage(page);
  await signIn(page, "accounting");
  const before = await bellCount(page);

  // The last paper: the notice is written at once, not on the next sweep.
  await upload("POD");
  await dispatch.context().close();
  await page.reload();
  expect(await bellCount(page)).toBe(before + 1);

  // Mark all read: the bell has no count, and the notice stays in the list.
  await page.getByRole("link", { name: /^Notifications/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Needs attention" })).toBeVisible();
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
  expect(await bellCount(page)).toBe(0);

  // The notice opens the load's card.
  await page.getByRole("link", { name: new RegExp(`Load ${number} is ready to bill`) }).click();
  await expect(page).toHaveURL(/\/loads\?id=[0-9a-f-]{36}/);
  await expect(cardHeading(page)).toContainText(number);
  health.expectClean();
});
