// Load documents end to end (Phase 4, task 7): an office upload from the load
// card (the browser's own PUT to storage, never checked in a browser before),
// its review and the list's Docs column; the driver link from issue to
// Received and the Unconfirmed uploads queue; dead links; what another room
// and a view-only member can do; a file whose bytes do not match its name.
// Against the production build and the seeded stack: the seed
// (scripts/seed-steps/documents.ts) puts documents and a driver link on four
// Demo Carrier loads, and the last scenario checks that they are there.
//
// Reruns: files carry a name of this run (unique()); the loads are seeded ones
// the other specs do not move, and what a run leaves behind (documents, an
// issued link) only adds to them. The Docs column is switched on for the clerk
// and off again in a `finally`.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { buildPdf, buildPng, DEMO_DOCUMENTS } from "../scripts/seed-data/documents";
import { DEMO_LOADS } from "../scripts/seed-data/loads";
import { DEMO_MASTER_DATA } from "../scripts/seed-data/master-data";
import { alertWith, signIn, unique, watchPage, type Who } from "./helpers";

const DEAD_LINK = "This link is no longer active. Ask your dispatcher for a new one.";
const MISMATCH = "This file's contents do not match its name. Upload a PDF, JPEG, PNG, HEIC or TIFF file.";

// Seeded loads of Demo Carrier, by customer reference. None is moved by another spec.
const POD_LOAD = "3146630"; // delivered, no documents in the seed: (a), (e)
const LINK_LOAD = "E1140552"; // loaded, no link in the seed: (b)
const DEAD_LINK_LOAD = "CY-5531207"; // at receiver: (c)

const rows = (page: Page) => page.locator("tr[data-row]");
const card = (page: Page) => page.getByRole("complementary");

/** Opens the card of the load with this customer reference (searched on the All tab); returns the load number. */
async function openLoad(page: Page, ref: string): Promise<string> {
  await page.goto(`/loads?tab=all&q=${encodeURIComponent(ref)}`);
  await expect(page.getByText(`Search: ${ref}`)).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("link").first().click();
  await expect(page).toHaveURL(/[?&]id=[0-9a-f-]{36}/);
  const heading = card(page).getByRole("heading", { level: 2 });
  await expect(heading).toBeVisible();
  const number = /\d{4}-\d{5,}/.exec(await heading.innerText());
  expect(number, "the card's heading shows the load number").not.toBeNull();
  return number![0];
}

/** The document row of the card with this file name. */
const docRow = (page: Page, name: string) => card(page).getByRole("listitem").filter({ hasText: name });

/** Picks a kind and a file in the card's upload form and presses Upload. */
async function upload(page: Page, kind: string, file: { name: string; mimeType: string; buffer: Buffer }): Promise<Locator> {
  const form = card(page).getByRole("form", { name: "Upload a document" });
  await form.getByLabel("Kind").selectOption({ label: kind });
  await form.getByLabel("File").setInputFiles(file);
  await form.getByRole("button", { name: "Upload" }).click();
  return form;
}

/** Issues a driver link from the open card (confirming a replacement when one stands) and reads its address from the shown field. */
async function issueLink(page: Page): Promise<string> {
  const issue = card(page).getByRole("button", { name: "Copy driver upload link" });
  await issue.click();
  // With a link already standing the button opens a confirmation; without one it issues at once.
  const replace = card(page).getByRole("button", { name: "Make a new link" });
  if (await replace.isVisible().catch(() => false)) await replace.click();
  const field = card(page).locator("input[readonly]");
  await expect(field).toBeVisible();
  const url = await field.inputValue();
  expect(new URL(url).pathname).toMatch(/^\/u\/[A-Za-z0-9_-]{43}$/);
  return url;
}

