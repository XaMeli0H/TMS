// The phone version of the "misc" screens (docs/mobile.md), on the "phone" project (iPhone 15 Pro):
// Safety papers and accidents, Maintenance, Import, Settings (team rights, company, accounting,
// telematics, profile), Teams and the platform's Rooms. Each screen: no sideways scrolling, a record
// opened full screen, the main action run end to end with its primary button in reach.
// What it creates carries "QAM-misc" and a unique part: a Safety paper (archived at the end), an
// accident (closed), a repair order on a trailer (taken to Completed), two trailers by import (undone
// at the end), an invited member, and a room with one module switched off.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { todayIn } from "../../src/lib/format/datetime";
import { fillDateTime, menuItemName, menuItemsFor, signIn, standingOf, unique, uniqueEmail, type Who } from "../helpers";

const TZ = "America/Chicago";
const rows = (page: Page) => page.locator("tr[data-row]");
const recordView = (page: Page) => page.locator("aside[data-detail-view]");
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Neither the page nor <main> scrolls sideways. */
async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { doc: document.documentElement.scrollWidth, vw: window.innerWidth, main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null };
  });
  expect(m.doc, `${what}: the page is wider than the screen`).toBeLessThanOrEqual(m.vw);
  if (m.main) expect(m.main.scroll, `${what}: <main> scrolls sideways`).toBeLessThanOrEqual(m.main.client);
}

/** The element is on screen, whole, and at least 44px tall: a thumb reaches it without scrolling. Measured once a sheet's slide-in has settled. */
async function expectInReach(page: Page, el: Locator): Promise<void> {
  await expect(el).toBeVisible();
  const vp = page.viewportSize()!;
  await expect.poll(async () => {
    const box = await el.boundingBox();
    return !!box && box.y >= 0 && box.y + box.height <= vp.height;
  }).toBe(true);
  expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
}

/** A card row opens its record full screen; Back returns to the list. */
async function openFirstCard(page: Page): Promise<Locator> {
  const row = rows(page).first();
  await expect(row).toBeVisible();
  const box = (await row.boundingBox())!;
  await row.click({ position: { x: box.width - 24, y: 12 } });
  await expect(page).toHaveURL(/[?&]id=/);
  const view = recordView(page);
  await expect(view).toBeVisible();
  const viewBox = (await view.boundingBox())!;
  expect(viewBox.width).toBeGreaterThan(page.viewportSize()!.width - 2);
  return view;
}

test("phone: a Safety paper is added from a sheet and shows its state on its card", async ({ page }) => {
  const title = unique("QAM-misc paper");
  const today = todayIn(TZ);
  await signIn(page, "owner");
  await page.goto("/safety");
  await expectNoSidewaysScroll(page, "/safety");
  // The section switch sits under the bar on a phone; the title keeps its room.
  const sections = page.getByRole("navigation", { name: "Safety sections" });
  await expect(sections).toBeVisible();
  await expect(sections.getByRole("link", { name: "Accidents" })).toHaveCSS("min-height", "44px");

  await page.getByRole("link", { name: "Add paper" }).click();
  const sheet = page.getByRole("dialog", { name: "Add paper" });
  await expect(sheet).toHaveAttribute("data-sheet", "full");
  await sheet.getByLabel("Driver or unit").selectOption({ label: "Kevin Brandt · D-106" });
  await sheet.getByLabel("Paper").selectOption({ label: "Other" });
  await sheet.getByLabel("Expires").fill(plusDays(today, 10));
  await sheet.getByLabel("Name").fill(title);
  await expectInReach(page, sheet.getByRole("button", { name: "Save" }));
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);

  await page.goto(`/safety?tab=all&q=${encodeURIComponent(title)}`);
  await expect(rows(page)).toHaveCount(1);
  // The card: who and the paper, then the date and its state.
  await expect(rows(page).first().locator('td[data-phone="primary"]').first()).toBeVisible();
  await expect(rows(page).first()).toContainText(title);
  await expect(rows(page).first()).toContainText("Expires in 10 days");
  await expectNoSidewaysScroll(page, "/safety search");

  // Its record, full screen; archived again so the list stays as seeded.
  const view = await openFirstCard(page);
  await expect(view).toContainText(title);
  await view.getByRole("link", { name: "Archive" }).click();
  const confirm = page.getByRole("dialog", { name: new RegExp(`^Archive ${title}`) });
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(confirm).toHaveCount(0);
});

