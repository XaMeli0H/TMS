// Shared steps of the end-to-end checks. Later phases reuse these: the seeded
// accounts (USERS), signing in through the real form (signIn, signInAs),
// unique names for anything a test creates (unique), the "refused, never a
// server error" check (expectRefused), the browser-health watcher (watchPage),
// and the invite-link walk with its two real 20-second waits (walkInviteLink).
// Where people land and what their menu shows (HOMES, homeFor, menuFor) come
// from the app's own pure rules over the seeded rights and the room's modules,
// so they follow as modules get built.
//
// The accounts come from the seed (scripts/seed-data/foundation.ts); the
// password is the seed's one local password. Nothing here reads or writes the
// database directly: every step goes through the screens.
import { expect, type Browser, type Locator, type Page, type Response } from "@playwright/test";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, DEMO_ROOMS } from "../scripts/seed-data/foundation";
import { homePath } from "../src/lib/auth/home";
import type { SessionContext } from "../src/lib/auth/session";
import { DEFAULT_ENABLED_MODULES, type ModuleAccess, type ModuleKey } from "../src/lib/rights/modules";
import { navFor, phoneTabs } from "../src/lib/shell/nav";
import { LINK_PAGE } from "../src/lib/team/invitation-policy";
import { LINK_DELTA_S } from "../src/lib/team/link-timing";

export type Who = "owner" | "dispatch" | "accounting" | "billing" | "nomodules" | "platform" | "otherOwner";

/** The seeded accounts (supabase/seed/README.md). `room` is the only room each one belongs to. */
export const USERS: Record<Who, { email: string; name: string; room: string | null }> = {
  owner: { email: "owner@demo.tms.local", name: "Dana Whitfield", room: "Demo Carrier" },
  dispatch: { email: "dispatch@demo.tms.local", name: "Luis Ortega", room: "Demo Carrier" },
  accounting: { email: "accounting@demo.tms.local", name: "Priya Nair", room: "Demo Carrier" },
  billing: { email: "billing@demo.tms.local", name: "Elena Marsh", room: "Demo Carrier" },
  nomodules: { email: "nomodules@demo.tms.local", name: "Sam Brennan", room: "Demo Carrier" },
  platform: { email: "admin@tms.local", name: "Morgan Platt", room: null },
  otherOwner: { email: "owner@other.tms.local", name: "Jordan Reyes", room: "Other Carrier" },
};

export const PASSWORD = DEMO_PASSWORD;

/** Where the app sends a user with no module to show: the profile. */
export const PROFILE = "/settings/profile";

/** Who someone is, as far as landing and the menu go: platform admin or not, the room's modules, their membership. */
export type Standing = {
  platformAdmin?: boolean;
  /** The active room's switched-on modules; null when the person is in no room. */
  enabledModules: readonly ModuleKey[] | null;
  member: { isOwner: boolean; moduleAccess: ModuleAccess } | null;
};

/** The smallest session the app's pure landing and menu rules read. */
function sessionOf(x: Standing): SessionContext {
  const organization = x.enabledModules ? ({ id: "room", name: "room", enabled_modules: [...x.enabledModules] } as unknown as SessionContext["organization"]) : null;
  const member = x.member ? ({ is_owner: x.member.isOwner, is_active: true, module_access: x.member.moduleAccess } as unknown as SessionContext["member"]) : null;
  return { isPlatformAdmin: x.platformAdmin === true, organization, member, memberships: [], timezone: "America/Chicago" } as unknown as SessionContext;
}

/**
 * The page a person lands on after sign-in, and where a refused page sends
 * them: the app's own rule (homePath: the first built module that is switched
 * on in the room and viewable, else the profile) over their standing.
 */
export function homeFor(x: Standing): string {
  return homePath(sessionOf(x));
}

/** The sidebar groups the app's own menu rule (navFor) gives that standing. */
export function menuFor(x: Standing): string[] {
  return navFor(sessionOf(x)).map((g) => g.label);
}

/** Every menu item's label, group by group, the app's own rule (navFor) gives that standing. */
export function menuItemsFor(x: Standing): string[] {
  return navFor(sessionOf(x)).flatMap((g) => g.items.map((i) => i.label));
}

