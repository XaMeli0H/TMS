# Phase 0 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A running, tested skeleton of the TMS: local database with rooms, members, module rights and audit; sign-in; the approved desktop shell in light and dark themes; a reusable server-driven data grid; team and rights screens; a platform admin that creates rooms.

**Architecture:** Next.js 16 App Router with server components and server actions over a local Supabase stack. Every table carries `organization_id` and is protected twice: row-level security in Postgres and a guard at the top of each server action. All colours come from one CSS-variable token set with a light and a dark value.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Tailwind CSS 4, Supabase (Postgres 17, Auth, RLS) via CLI 2.105.0, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-14-tms-design.md` (Russian; read sections 2, 3, 5 before starting any task). Approved look: `docs/design/approved-shell-loads-live.html`.

## Global Constraints

- **Never commit or push.** The owner has not asked for commits. End each task by reporting changed paths; the coordinator stages a checkpoint.
- **Never touch `/Users/ruslan/Projects/kepwise` except to read it**, and never touch its Docker containers or ports 3000, 3100, 54320–54329. TMS uses ports: Next 3200; Supabase API 55321, DB 55322, shadow DB 55320, pooler 55329.
- Before writing Next.js code, read the relevant guide under `node_modules/next/dist/docs/`. Next 16 uses `src/proxy.ts`, not `middleware.ts`.
- UI text is English only: short, sentence case, no exclamation marks. US conventions: miles, gallons, USD, 2-letter state codes.
- Money is integer cents (`bigint`, `_cents`). Distances are miles (`numeric(10,1)`, `_mi`). Timestamps are `timestamptz`.
- "Today" on the server is `todayIn(tz)`. `new Date().toISOString().slice(0, 10)` is forbidden.
- Every application table: `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references organizations`, `created_at`, `updated_at` with the `set_updated_at()` trigger, RLS enabled, policies written with the helper functions, and the `prevent_org_change()` trigger. No hard deletes: archive with `archived_at`.
- Every server action that changes data starts with `assertModule(...)` or `requirePlatform()`, throws only `ActionError(code)`, and calls `recordAuditEvent(...)` on success.
- `createAdminClient()` may be imported only from files under `src/lib/platform/`, `src/lib/actions/platform*.ts`, `src/lib/actions/team.ts`, `src/lib/telematics/`, and `scripts/`.
- Colours only through the tokens in `src/app/globals.css`. No hex, `rgb()`, `hsl()` or Tailwind palette classes (`bg-zinc-100`, `text-red-500`) anywhere else.
- No new runtime dependency without a line in the task report saying why.
- Demo data is fictional. Nothing from `untitled folder/` may be copied into seed, tests or docs.
- Growing tables are read page by page with an explicit order. `.update()` and `.delete()` check affected rows when logic depends on them.

## Review Focus

1. A user who belongs to no room signs in: they must land on a clear "no room" page, not a redirect loop or a crash.
2. A member whose only room was archived or who was deactivated mid-session: the next request must drop them to the "no room" page, and RLS must already return nothing.
3. A `next` parameter such as `//evil.com` or `/\evil.com` on the login page: must fall back to the home path.
4. A grid URL with garbage (`?sort=drop table&page=-3&f.status=`): must render the default view, never a 500.
5. Two org admins edit the same member's rights at once, or an admin removes their own `admin` right: the room must always keep at least one owner, and nobody can grant a right they do not hold.

Each line has its test in the task that owns the code (Tasks 3, 5, 6, 7).

---

### Task 1: Scaffold, tooling and local database

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `postcss.config.mjs`, `vitest.config.mts`, `vitest.setup.ts`, `playwright.config.ts`, `.gitignore`, `.env.example`, `AGENTS.md`, `CLAUDE.md`
- Create: `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css` (Tailwind import only; Task 4 fills it)
- Create: `supabase/config.toml`, `scripts/env-local.mjs`
- Test: `src/lib/qa/project-config.test.ts`

**Interfaces:**
- Produces npm scripts: `dev` (`next dev -p 3200`), `build`, `start` (`next start -p 3200`), `lint`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `db:start`, `db:stop`, `db:reset`, `db:status`, `env:local`, `seed`, `qa:rls`, `e2e`, `qa` (runs lint, typecheck, test, build, qa:rls, e2e in that order and stops at the first failure). `seed`, `qa:rls` and `e2e` may point at files later tasks create.
- Produces env names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL` (`http://localhost:3200`), `CRON_SECRET`.
- Produces path alias `@/*` → `src/*`; vitest alias `server-only` → `next/dist/compiled/server-only/empty.js`.

- [ ] **Step 1:** Create the Next.js 16 app by hand (not `create-next-app`, the directory is not empty): `next`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`; dev: `typescript`, `@types/node`, `@types/react`, `@types/react-dom`, `tailwindcss@^4`, `@tailwindcss/postcss`, `eslint@^9`, `eslint-config-next`, `vitest`, `@vitejs/plugin-react`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@playwright/test`, `tsx`, `supabase@2.105.0`. Use the current stable of each; `tsconfig.json` mirrors `/Users/ruslan/Projects/kepwise/tsconfig.json` minus the `mobile`/`desktop` excludes.
- [ ] **Step 2:** `supabase/config.toml` with `project_id = "tms"`, API 55321, DB 55322, shadow 55320, pooler 55329, `major_version = 17`, `[auth] site_url = "http://localhost:3200"`, `enable_signup = false`, email confirmations off, minimum password length 10. `db:start` runs `supabase start -x studio,imgproxy,logflare,vector,realtime,edge-runtime,postgres-meta,mailpit` (check `npx supabase start --help` for the exact service names in 2.105.0).
- [ ] **Step 3:** `scripts/env-local.mjs` runs `npx supabase status -o env` and writes `.env.local` (git-ignored) with the five env names; it generates a random `CRON_SECRET` if none exists and never prints keys.
- [ ] **Step 4:** `.gitignore`: `node_modules`, `.next`, `.env*.local`, `.DS_Store`, `untitled folder/`, `.superpowers/`, `.playwright-mcp/`, `test-results/`, `playwright-report/`, `tsconfig.tsbuildinfo`, `supabase/.temp/`, `supabase/.branches/`.
- [ ] **Step 5:** `AGENTS.md` in Russian (the owner reads it): the Global Constraints above, the layer order for a module (migration with RLS → types → pure logic with tests → server actions with guard → screen → seed → e2e), the port table, and "read `node_modules/next/dist/docs/` first". `CLAUDE.md` contains only `@AGENTS.md`.
- [ ] **Step 6: Write the failing test** `src/lib/qa/project-config.test.ts`:

