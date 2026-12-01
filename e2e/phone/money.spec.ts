// The money screens on a phone (docs/mobile.md), on the "phone" project (iPhone 15 Pro, playwright.config.ts):
// Accounting (an invoice created from a Ready to bill card, paid, the CSV and the QuickBooks file downloaded),
// Expenses (filtered in the Filters sheet; added, edited and archived in sheets), Payroll (a week, a settlement
// opened full screen, an amount added to a draft in a sheet, approved from the sticky bar) and Reports (Overview's
// periods and the Trucks breakdown sorted in the Sort by sheet; Stats' ranges with every chart inside its card).
//
// Reruns and the shared seeded stack:
// - the invoice is on a load this spec delivers itself (a QAM-money- reference), never on a seeded load;
// - the expense is dated 2025-01-02 (outside every Stats range and month) with a unique vendor, and is archived;
// - the settlement is D-111's of last week (the seed leaves Hector Salinas, suspended, with terms and nothing to pay
//   for the end-to-end checks): a rerun's live one is voided first, as e2e/payroll.spec.ts does.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { buildPdf } from "../../scripts/seed-data/documents";
import { todayIn } from "../../src/lib/format/datetime";
import { defaultWeek, weekEndOf } from "../../src/lib/payroll/week";
import { fillDateTime, parseCsv, pressStep, signIn, unique, type Who } from "../helpers";

const EASTERN = "America/New_York";
const ROOM_TZ = "America/Chicago";
const DRIVER = "Hector Salinas"; // D-111
const OLD_DAY = "2025-01-02";

const rows = (page: Page) => page.locator("tr[data-row]");
const tabBar = (page: Page) => page.getByRole("navigation", { name: "Main" });

/** Neither the page nor <main> scrolls sideways. */
async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { doc: document.documentElement.scrollWidth, vw: window.innerWidth, main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null };
  });
  expect(m.doc, `${what}: the page is wider than the screen`).toBeLessThanOrEqual(m.vw);
  if (m.main) expect(m.main.scroll, `${what}: <main> scrolls sideways`).toBeLessThanOrEqual(m.main.client);
}

