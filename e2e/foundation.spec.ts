// The foundation end to end (Task 9), against the production build and the
// seeded local stack. Run with `npm run e2e` (which resets and seeds first).
//
// Each test stands alone: it signs in itself, and anything it creates has a
// unique name, so tests can run in any order and again without a reset. The
// main path runs as the dispatcher, an ordinary employee: what he has no
// right to must be neither shown nor reachable, and never a server error.
import { expect, test } from "@playwright/test";
import { RELEASES } from "../src/lib/releases/notes";
import { DEFAULT_ENABLED_MODULES } from "../src/lib/rights/modules";
import {
  alertWith,
  BASE_URL,
  expectAccessibleBasics,
  expectRefused,
  expectSignInRefused,
  freshPage,
  homeFor,
  HOMES,
  memberStanding,
  menuFor,
  PASSWORD,
  PROFILE,
  readOneTimeLink,
  releaseNotesState,
  settingsTabs,
  sidebarGroups,
  signIn,
  signInWith,
  signOut,
  standingOf,
  teamRow,
  unique,
  uniqueEmail,
  USERS,
  walkInviteLink,
  watchPage,
} from "./helpers";

// The one place that pins where people land and what accounting's menu shows
// as literals (the helpers compute them with the app's own rules, which
// cannot catch a wrong rule). Decided for Phase 2, where Loads is the first
// built module: a later phase that builds another module fails this on
// purpose, and someone confirms the new landing. Confirmed for Phase 3 (the
// live map, module "dispatch", built after Loads in catalogue order): no
// seeded account's landing changes; only a member with dispatch and without
// loads lands on /live. Confirmed for the home screen (colleague point 13):
// whoever has a group on it (Loads, Accounting, Safety or Maintenance) lands
// on /home, and their menu starts with the "Today" group.
test("landing pages of the seeded accounts and accounting's menu are the ones decided for this phase", () => {
  expect(HOMES).toEqual({
    owner: "/home",
    dispatch: "/home",
    accounting: "/home",
    billing: "/home",
    nomodules: "/settings/profile",
    platform: "/platform/rooms",
    otherOwner: "/home",
  });
  // Phase 5: Accounting is built; both see it under Back office (accounting@ has view on it since Phase 5).
  expect(menuFor(standingOf("accounting"))).toEqual(["Today", "Operations", "Company", "Back office", "Settings"]);
  expect(menuFor(standingOf("billing"))).toEqual(["Today", "Operations", "Back office", "Settings"]);
  // The View-on-Loads invitee of the invite path below.
  expect(homeFor(memberStanding({ loads: "view" }))).toBe("/home");
  expect(homeFor(memberStanding({ dispatch: "view" }))).toBe("/live");
  expect(homeFor(memberStanding({ dispatch: "view", loads: "view" }))).toBe("/home");
});