```ts
it("pins TMS ports away from KEPwise", () => {
  const toml = readFileSync("supabase/config.toml", "utf8");
  expect(toml).toMatch(/project_id = "tms"/);
  for (const p of ["54320", "54321", "54322", "54323", "54324", "54327", "54329"]) expect(toml).not.toContain(p);
  expect(toml).toMatch(/enable_signup = false/);
});
it("runs Next on 3200", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  expect(pkg.scripts.dev).toContain("3200");
});
it("keeps the owner's screenshots out of git", () => {
  expect(readFileSync(".gitignore", "utf8")).toContain("untitled folder/");
});
```

- [ ] **Step 7:** Run `npm run db:start && npm run env:local`. Expected: stack up, `npx supabase status` shows API on 55321; `docker ps` still lists every `*_kepwise` container untouched.
- [ ] **Step 8:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: all pass. Run `npm run dev` briefly and fetch `http://localhost:3200/` → 200.
- [ ] **Step 9: Checkpoint.** Report changed paths and the exact versions installed.

---

### Task 2: Database baseline — rooms, members, rights, audit

**Files:**
- Create: `supabase/migrations/20261114120000_0001_platform_base.sql`
- Create: `src/types/database.ts`
- Create: `scripts/qa-rls.mjs`, `scripts/qa-rls.cases.mjs`
- Test: `src/lib/qa/migrations.test.ts`

**Interfaces:**
- Consumes: Task 1 scripts and env.
- Produces tables: `organizations (name, timezone default 'America/Chicago', enabled_modules text[] not null, settings jsonb, archived_at)`, `profiles (id → auth.users, full_name, theme check in ('system','light','dark') default 'system')`, `organization_members (organization_id, user_id, is_owner, is_active, title, module_access jsonb, unique (organization_id, user_id))`, `platform_admins (user_id pk)`, `audit_log (organization_id, entity_type, entity_id, action, actor_id, payload, created_at)`, `user_table_prefs (user_id, organization_id, table_key, columns jsonb, unique (user_id, organization_id, table_key))`.
- Produces SQL functions (all `security definer`, `set search_path = public`, `stable` where applicable):
  - `verified_uid() returns uuid` — `auth.uid()`, or NULL when the user has a verified MFA factor and the JWT `aal` is not `aal2`. Port from KEPwise `supabase/migrations/20260928020000_197_access_hardening.sql`.
  - `is_platform_admin() returns boolean`
  - `member_org_ids() returns setof uuid` — active memberships in non-archived rooms. **For a platform admin every helper in this list (`member_org_ids`, `module_org_ids`, `edit_org_ids`, `admin_org_ids`) returns all non-archived rooms** (spec 5.3): they work inside any room through the ordinary client and their writes are audited under their own id. `qa:rls` gets a case for this.
  - `module_org_ids(p_module text) returns setof uuid` — rooms where the member is owner, or has `module_access->>'admin' = 'edit'`, or has `module_access->>p_module in ('view','edit')`; and, unless `p_module = 'admin'`, `p_module = any(enabled_modules)`.
  - `edit_org_ids(p_module text) returns setof uuid` — same with `'edit'` only.
  - `admin_org_ids() returns setof uuid`
  - `shares_org_with(p_user uuid) returns boolean`
  - Trigger functions: `set_updated_at()`, `handle_new_user()` (creates the profile), `prevent_org_change()`, `guard_org_platform_columns()` (rejects a change to `enabled_modules` or `archived_at` unless `is_platform_admin()` or the role is `service_role`), `guard_last_owner()` (rejects an update or delete that would leave a room with no active owner).