test("phone: an accident is recorded and closed with its note", async ({ page }) => {
  const what = unique("QAM-misc accident at the yard gate");
  const yesterday = plusDays(todayIn(TZ), -1);
  await signIn(page, "owner");
  await page.goto("/safety/accidents");
  await expectNoSidewaysScroll(page, "/safety/accidents");
  await page.getByRole("link", { name: "New accident" }).click();
  const sheet = page.getByRole("dialog", { name: "New accident" });
  await fillDateTime(sheet.getByLabel("Date and time (Central time)"), `${yesterday}T08:15`);
  await sheet.getByLabel("Driver", { exact: true }).selectOption({ label: "Kevin Brandt · D-106" });
  await sheet.getByLabel("City", { exact: true }).fill("Joliet");
  await sheet.getByLabel("State", { exact: true }).selectOption("IL");
  await sheet.getByLabel("What happened").fill(what);
  await sheet.getByLabel("Damage estimate ($)").fill("1,250");
  await expectInReach(page, sheet.getByRole("button", { name: "Save" }));
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);

  const view = recordView(page);
  await expect(view.getByRole("heading", { level: 2, name: /^Accident on / })).toBeVisible();
  await expect(view).toContainText(what);
  await expectInReach(page, view.getByRole("link", { name: "Close accident" }));
  await view.getByRole("link", { name: "Close accident" }).click();
  const close = page.getByRole("dialog", { name: /^Close accident on / });
  // The closing note is required: refused without it, in the sheet.
  await close.getByRole("button", { name: "Close accident" }).click();
  await expect(close).toContainText("Add a closing note.");
  await close.getByLabel("Closing note").fill("QAM-misc: settled with the other driver's insurer.");
  await expectInReach(page, close.getByRole("button", { name: "Close accident" }));
  await close.getByRole("button", { name: "Close accident" }).click();
  await expect(close).toHaveCount(0);
  await expect(recordView(page)).toContainText("Closed");
  await expect(recordView(page).getByRole("button", { name: "Reopen" })).toBeVisible();
});