test.describe("an ordinary employee (the dispatcher)", () => {
  test("signs in and lands home; the sidebar has no Platform group and no admin settings", async ({ page }) => {
    await signIn(page, "dispatch");
    // Home is the first built module he may view in the room (homePath over his seeded rights).
    await expect(page).toHaveURL(HOMES.dispatch);
    expect(HOMES.dispatch).not.toBe(PROFILE);
    // His home module's own heading (pinned with the landing literals below), not just any page.
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    // The menu lists only built modules he may view: his fleet and company modules and Settings, never Platform.
    const groups = await sidebarGroups(page);
    expect(groups).toEqual(menuFor(standingOf("dispatch")));
    expect(groups).toEqual(expect.arrayContaining(["Fleet", "Company", "Settings"]));
    expect(groups).not.toContain("Platform");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Rooms" })).toHaveCount(0);
    await page.goto(PROFILE);
    expect(await settingsTabs(page)).toEqual(["Profile", "Company"]);
    await expect(page.getByRole("link", { name: "Invite member" })).toHaveCount(0);
    await expect(page.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.dispatch.name} · Demo Carrier`);
  });

  test("is refused the platform and admin pages typed by hand, never with a server error", async ({ page }) => {
    await signIn(page, "dispatch");
    await expectRefused(page, "/platform/rooms", { notFound: true });
    await expectRefused(page, "/platform/rooms?new=1", { notFound: true });
    await expectRefused(page, "/settings/team", { redirectTo: HOMES.dispatch });
    await expectRefused(page, "/settings/team?invite=1", { redirectTo: HOMES.dispatch });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("sees the company page read-only: the form is locked and the seeded company file has no upload or Remove", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/settings/company");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByLabel("Company name")).toHaveValue("Demo Carrier");
    await expect(page.getByLabel("Company name")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    const files = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "Files", exact: true }) });
    await expect(files.getByRole("listitem").filter({ hasText: "Demo Carrier insurance certificate.pdf" })).toBeVisible();
    await expect(files.getByRole("button", { name: "Remove" })).toHaveCount(0);
    await expect(files.getByRole("form", { name: "Upload a file" })).toHaveCount(0);
  });

  test("theme: Dark survives a reload; the sidebar's rail mode survives a reload", async ({ page }) => {
    await signIn(page, "dispatch");
    await page.goto("/settings/profile");
    const theme = page.getByRole("radiogroup", { name: "Theme" });
    const html = page.locator("html");
    // From a known state, whatever an earlier run left.
    await theme.getByText("Light", { exact: true }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    await theme.getByText("Dark", { exact: true }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(theme.getByRole("radio", { name: "Dark" })).toBeChecked();

    const nav = page.locator("[data-nav]");
    await expect(nav).toHaveAttribute("data-nav", "full");
    await page.getByRole("button", { name: "Collapse menu" }).click();
    await expect(nav).toHaveAttribute("data-nav", "rail");
    // The toggle writes a cookie in a server action: wait for it before reloading.
    await expect(page.getByRole("button", { name: "Expand menu" })).toBeVisible();
    await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "tms-nav")?.value).toBe("rail");
    await page.reload();
    await expect(nav).toHaveAttribute("data-nav", "rail");
    // In rail mode the menu items keep their names.
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" })).toBeVisible();

    // Leave the shared account as the seed has it: theme System.
    await theme.getByText("System", { exact: true }).click();
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
  });
});

test("a member with no module rights lands on the profile, and the sidebar shows only Settings", async ({ page }) => {
  await signIn(page, "nomodules");
  expect(HOMES.nomodules).toBe(PROFILE);
  await expect(page).toHaveURL(PROFILE);
  expect(await sidebarGroups(page)).toEqual(["Settings"]);
  expect(await settingsTabs(page)).toEqual(["Profile", "Company"]);
  await expectRefused(page, "/settings/team", { redirectTo: PROFILE });
});

test("a signed-out visit goes to sign-in with next, and sign-in returns there", async ({ page }) => {
  await page.goto("/settings/profile");
  await expect(page).toHaveURL("/login?next=%2Fsettings%2Fprofile");
  await signInWith(page, USERS.dispatch.email, PASSWORD, { from: page.url() });
  await expect(page).toHaveURL("/settings/profile");
  await signOut(page);

  // A page that is not the user's home, so returning there is not a coincidence.
  await page.goto("/settings/company");
  await expect(page).toHaveURL("/login?next=%2Fsettings%2Fcompany");
  await signInWith(page, USERS.owner.email, PASSWORD, { from: page.url() });
  await expect(page).toHaveURL("/settings/company");
  await expect(page.getByLabel("Company name")).toHaveValue("Demo Carrier");
});

test.describe("accessibility and robustness smoke", () => {
  test("sign-in page: one h1, named controls, no errors, and the keyboard alone signs in", async ({ page }) => {
    const health = watchPage(page);
    await page.goto("/login");
    await expectAccessibleBasics(page);
    // The email field has focus on arrival; Tab moves through the form, Enter submits.
    await expect(page.getByLabel("Email")).toBeFocused();
    await page.keyboard.type(USERS.dispatch.email);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password")).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(HOMES.dispatch);
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    health.expectClean();
  });

  test("Forgot password without email set up: the page says an administrator resets access, and offers nothing to send", async ({ page }) => {
    const health = watchPage(page);
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL("/login/forgot");
    await expect(page.getByRole("heading", { level: 1, name: "Forgot password" })).toBeVisible();
    await expect(page.getByText("Access is reset by an administrator. Ask your company's administrator for a new sign-in link.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send link" })).toHaveCount(0);
    await expect(page.getByLabel("Email")).toHaveCount(0);
    await expectAccessibleBasics(page);
    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL("/login");
    health.expectClean();
  });

  test("a wrong password says so on the form, with nothing else going wrong", async ({ page }) => {
    const health = watchPage(page);
    await expectSignInRefused(page, uniqueEmail("nobody"), unique("wrong-password"));
    await expectAccessibleBasics(page);
    health.expectClean();
  });
});

/** The owner's invite dialog: email, name, View on Loads; returns the one-time link it shows once. */
async function inviteWithViewOnLoads(page: import("@playwright/test").Page, email: string, name: string): Promise<string> {
  await page.goto("/settings/team");
  await page.getByRole("link", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite member" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByRole("radio", { name: "Loads: View" }).check();
  await dialog.getByRole("button", { name: "Invite" }).click();
  await expect(dialog.getByText(`${name} was invited.`)).toBeVisible();
  const link = await readOneTimeLink(page);
  await dialog.getByRole("link", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  return link;
}

/**
 * The same invite as inviteWithViewOnLoads, and what the dialog said after it,
 * with the typed name and the link left out: the room admin's whole view of
 * the answer, to compare one address with another.
 */
async function inviteAndRead(page: import("@playwright/test").Page, email: string, name: string): Promise<{ link: string; said: string }> {
  await page.goto("/settings/team");
  await page.getByRole("link", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite member" });
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByRole("radio", { name: "Loads: View" }).check();
  await dialog.getByRole("button", { name: "Invite" }).click();
  await expect(dialog.getByText(`${name} was invited.`)).toBeVisible();
  const link = await readOneTimeLink(page);
  const said = (await dialog.innerText()).replaceAll(name, "<name>").replaceAll(link, "<link>");
  await dialog.getByRole("link", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  return { link, said };
}

test.describe("team", () => {
  test("the owner invites a person with View on Loads: the link is shown once, the member is listed as Invited", async ({ page }) => {
    await signIn(page, "owner");
    const email = uniqueEmail("new.person");
    const name = `New Person ${unique("np").slice(-4)}`;
    await inviteWithViewOnLoads(page, email, name);
    // The link lives only in the dialog: gone once it is closed.
    await expect(page.getByRole("textbox", { name: "One-time link" })).toHaveCount(0);
    const row = await teamRow(page, email);
    await expect(row).toContainText(name);
    await expect(row).toContainText("Loads: view");
    await expect(row).toContainText("Invited");
    await row.getByRole("link").click();
    const panel = page.getByRole("complementary", { name: new RegExp(name) });
    await expect(panel).toBeVisible();
    // That link is never walked: issue a new one, which voids it, and leave the new one unread.
    await panel.getByRole("button", { name: "New invite link" }).click();
    await expect(panel.getByRole("textbox", { name: "One-time link" })).toBeVisible();
  });

  test("the owner cannot remove their own owner flag: the box is locked, and a forced save is refused with the reason", async ({ page }) => {
    await signIn(page, "owner");
    const row = await teamRow(page, USERS.owner.email);
    await row.getByRole("link").click();
    await page.getByRole("link", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: `Edit ${USERS.owner.name}` });
    const owner = dialog.getByRole("checkbox", { name: "Owner" });
    await expect(owner).toBeChecked();
    await expect(owner).toBeDisabled();
    await expect(dialog.getByText("You can't remove your own owner flag.")).toBeVisible();
    // What a hand-made request would post: the server refuses it on its own.
    await owner.evaluate((el: HTMLInputElement) => (el.disabled = false));
    await owner.uncheck();
    await dialog.getByRole("button", { name: "Save" }).click();
    // Demo Carrier has one owner, so the sole-owner rule answers; with a second owner the self rule would.
    await expect(alertWith(dialog, /^(A company needs at least one active owner\.|You can't reduce your own access\.)$/)).toBeVisible();
    await page.goto("/settings/team");
    await expect((await teamRow(page, USERS.owner.email))).toContainText("Owner");
  });

  test("the whole invite path: link, wait, password, exactly the granted access, sign-in again; the link is spent", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(240_000);
    await signIn(page, "owner");
    const email = uniqueEmail("invitee");
    const name = `Invitee ${unique("iv").slice(-4)}`;
    // The invited person, in a browser of their own, opens the link at once: the first press must come
    // while the link is younger than its 20-second gap.
    const person = await freshPage(browser);
    const link = await inviteWithViewOnLoads(page, email, name);
    const issuedAt = Date.now();
    // The refusal checks below answer 404 on purpose.
    const health = watchPage(person, { allowStatus: [404] });
    const secret = `${unique("pw")}-Secret`;
    await walkInviteLink(person, link, secret, { notYetIssuedAt: issuedAt });
    // The password is set: the member is active, no longer invited.
    const after = await teamRow(page, email);
    await expect(after).toContainText("Active");
    await expect(after).not.toContainText("Invited");
    // Exactly the access granted: View on Loads, in a room with every module on.
    const home = homeFor(memberStanding({ loads: "view" }));
    await expect(person).toHaveURL(home);
    expect(await sidebarGroups(person)).toEqual(menuFor(memberStanding({ loads: "view" })));
    await person.goto(PROFILE);
    expect(await settingsTabs(person)).toEqual(["Profile", "Company"]);
    await expect(person.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${name} · Demo Carrier`);
    await expectRefused(person, "/settings/team", { redirectTo: home });
    await expectRefused(person, "/platform/rooms", { notFound: true });
    await signOut(person);
    await signInWith(person, email, secret);
    await expect(person).toHaveURL(home);
    health.expectClean();
    await person.context().close();

    // The spent link, opened again in a clean browser: the page opens (a GET changes nothing), Continue refuses.
    const later = await freshPage(browser);
    await later.goto(link);
    await later.getByRole("button", { name: "Continue" }).click();
    await later.waitForURL((u) => u.pathname === "/login");
    await expect(alertWith(later, "This link is invalid or has expired. Ask your admin for a new one.")).toBeVisible();
    await later.context().close();

    // The owner now sees an active member.
    const row = await teamRow(page, email);
    await expect(row).toContainText("Active");
    await expect(row).not.toContainText("Invited");
  });

  test("a new member sees What's new after the first sign-in; Mark as read keeps it away after a reload; Settings › Profile lists it", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(240_000);
    await signIn(page, "owner");
    const email = uniqueEmail("whats.new");
    const name = `Reader ${unique("rd").slice(-4)}`;
    const link = await inviteWithViewOnLoads(page, email, name);
    const person = await freshPage(browser);
    const health = watchPage(person);
    await walkInviteLink(person, link, `${unique("pw")}-Reader`, { keepReleaseNotes: true });

    // Only the latest release for someone who never read any.
    expect(await releaseNotesState(person)).toBe("open");
    const dialog = person.getByRole("dialog", { name: "What's new" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { level: 3, name: RELEASES[0].title })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText([...RELEASES[0].items]);
    await dialog.getByRole("button", { name: "Mark as read" }).click();
    await expect(dialog).toHaveCount(0);

    await person.reload();
    expect(await releaseNotesState(person)).toBe("absent");
    await expect(person.getByRole("dialog", { name: "What's new" })).toHaveCount(0);

    // Still there to read again.
    await person.goto(PROFILE);
    expect(await releaseNotesState(person)).toBe("absent");
    const section = person.locator("section").filter({ has: person.getByRole("heading", { level: 2, name: "What's new" }) });
    await expect(section.getByRole("heading", { level: 3, name: RELEASES[0].title })).toBeVisible();
    health.expectClean();
    await person.context().close();
  });
});