/** The element is inside the visible screen (a sticky action in reach) and at least 44px tall. */
async function expectInReach(page: Page, el: Locator): Promise<void> {
  await expect(el).toBeVisible();
  const vp = page.viewportSize()!;
  // Measured once a sheet's slide-in has settled.
  await expect.poll(async () => { const b = await el.boundingBox(); return b ? b.y + b.height : Infinity; }).toBeLessThanOrEqual(vp.height);
  const box = (await el.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

/** A desktop browser of a seeded account, for the steps that only prepare data (they are not the phone's to test). */
async function desktopPage(browser: Browser, who: Who): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
  const page = await context.newPage();
  await signIn(page, who);
  return page;
}

async function pick(scope: Locator, label: string, typed: string, option: string): Promise<void> {
  const box = scope.getByRole("combobox", { name: label, exact: true });
  await box.fill(typed);
  await expect(scope.page().getByRole("option", { name: option }).first()).toBeVisible();
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue(option);
}

const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Prepares a load of our own in Ready to bill (on a desktop, as e2e/accounting.spec.ts does): the dispatcher
 * creates and delivers it and uploads its three papers; billing accepts the POD and moves it to Ready to bill.
 */
async function readyToBillLoad(browser: Browser, ref: string): Promise<string> {
  const page = await desktopPage(browser, "dispatch");
  const card = page.getByRole("complementary");
  const heading = card.getByRole("heading", { level: 2 });
  const history = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Status history" }) }).getByRole("listitem");
  await page.goto("/loads");
  await page.getByRole("link", { name: "New load" }).click();
  const dialog = page.getByRole("dialog", { name: "New load" });
  await pick(dialog, "Customer", "tq", "TQL");
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).first().fill(ref);
  const pickup = dialog.getByRole("group", { name: /^Stop 1 of 2/ });
  await pick(pickup, "Place", "grove", "Buckeye Home Goods");
  await fillDateTime(pickup.getByLabel("Window start (Eastern time)"), `${plusDays(todayIn(EASTERN), 1)}T07:00`);
  await fillDateTime(pickup.getByLabel("Window end (Eastern time)"), `${plusDays(todayIn(EASTERN), 1)}T14:00`);
  const delivery = dialog.getByRole("group", { name: /^Stop 2 of 2/ });
  await pick(delivery, "Place", "portland", "Columbia River Lumber");
  await fillDateTime(delivery.getByLabel("Window start (Pacific time)"), `${plusDays(todayIn("America/Los_Angeles"), 3)}T08:00`);
  await pick(dialog, "Driver", "Whitlock", "Andre Whitlock");
  await dialog.getByLabel("Amount ($)").first().fill("1,875");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(heading).toContainText("Assigned");
  const number = /\d{4}-\d{5,}/.exec(await heading.innerText())![0];
  for (const step of ["Start trip", "Arrived at shipper", "Loaded", "Departed shipper", "Arrived at receiver", "Mark delivered"]) {
    await pressStep(page, card.getByRole("button", { name: step, exact: true }), history);
  }
  await expect(heading).toContainText("Delivered");
  const form = card.getByRole("form", { name: "Upload a document" });
  const pod = `${unique("qam-money-pod")}.pdf`;
  for (const [kind, name] of [["Rate confirmation", `${unique("qam-money-rc")}.pdf`], ["BOL", `${unique("qam-money-bol")}.pdf`], ["POD", pod]] as const) {
    await form.getByLabel("Kind").selectOption({ label: kind });
    await form.getByLabel("File").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`${kind} ${number}`)) });
    await form.getByRole("button", { name: "Upload" }).click();
    await expect(form.getByText(`Uploaded ${name}`)).toBeVisible();
  }
  await page.context().close();

  const billing = await desktopPage(browser, "billing");
  await billing.goto(`/loads?tab=all&q=${encodeURIComponent(ref)}`);
  await rows(billing).getByRole("link").first().click();
  const bcard = billing.getByRole("complementary");
  await bcard.getByRole("listitem").filter({ hasText: pod }).getByRole("button", { name: "Accept" }).click();
  await expect(bcard.getByRole("listitem").filter({ hasText: pod })).toContainText("Accepted");
  await bcard.getByRole("link", { name: "Update status" }).click();
  const status = billing.getByRole("dialog", { name: "Update status" });
  await status.getByLabel("Billing").selectOption({ label: "Ready to bill" });
  await status.getByRole("button", { name: "Change billing" }).click();
  await expect(status).toHaveCount(0);
  await expect(bcard.getByRole("heading", { level: 2 })).toContainText("Ready to bill");
  await billing.context().close();
  return number;
}