/** A menu link by its label; an item may carry a number after it (Accounting: loads with all papers). */
export function menuItemName(label: string): RegExp {
  return new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\d*$`);
}

/** The phone tab bar's destinations (phoneTabs over navFor) for that standing, before "Menu". */
export function phoneTabsFor(x: Standing): string[] {
  return phoneTabs(navFor(sessionOf(x))).map((i) => i.label);
}

/** A seeded account's standing, from the seed data itself (rights and the room's modules). */
export function standingOf(who: Who): Standing {
  const account = DEMO_ACCOUNTS.find((a) => a.email === USERS[who].email)!;
  if (!account.membership) return { platformAdmin: account.platformAdmin === true, enabledModules: null, member: null };
  const room = DEMO_ROOMS.find((r) => r.key === account.membership!.room)!;
  return { platformAdmin: account.platformAdmin === true, enabledModules: room.enabledModules, member: { isOwner: account.membership.isOwner, moduleAccess: account.membership.moduleAccess } };
}

/** Landing page of each seeded account. */
export const HOMES = Object.fromEntries((Object.keys(USERS) as Who[]).map((w) => [w, homeFor(standingOf(w))])) as Record<Who, string>;

/** A room member created by a test in a seeded room (all modules on) or a new room (the default modules), with these rights. */
export function memberStanding(moduleAccess: ModuleAccess, isOwner = false, enabledModules: readonly ModuleKey[] = DEFAULT_ENABLED_MODULES): Standing {
  return { enabledModules, member: { isOwner, moduleAccess } };
}

/** The app's address under test: playwright.config.ts's baseURL (E2E_PORT, 3200 by default). */
export const BASE_URL = `http://localhost:${Number(process.env.E2E_PORT || 3200)}`;

/**
 * Runs the telematics sweep once, as the cron does: POST /api/telematics/sync
 * with the local CRON_SECRET (from .env.local, loaded by playwright.config.ts)
 * and expects 200. Sent with Node's own fetch from the test process, not
 * Playwright's request context, so the secret is in no trace and no report.
 * The sweep syncs every enabled room: call it only while every enabled room is
 * a simulator room (the seed's Demo Carrier; the settings checks put it back
 * to the simulator in a `finally`).
 */
export async function syncTelematics(): Promise<void> {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is not set (locally: npm run env:local)");
  const res = await fetch(`${BASE_URL}/api/telematics/sync`, { method: "POST", headers: { authorization: `Bearer ${secret}` } });
  expect(res.status, "the telematics sweep answered").toBe(200);
  const body = (await res.json()) as { rooms?: { ok: boolean; skipped?: string; code?: string }[] };
  // A room synced moments ago (the seed, Sync now) is skipped by the once-a-minute rule: its data is fresh anyway.
  const failed = (body.rooms ?? []).filter((r) => !r.ok && !r.skipped);
  expect(failed, "rooms whose sync failed").toEqual([]);
}

/** The app's own alert with this text (Next's empty route announcer also has role=alert). */
export function alertWith(scope: Page | Locator, text: string | RegExp) {
  return scope.getByRole("alert").filter({ hasText: text });
}

/** Something no other run has used: `${prefix}-<time>-<random>`, lower case. */
export function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** A fresh address for a person a test invites: its own domain, so it never looks like a seeded Demo Carrier account. */
export function uniqueEmail(prefix: string): string {
  return `${unique(prefix)}@e2e.tms.local`;
}

/**
 * Signs in through the sign-in form with an email and password and waits until
 * the app has moved off /login. A successful sign-in clears its own record in
 * the sign-in limiter, so the suite's many sign-ins never add up against it.
 */
export async function signInWith(page: Page, email: string, password: string, opts: { from?: string } = {}): Promise<void> {
  await page.goto(opts.from ?? "/login");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname !== "/login", { timeout: 45_000 });
}

/** Signs a seeded account in (USERS) and waits for its first page. */
export async function signIn(page: Page, who: Who): Promise<void> {
  await signInWith(page, USERS[who].email, PASSWORD);
}

/** A sign-in that must fail: the form stays on /login and says so. Counts as one failure in the limiter. */
export async function expectSignInRefused(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Next's route announcer is a role=alert too: look for the form's own message.
  await expect(page.getByRole("alert").filter({ hasText: "Email or password is incorrect." })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/login");
}

/** Signs out through the user menu at the foot of the sidebar. */
export async function signOut(page: Page): Promise<void> {
  // The menu is a <details>: its <summary> carries the name "Account: <name> · <room>".
  await page.locator('summary[aria-label^="Account: "]').click();
  await page.getByRole("group", { name: /^Account: / }).getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => u.pathname === "/login");
}