test.describe("password", () => {
  test("a member changes their own password on the profile: wrong current refused, other browsers signed out, old password refused, new one works", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(240_000);
    // A fresh member, so no seeded account's password changes under another spec.
    await signIn(page, "owner");
    const email = uniqueEmail("pwchange");
    const name = `Pw Change ${unique("pc").slice(-4)}`;
    const link = await inviteWithViewOnLoads(page, email, name);
    const person = await freshPage(browser);
    const first = `${unique("pw")}-First`;
    await walkInviteLink(person, link, first);
    // A second browser of the same person, signed in before the change.
    const other = await freshPage(browser);
    await signInWith(other, email, first);

    const health = watchPage(person);
    await person.goto(PROFILE);
    const form = person.locator("form").filter({ has: person.getByRole("button", { name: "Change password" }) });
    const second = `${unique("pw")}-Second`;

    // A wrong current password: said under that field, nothing changes.
    await form.getByLabel("Current password").fill(`${unique("pw")}-Wrong`);
    await form.getByLabel("New password", { exact: true }).fill(second);
    await form.getByLabel("Confirm new password").fill(second);
    await form.getByRole("button", { name: "Change password" }).click();
    await expect(alertWith(form, "The current password is not right.")).toBeVisible();

    await form.getByLabel("Current password").fill(first);
    await form.getByLabel("New password", { exact: true }).fill(second);
    await form.getByLabel("Confirm new password").fill(second);
    await form.getByRole("button", { name: "Change password" }).click();
    await expect(form.getByRole("status")).toHaveText("Password changed.");
    await expect(form.getByLabel("Current password")).toHaveValue("");
    // This browser stays signed in.
    await person.reload();
    await expect(person).toHaveURL(new RegExp(`${PROFILE}$`));
    health.expectClean();

    // The other browser was signed out.
    await other.goto(PROFILE);
    await other.waitForURL((u) => u.pathname === "/login");
    await other.context().close();

    await signOut(person);
    await expectSignInRefused(person, email, first);
    await signInWith(person, email, second);
    await expect(person).toHaveURL(homeFor(memberStanding({ loads: "view" })));
    await person.context().close();
  });
});