/** A signed-out browser context with one page. */
async function visitor(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** A signed-in browser context of a seeded account. */
async function signedInPage(browser: Browser, who: Who): Promise<Page> {
  const page = await visitor(browser);
  await signIn(page, who);
  return page;
}

/** "City, ST" of the place the seed names. */
function cityOf(placeName: string): string {
  const p = DEMO_MASTER_DATA.places.find((x) => x.name === placeName);
  expect(p, `seeded place ${placeName}`).toBeDefined();
  return `${p!.city}, ${p!.state}`;
}

test.describe("load documents", () => {
  test("the office uploads a POD from the card, accounting accepts it, the list shows it", async ({ browser }) => {
    const name = `${unique("pod")}.pdf`;
    const dispatch = await signedInPage(browser, "dispatch");
    const watch = watchPage(dispatch);
    const loadNumber = await openLoad(dispatch, POD_LOAD);

    // The list's Docs column, as the clerk sees it before the upload.
    const clerk = await signedInPage(browser, "billing");
    const docsState = async (): Promise<string> => {
      await clerk.goto(`/loads?tab=all&q=${encodeURIComponent(POD_LOAD)}`);
      await expect(rows(clerk)).toHaveCount(1);
      await expect(clerk.getByRole("columnheader", { name: "Docs" })).toBeVisible();
      return (await rows(clerk).innerText()).match(/No POD|POD pending|POD ✓/)![0];
    };
    try {
      await clerk.goto(`/loads?tab=all&q=${encodeURIComponent(POD_LOAD)}`);
      await clerk.getByText("Columns", { exact: true }).click();
      await clerk.getByRole("checkbox", { name: "Docs" }).check();
      await expect(clerk.getByRole("columnheader", { name: "Docs" })).toBeVisible();
      const before = await docsState();

      // Upload: the browser PUTs the file straight to storage, then the server files it.
      const form = await upload(dispatch, "POD", { name, mimeType: "application/pdf", buffer: Buffer.from(buildPdf(`Signed POD ${loadNumber}`)) });
      await expect(form.getByText(`Uploaded ${name}`)).toBeVisible();
      const row = docRow(dispatch, name);
      await expect(row).toBeVisible();
      await expect(row).toContainText("POD");
      await expect(row).toContainText("Pending");
      await expect(row).toContainText("Office · Luis Ortega");
      // Dispatch may upload and remove but not review.
      await expect(row.getByRole("button", { name: "Accept" })).toHaveCount(0);
      await expect(row.getByRole("button", { name: "Reject" })).toHaveCount(0);
      await expect(row.getByRole("button", { name: "Remove" })).toBeVisible();
      // View opens the file through the room check: a redirect to a signed link of the stored PDF.
      const href = await row.getByRole("link", { name: "View" }).getAttribute("href");
      expect(href).toMatch(/^\/loads\/documents\/[0-9a-f-]{36}\/file$/);
      const viewed = await dispatch.request.get(href!, { maxRedirects: 0 });
      expect(viewed.status()).toBe(302);

      expect(await docsState()).toBe(before === "No POD" ? "POD pending" : before);

      // Accounting accepts it from the card.
      await openLoad(clerk, POD_LOAD);
      const clerkRow = docRow(clerk, name);
      await expect(clerkRow).toContainText("Pending");
      await expect(clerkRow.getByRole("button", { name: "Accept" })).toBeVisible();
      await expect(card(clerk).getByRole("form", { name: "Upload a document" })).toHaveCount(0);
      await clerkRow.getByRole("button", { name: "Accept" }).click();
      await expect(docRow(clerk, name)).toContainText("Accepted");
      await expect(docRow(clerk, name).getByRole("button", { name: "Accept" })).toHaveCount(0);
      await expect(card(clerk).getByText("No accepted POD yet")).toHaveCount(0);
      expect(await docsState()).toBe("POD ✓");
    } finally {
      await clerk.goto(`/loads?tab=all&q=${encodeURIComponent(POD_LOAD)}`);
      await clerk.getByText("Columns", { exact: true }).click();
      const docs = clerk.getByRole("checkbox", { name: "Docs" });
      if (await docs.isChecked()) await docs.uncheck();
      await expect(clerk.getByRole("columnheader", { name: "Docs" })).toHaveCount(0);
    }
    watch.expectClean();
  });

  test("a driver link: the page shows the trip, a photo is received, the office rejects it", async ({ browser }) => {
    const photo = `${unique("photo")}.png`;
    const reason = `Photo is blurred ${unique("r")}. Send a clear one.`;
    const seeded = DEMO_LOADS.find((l) => l.ref === LINK_LOAD)!;
    const pickup = cityOf(seeded.stops[0].place);
    const delivery = cityOf(seeded.stops[seeded.stops.length - 1].place);

    const dispatch = await signedInPage(browser, "dispatch");
    const loadNumber = await openLoad(dispatch, LINK_LOAD);
    const url = await issueLink(dispatch);
    await expect(card(dispatch).getByText(/^Driver upload link active until /)).toBeVisible();

    // A fresh browser context, no session: the page shows the carrier, the load and its cities, and no money.
    const driver = await visitor(browser);
    const driverWatch = watchPage(driver);
    const res = await driver.goto(url);
    expect(res!.status()).toBe(200);
    expect(new URL(driver.url()).pathname).toBe(new URL(url).pathname);
    await expect(driver.getByText("Demo Carrier").first()).toBeVisible();
    await expect(driver.getByText(`Load ${loadNumber}`)).toBeVisible();
    await expect(driver.getByText(`${pickup} to ${delivery}`)).toBeVisible();
    const text = await driver.locator("body").innerText();
    expect(text).not.toMatch(/\$|rate|linehaul|fuel|charge|customer|reference/i);

    await driver.getByText("POD", { exact: true }).click();
    await driver.locator("#driver-files").setInputFiles({ name: photo, mimeType: "image/png", buffer: Buffer.from(buildPng()) });
    await driver.getByRole("button", { name: "Send" }).click();
    await expect(driver.getByRole("heading", { name: "Received" })).toBeVisible();
    await expect(driver.getByRole("list", { name: "Files" })).toContainText(photo);
    driverWatch.expectClean();

    // Decision 14 (2026-11-17): the dispatcher reads the queue from the menu, without Accept, Reject or Remove.
    await dispatch.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Unconfirmed uploads" }).click();
    await expect(dispatch.getByRole("heading", { level: 1, name: "Unconfirmed uploads" })).toBeVisible();
    const seen = dispatch.getByRole("row").filter({ hasText: photo });
    await expect(seen).toHaveCount(1);
    await expect(seen.getByRole("link", { name: "View" })).toBeVisible();
    for (const label of ["Accept", "Reject", "Remove"]) await expect(seen.getByRole("button", { name: label })).toHaveCount(0);

    // The office sees it pending in the queue, from the driver link, and rejects it with a reason.
    const clerk = await signedInPage(browser, "billing");
    await clerk.goto("/loads/documents");
    await expect(clerk.getByRole("heading", { level: 1, name: "Unconfirmed uploads" })).toBeVisible();
    const queued = clerk.getByRole("row").filter({ hasText: photo });
    await expect(queued).toHaveCount(1);
    await expect(queued).toContainText("Driver link");
    await expect(queued).toContainText(loadNumber);
    await queued.getByRole("button", { name: "Reject" }).click();
    const form = clerk.getByRole("form", { name: `Reject ${photo}` });
    // A rejection needs a reason.
    await form.getByRole("button", { name: "Reject" }).click();
    await expect(form.getByRole("alert")).toBeVisible();
    await form.getByLabel("Reason").fill(reason);
    await form.getByRole("button", { name: "Reject" }).click();
    await expect(clerk.getByRole("row").filter({ hasText: photo })).toHaveCount(0);

    // The card keeps it, rejected, with the reason; the link still shows the file.
    await openLoad(clerk, LINK_LOAD);
    const row = docRow(clerk, photo);
    await expect(row).toContainText("Rejected");
    await expect(row).toContainText(`Reason: ${reason}`);
    await expect(row).toContainText("Driver link");
    await expect(card(clerk).getByText(/^Driver upload link active until .* · \d+ files?$/)).toBeVisible();
  });

  test("a revoked link and a made-up token say the same one sentence", async ({ browser }) => {
    const dispatch = await signedInPage(browser, "dispatch");
    await openLoad(dispatch, DEAD_LINK_LOAD);
    const url = await issueLink(dispatch);

    const driver = await visitor(browser);
    await driver.goto(url);
    await expect(driver.getByText("What are you sending?")).toBeVisible();

    await card(dispatch).getByRole("button", { name: "Revoke", exact: true }).click();
    await card(dispatch).getByRole("form", { name: "Revoke the driver upload link" }).getByRole("button", { name: "Revoke" }).click();
    await expect(card(dispatch).getByText("No driver upload link")).toBeVisible();

    for (const dead of [url, new URL("/u/" + "Zq9".repeat(14) + "Zq", url).toString(), new URL("/u/not-a-token", url).toString()]) {
      const res = await driver.goto(dead);
      expect(res!.status()).toBe(200);
      await expect(driver.getByText(DEAD_LINK, { exact: true })).toBeVisible();
      await expect(driver.getByRole("button", { name: "Send" })).toHaveCount(0);
      const text = (await driver.locator("body").innerText()).replace(/\s+/g, " ");
      expect(text).not.toMatch(/Demo Carrier|Load \d/);
    }
  });

  test("another room cannot open a document; a view-only member sees documents but has no buttons", async ({ browser }) => {
    // The id of a Demo Carrier document, from its View link on the card.
    const dispatch = await signedInPage(browser, "dispatch");
    await openLoad(dispatch, "JBH-60118");
    const href = await docRow(dispatch, "JBH-60118 signed POD.pdf").getByRole("link", { name: "View" }).getAttribute("href");
    expect(href).toMatch(/^\/loads\/documents\/[0-9a-f-]{36}\/file$/);
    const own = await dispatch.request.get(href!, { maxRedirects: 0 });
    expect(own.status()).toBe(302);

    // Another room's owner: the same address is a plain 404, and no signed link.
    const other = await signedInPage(browser, "otherOwner");
    const refused = await other.goto(href!);
    expect(refused!.status()).toBe(404);
    expect(refused!.url()).not.toContain("/storage/");
    const direct = await other.request.get(href!, { maxRedirects: 0 });
    expect(direct.status()).toBe(404);
    expect(direct.headers().location ?? "").toBe("");
    // A made-up id is the same 404.
    const made = await other.request.get("/loads/documents/00000000-0000-4000-8000-000000000000/file", { maxRedirects: 0 });
    expect(made.status()).toBe(404);

    // Priya Nair has loads view and accounting view (Phase 5): documents and links are visible, nothing can be changed.
    const viewer = await signedInPage(browser, "accounting");
    const watch = watchPage(viewer);
    await openLoad(viewer, "LS883907");
    const pending = docRow(viewer, "driver photo POD.png");
    await expect(pending).toContainText("Pending");
    await expect(pending).toContainText("Driver link");
    await expect(pending.getByRole("link", { name: "View" })).toBeVisible();
    for (const label of ["Accept", "Reject", "Remove"]) await expect(card(viewer).getByRole("button", { name: label })).toHaveCount(0);
    await expect(card(viewer).getByRole("form", { name: "Upload a document" })).toHaveCount(0);
    await expect(card(viewer).getByRole("button", { name: "Upload" })).toHaveCount(0);
    await expect(card(viewer).getByRole("button", { name: /driver upload link|Revoke/i })).toHaveCount(0);
    await expect(card(viewer).getByText(/^Driver upload link /)).toBeVisible();
    // With accounting view she sees the queue too, without Accept or Reject (accounting edit).
    await viewer.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Unconfirmed uploads" }).click();
    await expect(viewer.getByRole("heading", { level: 1, name: "Unconfirmed uploads" })).toBeVisible();
    await expect(viewer.getByRole("row").filter({ hasText: "driver photo POD.png" })).toBeVisible();
    for (const label of ["Accept", "Reject"]) await expect(viewer.getByRole("button", { name: label })).toHaveCount(0);
    watch.expectClean();
  });

  test("a file whose bytes do not match its name is refused", async ({ browser }) => {
    const dispatch = await signedInPage(browser, "dispatch");
    await openLoad(dispatch, POD_LOAD);
    const name = `${unique("scan")}.pdf`;
    // PNG bytes under a .pdf name.
    const form = await upload(dispatch, "Other", { name, mimeType: "application/pdf", buffer: Buffer.from(buildPng()) });
    await expect(alertWith(form, MISMATCH)).toBeVisible();
    await expect(docRow(dispatch, name)).toHaveCount(0);
    // And after a reload the card still has no such file.
    await dispatch.reload();
    await expect(card(dispatch).getByRole("heading", { level: 2 })).toBeVisible();
    await expect(card(dispatch).getByText(name)).toHaveCount(0);
    // A real PDF under the same kind still goes in afterwards: the form is not stuck.
    await upload(dispatch, "Other", { name: `${unique("ok")}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(buildPdf("Second try")) });
    await expect(card(dispatch).getByText(/^Uploaded ok-/)).toBeVisible();
  });

  test("the seeded documents and driver link are on the cards", async ({ browser }) => {
    const clerk = await signedInPage(browser, "billing");
    // Delivered, both files accepted, no warning.
    await openLoad(clerk, "JBH-60118");
    for (const d of DEMO_DOCUMENTS.find((x) => x.ref === "JBH-60118")!.documents) await expect(docRow(clerk, d.name)).toContainText("Accepted");
    await expect(card(clerk).getByText("No accepted POD yet")).toHaveCount(0);
    // Delivered, the driver's POD photo waits.
    await openLoad(clerk, "LS883907");
    await expect(docRow(clerk, "driver photo POD.png")).toContainText("Pending");
    await expect(card(clerk).getByText("No accepted POD yet")).toBeVisible();
    // Delivered, a BOL sent back with its reason.
    await openLoad(clerk, "RXO-769925");
    const bol = docRow(clerk, "RXO-769925 BOL scan.pdf");
    await expect(bol).toContainText("Rejected");
    await expect(bol).toContainText("Reason: Signature is missing. Send the signed copy.");
    // On the road, with a live driver link and nothing sent yet.
    await openLoad(clerk, "SNI-448033");
    await expect(card(clerk).getByText(/^Driver upload link active until .* · No files yet$/)).toBeVisible();
  });
});