- Produces policies: `organizations` select for members and platform admins, update for `admin_org_ids()`; `organization_members` select for same-room members, insert/update for `admin_org_ids()`, no delete; `profiles` select self, `shares_org_with(id)` or platform admin, update self; `platform_admins` select own row only; `audit_log` insert with `actor_id = verified_uid()` and `organization_id in (select member_org_ids())`, select for `admin_org_ids()`, no update/delete; `user_table_prefs` all operations on own rows in own rooms. `anon` has no privileges on any table.
- Produces TypeScript types in `src/types/database.ts`: `Organization`, `Profile`, `OrganizationMember`, `PlatformAdmin`, `AuditLogRow`, `UserTablePref`, `ThemeChoice = "system" | "light" | "dark"`. (`ModuleKey`, `AccessLevel`, `ModuleAccess` live in Task 3's `src/lib/rights/modules.ts` and are imported here as types.)
- Produces `scripts/qa-rls.cases.mjs`: `export const CASES = [{ table, module, insertRow(orgId, ctx) }]`; later phases append one entry per table. `scripts/qa-rls.mjs` creates two throwaway rooms and four users (owner A, viewer A with `view` on the module, member A without the module, owner B) through the service key, then for every case asserts: B reads 0 rows of A; B cannot insert into A; the member without the module reads 0 rows; the viewer reads rows and cannot insert or update; the owner can insert and update; nobody can move a row to the other room; `anon` reads nothing. It deletes its throwaway data and exits non-zero on any failure. It refuses to run unless the Supabase URL host is `localhost` or `127.0.0.1`.

- [ ] **Step 1: Write the failing test** `src/lib/qa/migrations.test.ts` — a scanner over every file in `supabase/migrations/`:

```ts
it("enables RLS on every public table", () => { /* each `create table public.X` has `alter table public.X enable row level security` */ });
it("gives every table with organization_id a policy and the org-change guard", () => { /* except `organizations` */ });
it("gives every table with updated_at the set_updated_at trigger", () => {});
it("never grants anything to anon", () => { expect(allSql).not.toMatch(/grant[^;]*\bto\s+anon\b/i); });
it("uses verified_uid(), never auth.uid(), inside policies and helpers", () => { /* auth.uid() may appear only inside verified_uid() itself */ });
```

- [ ] **Step 2:** Run `npm run test -- migrations`. Expected: FAIL (no migration yet).
- [ ] **Step 3:** Write the migration. Read KEPwise migrations 001, 034, 116 and 197 for the proven shapes of the helpers, and write one clean file; do not copy `parent_id`, depots, billing or `role`.
- [ ] **Step 4:** Run `npm run db:reset`. Expected: migration applies on an empty database with no error.
- [ ] **Step 5:** Write `src/types/database.ts` to match.
- [ ] **Step 6:** Write `scripts/qa-rls.mjs` and a first `CASES` list covering `organization_members`, `audit_log` and `user_table_prefs` with their own expectations (these three have bespoke rules, so each case may carry a `custom(ctx)` function instead of the generic matrix).
- [ ] **Step 7:** Run `npm run test -- migrations && npm run qa:rls`. Expected: both pass; the script prints one PASS line per assertion.
- [ ] **Step 8:** Prove the guards bite: temporarily drop one policy locally and confirm `npm run qa:rls` fails, then `npm run db:reset`. Note the result in the report.
- [ ] **Step 9: Checkpoint.** Report changed paths.

---

### Task 3: Server platform layer — clients, session, rights, errors, audit, formatting

**Files:**
- Create: `src/lib/supabase/{server,client,admin,paged}.ts`
- Create: `src/lib/rights/{modules,access}.ts`
- Create: `src/lib/auth/{session,guards,safe-next,home,cookies}.ts`
- Create: `src/lib/actions/action-error.ts`, `src/lib/errors/messages.ts`
- Create: `src/lib/audit/log.ts`
- Create: `src/lib/format/{money,distance,datetime,us}.ts`
- Create: `src/proxy.ts`
- Test: colocated `*.test.ts` for `access`, `safe-next`, `home`, `money`, `distance`, `datetime`, `action-error`; `src/lib/qa/{admin-client-scope,utc-dates,action-guards}.test.ts`

**Interfaces:**
- Consumes: Task 2 tables and types. Port sources (read, adapt, strip depots/demo/billing/support/KEP fields): KEPwise `src/lib/supabase/*`, `src/lib/auth/session.ts`, `src/lib/auth/safe-next.ts`, `src/lib/auth/home.ts`, `src/lib/actions/action-error.ts`, `src/lib/audit/log.ts`, `src/lib/team/grant-limits.ts`, `src/lib/i18n/datetime.ts`.
- Produces:

```ts
// rights/modules.ts
export const MODULE_KEYS = ["loads","dispatch","customers","places","drivers","trucks","trailers","accounting","payroll","safety","maintenance","reports","admin"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
export type AccessLevel = "view" | "edit";
export type ModuleAccess = Partial<Record<ModuleKey, AccessLevel>>;
export interface ModuleDef { key: ModuleKey; label: string; group: "operations" | "fleet" | "company" | "backOffice" | "settings"; href: string | null; icon: string; built: boolean }
export const MODULES: readonly ModuleDef[];       // built: false for everything until its phase lands
export const DEFAULT_ENABLED_MODULES: ModuleKey[]; // every key except "admin"

// rights/access.ts
export function accessLevel(m: { is_owner: boolean; is_active: boolean; module_access: ModuleAccess }, enabledModules: readonly string[], module: ModuleKey): AccessLevel | null;
export function isOrgAdmin(m: { is_owner: boolean; is_active: boolean; module_access: ModuleAccess }): boolean;
export function checkGrant(granter: { is_owner: boolean; module_access: ModuleAccess }, requested: ModuleAccess): { ok: true } | { ok: false; module: ModuleKey };
export function sanitizeModuleAccess(raw: unknown): ModuleAccess;   // drops unknown keys and values

// auth/session.ts
export interface SessionContext { userId: string; email: string; profile: Profile; isPlatformAdmin: boolean;
  memberships: { organization: Organization; member: OrganizationMember }[];
  organization: Organization | null; member: OrganizationMember | null; timezone: string }
export type OrgSessionContext = SessionContext & { organization: Organization; member: OrganizationMember };
export const getSessionContext: () => Promise<SessionContext | null>;   // React cache(); active room from cookie, else first membership
export function hasModuleAccess(s: SessionContext, module: ModuleKey, level?: AccessLevel): boolean;

// auth/guards.ts
export async function requireSession(): Promise<SessionContext>;                                   // pages: redirect("/login")
export async function requireModule(module: ModuleKey, level?: AccessLevel): Promise<OrgSessionContext>; // pages: redirect home / no-room
export async function assertModule(module: ModuleKey, level?: AccessLevel): Promise<OrgSessionContext>;  // actions: throws ActionError("forbidden" | "unauthenticated" | "no_room")
export async function requirePlatform(): Promise<SessionContext>;                                  // throws ActionError("forbidden") / notFound() in pages

// auth/safe-next.ts, auth/home.ts, auth/cookies.ts
export function safeNextPath(raw: unknown, fallback?: string): string;
export function homePath(s: SessionContext): string;   // first built+accessible module href; else "/settings/profile"; no room → "/no-room"; platform admin with no room → "/platform/rooms"
export const COOKIE = { activeOrg: "tms-active-org", nav: "tms-nav", theme: "tms-theme" } as const;

// actions/action-error.ts, errors/messages.ts
export class ActionError extends Error { readonly code: string; constructor(code: string) }
export function errorCode(e: unknown): string;          // reads Next's digest in production
export function errorMessage(code: string): string;     // English sentence; unknown code → "Something went wrong. Try again."

// audit/log.ts
export async function recordAuditEvent(e: { organizationId: string; entityType: string; entityId: string; action: string; payload?: Record<string, unknown> }): Promise<void>;

// supabase/paged.ts
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, pageSize?: number): Promise<T[]>;

// format/*
export function formatCents(cents: number, opts?: { cents?: boolean }): string;   // 650000 → "$6,500.00"; { cents: false } → "$6,500"
export function parseDollarsToCents(input: string): number | null;                // "6,500.5" → 650050; "abc" → null; negative → null
export function formatMiles(mi: number): string;                                  // 1804.4 → "1,804"
export function formatRatePerMile(cents: number, miles: number): string | null;   // 650000, 2402 → "$2.71/mi"; miles 0 → null
export function todayIn(tz: string, now?: Date): string;                          // "YYYY-MM-DD" in tz
export function formatDayTime(iso: string, tz: string): string;                   // "Mon 07:00"
export function formatWindow(startIso: string, endIso: string | null, tz: string): string; // "Mon 07:00–14:00"; other day → "Mon 22:00 – Tue 02:00"
export function formatDuration(minutes: number, opts?: { signed?: boolean }): string;     // 65 signed → "+1h 05m"; -20 signed → "−0h 20m"
export const US_TIMEZONES: { value: string; label: string }[];                    // Eastern, Central, Mountain, Arizona, Pacific, Alaska, Hawaii
export const US_STATES: { code: string; name: string }[];                         // 50 states + DC
export function isUsState(code: string): boolean;
```

- [ ] **Step 1: Write the failing tests** (values are contract):

```ts
// access.test.ts
expect(accessLevel({ is_owner: false, is_active: true, module_access: { loads: "view" } }, ["loads"], "loads")).toBe("view");
expect(accessLevel({ is_owner: false, is_active: true, module_access: { loads: "edit" } }, [], "loads")).toBeNull();          // module disabled in room
expect(accessLevel({ is_owner: true, is_active: true, module_access: {} }, ["loads"], "loads")).toBe("edit");
expect(accessLevel({ is_owner: true, is_active: false, module_access: {} }, ["loads"], "loads")).toBeNull();
expect(checkGrant({ is_owner: false, module_access: { loads: "view" } }, { loads: "edit" })).toEqual({ ok: false, module: "loads" });
expect(sanitizeModuleAccess({ loads: "edit", hack: "edit", trucks: "root" })).toEqual({ loads: "edit" });
// safe-next.test.ts — Review Focus 3
for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "", null, 42]) expect(safeNextPath(bad, "/home")).toBe("/home");
expect(safeNextPath("/loads?tab=active", "/home")).toBe("/loads?tab=active");
// home.test.ts — Review Focus 1
expect(homePath(sessionWith({ memberships: [], isPlatformAdmin: false }))).toBe("/no-room");
expect(homePath(sessionWith({ memberships: [], isPlatformAdmin: true }))).toBe("/platform/rooms");
// money / datetime
expect(formatCents(650000)).toBe("$6,500.00");
expect(parseDollarsToCents("6,500.5")).toBe(650050);
expect(parseDollarsToCents("-5")).toBeNull();
expect(formatDuration(-20, { signed: true })).toBe("−0h 20m");
expect(formatDuration(1020, { signed: true })).toBe("+17h 00m");
expect(todayIn("America/Chicago", new Date("2026-11-14T03:30:00Z"))).toBe("2026-11-13");
expect(formatWindow("2026-11-16T13:00:00Z", "2026-11-16T20:00:00Z", "America/Los_Angeles")).toBe("Mon 05:00–12:00");
```

- [ ] **Step 2:** Run `npm run test`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the modules listed under Produces.
- [ ] **Step 4:** `src/proxy.ts`: refresh the Supabase session cookie once per request; public paths are `/login`, `/auth/*`, `/_next/*`, static assets; every other path without a session redirects to `/login?next=<path>` through `safeNextPath`.
- [ ] **Step 5:** Guard scanners in `src/lib/qa/`: `admin-client-scope.test.ts` (imports of `@/lib/supabase/admin` only from the allowed paths in Global Constraints), `utc-dates.test.ts` (no `toISOString().slice(0, 10)` under `src/`), `action-guards.test.ts` (every exported async function in a `"use server"` file under `src/lib/actions/` calls `assertModule(`, `requirePlatform(`, `requireSession(` or is listed in an explicit allow-list with a reason; `auth.ts` sign-in is the first allow-list entry).
- [ ] **Step 6:** Run `npm run lint && npm run typecheck && npm run test`. Expected: PASS.
- [ ] **Step 7: Checkpoint.** Report changed paths.

---

### Task 4: Design tokens, themes and UI primitives

**Files:**
- Modify: `src/app/globals.css`
- Create: `src/components/ui/{button,submit-button,input,textarea,select,checkbox,field,dialog,tabs,segmented,pill,status-dot,kbd,spinner,empty-state,icon}.tsx`
- Create: `src/lib/theme/theme.ts`
- Create: `src/app/dev/ui/page.tsx` (returns `notFound()` when `NODE_ENV === "production"`)
- Test: `src/lib/qa/no-raw-colors.test.ts`, `src/lib/theme/theme.test.ts`, `src/components/ui/dialog.test.tsx`

**Interfaces:**
- Consumes: the two token sets in `docs/design/approved-shell-loads-live.html` (`.app[data-theme=light]` and `.app[data-theme=dark]`): copy every variable and value exactly.
- Produces CSS: tokens on `:root` (light), on `[data-theme="dark"]`, and on `:root:not([data-theme="light"])` inside `@media (prefers-color-scheme: dark)`; a Tailwind 4 `@theme inline` block exposing them as `bg`, `panel`, `raised`, `line`, `line2`, `text`, `text2`, `muted`, `hover`, `sel`, `selbar`, `ok`, `warn`, `bad`, `btn-bg`, `btn-fg`, `d-ok`, `d-warn`, `d-bad`, `d-blue`, `d-teal`, `d-idle`, `map-bg`, `map-land`, `map-line`, `map-grid`, `route` (so `bg-panel`, `text-muted`, `border-line` work). Base font 13px/1.4 system stack; `.num` → tabular numerals; visible focus ring using `--selbar`.
- Produces:

```ts
// lib/theme/theme.ts
export type ThemeChoice = "system" | "light" | "dark";
export function parseThemeChoice(raw: unknown): ThemeChoice;                 // anything else → "system"
export function htmlThemeAttr(choice: ThemeChoice): "light" | "dark" | undefined; // "system" → undefined
// components/ui
export function Button(p: { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" } & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element;
export function SubmitButton(p: { children: ReactNode; variant?: ... }): JSX.Element;      // disabled + spinner while the form action is pending
export function Field(p: { label: string; name: string; error?: string; hint?: string; children: ReactNode }): JSX.Element;
export function Dialog(p: { open: boolean; title: string; closeHref: string; children: ReactNode; width?: "md" | "lg" }): JSX.Element; // URL-driven; Esc and backdrop navigate to closeHref
export function Tabs(p: { items: { key: string; label: string; href: string; count?: number }[]; active: string }): JSX.Element;
export function Segmented(p: { name: string; options: { value: string; label: string }[]; value: string; onChange?: (v: string) => void }): JSX.Element;
export function Pill(p: { tone: "ok" | "warn" | "bad" | "neutral"; children: ReactNode }): JSX.Element;
export function StatusDot(p: { tone: "ok" | "warn" | "bad" | "blue" | "teal" | "idle" }): JSX.Element;
export function EmptyState(p: { title: string; body?: string; action?: ReactNode }): JSX.Element;
export type IconName = "box" | "cal" | "pin" | "user" | "truck" | "trailer" | "building" | "flag" | "dollar" | "wallet" | "shield" | "wrench" | "chart" | "search" | "doc" | "chevron-left" | "chevron-right" | "chevron-down" | "x" | "plus" | "check" | "sun" | "moon" | "more" | "settings" | "users" | "logout";
export function Icon(p: { name: IconName; className?: string }): JSX.Element;   // inline SVG, 16px, stroke currentColor 1.5; paths for the first 16 names come from the mockup's <symbol> set
```

- [ ] **Step 1: Write the failing tests:**

```ts
// no-raw-colors.test.ts — scans src/**/*.{ts,tsx,css} except src/app/globals.css and *.test.*
it("has no hex, rgb(), hsl() or Tailwind palette colours outside the token file", () => {
  // /#[0-9a-fA-F]{3,8}\b/ , /\b(rgb|hsl)a?\(/ , /\b(bg|text|border|ring|fill|stroke)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/
});
// theme.test.ts
expect(parseThemeChoice("dark")).toBe("dark"); expect(parseThemeChoice("neon")).toBe("system");
expect(htmlThemeAttr("system")).toBeUndefined(); expect(htmlThemeAttr("light")).toBe("light");
// dialog.test.tsx
it("renders nothing when closed and a labelled dialog with a close link when open", () => {});
```

- [ ] **Step 2:** Run `npm run test`. Expected: FAIL.
- [ ] **Step 3:** Write `globals.css`, the primitives and the theme helpers. Match the mockup's metrics: radius 6–7px on controls, 1px `--line` borders, primary button `--btn-bg`/`--btn-fg`, pill radius 99px.
- [ ] **Step 4:** `/dev/ui` page lays out every primitive in all variants, twice side by side: once inside `<div data-theme="light">` and once inside `<div data-theme="dark">`.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test`. Expected: PASS. Start `npm run dev`, open `http://localhost:3200/dev/ui`, take one screenshot and compare each primitive against the mockup; fix differences. Delete the screenshot afterwards.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 5: Sign-in and the application shell

**Files:**
- Create: `src/app/(auth)/login/page.tsx`, `src/app/auth/callback/route.ts`, `src/app/auth/set-password/page.tsx`
- Create: `src/lib/actions/auth.ts`, `src/lib/actions/shell.ts`
- Create: `src/app/(app)/layout.tsx`, `src/app/(app)/no-room/page.tsx`, `src/app/(app)/settings/profile/page.tsx`, `src/app/page.tsx` (replace: redirect to `homePath`)
- Create: `src/components/shell/{app-shell,sidebar,top-bar,room-switcher,user-menu,detail-panel}.tsx`
- Create: `src/lib/shell/{nav,params}.ts`
- Modify: `src/app/layout.tsx` (set `data-theme` on `<html>` from the cookie)
- Test: `src/lib/shell/nav.test.ts`, `src/lib/shell/params.test.ts`

**Interfaces:**
- Consumes: Task 3 (`getSessionContext`, guards, `homePath`, `safeNextPath`, `COOKIE`, `ActionError`), Task 4 primitives and tokens.
- Produces:

```ts
// lib/shell/nav.ts
export interface NavItem { key: ModuleKey | "platform" | "settings"; label: string; href: string; icon: IconName; count?: number }
export interface NavGroup { key: string; label: string; items: NavItem[] }
export function navFor(s: SessionContext): NavGroup[];   // only modules that are built, enabled in the room and accessible; a "Platform" group for platform admins; "Settings" always
// lib/shell/params.ts
export function withParams(pathname: string, current: URLSearchParams | Record<string, string | string[] | undefined>, patch: Record<string, string | null>): string; // null removes a key
// lib/actions/auth.ts
export async function signIn(_prev: { error?: string } | undefined, form: FormData): Promise<{ error?: string }>; // redirects on success
export async function signOut(): Promise<void>;
export async function setInitialPassword(_prev: { error?: string } | undefined, form: FormData): Promise<{ error?: string }>;
// lib/actions/shell.ts
export async function setActiveOrg(organizationId: string): Promise<void>;   // only a room the user belongs to (or any room for a platform admin)
export async function setNavMode(mode: "full" | "rail"): Promise<void>;
export async function setTheme(choice: ThemeChoice): Promise<void>;          // writes profiles.theme and the cookie
// components/shell
export function AppShell(p: { session: SessionContext; navMode: "full" | "rail"; children: ReactNode }): JSX.Element;
export function TopBar(p: { title: string; kpis?: { label: string; value: string; tone?: "bad" | "warn" }[]; action?: ReactNode }): JSX.Element; // rendered by each page
export function DetailPanel(p: { title: ReactNode; closeHref: string; children: ReactNode; footer?: ReactNode }): JSX.Element;              // 320px, right
```

- Shell geometry and classes follow the mockup: sidebar 192px or 56px rail (`--navw`), top bar 52px, detail panel 320px, group labels uppercase 10.5px, active item on `--hover`.
- Sign-in errors are deliberately vague: one message, "Email or password is incorrect." Passwords: minimum 10 characters.
- `/auth/callback` exchanges an invite or recovery code for a session and redirects to `/auth/set-password`; after setting a password the user goes to `homePath`.

- [ ] **Step 1: Write the failing tests:**

```ts
// nav.test.ts
it("hides modules that are not built, not enabled in the room, or not granted", () => {});
it("shows the Platform group only to platform admins", () => {});
it("always shows Settings", () => {});
// params.test.ts
expect(withParams("/loads", { tab: "active", id: "x" }, { id: null })).toBe("/loads?tab=active");
expect(withParams("/loads", {}, { id: "42" })).toBe("/loads?id=42");
```

- [ ] **Step 2:** Run `npm run test`. Expected: FAIL.
- [ ] **Step 3:** Implement auth actions, pages, shell components and the `(app)` layout. The layout calls `requireSession()`; a session with no room renders `/no-room` content (Review Focus 1 and 2) with a sign-out button and, for platform admins, a link to `/platform/rooms`.
- [ ] **Step 4:** `settings/profile`: full name, theme (`Segmented`: System, Light, Dark), sign out. This is the landing page until modules exist.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run build`. Expected: PASS.
- [ ] **Step 6:** Manual check with a user created through the Supabase admin API in a scratch script (do not keep the script): sign in, toggle nav mode and theme, reload — both persist with no flash; sign out; open `/settings/profile` signed out → redirected to `/login?next=%2Fsettings%2Fprofile`; open `/login?next=//evil.com`, sign in → lands on the home path.
- [ ] **Step 7: Checkpoint.** Report changed paths.

---

### Task 6: Server-driven data grid

**Files:**
- Create: `src/lib/grid/{types,url-state,query,prefs,csv}.ts`
- Create: `src/lib/actions/table-prefs.ts`
- Create: `src/components/grid/{data-grid,grid-header,grid-filters,grid-pagination,grid-columns-menu,grid-keyboard}.tsx`
- Test: `src/lib/grid/{url-state,prefs,csv}.test.ts`

**Interfaces:**
- Consumes: Task 3 (`assertModule` is not needed; `saveTablePrefs` uses `requireSession`), Task 4 primitives, Task 5 `withParams` (if Task 5 is not finished, copy the 10-line helper contract from its Interfaces block; do not wait).
- Produces:

```ts
// lib/grid/types.ts
export interface ColumnDef<Row> { key: string; header: string; width?: number; align?: "left" | "right"; sortable?: boolean; hideable?: boolean; defaultHidden?: boolean;
  cell: (row: Row) => ReactNode; csv?: (row: Row) => string }
export type FilterDef = { key: string; label: string } & ({ type: "enum"; options: { value: string; label: string }[] } | { type: "text" } | { type: "date" });
export interface GridTabDef { key: string; label: string; count?: number }
export interface GridState { tab: string | null; sort: { key: string; dir: "asc" | "desc" } | null; filters: Record<string, string[]>; q: string; page: number; id: string | null }
export interface GridSchema { tabs?: string[]; defaultTab?: string; sortable: string[]; filters: string[]; defaultSort?: { key: string; dir: "asc" | "desc" } }
export interface ColumnPrefs { order: string[]; hidden: string[]; widths: Record<string, number> }
// lib/grid/url-state.ts
export function parseGridState(searchParams: Record<string, string | string[] | undefined>, schema: GridSchema): GridState;
export function gridHref(pathname: string, state: GridState, patch: Partial<GridState>): string;   // changing tab, sort, filters or q resets page to 1; defaults are omitted from the URL
// lib/grid/query.ts
export const PAGE_SIZE = 50;
export function pageRange(page: number): { from: number; to: number };   // page 1 → { from: 0, to: 49 }
// lib/grid/prefs.ts
export function applyColumnPrefs<Row>(columns: ColumnDef<Row>[], prefs: ColumnPrefs | null): ColumnDef<Row>[];   // unknown keys ignored; new columns appended; non-hideable columns never hidden
export async function loadTablePrefs(tableKey: string): Promise<ColumnPrefs | null>;
// lib/actions/table-prefs.ts
export async function saveTablePrefs(tableKey: string, prefs: ColumnPrefs): Promise<void>;
// lib/grid/csv.ts
export function toCsv<Row>(columns: ColumnDef<Row>[], rows: Row[]): string;   // RFC 4180 quoting; cells starting with = + - @ are prefixed with ' (formula injection)
// components/grid/data-grid.tsx  (server component; small client islands for keyboard and the columns menu)
export function DataGrid<Row extends { id: string }>(p: { tableKey: string; pathname: string; searchParams: Record<string, string | string[] | undefined>; state: GridState;
  columns: ColumnDef<Row>[]; rows: Row[]; total: number; tabs?: GridTabDef[]; filters?: FilterDef[]; prefs: ColumnPrefs | null;
  empty: ReactNode; exportHref?: string; footer?: ReactNode }): JSX.Element;
```

- URL format: `?tab=active&sort=-pickup&f.status=at_shipper,loaded&q=tql&page=2&id=<uuid>` (`-` prefix = descending).
- Row click and Enter navigate to the same URL with `id=<row id>`; the selected row has `--sel` background and a 2px `--selbar` inset bar; arrow keys move focus between rows; `Esc` removes `id`.
- Look follows the mockup's table: header 11.5px `--muted`, rows 8px vertical padding, `--line2` separators, fixed layout with ellipsis, numerals tabular, filter chips above, "Columns" and "Export" at the right, footer line with the total.

- [ ] **Step 1: Write the failing tests:**

```ts
// url-state.test.ts — Review Focus 4
const schema = { tabs: ["active", "booked"], defaultTab: "active", sortable: ["pickup", "rate"], filters: ["status"], defaultSort: { key: "pickup", dir: "asc" } } as const;
expect(parseGridState({ sort: "drop table", page: "-3", "f.status": "", tab: "nope", "f.hack": "x" }, schema))
  .toEqual({ tab: "active", sort: { key: "pickup", dir: "asc" }, filters: {}, q: "", page: 1, id: null });
expect(parseGridState({ sort: "-rate", page: "2", "f.status": "loaded,at_shipper", q: " tql ", id: "abc" }, schema))
  .toMatchObject({ sort: { key: "rate", dir: "desc" }, page: 2, filters: { status: ["loaded", "at_shipper"] }, q: "tql", id: null }); // id must be a uuid
expect(gridHref("/loads", parseGridState({ page: "3" }, schema), { tab: "booked" })).toBe("/loads?tab=booked");
expect(pageRange(3)).toEqual({ from: 100, to: 149 });
// prefs.test.ts
it("keeps non-hideable columns, ignores unknown keys, appends new columns", () => {});
// csv.test.ts
expect(toCsv(cols, [{ id: "1", name: 'A "quoted", name', note: "=SUM(A1)" }])).toBe('Name,Note\r\n"A ""quoted"", name",\'=SUM(A1)\r\n');
```

- [ ] **Step 2:** Run `npm run test -- grid`. Expected: FAIL.
- [ ] **Step 3:** Implement the lib modules, the action and the components.
- [ ] **Step 4:** Add a grid section to `/dev/ui` with 60 fake rows, three tabs, an enum filter, sorting and a selected row, in both themes; verify by screenshot against the mockup's table and delete the screenshot.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 7: Team, rights and room settings

**Files:**
- Create: `src/app/(app)/settings/layout.tsx`, `src/app/(app)/settings/team/page.tsx`, `src/app/(app)/settings/company/page.tsx`
- Create: `src/components/team/{member-form,rights-matrix,invite-link}.tsx`
- Create: `src/lib/team/{queries,invite}.ts`, `src/lib/actions/team.ts`, `src/lib/actions/organization.ts`
- Test: `src/lib/team/invite.test.ts`, `src/lib/actions/team.rules.test.ts`
- Modify: `scripts/qa-rls.cases.mjs` (member-rights cases)

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces:

```ts
// lib/actions/team.ts   (all start with assertModule("admin", "edit"))
export async function inviteMember(_p: unknown, form: FormData): Promise<{ error?: string; inviteLink?: string }>; // email, full name, title, module_access
export async function updateMember(_p: unknown, form: FormData): Promise<{ error?: string }>;                       // title, module_access, is_owner
export async function setMemberActive(memberId: string, active: boolean): Promise<void>;
export async function regenerateInviteLink(memberId: string): Promise<{ inviteLink: string }>;
// lib/team/invite.ts
export function validateInvite(input: { email: string; fullName: string }): { ok: true } | { ok: false; field: "email" | "fullName"; code: string };
// lib/team/rules.ts (pure, used by the actions)
export function canChangeMember(actor: OrganizationMember, target: OrganizationMember, next: { is_owner: boolean; is_active: boolean; module_access: ModuleAccess }, owners: number): { ok: true } | { ok: false; code: "last_owner" | "grant_ceiling" | "self_demote" };
// lib/actions/organization.ts
export async function updateOrganization(_p: unknown, form: FormData): Promise<{ error?: string }>;   // name, timezone (must be in US_TIMEZONES)
```

- There is no email service yet. Inviting creates the auth user through the admin client and returns a one-time link (Supabase `auth.admin.generateLink`, type `invite`, redirect to `/auth/callback`) that the admin copies and sends themselves. The screen says so in one line.
- Team screen: `DataGrid` (`tableKey: "team"`) with name, email, title, rights summary, status, last sign-in; row opens the member in the detail panel; "Invite member" opens a dialog. The rights matrix is one row per built or future module with three choices: None, View, Edit; choices the actor may not grant are disabled.
- Company screen (admins only): name and timezone.

- [ ] **Step 1: Write the failing tests** — Review Focus 5:

```ts
expect(canChangeMember(admin, soleOwner, { ...soleOwner, is_owner: false }, 1)).toEqual({ ok: false, code: "last_owner" });
expect(canChangeMember(admin, soleOwner, { ...soleOwner, is_active: false }, 1)).toEqual({ ok: false, code: "last_owner" });
expect(canChangeMember(viewerAdmin, member, { ...member, module_access: { loads: "edit" } }, 2)).toEqual({ ok: false, code: "grant_ceiling" }); // actor holds only loads: view
expect(canChangeMember(admin, admin, { ...admin, module_access: {} }, 2)).toEqual({ ok: false, code: "self_demote" });
expect(validateInvite({ email: "not-an-email", fullName: "A" })).toMatchObject({ ok: false, field: "email" });
```

- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement rules, queries, actions and screens. Every action records an audit event (`entityType: "member"` or `"organization"`).
- [ ] **Step 4:** Add RLS cases: a non-admin member cannot update any `organization_members` row, including their own; an admin of room A cannot touch members of room B; the last owner cannot be removed even through a direct table update (database trigger from Task 2).
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 8: Platform admin — rooms — and the seed

**Files:**
- Create: `src/app/(app)/platform/layout.tsx`, `src/app/(app)/platform/rooms/page.tsx`
- Create: `src/components/platform/{room-form,room-modules}.tsx`
- Create: `src/lib/platform/rooms.ts`, `src/lib/actions/platform-rooms.ts`
- Create: `scripts/seed.ts`, `scripts/bootstrap-platform-admin.ts`, `supabase/seed/README.md`
- Test: `src/lib/platform/rooms.test.ts`

**Interfaces:**
- Consumes: Tasks 2–7.
- Produces:

```ts
// lib/actions/platform-rooms.ts   (all start with requirePlatform(); writes go through createAdminClient())
export async function createRoom(_p: unknown, form: FormData): Promise<{ error?: string; inviteLink?: string }>; // name, timezone, enabled_modules, owner email + name
export async function updateRoom(_p: unknown, form: FormData): Promise<{ error?: string }>;                       // name, timezone, enabled_modules
export async function setRoomArchived(roomId: string, archived: boolean): Promise<void>;
export async function enterRoom(roomId: string): Promise<void>;   // sets the active-room cookie and redirects to the room home
// lib/platform/rooms.ts
export function validateRoomInput(i: { name: string; timezone: string; enabledModules: string[] }): { ok: true; value: { name: string; timezone: string; enabledModules: ModuleKey[] } } | { ok: false; field: string; code: string };
```

- A platform admin who enters a room they are not a member of gets a session with `member: null` and full access in guards (`hasModuleAccess` returns true for platform admins); the top bar shows a neutral pill "Platform admin view".
- Rooms screen: `DataGrid` (`tableKey: "platform-rooms"`) with name, timezone, members, enabled modules count, created, status; tabs Active and Archived; detail panel with edit form, module checkboxes, "Enter room", "Archive".
- `scripts/seed.ts` (refuses any non-localhost Supabase URL): platform admin `admin@tms.local`; room "Demo Carrier" (America/Chicago, all modules) with `owner@demo.tms.local` (owner), `dispatch@demo.tms.local` (edit on loads, dispatch, customers, places, drivers, trucks, trailers), `accounting@demo.tms.local` (view on loads and customers), `nomodules@demo.tms.local` (no rights); room "Other Carrier" with `owner@other.tms.local`. One password for all, `tms-demo-2026`, local only. Idempotent: running twice changes nothing.
- `scripts/bootstrap-platform-admin.ts`: reads `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` from the environment, creates or promotes that user; for the first cloud deployment.

- [ ] **Step 1: Write the failing test:**

```ts
expect(validateRoomInput({ name: "  ", timezone: "America/Chicago", enabledModules: [] })).toMatchObject({ ok: false, field: "name" });
expect(validateRoomInput({ name: "Demo", timezone: "Europe/Berlin", enabledModules: [] })).toMatchObject({ ok: false, field: "timezone" });
expect(validateRoomInput({ name: "Demo", timezone: "America/Chicago", enabledModules: ["loads", "hack", "admin"] })).toEqual({ ok: true, value: { name: "Demo", timezone: "America/Chicago", enabledModules: ["loads"] } });
```

- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement validation, actions, screens, seed and bootstrap script.
- [ ] **Step 4:** Run `npm run db:reset && npm run seed && npm run seed`. Expected: second run reports nothing created.
- [ ] **Step 5:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths.

---

### Task 9: Foundation end-to-end checks

**Files:**
- Create: `e2e/helpers.ts`, `e2e/foundation.spec.ts`
- Modify: `playwright.config.ts` (webServer: `npm run build && npm run start`, port 3200, one worker, `reuseExistingServer`)

**Interfaces:**
- Consumes: the seeded users from Task 8.
- Produces `e2e/helpers.ts`: `export async function signIn(page: Page, who: "owner" | "dispatch" | "accounting" | "nomodules" | "platform" | "otherOwner"): Promise<void>`; `export const USERS`.

- [ ] **Step 1:** Write `e2e/foundation.spec.ts`. Main path runs as the dispatcher (an ordinary employee), not as an admin:
  - dispatcher signs in and lands on the home path; the sidebar shows no "Platform" group and no admin-only settings;
  - dispatcher opens `/platform/rooms` and `/settings/team` directly → both refused (404 or redirect home), never a 500;
  - theme: switch to Dark in profile, reload → `html[data-theme="dark"]`; sidebar rail mode persists across reload;
  - `nomodules` user signs in → profile page, sidebar shows only Settings;
  - signed-out visit to `/settings/profile` → `/login?next=…`; after sign-in returns there;
  - owner invites `new.person@demo.tms.local` with view on loads → an invite link is shown; the new member appears in the grid; owner cannot remove their own owner flag (error shown);
  - platform admin creates room "QA Room" with an owner, sees it in the grid, enters it, archives it; a member of an archived room lands on the no-room page;
  - `otherOwner` never sees "Demo Carrier" data anywhere (room switcher lists only their room).
- [ ] **Step 2:** Run `npm run db:reset && npm run seed && npm run e2e`. Expected: all pass. Fix product bugs the tests expose in the owning files, not by weakening the tests.
- [ ] **Step 3:** Run `npm run qa`. Expected: lint, typecheck, test, build, qa:rls, e2e all green. Paste the summary lines into the report.
- [ ] **Step 4: Checkpoint.** Report changed paths.