type Page = import("@playwright/test").Page;

/** The platform admin's "New room" dialog with an owner; returns the owner's one-time link. */
async function createRoomWithOwner(page: Page, room: string, ownerEmail: string, ownerName: string): Promise<string> {
  await page.goto("/platform/rooms");
  await page.getByRole("link", { name: "New room" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New room" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Room name").fill(room);
  await dialog.getByLabel("Owner email").fill(ownerEmail);
  await dialog.getByLabel("Owner name").fill(ownerName);
  await dialog.getByRole("button", { name: "Create room" }).click();
  await expect(dialog.getByText(`${room} was created.`)).toBeVisible();
  await expect(dialog.getByText("The link starts working 20 seconds after it was made and stays valid for 7 days.")).toBeVisible();
  const link = await readOneTimeLink(page);
  await dialog.getByRole("link", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  return link;
}

/** The rooms grid searched for `name` (quick search), with that room's row. */
async function roomRow(page: Page, name: string, tab: "active" | "archived" = "active") {
  await page.goto(`/platform/rooms?q=${encodeURIComponent(name)}${tab === "archived" ? "&tab=archived" : ""}`);
  const row = page.locator("tr[data-row]").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  return row;
}

/** The platform admin enters a room (every module on, as the seed and the new-room form leave it) from its panel and lands on its home. */
async function enterRoom(page: Page, name: string): Promise<void> {
  const row = await roomRow(page, name);
  await row.getByRole("link").click();
  await page.getByRole("button", { name: "Enter room" }).click();
  await page.waitForURL(homeFor({ platformAdmin: true, enabledModules: DEFAULT_ENABLED_MODULES, member: null }));
  await expect(page.getByText("Platform admin view")).toBeVisible();
  await expect(page.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.platform.name} · ${name}`);
}

test.describe("platform admin", () => {
  test("creates a room with an owner, sees it, enters it and archives it; the owner then lands on the no-room page", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(240_000);
    await signIn(page, "platform");
    await expect(page).toHaveURL("/platform/rooms");
    const room = `QA Room ${unique("r")}`;
    const ownerEmail = uniqueEmail("qa.owner");
    const link = await createRoomWithOwner(page, room, ownerEmail, "Quinn Archer");
    const row = await roomRow(page, room);
    await expect(row).toContainText("Central");
    await expect(row).toContainText("12 of 12");
    await expect(row).toContainText("Active");

    // The owner takes the link and arrives in the new room.
    const owner = await freshPage(browser);
    await walkInviteLink(owner, link, `${unique("pw")}-Owner`);
    // The owner of a new room (the default modules) lands on its first built module.
    await expect(owner).toHaveURL(homeFor(memberStanding({}, true)));
    await expect(owner.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: Quinn Archer · ${room}`);
    await owner.goto(PROFILE);
    // Phase 3 added Settings → Telematics for room admins.
    expect(await settingsTabs(owner)).toEqual(["Profile", "Team", "Company", "Fleet lists", "Accounting", "Telematics"]);

    await enterRoom(page, room);
    await page.goto("/settings/team");
    await expect(page.locator("tr[data-row]").filter({ hasText: ownerEmail })).toContainText("Active");

    // Archive (with its confirmation): the room moves to the Archived tab.
    await (await roomRow(page, room)).getByRole("link").click();
    const panel = page.getByRole("complementary", { name: new RegExp(room) });
    await panel.getByRole("button", { name: "Archive" }).click();
    await expect(panel.getByText(`Everyone in ${room} loses access at once.`)).toBeVisible();
    await panel.getByRole("button", { name: "Archive" }).click();
    await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
    await expect(panel).toContainText("Archived");
    await page.goto(`/platform/rooms?q=${encodeURIComponent(room)}`);
    await expect(page.locator("tr[data-row]").filter({ hasText: room })).toHaveCount(0);
    await expect(await roomRow(page, room, "archived")).toContainText("Archived");

    // Its only member keeps the account but has no room: sent to /no-room from any URL (ACC-9: the URL matches the page).
    await owner.reload();
    await expect(owner).toHaveURL(/\/no-room$/);
    await expect(owner.getByRole("heading", { level: 1, name: "No company available" })).toBeVisible();
    await owner.goto("/settings/team");
    await expect(owner).toHaveURL(/\/no-room$/);
    await expect(owner.getByRole("heading", { level: 1, name: "No company available" })).toBeVisible();
    await owner.goto("/settings/profile");
    await expect(owner).toHaveURL(/\/no-room$/);
    await expect(owner.getByRole("heading", { level: 1, name: "No company available" })).toBeVisible();
    await owner.context().close();
  });

  test("a module switched off for a room is off for the platform admin inside it too: not in the menu, and its URL sends him home", async ({ page }) => {
    test.slow();
    await signIn(page, "platform");
    const room = `QA Modules ${unique("r")}`;
    await createRoomWithOwner(page, room, uniqueEmail("qa.modules"), "Avery Lane");
    await (await roomRow(page, room)).getByRole("link").click();
    const panel = page.getByRole("complementary", { name: new RegExp(room) });
    await panel.getByRole("checkbox", { name: "Loads", exact: true }).uncheck();
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByRole("status")).toHaveText("Saved");

    // Loads is off, yet Accounting, Safety and Maintenance still have groups on the home screen, so that is
    // where the room starts (pinned here as a literal, and by the app's own rule).
    const standing = { platformAdmin: true, enabledModules: DEFAULT_ENABLED_MODULES.filter((k) => k !== "loads"), member: null };
    expect(homeFor(standing)).toBe("/home");
    await panel.getByRole("button", { name: "Enter room" }).click();
    await page.waitForURL(homeFor(standing));
    await expect(page.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.platform.name} · ${room}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Live map" })).toBeVisible();
    await expect(nav.locator('a[href^="/loads"]')).toHaveCount(0);
    expect(await sidebarGroups(page)).toEqual(menuFor(standing));
    await expectRefused(page, "/loads", { redirectTo: "/home" });
    await expectRefused(page, "/loads?new=1", { redirectTo: "/home" });
  });

  test("Reset access on a member of two rooms: the old password stops working; the new link sets a new one", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(300_000);
    await signIn(page, "platform");
    const room = `QA Pair ${unique("r")}`;
    const email = uniqueEmail("two.rooms");
    const name = `Riley Two ${unique("t").slice(-4)}`;
    // First room: this person is its owner (that link is never used: the second add replaces it).
    const firstLink = await createRoomWithOwner(page, room, email, name);
    // Second room: Other Carrier, as an existing account (the platform admin's "Add existing account").
    await enterRoom(page, "Other Carrier");
    await page.goto("/settings/team");
    await page.getByRole("link", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByLabel("Full name").fill(name);
    await dialog.getByRole("checkbox", { name: "Add existing account and reset its password" }).check();
    await dialog.getByRole("button", { name: "Invite" }).click();
    await expect(dialog.getByText(`${name} was invited.`)).toBeVisible();
    const link = await readOneTimeLink(page);
    await dialog.getByRole("link", { name: "Done" }).click();

    const person = await freshPage(browser);
    const first = `${unique("pw")}-First`;
    await walkInviteLink(person, link, first);
    // An owner of the new room and a plain member of Other Carrier: home is that of whichever room is active.
    const twoRoomHome = new RegExp(`^${BASE_URL}(${homeFor(memberStanding({}, true))}|${homeFor(memberStanding({}))})$`);
    await expect(person).toHaveURL(twoRoomHome);
    // Two rooms: the switcher offers exactly those two, never Demo Carrier.
    await person.locator('summary[aria-label^="Room: "]').click();
    const rooms = person.getByRole("group", { name: /^Room: / }).getByRole("button");
    await expect(rooms).toHaveCount(2);
    expect((await rooms.allInnerTexts()).map((t) => t.trim()).sort()).toEqual(["Other Carrier", room].sort());
    await expect(person.getByText("Demo Carrier")).toHaveCount(0);
    await person.keyboard.press("Escape");
    await signOut(person);

    // The first link died when the second was issued.
    const stale = await freshPage(browser);
    await stale.goto(firstLink);
    await stale.getByRole("button", { name: "Continue" }).click();
    await stale.waitForURL((u) => u.pathname === "/login");
    await expect(alertWith(stale, "This link is invalid or has expired.")).toBeVisible();
    await stale.context().close();

    // The platform admin resets the member's access from Other Carrier's team page.
    const row = await teamRow(page, email);
    await row.getByRole("link").click();
    const panel = page.getByRole("complementary", { name: new RegExp(name) });
    await panel.getByRole("button", { name: "Reset access" }).click();
    await expect(panel.getByText(`${name}'s password, sessions and earlier links stop working at once`)).toBeVisible();
    await panel.getByRole("button", { name: "Reset access" }).click();
    const resetLink = await readOneTimeLink(page);

    await expectSignInRefused(person, email, first);
    const second = `${unique("pw")}-Second`;
    await walkInviteLink(person, resetLink, second);
    await expect(person).toHaveURL(twoRoomHome);
    await signOut(person);
    await expectSignInRefused(person, email, first);
    await signInWith(person, email, second);
    await expect(person).toHaveURL(twoRoomHome);
    await person.context().close();
  });
});

