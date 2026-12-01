// Safety end to end (Phase 7, task 5): the expirations list with its states
// and links; a Safety paper added on a driver's card reaching the list and,
// once expired, the warnings of that driver's load; an accident created,
// edited and closed; a member without the safety right; another room.
// Against the production build and the seeded stack: the seed
// (scripts/seed-data/safety.ts) gives Demo Carrier papers in every state and
// five accidents, one in each status, Other Carrier one paper and one open
// accident.
//
// Reruns: the paper is an Other paper with a unique name, archived at the end;
// the accident has a unique description and is archived at the end.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { formatDate, todayIn } from "../src/lib/format/datetime";
import { addDays } from "../src/lib/safety/expirations";
import { expectRefused, fillDateTime, HOMES, parseCsv, signIn, unique, watchPage } from "./helpers";

const TZ = "America/Chicago"; // Demo Carrier's zone
const rows = (page: Page) => page.locator("tr[data-row]");
const panel = (page: Page) => page.getByRole("complementary");
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });

/** The row of the expirations list whose text has every one of `parts`. */
function rowWith(page: Page, ...parts: string[]): Locator {
  let r = rows(page);
  for (const p of parts) r = r.filter({ hasText: p });
  return r;
}

test("the expirations list shows what needs attention, with states and links to the cards", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "dispatch"); // safety view only
  await nav(page).getByRole("link", { name: "Safety" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Safety" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: /^Needs attention\d+$/ })).toHaveAttribute("aria-current", "page");
  // Seeded: an expired annual review (Terrence Holloway), an MVR due in 12 days (Angela Ruiz), Hector Salinas's expired CDL.
  await expect(rowWith(page, "Terrence Holloway", "Annual review")).toContainText("Expired");
  await expect(rowWith(page, "Angela Ruiz", "MVR")).toContainText("Expires in 12 days");
  await expect(rowWith(page, "Hector Salinas", "CDL")).toContainText("Expired");
  await expect(rowWith(page, "1031", "Annual inspection")).toContainText("Expired");
  // An OK paper is not in Needs attention, but is under OK.
  await expect(rowWith(page, "Dmitri Volkov", "Clearinghouse query")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: /^OK\d+$/ }).click();
  await expect(rowWith(page, "Dmitri Volkov", "Clearinghouse query")).toContainText("OK");
  // The type filter in the URL: trucks only.
  await page.goto("/safety?f.owner=truck");
  await expect(rowWith(page, "1032", "Insurance")).toContainText("Expires in 9 days");
  await expect(rowWith(page, "Terrence Holloway")).toHaveCount(0);
  // A row opens its panel, which links to the owner's card; a viewer has no Edit.
  await page.goto("/safety");
  await rowWith(page, "Terrence Holloway", "Annual review").getByRole("link").first().click();
  await expect(panel(page).getByRole("heading", { level: 2, name: "Annual review" })).toBeVisible();
  await expect(panel(page)).toContainText("Review meeting to be booked.");
  await expect(panel(page).getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add paper" })).toHaveCount(0);
  await panel(page).getByRole("link", { name: "Terrence Holloway" }).click();
  await expect(page).toHaveURL(/\/drivers\?id=[0-9a-f-]{36}/);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Terrence Holloway" })).toBeVisible();
  await expect(panel(page).getByRole("list", { name: "Papers" })).toContainText("Annual review");
  // The export: the tab as CSV.
  const csv = await page.request.get("/safety/export");
  expect(csv.status()).toBe(200);
  const table = parseCsv(await csv.text());
  expect(table[0]).toEqual(["Who", "Type", "Paper", "Expires", "State", "Note"]);
  expect(table.some((r) => r[0] === "Terrence Holloway" && r[2] === "Annual review" && r[4] === "Expired")).toBe(true);
  health.expectClean();
});