test("phone: a repair is reported from Maintenance and taken to Completed", async ({ page }) => {
  const problem = unique("QAM-misc door seal torn");
  const today = todayIn(TZ);
  await signIn(page, "owner");
  await page.goto("/maintenance");
  await expectNoSidewaysScroll(page, "/maintenance");
  // Card rows; the filters in a sheet.
  await page.getByRole("button", { name: "Filters" }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await expect(filters.getByLabel("Unit")).toBeVisible();
  await filters.getByRole("link", { name: "Close" }).or(filters.getByRole("button", { name: "Close" })).first().click();
  await expect(filters).toHaveCount(0);

  await page.getByRole("link", { name: "Report a problem" }).click();
  const sheet = page.getByRole("dialog", { name: "Report a problem" });
  await sheet.getByLabel("Unit").selectOption({ label: "Trailer 27735" });
  await sheet.getByLabel("Problem").fill(problem);
  await sheet.getByLabel("Planned date").fill(today);
  await expectInReach(page, sheet.getByRole("button", { name: "Save" }));
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);

  const view = recordView(page);
  await expect(view.getByRole("heading", { level: 2 })).toContainText("Reported");
  await view.getByRole("button", { name: "Schedule" }).click();
  await expect(view.getByRole("heading", { level: 2 })).toContainText("Scheduled");
  await view.getByRole("button", { name: "Start service" }).click();
  await expect(view.getByRole("heading", { level: 2 })).toContainText("In service");
  await view.getByRole("button", { name: "Complete" }).click();
  const roNumber = /RO-\d{4}-\d{4,}/.exec(await view.getByRole("heading", { level: 2 }).innerText())![0];
  const complete = view.getByRole("form", { name: `Complete ${roNumber}` });
  // Every cost field takes the decimal keyboard; all errors come back together.
  await expect(complete.getByLabel("Parts ($)")).toHaveAttribute("inputmode", "decimal");
  await expect(complete.getByLabel("Labor ($)")).toHaveAttribute("inputmode", "decimal");
  await complete.getByLabel("Parts ($)").fill("abc");
  await complete.getByLabel("Labor ($)").fill("xyz");
  await complete.getByRole("button", { name: "Complete repair" }).click();
  await expect(complete.getByLabel("Parts ($)")).toHaveAttribute("aria-invalid", "true");
  await expect(complete.getByLabel("Labor ($)")).toHaveAttribute("aria-invalid", "true");
  await complete.getByLabel("Parts ($)").fill("84.20");
  await complete.getByLabel("Labor ($)").fill("60");
  await complete.getByRole("button", { name: "Complete repair" }).click();
  await expect(view.getByRole("heading", { level: 2 })).toContainText("Completed");
  await expect(view).toContainText("$144.20");

  // Back to the list: the card row shows the number, the unit and the state.
  await view.getByRole("link", { name: "Back" }).click();
  await page.goto(`/maintenance?tab=all&q=${encodeURIComponent(problem)}`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText(roNumber);
  await expect(rows(page).first()).toContainText("Completed");
  await expectNoSidewaysScroll(page, "/maintenance search");
});

test("phone: a CSV of trailers is checked, a cell fixed in place, applied, and undone from History", async ({ page }) => {
  test.slow();
  const id = Date.now().toString(36).toUpperCase().slice(-6);
  const [a, b, c] = ["A", "B", "C"].map((x) => `QAM-MISC-${x}${id}`);
  const fileName = `qam-misc-${id}.csv`;
  await signIn(page, "owner");
  await page.goto("/import");
  await expectNoSidewaysScroll(page, "/import");
  // The download links are full-width rows; the file picker is large.
  await expect(page.getByRole("link", { name: "Download your data: Trailers" })).toHaveCSS("min-height", "44px");
  const picker = page.locator("#import-file");
  expect((await picker.boundingBox())!.width).toBeGreaterThan(page.viewportSize()!.width - 60);

  // Two new trailers (one with a length to fix) and one unit twice: a conflict.
  const csv = `Unit,Type,Length (ft)\r\n${a},Dry van,abc\r\n${b},Reefer,53\r\n${c},Flatbed,48\r\n${c},Flatbed,48\r\n`;
  await picker.setInputFiles({ name: fileName, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Upload and check" }).click();
  const preview = page.getByRole("form", { name: "Preview" });
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expectNoSidewaysScroll(page, "import preview");
  await expect(preview.locator('tr[data-row="2"]')).toHaveAttribute("data-label", "error");
  await expect(preview.locator('tr[data-row="4"]')).toHaveAttribute("data-label", "conflict");

  // The counts are chips that filter the rows.
  const chips = preview.getByRole("group", { name: "Show rows by result" });
  await chips.getByRole("button", { name: /Conflict/ }).click();
  await expect(preview.locator('tr[data-row="3"]')).toBeHidden();
  await expect(preview.locator('tr[data-row="4"]')).toBeVisible();
  await chips.getByRole("button", { name: /Conflict/ }).click();
  await expect(preview.locator('tr[data-row="3"]')).toBeVisible();

  // Fix the cell in place, check again: row 2 becomes new.
  const fix = preview.getByLabel("Row 2 · Length (ft)");
  await fix.fill("48");
  await preview.getByRole("button", { name: "Check again" }).click();
  await expect(preview.locator('tr[data-row="2"]')).toHaveAttribute("data-label", "new", { timeout: 60_000 });

  // Apply is in reach from anywhere in the list (a sticky bar).
  const applyButton = page.getByRole("button", { name: "Apply chosen rows" });
  await expectInReach(page, applyButton);
  await expectInReach(page, page.getByRole("button", { name: "Cancel" }));
  await applyButton.click();
  await expect(page.locator("[data-import-result]")).toHaveText("2 created · 2 conflicts", { timeout: 120_000 });
  await expectNoSidewaysScroll(page, "import result");

  // History: a card with Undo, its question in a sheet.
  await page.getByRole("link", { name: "Import history" }).click();
  await expect(page).toHaveURL(/\/import\/runs$/);
  await expectNoSidewaysScroll(page, "/import/runs");
  const run = page.locator("tr[data-run]").filter({ hasText: fileName });
  await expect(run.getByRole("link", { name: fileName })).toBeVisible();
  await run.getByRole("button", { name: "Undo" }).click();
  const sheet = page.getByRole("dialog", { name: "Undo this upload?" });
  await expect(sheet).toBeVisible();
  await expectInReach(page, sheet.getByRole("button", { name: "Undo upload" }));
  await sheet.getByRole("button", { name: "Undo upload" }).click();
  await expect(run.locator("[data-undo-result]")).toContainText("2 archived", { timeout: 60_000 });
});

test("phone: a member is invited with a preset, the rights as segmented rows", async ({ page }) => {
  const email = uniqueEmail("qam-misc");
  await signIn(page, "owner");
  await page.goto("/settings/team");
  await expectNoSidewaysScroll(page, "/settings/team");
  await page.getByRole("link", { name: /Invite/ }).first().click();
  const sheet = page.getByRole("dialog", { name: "Invite member" });
  await sheet.getByLabel("Email").fill(email);
  await sheet.getByLabel("Full name").fill("QAM-misc Member");
  await sheet.getByRole("group", { name: "Start from a role" }).getByRole("button", { name: "Dispatcher" }).click();
  await expect(sheet.getByLabel("Title")).toHaveValue("Dispatcher");
  // Each module is a row with None, View and Edit as 44px parts; the preset chose them.
  await expect(sheet.getByRole("radio", { name: "Loads: Edit" })).toBeChecked();
  const segment = sheet.locator("label").filter({ has: page.getByRole("radio", { name: "Trucks: Edit" }) });
  const segBox = (await segment.boundingBox())!;
  expect(segBox.height).toBeGreaterThanOrEqual(44);
  expect(segBox.width).toBeGreaterThanOrEqual(44);
  await segment.click();
  await expect(sheet.getByRole("radio", { name: "Trucks: Edit" })).toBeChecked();
  // Edit on Settings and team gives full access: the warning shows right under that row.
  const admin = sheet.locator("label").filter({ has: page.getByRole("radio", { name: /^Settings.*: Edit$/ }) });
  await admin.click();
  const warning = sheet.locator("tbody p[aria-live]");
  await expect(warning).toBeVisible();
  const vp = page.viewportSize()!;
  const wBox = (await warning.boundingBox())!;
  expect(wBox.y + wBox.height).toBeLessThanOrEqual(vp.height);
  await sheet.locator("label").filter({ has: page.getByRole("radio", { name: /^Settings.*: None$/ }) }).click();
  await expect(warning).toHaveCount(0);

  await expectInReach(page, sheet.getByRole("button", { name: "Invite" }));
  await sheet.getByRole("button", { name: "Invite" }).click();
  await expect(sheet).toContainText("QAM-misc Member was invited.", { timeout: 30_000 });
});

test("phone: the platform admin creates a room and switches a module off", async ({ page }) => {
  const room = unique("QAM-misc room");
  await signIn(page, "platform");
  await page.goto("/platform/rooms");
  await expectNoSidewaysScroll(page, "/platform/rooms");
  await page.getByRole("link", { name: "New room" }).first().click();
  const sheet = page.getByRole("dialog", { name: "New room" });
  await sheet.getByLabel("Room name").fill(room);
  await expectInReach(page, sheet.getByRole("button", { name: "Create room" }));
  await sheet.getByRole("button", { name: "Create room" }).click();
  await expect(sheet).toContainText(`${room} was created.`);
  await sheet.getByRole("link", { name: "Open room card" }).click();

  const view = recordView(page);
  await expect(view.getByRole("heading", { level: 2 })).toContainText(room);
  await expectNoSidewaysScroll(page, "room card");
  // The modules are a one-column list of 44px rows.
  const reports = view.getByRole("checkbox", { name: /^Reports/ });
  const row = view.locator("label").filter({ has: page.getByRole("checkbox", { name: /^Reports/ }) });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await row.click();
  await expect(reports).not.toBeChecked();
  await view.getByRole("button", { name: "Save" }).click();
  await expect(view.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await page.reload();
  await expect(recordView(page).getByRole("checkbox", { name: /^Reports/ })).not.toBeChecked();
});

test("phone: the Teams list opens a team full screen", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/drivers/teams");
  await expectNoSidewaysScroll(page, "/drivers/teams");
  await expect(rows(page).first()).toContainText(/\d+ drivers?/);
  const view = await openFirstCard(page);
  await expect(view.getByRole("heading", { level: 2 })).toBeVisible();
  await view.getByRole("link", { name: "Back" }).click();
  await expect(recordView(page)).toHaveCount(0);
});

test("phone: Settings pages and the profile fit a phone", async ({ page }) => {
  await signIn(page, "owner");
  for (const path of ["/settings/company", "/settings/accounting", "/settings/telematics", "/settings/profile"]) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await expectNoSidewaysScroll(page, path);
  }
  // The theme choice: three 44px parts.
  const theme = page.getByRole("radiogroup", { name: "Theme" });
  for (const label of await theme.locator("label").all()) expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

for (const who of ["owner", "dispatch", "accounting", "platform"] as const satisfies readonly Who[]) {
  test(`phone: every page in the menu of ${who} fits the screen`, async ({ page }) => {
    test.slow();
    await signIn(page, who);
    await page.goto("/menu");
    const menu = page.getByRole("navigation", { name: "Menu" });
    const labels = menuItemsFor(standingOf(who));
    expect(labels.length).toBeGreaterThan(0);
    const hrefs: string[] = [];
    for (const label of labels) hrefs.push((await menu.getByRole("link", { name: menuItemName(label) }).getAttribute("href"))!);
    for (const href of ["/menu", ...hrefs]) {
      await page.goto(href);
      await expect(page.locator("main")).toBeVisible();
      await expectNoSidewaysScroll(page, `${who} ${href}`);
    }
  });
}