// Room invitations (migration 0026). The person with an account in another
// company is made fresh by each run, exactly as the Other Carrier owner was
// made (a room created by the platform admin, its owner's link walked): the
// seeded Other Carrier owner must stay in one room for "rooms are isolated",
// and a second run would find them already invited.
test.describe("an address that already has an account", () => {
  test("the inviter sees what a new address gets; the person joins with their own password, keeps their room, sees both; the link works once; another invitation is declined", async ({ page, browser }) => {
    test.slow();
    test.setTimeout(300_000);
    // An established account in another company.
    await signIn(page, "platform");
    const room = `QA Join ${unique("r")}`;
    const email = uniqueEmail("existing");
    const ownName = `Morgan Own ${unique("m").slice(-4)}`;
    const roomLink = await createRoomWithOwner(page, room, email, ownName);
    const person = await freshPage(browser);
    const password = `${unique("pw")}-Own`;
    await walkInviteLink(person, roomLink, password);
    await signOut(person);

    // Demo Carrier's owner invites a brand-new address and that existing one: the same answer, the same rows.
    const owner = await freshPage(browser);
    await signIn(owner, "owner");
    const fresh = await inviteAndRead(owner, uniqueEmail("brand.new"), `Brand New ${unique("b").slice(-4)}`);
    const typed = `Typed Name ${unique("t").slice(-4)}`;
    const existing = await inviteAndRead(owner, email, typed);
    expect(existing.said).toBe(fresh.said);
    const row = await teamRow(owner, email);
    await expect(row).toContainText(typed);
    await expect(row).not.toContainText(ownName);
    await expect(row).toContainText("Invited");
    await expect(row).toContainText("—");
    await row.getByRole("link").click();
    const panel = owner.getByRole("complementary", { name: new RegExp(typed) });
    await expect(panel.getByRole("button", { name: "New invite link" })).toBeVisible();
    await expect(panel.getByText("Last sign-in")).toHaveCount(0);

    // The person signs in with their own, unchanged password and opens the link.
    await signInWith(person, email, password);
    await expect(person.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${ownName} · ${room}`);
    // Before Continue the link's page is the one every invite link shows, in a private window too.
    const privateWindow = await freshPage(browser);
    await privateWindow.goto(fresh.link);
    const freshPageText = await privateWindow.locator("main").innerText();
    await privateWindow.goto(existing.link);
    expect(await privateWindow.locator("main").innerText()).toBe(freshPageText);
    await privateWindow.context().close();
    await person.goto(existing.link);
    await expect(person.getByRole("heading", { level: 1, name: "Continue to TMS" })).toBeVisible();
    await person.getByRole("button", { name: "Continue" }).click();
    await expect(person.getByRole("heading", { level: 1, name: "Join Demo Carrier" })).toBeVisible();
    await expect(person.getByText("You were invited to join Demo Carrier on TMS.")).toBeVisible();
    await expect(person.getByText(`Invited by ${USERS.owner.name}`)).toBeVisible();
    await expect(person.getByRole("button", { name: "Decline" })).toBeVisible();
    await person.getByRole("button", { name: "Join Demo Carrier" }).click();
    await person.waitForURL((u) => u.pathname !== "/auth/callback");
    // The room they were in stays active; the switcher lists both rooms at once.
    await expect(person.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${ownName} · ${room}`);
    await person.locator('summary[aria-label^="Room: "]').click();
    const rooms = person.getByRole("group", { name: /^Room: / }).getByRole("button");
    await expect(rooms).toHaveCount(2);
    expect((await rooms.allInnerTexts()).map((t) => t.trim()).sort()).toEqual(["Demo Carrier", room].sort());
    await person.keyboard.press("Escape");

    // A second use of the link is refused.
    await person.goto(existing.link);
    await person.getByRole("button", { name: "Continue" }).click();
    await expect(person.getByText("This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one.")).toBeVisible();
    await expect(person.getByRole("button", { name: /Join/ })).toHaveCount(0);

    // Their password and their own room still work.
    await person.goto("/");
    await signOut(person);
    await signInWith(person, email, password);
    await expect(person.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${ownName} · ${room}`);

    // Demo Carrier now sees a member, by the person's own name.
    const joined = await teamRow(owner, email);
    await expect(joined).toContainText("Active");
    await expect(joined).toContainText(ownName);

    // The platform admin invites the same person into Other Carrier without the reset box: an invitation too.
    await enterRoom(page, "Other Carrier");
    await page.goto("/settings/team");
    await page.getByRole("link", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByLabel("Full name").fill(typed);
    await dialog.getByRole("button", { name: "Invite" }).click();
    await expect(dialog.getByText(`${typed} was invited.`)).toBeVisible();
    await expect(dialog.getByText(/already has an account\. They were sent an invitation/)).toBeVisible();
    const declineLink = await readOneTimeLink(page);
    await dialog.getByRole("link", { name: "Done" }).click();

    // Someone else signed in: a refusal that names nobody.
    await owner.goto(declineLink);
    await owner.getByRole("button", { name: "Continue" }).click();
    await expect(owner.getByText("This invitation is for a different account. Sign out and sign in with the invited address.")).toBeVisible();
    await expect(owner.getByText("Other Carrier")).toHaveCount(0);
    await expect(owner.getByText(email)).toHaveCount(0);

    // Signed out: the sign-in page, then back to the invitation; Decline changes nothing for the person.
    const visitor = await freshPage(browser);
    await visitor.goto(declineLink);
    await visitor.getByRole("button", { name: "Continue" }).click();
    await visitor.waitForURL((u) => u.pathname === "/login");
    await visitor.getByLabel("Email").fill(email);
    await visitor.getByLabel("Password").fill(password);
    await visitor.getByRole("button", { name: "Sign in" }).click();
    await expect(visitor.getByRole("heading", { level: 1, name: "Join Other Carrier" })).toBeVisible();
    await visitor.getByRole("button", { name: "Decline" }).click();
    await expect(visitor.getByRole("heading", { level: 1, name: "Invitation declined" })).toBeVisible();
    await visitor.goto("/");
    await visitor.locator('summary[aria-label^="Room: "]').click();
    await expect(visitor.getByRole("group", { name: /^Room: / }).getByRole("button")).toHaveCount(2);
    // Other Carrier's team still shows an unused invite, as for anyone who never answered.
    const declined = await teamRow(page, email);
    await expect(declined).toContainText("Invited");

    await visitor.context().close();
    await owner.context().close();
    await person.context().close();
  });
});

/** Nothing of Demo Carrier on the page: not its name, nor any of its seeded people by email or name. */
async function expectNoDemoCarrier(page: Page): Promise<void> {
  const body = page.locator("body");
  await expect(body).not.toContainText("Demo Carrier");
  for (const who of ["owner", "dispatch", "accounting", "billing", "nomodules"] as const) {
    await expect(body).not.toContainText(USERS[who].email);
    await expect(body).not.toContainText(USERS[who].name);
  }
}

test.describe("rooms are isolated", () => {
  test("the other room's owner never sees Demo Carrier, and hand-typed ids of it give nothing", async ({ page, browser }) => {
    // Ids of Demo Carrier and of one of its members, read from the screens of people who may see them.
    const admin = await freshPage(browser);
    await signIn(admin, "platform");
    const demoRoomId = await (await roomRow(admin, "Demo Carrier")).getAttribute("data-row-id");
    await admin.context().close();
    const owner = await freshPage(browser);
    await signIn(owner, "owner");
    const demoMemberId = await (await teamRow(owner, USERS.dispatch.email)).getAttribute("data-row-id");
    await owner.context().close();
    expect(demoRoomId).toMatch(/^[0-9a-f-]{36}$/);
    expect(demoMemberId).toMatch(/^[0-9a-f-]{36}$/);

    await signIn(page, "otherOwner");
    await expect(page.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.otherOwner.name} · Other Carrier`);
    // One room: no switcher at all, so nothing to list but their own.
    await expect(page.locator('summary[aria-label^="Room: "]')).toHaveCount(0);
    for (const path of ["/settings/profile", "/settings/team", "/settings/company"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoDemoCarrier(page);
    }
    await expect(page.getByLabel("Company name")).toHaveValue("Other Carrier");

    // A Demo Carrier member's id typed into the team page: not found, and none of that member's data.
    await page.goto(`/settings/team?id=${demoMemberId}`);
    await expect(page.getByRole("complementary").getByText("This record no longer exists.")).toBeVisible();
    await expectNoDemoCarrier(page);
    // Demo Carrier's id: the platform page is not there for this user at all.
    await expectRefused(page, `/platform/rooms?id=${demoRoomId}`, { notFound: true });
    // Demo Carrier's id as the active-room cookie: ignored, the user stays in their own room.
    await page.context().addCookies([{ name: "tms-active-org", value: demoRoomId!, url: BASE_URL }]);
    await page.goto("/settings/team");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoDemoCarrier(page);
    await page.goto("/settings/company");
    await expect(page.getByLabel("Company name")).toHaveValue("Other Carrier");
  });
});

test.describe("accessibility and robustness smoke, signed in", () => {
  test("team page (owner): one h1, named controls, no errors while opening a member and the invite dialog", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "owner");
    await page.goto("/settings/team");
    await expectAccessibleBasics(page);
    await (await teamRow(page, USERS.dispatch.email)).getByRole("link").click();
    await expect(page.getByRole("complementary", { name: new RegExp(USERS.dispatch.name) })).toBeVisible();
    await expectAccessibleBasics(page);
    await page.getByRole("link", { name: "Invite member" }).click();
    await expect(page.getByRole("dialog", { name: "Invite member" })).toBeVisible();
    await expectAccessibleBasics(page);
    health.expectClean();
  });

  test("rooms page (platform admin): one h1, named controls, no errors while opening a room and the new-room dialog", async ({ page }) => {
    const health = watchPage(page);
    await signIn(page, "platform");
    await expect(page).toHaveURL("/platform/rooms");
    await expectAccessibleBasics(page);
    await (await roomRow(page, "Demo Carrier")).getByRole("link").click();
    await expect(page.getByRole("complementary", { name: /Demo Carrier/ })).toBeVisible();
    await expectAccessibleBasics(page);
    await page.getByRole("link", { name: "New room" }).first().click();
    await expect(page.getByRole("dialog", { name: "New room" })).toBeVisible();
    await expectAccessibleBasics(page);
    // A room id that names no room: the panel says so, nothing else.
    await page.goto("/platform/rooms?id=00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("complementary", { name: "Not found" })).toContainText("This record no longer exists.");
    health.expectClean();
  });
});