test("a paper added on a driver's card reaches the list and, once expired, the warnings of his load", async ({ page }) => {
  const health = watchPage(page);
  const title = unique("E2E port pass");
  const yesterday = addDays(todayIn(TZ), -1);
  await signIn(page, "owner");
  await page.goto("/drivers?q=Volkov");
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  const papers = panel(page).locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Safety papers" }) });
  await papers.getByRole("link", { name: "Add paper" }).click();
  const dialog = page.getByRole("dialog", { name: "Add paper · Dmitri Volkov" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Paper").selectOption({ label: "Other" });
  await dialog.getByLabel("Name").fill(title);
  await dialog.getByLabel("Expires").fill(yesterday);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(papers.getByRole("listitem").filter({ hasText: title })).toContainText("Expired");

  // In the expirations list, expired.
  await page.goto(`/safety?q=${encodeURIComponent(title)}`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Dmitri Volkov");
  await expect(rows(page)).toContainText("Expired");

  // On his load under way (UF-2213907): a danger line, as an expired CDL is.
  await page.goto("/loads?tab=all&q=UF-2213907");
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(panel(page).getByRole("list", { name: "Warnings" })).toContainText(`Dmitri Volkov: ${title} expired ${formatDate(yesterday)}`);

  // Archive it from the list's panel: it leaves the list and the load.
  await page.goto(`/safety?q=${encodeURIComponent(title)}`);
  await rows(page).getByRole("link").first().click();
  await panel(page).getByRole("link", { name: "Archive" }).click();
  const confirm = page.getByRole("dialog", { name: new RegExp(`^Archive ${title}`) });
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(confirm).toHaveCount(0);
  await page.goto(`/safety?tab=all&q=${encodeURIComponent(title)}`);
  await expect(page.getByText("No matches")).toBeVisible();
  health.expectClean();
});

test("an accident is recorded, edited and closed", async ({ page }) => {
  const health = watchPage(page);
  const what = unique("E2E jackknife at the yard gate");
  const yesterday = addDays(todayIn(TZ), -1);
  await signIn(page, "owner");
  await page.goto("/safety");
  await page.getByRole("navigation", { name: "Safety sections" }).getByRole("link", { name: "Accidents" }).click();
  await expect(page).toHaveURL(/\/safety\/accidents$/);
  // The seeded open accident is in Open, the closed one under Closed.
  await expect(rows(page).filter({ hasText: "Rosa Jimenez" })).toContainText("Major");
  await page.getByRole("link", { name: "New accident" }).click();
  const dialog = page.getByRole("dialog", { name: "New accident" });
  await fillDateTime(dialog.getByLabel("Date and time (Central time)"), `${yesterday}T08:15`);
  await dialog.getByLabel("Driver", { exact: true }).selectOption({ label: "Kevin Brandt · D-106" });
  await dialog.getByLabel("Truck", { exact: true }).selectOption({ label: "1036" });
  await dialog.getByLabel("City", { exact: true }).fill("Joliet");
  await dialog.getByLabel("State", { exact: true }).selectOption("IL");
  await dialog.getByLabel("What happened").fill(what);
  await dialog.getByLabel("Damage estimate ($)").fill("2,400");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  const card = panel(page);
  await expect(card.getByRole("heading", { level: 2, name: /^Accident on / })).toBeVisible();
  await expect(card).toContainText(what);
  await expect(card).toContainText("Kevin Brandt");
  await expect(card).toContainText("$2,400.00");

  // Edit: major, one injury, DOT recordable.
  await card.getByRole("link", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit accident" });
  await edit.getByLabel("Severity", { exact: true }).selectOption({ label: "Major" });
  await edit.getByLabel("Injuries", { exact: true }).fill("1");
  await edit.getByLabel("DOT recordable").check();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await expect(card).toContainText("Major");
  await expect(card.getByRole("definition").filter({ hasText: /^1$/ }).first()).toBeVisible();

  // Close with a note: it moves to Closed and says so.
  await card.getByRole("link", { name: "Close accident" }).click();
  const close = page.getByRole("dialog", { name: /^Close accident on / });
  await close.getByLabel("Closing note").fill("Trailer repaired; no claim.");
  await close.getByRole("button", { name: "Close accident" }).click();
  await expect(close).toHaveCount(0);
  await expect(page).toHaveURL(/tab=closed/);
  await expect(card).toContainText("Closed");
  await expect(card).toContainText("Trailer repaired; no claim.");
  await expect(card.getByRole("button", { name: "Reopen" })).toBeVisible();

  // Archive it, so reruns do not pile up.
  await card.getByRole("link", { name: "Archive" }).click();
  const confirm = page.getByRole("dialog", { name: /^Archive accident on / });
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(confirm).toHaveCount(0);
  await page.goto(`/safety/accidents?tab=archived&q=${encodeURIComponent(what)}`);
  await expect(rows(page)).toHaveCount(1);
  health.expectClean();
});

test("a member without the safety right has no Safety menu item and no Safety page", async ({ page }) => {
  await signIn(page, "billing");
  await expect(nav(page).getByRole("link", { name: "Safety", includeHidden: true })).toHaveCount(0);
  await expectRefused(page, "/safety", { redirectTo: HOMES.billing });
  await expectRefused(page, "/safety/accidents", { redirectTo: HOMES.billing });
  const csv = await page.request.get("/safety/export", { maxRedirects: 0 });
  expect(csv.status()).toBeGreaterThanOrEqual(300);
  expect(csv.status()).toBeLessThan(400);
  // His load card still shows the crew's Safety papers: Terrence Holloway's expired annual review (RXO-771488).
  await page.goto("/loads?tab=all&q=RXO-771488");
  await rows(page).getByRole("link").first().click();
  await expect(panel(page).getByRole("list", { name: "Warnings" })).toContainText("Terrence Holloway: annual review expired");
});

test("another room sees none of Demo Carrier's papers or accidents", async ({ page, browser }) => {
  // Ids of Demo Carrier's rows, read by its owner.
  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, "owner");
  await owner.goto("/safety/accidents?tab=all");
  await rows(owner).filter({ hasText: "Rosa Jimenez" }).getByRole("link").first().click();
  await expect(owner).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  const accidentId = new URL(owner.url()).searchParams.get("id")!;
  await owner.goto("/safety?q=Holloway");
  await rows(owner).first().getByRole("link").first().click();
  await expect(owner).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  const paperId = new URL(owner.url()).searchParams.get("id")!;
  await owner.context().close();

  await signIn(page, "otherOwner");
  await page.goto("/safety?tab=all");
  await expect(rowWith(page, "1041", "Insurance")).toBeVisible();
  for (const q of ["Holloway", "Salinas", "1032", "27735"]) {
    await page.goto(`/safety?tab=all&q=${q}`);
    await expect(page.getByText("No matches")).toBeVisible();
  }
  await page.goto(`/safety?id=${paperId}`);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Not found" })).toBeVisible();
  await page.goto("/safety/accidents?tab=all");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Glenn Harwick");
  await page.goto(`/safety/accidents?tab=all&id=${accidentId}`);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Not found" })).toBeVisible();
  await expect(page.getByText("Rear-ended at a red light")).toHaveCount(0);
});