test("phone: billing invoices a Ready to bill card, records the payment and downloads the CSV and the QuickBooks file", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const ref = unique("QAM-money").toUpperCase();
  const number = await readyToBillLoad(browser, ref);
  const invoiceNumber = `INV-${number}`;

  await signIn(page, "billing");
  await tabBar(page).getByRole("link", { name: "Accounting" }).click();
  await expect(page).toHaveURL(/\/accounting/);
  await expectNoSidewaysScroll(page, "/accounting");

  // Search from the phone's search box; the load is a card with its papers and Create invoice.
  await page.getByRole("searchbox", { name: "Search by invoice, load, customer or reference" }).fill(ref);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText(`Search: ${ref}`)).toBeVisible();
  const card = rows(page);
  await expect(card).toHaveCount(1);
  const box = (await card.boundingBox())!;
  expect(box.width).toBeGreaterThan(page.viewportSize()!.width - 2);
  await expect(card.getByRole("list", { name: `Documents of ${number}` }).getByRole("listitem")).toHaveText(["Rate confirmation ✓", "BOL ✓", "POD ✓"]);
  await expect(card).toContainText("$1,875.00");
  await expectNoSidewaysScroll(page, "Ready to bill");

  // Create invoice opens as a sheet; its button is in reach.
  await card.getByRole("button", { name: "Create invoice" }).click();
  const create = page.getByRole("dialog", { name: `Create invoice for ${number}` });
  await expect(create).toBeVisible();
  const go = create.getByRole("button", { name: "Create invoice" });
  await expectInReach(page, go);
  await go.click();
  await expect(create).toHaveCount(0);

  // Billed: the invoice's card; Mark paid as a sheet with the decimal keyboard for the amount.
  await page.goto(`/accounting?tab=billed&q=${encodeURIComponent(ref)}`);
  const inv = rows(page);
  await expect(inv).toHaveCount(1);
  await expect(inv).toContainText(invoiceNumber);
  await expect(inv).toContainText("Due");
  await expectNoSidewaysScroll(page, "Billed");
  await inv.getByRole("button", { name: "Mark paid" }).click();
  const paid = page.getByRole("dialog", { name: `Mark ${invoiceNumber} paid` });
  await expect(paid.getByLabel("Amount ($)")).toHaveAttribute("inputmode", "decimal");
  await paid.getByLabel("Method").selectOption({ label: "Check" });
  await paid.getByLabel("Reference").fill("QAM-4411");
  await expectInReach(page, paid.getByRole("button", { name: "Mark paid" }));
  await paid.getByRole("button", { name: "Mark paid" }).click();
  await expect(paid).toHaveCount(0);

  // Paid: the card, the CSV and the QuickBooks file.
  await page.goto(`/accounting?tab=paid&q=${encodeURIComponent(ref)}`);
  const done = rows(page);
  await expect(done).toHaveCount(1);
  await expect(done).toContainText("Paid");
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export", exact: true }).click()]);
  const csvRows = parseCsv(await (await csv.createReadStream()).toArray().then((b) => Buffer.concat(b).toString("utf8")));
  expect(csvRows.slice(1).filter((r) => r.length > 1).map((r) => r[0])).toEqual([invoiceNumber]);
  const [qbo] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export for QuickBooks" }).click()]);
  const qboText = await (await qbo.createReadStream()).toArray().then((b) => Buffer.concat(b).toString("utf8"));
  expect(qboText).toContain(invoiceNumber);
  await expect(page.getByRole("status").filter({ hasText: "File downloaded" })).toBeVisible();
  // Billing marks what it downloads: the card says so on its third line.
  await page.reload();
  await expect(rows(page)).toContainText("In QuickBooks file");

  // The printable invoice reads on a phone.
  await rows(page).getByRole("link", { name: `Open ${invoiceNumber}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(invoiceNumber);
  await expectNoSidewaysScroll(page, "the printable invoice");
});

test("phone: an expense is added, edited and archived in sheets, found with the Filters sheet", async ({ page }) => {
  test.setTimeout(180_000);
  const vendor = unique("QAM-money-vendor");
  await signIn(page, "billing");
  await page.goto("/accounting/expenses");
  await expectNoSidewaysScroll(page, "/accounting/expenses");

  // Add expense: a full sheet; the amount and the gallons take the decimal keyboard; Save is in reach.
  await page.getByRole("link", { name: "Add expense" }).click();
  const add = page.getByRole("dialog", { name: "Add expense" });
  await expect(add).toBeVisible();
  await expect(add.getByLabel("Amount ($)")).toHaveAttribute("inputmode", "decimal");
  await expect(add.getByLabel("Gallons")).toHaveAttribute("inputmode", "decimal");
  await add.getByLabel("Kind").selectOption({ label: "Fuel" });
  await add.getByLabel("Date").fill(OLD_DAY);
  await add.getByLabel("Truck").selectOption({ index: 1 });
  await add.getByLabel("Amount ($)").fill("412.50");
  await add.getByLabel("Gallons").fill("110.25");
  await add.getByLabel("Vendor").fill(vendor);
  await expectInReach(page, add.getByRole("button", { name: "Save" }));
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toHaveCount(0);

  // The Filters sheet: that day only.
  await page.getByRole("button", { name: "Filters" }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByLabel("From", { exact: true }).fill(OLD_DAY);
  await filters.getByLabel("To", { exact: true }).fill(OLD_DAY);
  await expectInReach(page, filters.getByRole("button", { name: "Show results" }));
  await filters.getByRole("button", { name: "Show results" }).click();
  await expect(page).toHaveURL(new RegExp(`from=${OLD_DAY}`));
  await expect(page.getByRole("button", { name: /^Filters, 1 in use$/ })).toBeVisible();
  const card = rows(page).filter({ hasText: vendor });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("$412.50");
  await expect(card).toContainText("110.25 gal");
  await expect(card).toContainText("/gal");
  await expectNoSidewaysScroll(page, "filtered expenses");

  // Edit: the same sheet with its values.
  await card.getByRole("link", { name: /^Edit Fuel of / }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense" });
  await expect(edit.getByLabel("Amount ($)")).toHaveValue("412.50");
  await edit.getByLabel("Amount ($)").fill("420.00");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await expect(rows(page).filter({ hasText: vendor })).toContainText("$420.00");

  // Archive: it leaves the list.
  await rows(page).filter({ hasText: vendor }).getByRole("button", { name: /^Archive Fuel of / }).click();
  await expect(rows(page).filter({ hasText: vendor })).toHaveCount(0);
});

test("phone: a settlement opens full screen, an amount goes on the draft in a sheet, Approve from the sticky bar", async ({ page }) => {
  test.setTimeout(180_000);
  const today = todayIn(ROOM_TZ);
  const week = defaultWeek(today);
  const note = unique("QAM-money bonus");
  await signIn(page, "owner");

  // The driver's Pay: the per-mile rate field takes three decimals on the decimal keyboard (looked at, not changed).
  await page.goto("/drivers?tab=all&q=D-111");
  await rows(page).filter({ hasText: "D-111" }).click({ position: { x: 300, y: 12 } });
  const driver = page.locator("aside[data-detail-view]");
  await expect(driver).toBeVisible();
  await driver.getByRole("link", { name: "Edit pay terms" }).click();
  const terms = page.getByRole("dialog", { name: `Pay terms · ${DRIVER}` });
  await expect(terms.getByLabel("Loaded mile rate ($)")).toHaveAttribute("inputmode", "decimal");
  await terms.getByRole("link", { name: "Close" }).click();
  await expect(terms).toHaveCount(0);
  // A one-off amount for last week from the card (a sheet), so Build has something to settle for him.
  await driver.getByRole("link", { name: "Add amount" }).click();
  const item = page.getByRole("dialog", { name: `Add amount · ${DRIVER}` });
  await item.getByLabel("Kind").selectOption("bonus");
  await item.getByLabel("Date").fill(weekEndOf(week));
  await expect(item.getByLabel("Amount ($)")).toHaveAttribute("inputmode", "decimal");
  await item.getByLabel("Amount ($)").fill("40.00");
  await item.getByLabel("Note").fill(`${note} card`);
  await expectInReach(page, item.getByRole("button", { name: "Save" }));
  await item.getByRole("button", { name: "Save" }).click();
  await expect(item).toHaveCount(0);

  // Last week on Payroll: the chosen week is in the middle of the strip.
  await page.goto(`/payroll?week=${week}`);
  await expectNoSidewaysScroll(page, "/payroll");
  const chosen = page.getByRole("navigation", { name: "Weeks" }).locator('[aria-current="page"]');
  await expect(chosen).toBeVisible();
  const vp = page.viewportSize()!;
  const cb = (await chosen.boundingBox())!;
  expect(Math.abs(cb.x + cb.width / 2 - vp.width / 2)).toBeLessThan(40);

  // A rerun's live settlement of D-111 is voided first (the Void form is a sheet).
  await page.goto(`/payroll?week=${week}&tab=all`);
  const old = rows(page).filter({ hasText: DRIVER }).filter({ hasNotText: "Void" });
  if ((await old.count()) > 0) {
    await old.first().click();
    const bar = page.locator("[data-settlement-actions]");
    await bar.getByRole("button", { name: "Void" }).click();
    const sheet = page.getByRole("dialog", { name: /^Void ST-/ });
    await sheet.getByLabel("Note").fill("QAM-money rerun");
    await sheet.getByRole("button", { name: "Void settlement" }).click();
    // The sheet (its own h2) closes; then the settlement's heading says Void.
    await expect(sheet).toHaveCount(0);
    await expect(page.locator("aside[data-detail-view]").getByRole("heading", { level: 2 })).toContainText("Void");
    await page.goto(`/payroll?week=${week}&tab=all`);
  }
  await page.getByRole("button", { name: "Build settlements" }).click();
  await expect(page.getByRole("status").filter({ hasText: /built|Nothing new/ })).toBeVisible();
  await page.goto(`/payroll?week=${week}&tab=draft`);
  const card = rows(page).filter({ hasText: DRIVER });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Draft");
  await expect(card).toContainText("Driver pay");

  // A tap anywhere on the card opens it full screen; its actions stick to the bottom of the screen.
  const cbox = (await card.boundingBox())!;
  await card.click({ position: { x: cbox.width - 24, y: cbox.height - 10 } });
  await expect(page).toHaveURL(/[?&]id=/);
  const view = page.locator("aside[data-detail-view]");
  await expect(view).toBeVisible();
  expect((await view.boundingBox())!.width).toBeGreaterThan(vp.width - 2);
  const bar = page.locator("[data-settlement-actions]");
  await expectInReach(page, bar.getByRole("button", { name: "Approve" }));
  await expectInReach(page, bar.getByRole("link", { name: "Print sheet" }));

  // Add amount: a full sheet, the decimal keyboard, Add in reach.
  await bar.getByRole("button", { name: "Add amount" }).click();
  const add = page.getByRole("dialog", { name: /^Add amount to ST-/ });
  await expect(add).toHaveAttribute("data-sheet", "full");
  await add.getByLabel("Kind").selectOption("bonus");
  await add.getByLabel("Date").fill(weekEndOf(week));
  await expect(add.getByLabel("Amount ($)")).toHaveAttribute("inputmode", "decimal");
  await add.getByLabel("Amount ($)").fill("25.50");
  await add.getByLabel("Note").fill(note);
  await expectInReach(page, add.getByRole("button", { name: "Add", exact: true }));
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(view.getByRole("list", { name: "Amount lines" })).toContainText(note);
  await expect(add).toHaveCount(0);

  // Approve from the bar.
  await bar.getByRole("button", { name: "Approve" }).click();
  await expect(view.getByRole("heading", { level: 2 })).toContainText("Approved");
  await expectInReach(page, page.locator("[data-settlement-actions]").getByRole("button", { name: "Mark paid" }));

  // Back returns to the list.
  await view.getByRole("link", { name: "Back" }).click();
  await expect(page).not.toHaveURL(/[?&]id=/);
  await expect(rows(page).first()).toBeVisible();
});

test("phone: Reports Overview periods and the Trucks breakdown sorted in a sheet; Stats ranges with every chart inside its card", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, "owner");
  await page.goto("/reports");
  await expectNoSidewaysScroll(page, "/reports");
  const periods = page.getByRole("navigation", { name: "Period" });
  await periods.getByRole("link", { name: "Last 90 days" }).click();
  await expect(periods.getByRole("link", { name: "Last 90 days" })).toHaveAttribute("aria-current", "page");
  // KPI tiles two by two.
  const tiles = page.getByRole("region", { name: "Indicators" }).locator("section");
  const [a, b] = [(await tiles.nth(0).boundingBox())!, (await tiles.nth(1).boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  // The trend chart's phone drawing fits the width.
  const trend = page.locator('svg[data-drawing="phone"]').first();
  await expect(trend).toBeVisible();
  expect((await trend.boundingBox())!.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  await page.getByRole("navigation", { name: "Breakdown" }).getByRole("link", { name: "Trucks" }).click();
  await expect(page).toHaveURL(/by=trucks/);
  await page.getByRole("button", { name: /^Sort by / }).click();
  const sheet = page.getByRole("dialog", { name: "Sort by" });
  await sheet.getByRole("link", { name: "Net" }).click();
  await expect(page).toHaveURL(/sort=-net/);
  await expect(page.getByRole("button", { name: "Sort by Net ↓" })).toBeVisible();
  // Each truck a card: its name, revenue and net on the first line; the Total card first.
  const table = page.getByRole("table", { name: "Trucks" });
  await expect(table.locator("tfoot")).toContainText("Total");
  const tfoot = (await table.locator("tfoot").boundingBox())!;
  const first = (await table.locator("tbody tr").first().boundingBox())!;
  expect(tfoot.y).toBeLessThan(first.y);
  // The first line: the truck, its revenue and its net (the "Net" word is the cell's ::before).
  const line = await table.locator("tbody tr").first().evaluate((tr) => {
    const cells = [...tr.children] as HTMLElement[];
    const top = (e: HTMLElement) => Math.round(e.getBoundingClientRect().top);
    const net = cells.find((c) => getComputedStyle(c, "::before").content.includes("Net"));
    return { name: top(cells[0]), net: net ? top(net) : -1 };
  });
  expect(Math.abs(line.net - line.name)).toBeLessThan(8);
  await expectNoSidewaysScroll(page, "Trucks breakdown");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export", exact: true }).click()]);
  expect(file.suggestedFilename()).toMatch(/\.csv$/);

  // Stats: the range chips; every chart's drawing inside its card, the desktop one hidden.
  await page.getByRole("navigation", { name: "Reports views" }).getByRole("link", { name: "Stats" }).click();
  await expect(page).toHaveURL(/\/reports\/stats/);
  for (const n of [26, 52]) {
    await page.getByRole("navigation", { name: "Weeks" }).getByRole("link", { name: `${n} weeks` }).click();
    await expect(page.getByRole("navigation", { name: "Weeks" }).getByRole("link", { name: `${n} weeks` })).toHaveAttribute("aria-current", "page");
    await expectNoSidewaysScroll(page, `Stats, ${n} weeks`);
    const sizes = await page.locator("section[data-chart]").evaluateAll((cards) =>
      cards.map((c) => {
        const card = c.getBoundingClientRect();
        const svg = c.querySelector('svg[data-drawing="phone"]');
        const desk = c.querySelector('svg[data-drawing="desktop"]');
        return { id: c.getAttribute("data-chart"), card: card.width, svg: svg ? svg.getBoundingClientRect().width : -1, desk: desk ? desk.getBoundingClientRect().width : 0 };
      }),
    );
    expect(sizes.length).toBeGreaterThan(10);
    for (const s of sizes) {
      expect(s.desk, `${s.id}: the desktop drawing is hidden on a phone`).toBe(0);
      expect(s.svg, `${s.id}: wider than its card`).toBeLessThanOrEqual(s.card);
    }
  }
  const custom = page.getByRole("form", { name: "Custom weeks" });
  await custom.getByLabel("From").fill("2026-09-01");
  await custom.getByLabel("To").fill("2026-10-31");
  await custom.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/from=2026-09-01/);
  const day = page.getByRole("form", { name: "Day" });
  await day.getByLabel("Day").fill("2026-11-02");
  await day.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("heading", { name: /^Trucks by hour, Nov 2, 2026/ })).toBeVisible();
  const exp = page.getByRole("link", { name: "Export Weekly total miles" });
  await expect(exp).toBeVisible();
  expect((await exp.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
