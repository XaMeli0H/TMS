// Room files and accident statuses end to end (task B5): a PDF uploaded on a
// truck's card, listed, opened through View and removed; an accident moved to
// "Waiting on insurance" with its case line, then closed from there with a
// note; the company's files read-only for a member without the admin right.
// Against the production build and the seeded stack: the seed
// (scripts/seed-steps/documents.ts, seedRoomFilesStep) files a registration on
// truck 1031 and an insurance certificate on Demo Carrier.
//
// Reruns: the uploaded file has a name of this run and is removed at the end;
// the accident has a unique description and is archived at the end.
import { expect, test, type Page } from "@playwright/test";
import { buildPdf, DEMO_ROOM_FILES } from "../scripts/seed-data/documents";
import { todayIn } from "../src/lib/format/datetime";
import { addDays } from "../src/lib/safety/expirations";
import { fillDateTime, signIn, unique, watchPage } from "./helpers";

const TZ = "America/Chicago"; // Demo Carrier's zone
const TRUCK = "1031";
const rows = (page: Page) => page.locator("tr[data-row]");
const panel = (page: Page) => page.getByRole("complementary");
const filesOf = (scope: ReturnType<typeof panel>) => scope.locator("section").filter({ has: scope.page().getByRole("heading", { level: 3, name: "Files", exact: true }) });

const SEEDED_TRUCK_FILE = DEMO_ROOM_FILES.find((f) => f.owner.type === "truck")!;
const SEEDED_COMPANY_FILE = DEMO_ROOM_FILES.find((f) => f.owner.type === "company")!;

/** View answers a redirect through the room check, and the signed link it points to serves the stored PDF (storage is local; only the Next server's outbound calls are blocked). */
async function expectServesPdf(page: Page, href: string): Promise<void> {
  const redirect = await page.request.get(href, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  const served = await page.request.get(href);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toContain("application/pdf");
}

test("a PDF is uploaded on a truck's card, listed, opened and removed", async ({ page }) => {
  const health = watchPage(page);
  const name = `${unique("E2E truck file")}.pdf`;
  await signIn(page, "owner");
  await page.goto(`/trucks?tab=all&q=${TRUCK}`);
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(panel(page).getByRole("heading", { level: 2, name: TRUCK })).toBeVisible();

  const files = filesOf(panel(page));
  // The seeded registration is listed.
  await expect(files.getByRole("listitem").filter({ hasText: SEEDED_TRUCK_FILE.name })).toContainText("Registration");

  const form = files.getByRole("form", { name: "Upload a file" });
  await form.getByLabel("Kind", { exact: true }).selectOption({ label: "Inspection" });
  await form.getByLabel("File", { exact: true }).setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`Demo file: ${name}`)) });
  await form.getByRole("button", { name: "Upload" }).click();
  const item = files.getByRole("listitem").filter({ hasText: name });
  await expect(item).toContainText("Inspection");
  // The kind stays chosen for the next upload (React resets the form after a successful action).
  await expect(form.getByLabel("Kind", { exact: true })).toHaveValue("inspection");

  // View goes through the room check: a redirect to a signed link of the stored PDF. Each control names its file.
  const href = await item.getByRole("link", { name: `View ${name}`, exact: true }).getAttribute("href");
  expect(href).toMatch(/^\/files\/[0-9a-f-]{36}$/);
  await expectServesPdf(page, href!);

  // Remove asks first; Keep leaves the file, Remove takes it off the card.
  await item.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  await item.getByRole("button", { name: "Keep" }).click();
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  await item.getByRole("form", { name: `Remove ${name}` }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(files.getByRole("listitem").filter({ hasText: name })).toHaveCount(0);
  await expect(files.getByRole("listitem").filter({ hasText: SEEDED_TRUCK_FILE.name })).toHaveCount(1);
  health.expectClean();
});