/** A new, signed-out browser (its own cookies) with one page. */
export async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

/** The sidebar's groups, by their accessible names, in order. */
export async function sidebarGroups(page: Page): Promise<string[]> {
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  return nav.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
}

/** The settings section tabs the page shows (Profile, Team, Company). */
export async function settingsTabs(page: Page): Promise<string[]> {
  const strip = page.getByRole("navigation", { name: "Settings sections" });
  await expect(strip).toBeVisible();
  return strip.getByRole("link").allInnerTexts();
}

/**
 * Opens `path` as the signed-in user and asserts it is refused the way the
 * guards refuse: a 404 page (platform pages) or a redirect to `redirectTo`.
 * Never a server error, in the document or in any response on the way.
 */
export async function expectRefused(page: Page, path: string, outcome: { notFound: true } | { redirectTo: string }): Promise<void> {
  const errors: string[] = [];
  const onResponse = (r: Response) => {
    if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`);
  };
  page.on("response", onResponse);
  try {
    const res = await page.goto(path);
    expect(res, `no response for ${path}`).not.toBeNull();
    const status = res!.status();
    expect(status, `${path} answered ${status}`).toBeLessThan(500);
    if ("notFound" in outcome) {
      expect(status, `${path} should be a 404`).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(new URL(path, "http://x").pathname);
    } else {
      await page.waitForURL((u) => u.pathname === outcome.redirectTo);
      expect(status).toBe(200);
    }
  } finally {
    page.off("response", onResponse);
  }
  expect(errors, `server errors while opening ${path}`).toEqual([]);
}

/**
 * Collects what a healthy page never produces: console errors, uncaught
 * exceptions, failed requests and responses of 400 or more. `expectClean()`
 * asserts there were none. A navigation that cancels a request Next started
 * itself (a prefetch or an RSC fetch made moot by the navigation, which
 * Chromium reports as net::ERR_ABORTED) is not a failure and is ignored;
 * statuses in `allowStatus` are expected answers (for example 404 of a refusal).
 */
export function watchPage(page: Page, opts: { allowStatus?: number[] } = {}) {
  const problems: string[] = [];
  const allowed = opts.allowStatus ?? [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // Chromium echoes every error response in the console; an allowed status is not a problem there either.
    const echoed = /the server responded with a status of (\d{3})/.exec(m.text());
    if (echoed && allowed.includes(Number(echoed[1]))) return;
    problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (why === "net::ERR_ABORTED") return;
    problems.push(`request failed: ${r.method()} ${r.url()} (${why})`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !allowed.includes(r.status())) problems.push(`response ${r.status()}: ${r.request().method()} ${r.url()}`);
  });
  return {
    problems,
    expectClean: () => expect(problems, "console errors, failed requests or error responses").toEqual([]),
  };
}

/**
 * The page's basic accessibility: exactly one h1, and every visible form
 * control (input, select, textarea, button) has an accessible name. Checked
 * with Playwright's own accessible-name computation, so a label, aria-label
 * or aria-labelledby all count.
 */
export async function expectAccessibleBasics(page: Page): Promise<void> {
  await expect(page.locator("h1")).toHaveCount(1);
  const controls = page.locator("input:not([type=hidden]), select, textarea, button");
  const n = await controls.count();
  const unnamed: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = controls.nth(i);
    if (!(await c.isVisible())) continue;
    const role = await c.evaluate((el) => (el.tagName === "BUTTON" ? "button" : el.tagName === "SELECT" ? "combobox" : (el as HTMLInputElement).type || "textbox"));
    // aria snapshot gives the computed name: `- role "name"`.
    const snap = await c.ariaSnapshot();
    if (!/"[^"]+"/.test(snap.split("\n")[0] ?? "")) unnamed.push(`${role}: ${(await c.evaluate((el) => el.outerHTML)).slice(0, 160)}`);
  }
  expect(unnamed, "form controls without an accessible name").toEqual([]);
}

/**
 * The rows of a CSV file (RFC 4180): quoted fields may hold commas, doubled
 * quotes and line breaks. A leading byte-order mark is dropped; a trailing
 * line break ends the last row, it does not start an empty one.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The one-time link a dialog shows once after an invite or a reset. */
export async function readOneTimeLink(page: Page): Promise<string> {
  const box = page.getByRole("textbox", { name: "One-time link" });
  await expect(box).toBeVisible();
  const link = await box.inputValue();
  expect(link.startsWith(`${BASE_URL}/auth/callback?`), link).toBe(true);
  expect(link.slice(BASE_URL.length)).toMatch(/^\/auth\/callback\?token_hash=[A-Za-z0-9_-]{43}&type=invite$/);
  return link;
}

/** The link timing (src/lib/team/link-timing.ts) plus room for a busy machine. */
const STEP_WAIT_MS = (LINK_DELTA_S + 25) * 1000;

/**
 * Walks a one-time link as the invited person does, in `page` (a signed-out
 * browser): open it (the GET changes nothing, so it is reloaded once to show
 * that), press Continue until the link is active (the first presses within
 * 20 s of the issue are told to wait), let "Preparing your account" count down
 * and move on by itself, and set the password. Ends on the page the app sends
 * the person to afterwards. Waits by state only: each press's own answer (the
 * redirect the server action returns: the notice, or step=finish), then the
 * redirect to set-password. `notYetIssuedAt` (when the link was read) asks for
 * the early refusal to be shown first, while the link is safely young.
 *
 * A person invited here has read no release notes, so the What's new dialog
 * would cover their first page and every later one: the walk marks them read
 * (markReleaseNotesRead), unless `keepReleaseNotes` asks to leave the dialog
 * for the test itself.
 */
export async function walkInviteLink(page: Page, link: string, password: string, opts: { notYetIssuedAt?: number; keepReleaseNotes?: boolean } = {}): Promise<void> {
  // Before Continue every invite link shows the same neutral page (review M1: it must not tell a new account from an invitation).
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: LINK_PAGE.title })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: LINK_PAGE.title })).toBeVisible();

  // An early press: the page says the link is almost ready, waits and presses Continue itself.
  const notYet = page.getByText("Your link is almost ready.", { exact: true });
  const preparing = page.getByRole("heading", { level: 1, name: "Preparing your account" });
  const onFinish = (u: URL) => u.pathname === "/auth/callback" && u.searchParams.get("step") === "finish";
  /** Presses Continue and reads where the server sends the press (Next's action redirect): the finish step, or the notice. */
  const press = async (): Promise<"accepted" | "refused"> => {
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/auth/callback");
    await page.getByRole("button", { name: "Continue" }).click();
    const target = (await posted).headers()["x-action-redirect"] ?? "";
    if (/[?&]step=finish/.test(target)) return "accepted";
    expect(target, "a refused press comes back with the notice").toMatch(/[?&]notice=not_yet/);
    await page.waitForURL((u) => u.searchParams.get("notice") === "not_yet");
    await expect(notYet).toBeVisible();
    return "refused";
  };

  // "Not active yet" is asserted only while the issue is safely younger than the gap (a busy machine may be slower).
  if (opts.notYetIssuedAt !== undefined) {
    const age = Date.now() - opts.notYetIssuedAt;
    if (age < (LINK_DELTA_S - 8) * 1000) {
      expect(await press()).toBe("refused");
      await expect(preparing).toHaveCount(0);
    } else {
      // A slow machine must not hide a regression of the early refusal: say so and fail.
      throw new Error(`"not active yet" cannot be asserted: the link was already ${Math.round(age / 1000)} s old at the first press (limit ${LINK_DELTA_S - 8} s). The machine is too busy for this check; run it again.`);
    }
  }
  // Each refused press comes back to this page with the notice; the first accepted one goes to step=finish.
  await expect(async () => {
    if (onFinish(new URL(page.url()))) return;
    expect(await press()).toBe("accepted");
  }).toPass({ timeout: STEP_WAIT_MS, intervals: [2_000] });
  await page.waitForURL(onFinish);
  await expect(preparing).toBeVisible();

  await expect(page.getByRole("status")).toContainText(/Continuing/);
  await page.waitForURL((u) => u.pathname === "/auth/set-password", { timeout: STEP_WAIT_MS });
  await expect(page.getByRole("heading", { level: 1, name: "Set your password" })).toBeVisible();
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Repeat password").fill(password);
  await page.getByRole("button", { name: "Set password" }).click();
  await page.waitForURL((u) => u.pathname !== "/auth/set-password");
  if (!opts.keepReleaseNotes) await markReleaseNotesRead(page);
}

/**
 * The What's new dialog's state on this page: absent when the server found
 * nothing unread (the seeded accounts have read everything), else what the
 * client decided once the shell was up ("open" or "closed"). Waits for the
 * shell (or the no-room card) first: the marker comes with the layout.
 */
export async function releaseNotesState(page: Page): Promise<"absent" | "open" | "closed"> {
  await expect(page.locator("#main").or(page.getByRole("heading", { level: 1, name: "No company available" })).first()).toBeVisible();
  const marker = page.locator("[data-release-notes]");
  if ((await marker.count()) === 0) return "absent";
  await expect(marker).not.toHaveAttribute("data-release-notes", "pending");
  return (await marker.getAttribute("data-release-notes")) === "open" ? "open" : "closed";
}

/** Presses "Mark as read" when the What's new dialog is open, and waits until it is stored (the dialog closes only then). */
export async function markReleaseNotesRead(page: Page): Promise<void> {
  if ((await releaseNotesState(page)) !== "open") return;
  const dialog = page.getByRole("dialog", { name: "What's new" });
  await dialog.getByRole("button", { name: "Mark as read" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Opens the team screen with a quick search for `text` and returns that member's row. */
export async function teamRow(page: Page, text: string) {
  await page.goto(`/settings/team?q=${encodeURIComponent(text)}`);
  const row = page.locator("tr[data-row]").filter({ hasText: text });
  await expect(row).toHaveCount(1);
  return row;
}

/**
 * The platform admin (signed in on `page`) enters the room called `name`
 * through its panel on Platform › Rooms, and waits until the app shows the
 * room (the "Platform admin view" banner and the account line). In a
 * context of its own, so another page of the same context switches too.
 */
export async function enterRoomAsPlatformAdmin(page: Page, name: string): Promise<void> {
  await page.goto(`/platform/rooms?q=${encodeURIComponent(name)}`);
  const row = page.locator("tr[data-row]").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").click();
  await page.getByRole("button", { name: "Enter room" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/platform"));
  await expect(page.getByText("Platform admin view")).toBeVisible();
  await expect(page.locator('summary[aria-label^="Account: "]')).toHaveAttribute("aria-label", `Account: ${USERS.platform.name} · ${name}`);
}

/**
 * Presses a one-click status step and waits for its history line (decision 12,
 * 2026-11-17): a step the database finds too fast for its leg asks "Confirm the
 * time" first; this saves it with the time the question offers (now). Returns
 * whether it was asked.
 */
export async function pressStep(page: Page, button: Locator, history: Locator): Promise<boolean> {
  const before = await history.count();
  await button.click();
  const ask = page.getByRole("dialog", { name: "Confirm the time" });
  await expect(history.nth(before).or(ask)).toBeVisible();
  const asked = await ask.isVisible();
  if (asked) await ask.getByRole("button", { name: "Save with this time" }).click();
  await expect(history).toHaveCount(before + 1);
  return asked;
}

/** Fill a DateTimeField: `field` is its labelled date box, `value` is "YYYY-MM-DDTHH:mm". */
export async function fillDateTime(field: Locator, value: string): Promise<void> {
  await field.fill(value.slice(0, 10));
  await field.locator("xpath=ancestor::*[@data-date-time][1]").getByLabel("Time", { exact: true }).fill(value.slice(11, 16));
}

/** The "YYYY-MM-DDTHH:mm" value a DateTimeField carries (its hidden datetime-local input). */
export async function dateTimeValue(field: Locator): Promise<string> {
  return field.locator("xpath=ancestor::*[@data-date-time][1]").locator('input[type="datetime-local"]').inputValue();
}

/** "2026-11-15" as a date box shows it: "11/15/2026". */
export function usDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
}

/**
 * Chooses the option of a unit picker (trucks, trailers, drivers) whose text is
 * `label` or starts with "<label> · " (the pickers append status notes and
 * where the unit is: "27721 · on 1031", "Brian Kowalski · pre-hire").
 */
export async function pickUnit(select: Locator, label: string): Promise<void> {
  const value = await select.locator("option").evaluateAll((os, l) => (os as HTMLOptionElement[]).find((o) => o.text === l || o.text.startsWith(`${l} · `))?.value ?? null, label);
  expect(value, `${label} is offered`).not.toBeNull();
  await select.selectOption(value!);
}

/** Opens the truck's or trailer's card (found by its unit number on the All tab) and returns the panel. */
export async function openUnitCard(page: Page, kind: "truck" | "trailer", unit: string): Promise<Locator> {
  await page.goto(`${kind === "truck" ? "/trucks" : "/trailers"}?tab=all&q=${encodeURIComponent(unit)}`);
  const row = page.locator("tr[data-row]").filter({ hasText: unit });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  const panel = page.getByRole("complementary", { name: `${kind === "truck" ? "Truck" : "Trailer"} ${unit}` });
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * In the open truck card: Hook trailer (or Change trailer), choose `trailerUnit`,
 * tick "Take it from truck …" when asked to and offered, and Hook. Returns the
 * dialog's alert text when the server refused, else null (the dialog closed).
 */
export async function hookTrailerOnTruckCard(page: Page, panel: Locator, truckUnit: string, trailerUnit: string, opts: { takeOver: boolean }): Promise<string | null> {
  await panel.getByRole("link", { name: /^(Hook trailer|Change trailer)$/ }).click();
  const dialog = page.getByRole("dialog", { name: `Hook trailer to ${truckUnit}` });
  await expect(dialog).toBeVisible();
  await pickUnit(dialog.getByLabel("Trailer", { exact: true }), trailerUnit);
  const box = dialog.getByRole("checkbox", { name: /^Take it from truck / });
  if (opts.takeOver && (await box.count()) > 0) await box.check();
  await dialog.getByRole("button", { name: "Hook", exact: true }).click();
  const refusal = dialog.getByRole("alert");
  await expect(async () => {
    expect((await dialog.count()) === 0 || (await refusal.count()) > 0).toBe(true);
  }).toPass();
  return (await dialog.count()) === 0 ? null : (await refusal.innerText()).trim();
}

/** Makes sure truck `truckUnit` pulls trailer `trailerUnit` (a take-over from another truck, a change from another trailer), through the truck's card. */
export async function ensureHooked(page: Page, truckUnit: string, trailerUnit: string): Promise<void> {
  const panel = await openUnitCard(page, "truck", truckUnit);
  if ((await panel.getByRole("button", { name: `Unhook trailer ${trailerUnit}` }).count()) > 0) return;
  expect(await hookTrailerOnTruckCard(page, panel, truckUnit, trailerUnit, { takeOver: true })).toBeNull();
  await expect(panel.getByRole("button", { name: `Unhook trailer ${trailerUnit}` })).toBeVisible();
}

/** Makes sure truck `truckUnit` pulls no trailer, through the truck's card. */
export async function ensureUnhooked(page: Page, truckUnit: string): Promise<void> {
  const panel = await openUnitCard(page, "truck", truckUnit);
  const unhook = panel.getByRole("button", { name: /^Unhook trailer / });
  if ((await unhook.count()) === 0) return;
  await unhook.click();
  await expect(panel.getByText("No trailer hooked")).toBeVisible();
}

/** What the drag-and-drop live regions say right now (dnd-kit renders one per sortable list). */
function dndAnnouncements(page: Page): Promise<string> {
  return page.locator('[id^="DndLiveRegion-"]').allTextContents().then((t) => t.join("|"));
}

/**
 * Presses a key during a keyboard drag and waits until the drag has heard it: the live region
 * announces every pick-up, move and drop, so a changed announcement means the key was handled.
 */
export async function pressInDrag(page: Page, key: string): Promise<void> {
  // Right after a pick-up the region moves on by itself from "Picked up X." to "X is in its own place.":
  // that change is not an answer to the next key, so it is waited out first (briefly; it may never come).
  await expect.poll(() => dndAnnouncements(page), { timeout: 2_000 }).not.toMatch(/Picked up [^|]*\.$/).catch(() => {});
  const before = await dndAnnouncements(page);
  // The drag starts listening for keys a moment after the pick-up. A key pressed in that gap is lost
  // (nothing is announced), so an unheard key is pressed again; a heard one is never repeated.
  await expect(async () => {
    await page.keyboard.press(key);
    await expect.poll(() => dndAnnouncements(page), { timeout: 2_000 }).not.toBe(before);
  }).toPass({ timeout: 15_000 });
}
