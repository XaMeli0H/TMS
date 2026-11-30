// Payroll end to end (Phase 10): pay terms and a one-off amount from a
// driver's card; last week's settlement built, a line added and removed,
// approved, marked paid and sent, printed; the week's cards, tabs, export and
// combined print; a person without the payroll right; another room.
//
// Against the production build and the seeded stack: the seed
// (scripts/seed-data/payroll.ts) gives Demo Carrier's drivers pay terms (not
// D-110), settles every week of delivered loads before today's in every
// state, and leaves D-111 (suspended, no loads) with terms and nothing to
// pay.
//
// Reruns, and any order of the spec files: D-111's live settlement of last
// week, if a run left one, is voided first; every amount carries a unique
// note; the totals checked are the settlement's own.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { HISTORY_LOADS } from "../scripts/seed-data/history";
import { addDays } from "../scripts/seed-data/master-data";
import { todayIn, zonedTimeToUtc } from "../src/lib/format/datetime";
import { defaultWeek, weekEndOf, weekLabel, weekOfInstant } from "../src/lib/payroll/week";
import { expectRefused, HOMES, parseCsv, signIn, unique, watchPage } from "./helpers";

const ROOM_TZ = "America/Chicago";
const DRIVER = "Hector Salinas"; // D-111

const rows = (page: Page) => page.locator("tr[data-row]");
const panel = (page: Page, name: string | RegExp) => page.getByRole("complementary", { name });
const stPanel = (page: Page) => panel(page, /^ST-\d{4}-\d{4,}/);

async function driverCard(page: Page, number: string, name: string): Promise<Locator> {
  await page.goto(`/drivers?tab=all&q=${number}`);
  const row = rows(page).filter({ hasText: number });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  const card = panel(page, new RegExp(`^${name}`));
  await expect(card).toBeVisible();
  return card;
}

async function expectState(page: Page, label: string): Promise<void> {
  await expect(stPanel(page).getByRole("heading", { level: 2 })).toContainText(label);
}