test("an accident moves to Waiting on insurance, its card says how long the case has run, and it closes from there", async ({ page }) => {
  const health = watchPage(page);
  const what = unique("E2E sideswipe in the yard");
  const twoDaysAgo = addDays(todayIn(TZ), -2);
  await signIn(page, "owner");
  await page.goto("/safety/accidents");
  await page.getByRole("link", { name: "New accident" }).click();
  const dialog = page.getByRole("dialog", { name: "New accident" });
  await fillDateTime(dialog.getByLabel("Date and time (Central time)"), `${twoDaysAgo}T10:00`);
  await dialog.getByLabel("Driver", { exact: true }).selectOption({ label: "Kevin Brandt · D-106" });
  await dialog.getByLabel("Truck", { exact: true }).selectOption({ label: "1036" });
  await dialog.getByLabel("City", { exact: true }).fill("Joliet");
  await dialog.getByLabel("State", { exact: true }).selectOption("IL");
  await dialog.getByLabel("What happened").fill(what);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);

  const card = panel(page);
  await expect(card).toContainText(what);
  await expect(card).toContainText("Open 2 days");

  await card.getByLabel("Status", { exact: true }).selectOption({ label: "Waiting on insurance" });
  await card.getByRole("button", { name: "Change status" }).click();
  await expect(card).toContainText("Open 2 days · Waiting on insurance since today");
  await expect(card.getByLabel("Status", { exact: true })).toHaveValue("waiting_insurance");

  // The accident card has its own Files section.
  await expect(filesOf(card)).toBeVisible();

  // Closed from Waiting on insurance (any open status closes, with a note): it moves to Closed and says how long it took.
  await card.getByRole("link", { name: "Close accident" }).click();
  const close = page.getByRole("dialog", { name: /^Close accident on / });
  await close.getByLabel("Closing note").fill("Insurer paid the claim.");
  await close.getByRole("button", { name: "Close accident" }).click();
  await expect(close).toHaveCount(0);
  await expect(page).toHaveURL(/tab=closed/);
  await expect(card).toContainText("Closed after 2 days");
  await expect(card).toContainText("Insurer paid the claim.");
  await expect(card.getByRole("button", { name: "Reopen" })).toBeVisible();

  // Archive it, so reruns do not pile up.
  await card.getByRole("link", { name: "Archive" }).click();
  const confirm = page.getByRole("dialog", { name: /^Archive accident on / });
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(confirm).toHaveCount(0);
  health.expectClean();
});

test("a member without the admin right sees the company's files and cannot change them", async ({ page }) => {
  const health = watchPage(page);
  await signIn(page, "dispatch"); // no admin right
  await page.goto("/settings/company");
  const files = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Files", exact: true }) });
  const item = files.getByRole("listitem").filter({ hasText: SEEDED_COMPANY_FILE.name });
  await expect(item).toContainText("Insurance certificate");
  await expect(item.getByRole("link", { name: `View ${SEEDED_COMPANY_FILE.name}`, exact: true })).toBeVisible();
  await expect(item.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(files.getByRole("form", { name: "Upload a file" })).toHaveCount(0);
  const href = await item.getByRole("link", { name: `View ${SEEDED_COMPANY_FILE.name}`, exact: true }).getAttribute("href");
  await expectServesPdf(page, href!);

  // The owner has both.
  const owner = await (await page.context().browser()!.newContext()).newPage();
  await signIn(owner, "owner");
  await owner.goto("/settings/company");
  const ownerFiles = owner.locator("section").filter({ has: owner.getByRole("heading", { level: 3, name: "Files", exact: true }) });
  await expect(ownerFiles.getByRole("listitem").filter({ hasText: SEEDED_COMPANY_FILE.name }).getByRole("button", { name: `Remove ${SEEDED_COMPANY_FILE.name}`, exact: true })).toBeVisible();
  await expect(ownerFiles.getByRole("form", { name: "Upload a file" })).toBeVisible();
  health.expectClean();
});