test("an amount from the driver's card goes on last week's settlement, which is approved, paid, sent and printed", async ({ page }) => {
  const health = watchPage(page);
  const today = todayIn(ROOM_TZ);
  const week = defaultWeek(today);
  const bonusNote = `${unique("E2E")} safety bonus`;
  const fineNote = `${unique("E2E")} late log`;
  await signIn(page, "owner");

  // The driver's card: his terms, edited; a bonus dated last week's Monday.
  let card = await driverCard(page, "D-111", DRIVER);
  const pay = card.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Pay" }) });
  await expect(pay).toContainText("Per mile");
  await pay.getByRole("link", { name: "Edit pay terms" }).click();
  const terms = page.getByRole("dialog", { name: `Pay terms · ${DRIVER}` });
  await terms.getByLabel("Loaded mile rate ($)").fill("0.6x");
  await terms.getByRole("button", { name: "Save" }).click();
  await expect(terms.getByText("Enter a rate with up to three decimals, for example 0.625.")).toBeVisible();
  // Owner decision 2026-11-17: a rate may have a fraction of a cent, never more than three decimals.
  await terms.getByLabel("Loaded mile rate ($)").fill("0.6125");
  // The same sentence is already on screen from the first refusal: wait for this save's own answer before typing again.
  const refused = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/drivers");
  await terms.getByRole("button", { name: "Save" }).click();
  await refused;
  await expect(terms.getByText("Enter a rate with up to three decimals, for example 0.625.")).toBeVisible();
  await expect(terms.getByLabel("Loaded mile rate ($)")).toHaveValue("0.6125");
  await terms.getByLabel("Loaded mile rate ($)").fill("0.615");
  await terms.getByRole("button", { name: "Save" }).click();
  await expect(terms).toHaveCount(0);
  card = panel(page, new RegExp(`^${DRIVER}`));
  await expect(card).toContainText("$0.615/mi loaded");
  await card.getByRole("link", { name: "Add amount" }).click();
  const add = page.getByRole("dialog", { name: `Add amount · ${DRIVER}` });
  await add.getByLabel("Kind").selectOption("bonus");
  await add.getByLabel("Date").fill(weekEndOf(week));
  await add.getByLabel("Amount ($)").fill("75.00");
  await add.getByLabel("Note").fill(bonusNote);
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toHaveCount(0);
  await expect(panel(page, new RegExp(`^${DRIVER}`)).getByRole("list", { name: "Waiting amounts" })).toContainText("Bonus");

  // Last week on Payroll: a rerun's live settlement of D-111 is voided first.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Payroll" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Payroll" })).toBeVisible();
  await expect(page.getByRole("link", { name: weekLabel(week) })).toHaveAttribute("aria-current", "page");
  const old = rows(page).filter({ hasText: DRIVER }).filter({ hasNotText: "Void" });
  if ((await old.count()) > 0) {
    await old.getByRole("link", { name: DRIVER }).click();
    await stPanel(page).getByRole("button", { name: "Void" }).click();
    await stPanel(page).getByLabel("Note").fill("E2E rerun");
    await stPanel(page).getByRole("button", { name: "Void settlement" }).click();
    await expectState(page, "Void");
  }
  await expect(page.getByRole("region", { name: "Not built yet" })).toContainText(DRIVER);
  await page.getByRole("button", { name: "Build settlements" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\d+ built/ })).toBeVisible();
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: /^Draft/ }).click();
  await rows(page).filter({ hasText: DRIVER }).getByRole("link", { name: DRIVER }).click();
  await expectState(page, "Draft");
  const st = stPanel(page);
  await expect(st.getByRole("list", { name: "Amount lines" })).toContainText(bonusNote);
  await expect(st.getByText("No delivered loads this week.")).toBeVisible();

  // A fine on the draft, then off again: the settlement goes back to what it was.
  const net = async () => (await st.locator("dt", { hasText: /^Settlement$/ }).locator("xpath=following-sibling::dd[1]").innerText()).trim();
  const before = await net();
  await st.getByRole("button", { name: "Add amount" }).click();
  await st.getByLabel("Kind").selectOption("fine");
  await st.getByLabel("Amount ($)").fill("10.00");
  await st.getByLabel("Note").fill(fineNote);
  await st.getByRole("button", { name: "Add", exact: true }).click();
  await expect(st.getByRole("list", { name: "Amount lines" })).toContainText(fineNote);
  await expect.poll(net).not.toBe(before);
  await st.getByRole("button", { name: /^Remove Fine/ }).click();
  await expect(st.getByRole("list", { name: "Amount lines" })).not.toContainText(fineNote);
  await expect.poll(net).toBe(before);

  // Approve, pay (a day inside the week is refused), mark sent.
  await st.getByRole("button", { name: "Approve" }).click();
  await expectState(page, "Approved");
  await st.getByRole("button", { name: "Mark paid" }).click();
  await st.getByLabel("Paid on").fill(weekEndOf(week));
  await st.getByRole("button", { name: "Save payment" }).click();
  await expect(st.getByText("Use a payment date after the week ends, through today.")).toBeVisible();
  await st.getByLabel("Paid on").fill(today);
  await st.getByLabel("Method").selectOption("check");
  await st.getByLabel("Payment number").fill("4411");
  await st.getByRole("button", { name: "Save payment" }).click();
  await expectState(page, "Paid");
  await expect(st).toContainText("Check · 4411");
  await st.getByRole("button", { name: "Mark sent" }).click();
  await expect(st.locator("dt", { hasText: /^Sent$/ })).toBeVisible();
  const number = (await st.getByRole("heading", { level: 2 }).innerText()).split(/\s/)[0];

  // The printed sheet.
  await st.getByRole("link", { name: "Print sheet" }).click();
  const sheet = page.getByRole("article", { name: `Settlement ${number}` });
  await expect(sheet.getByRole("heading", { level: 1 })).toContainText(number);
  await expect(sheet).toContainText(DRIVER);
  await expect(sheet).toContainText(bonusNote);
  await expect(sheet).toContainText("Net pay");
  await expect(sheet.getByRole("status")).toContainText("Paid");
  await page.getByRole("link", { name: "Back to payroll" }).click();
  await expect(stPanel(page)).toBeVisible();

  // The driver's card: the fine waits again (and is removed there); the settlement is listed.
  card = await driverCard(page, "D-111", DRIVER);
  await expect(card.getByRole("list", { name: "Settlements" })).toContainText(number);
  const waiting = card.getByRole("list", { name: "Waiting amounts" });
  await expect(waiting).toContainText("Fine");
  await waiting.getByRole("listitem").filter({ hasText: "Fine" }).first().getByRole("button", { name: /^Remove/ }).click();
  await expect(card.getByRole("list", { name: "Waiting amounts" }).getByText("Fine")).toHaveCount(0);
  health.expectClean();
});

test("the week's cards, tabs, export and combined print", async ({ page }) => {
  const health = watchPage(page);
  const week = defaultWeek(todayIn(ROOM_TZ));
  await signIn(page, "accounting");
  await page.goto("/payroll");
  const weeks = page.getByRole("navigation", { name: "Weeks" });
  await expect(weeks.getByRole("link", { name: /^Week #\d+ · \d\d\/\d\d\/\d{4} – \d\d\/\d\d\/\d{4} · Due \d\d\/\d\d\/\d{4}$/ })).toHaveCount(6);
  await expect(weeks.getByRole("link", { name: weekLabel(week) })).toHaveAttribute("aria-current", "page");
  const tabs = page.getByRole("navigation", { name: "Views" }).getByRole("link");
  await expect(tabs).toHaveText([/^Draft\d+$/, /^Approved\d+$/, /^Paid\d+$/, /^All\d+$/]);
  await expect(page.getByRole("columnheader")).toHaveText([
    "Settlement #", "Driver #", "Driver", "Status", "Type", "$/mi", "Miles", "% loaded", "% empty", "Linehaul", "Detention", "Fuel surcharge", "Driver pay", "Adjustments", "Settlement", "Settlement date", "Sent",
  ]);
  expect(await rows(page).count()).toBeGreaterThan(0);
  // QA MON-4: at 1280 px the state and the week strip's controls stay on screen.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("columnheader", { name: "Status" })).toBeInViewport();
  await expect(weeks.getByRole("link", { name: "Older weeks" })).toBeInViewport();
  await expect(page.getByText(/^\d+ settlements? · Driver pay \$[\d,.]+ · Settlement −?\$[\d,.]+( · \d+ void)?$/)).toBeVisible();

  const href = await page.getByRole("link", { name: "Export" }).getAttribute("href");
  expect(href).toContain(`/payroll/export?week=${week}`);
  const csv = await page.request.get(href!);
  expect(csv.status()).toBe(200);
  const table = parseCsv(await csv.text());
  expect(table[0].slice(0, 4)).toEqual(["Driver number", "Driver", "Type", "$/mi"]);
  expect(table[0]).toEqual(expect.arrayContaining(["Settlement", "Settlement date", "Sent"]));
  expect(table.length - 1).toBe(await rows(page).count());

  await page.getByRole("link", { name: "Print week" }).click();
  await expect(page).toHaveURL(new RegExp(`/payroll/sheets\\?week=${week}`));
  expect(await page.getByRole("article").count()).toBeGreaterThan(0);

  // Older weeks page back; the oldest seeded weeks are paid.
  await page.goto("/payroll");
  await weeks.getByRole("link", { name: "Older weeks" }).click();
  await expect(weeks.getByRole("link", { name: weekLabel(week) })).toHaveCount(0);
  health.expectClean();
});

test("a person without the payroll right has no menu item, no page and no Pay on a driver's card", async ({ page }) => {
  await signIn(page, "dispatch");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Payroll" })).toHaveCount(0);
  await expectRefused(page, "/payroll", { redirectTo: HOMES.dispatch });
  const csv = await page.request.get("/payroll/export", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  const card = await driverCard(page, "D-111", DRIVER);
  await expect(card.getByRole("heading", { level: 3, name: "Pay" })).toHaveCount(0);
});

test("another room's owner sees only their own settlements", async ({ page }) => {
  await signIn(page, "otherOwner");
  await page.goto("/payroll?tab=all");
  await expect(page.getByRole("heading", { level: 1, name: "Payroll" })).toBeVisible();
  await expect(page.getByText(DRIVER)).toHaveCount(0);
  await expect(page.getByText("Andre Whitlock")).toHaveCount(0);
});

// Dispatchers (2026-11-30): the seed's team load (D-101 with D-120 in the co seat) was
// settled in its week; each driver's settlement has a line for it, by their own terms. Only reads.
test("the team load is a line on both drivers' settlements of its week", async ({ page }) => {
  const team = HISTORY_LOADS.demo.find((l) => l.coDriver)!;
  await signIn(page, "owner");
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(team.ref)}`);
  await expect(rows(page)).toHaveCount(1);
  const number = (await rows(page).getByRole("checkbox").getAttribute("aria-label"))!.replace(/^Select load /, "");
  const last = team.stops.at(-1)!;
  const week = weekOfInstant(zonedTimeToUtc(`${addDays(todayIn(ROOM_TZ), last.day)}T${last.start}`, ROOM_TZ)!, ROOM_TZ);
  for (const name of ["Marcus Delaney", "Lena Ortiz"]) {
    await page.goto(`/payroll?tab=all&week=${week}`);
    await rows(page).filter({ hasText: name }).filter({ hasNotText: "Void" }).first().getByRole("link", { name }).click();
    await expect(stPanel(page).getByRole("list", { name: "Load lines" }), name).toContainText(number);
  }
});
