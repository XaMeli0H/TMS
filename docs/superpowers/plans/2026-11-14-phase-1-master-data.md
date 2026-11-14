# Phase 1 — Master Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trucks, trailers, teams and drivers, a database-guarded history of driver-to-truck and driver-to-trailer assignments, customers and places, each as a server-driven list with a detail panel, a create/edit dialog, archive and restore, seeded with fictional data and checked end to end as an ordinary employee.

**Architecture:** Each entity is a vertical slice in the spec's layer order (migration with RLS → types → pure logic with tests → server actions with guard → screen → seed → e2e). Task 1 builds the trucks slice together with a small shared layer in `src/lib/masterdata/` and `src/components/masterdata/` (form parsing without dependencies, declarative list specs shared by the screen and CSV export, optimistic-concurrency writes with audit, archive/restore, detail-panel blocks), which every later slice reuses. Assignment history is append-only and written only through two SQL functions guarded by triggers, following KEPwise migrations 150 and 265.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Tailwind CSS 4, Supabase (Postgres 17, RLS) via CLI 2.105.0, vitest, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-11-14-tms-design.md` (read sections 2, 5.3–5.7, 5.10, 5.11, 7, 8, 9, 10а item 1). Foundation: the code as built is the contract (where `docs/superpowers/plans/2026-11-14-phase-0-foundation.md` differs, the code wins), plus the rulings in `.superpowers/sdd/2026-11-14-phase-0-foundation/progress.md` and `.superpowers/sdd/phase-1-notes.md`. Approved look: `docs/design/approved-shell-loads-live.html` (`.detail`, `.sec`, `.kv`, `.pill`, `.tabs`, table styles).

## Global Constraints

Carried over from Phase 0 (updated to the foundation as built and the coordinator's rulings):
- **Implementers never commit or push.** End each task by reporting changed paths; the coordinator commits each package after review.
- **Never touch `/Users/ruslan/Projects/kepwise` except to read it**, and never touch its Docker containers or ports 3000, 3100, 54320–54329. TMS uses ports: Next 3200; Supabase API 55321, DB 55322, shadow DB 55320, pooler 55329.
- Before writing Next.js code, read the relevant guide under `node_modules/next/dist/docs/`. Next 16 uses `src/proxy.ts`, not `middleware.ts`; a page's `searchParams` is a `Promise` (await it before passing it on).
- UI text is English only: short, sentence case, no exclamation marks. US conventions: miles, gallons, USD, 2-letter state codes.
- Money is integer cents (`bigint`, `_cents`). Distances are miles (`numeric(10,1)`, `_mi`). Timestamps are `timestamptz`.
- "Today" on the server is `todayIn(tz)`. `new Date().toISOString().slice(0, 10)` is forbidden.
- Every application table: `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references public.organizations (id) on delete cascade`, `created_at`, `updated_at` with the trigger `<t>_set_updated_at before update … execute function public.set_updated_at()`, RLS enabled, policies written with the helper functions, and the trigger `<t>_prevent_org_change before update … execute function public.prevent_org_change()`. No hard deletes: archive with `archived_at`. Each migration is wrapped in `begin; … commit;` like 0001.
- The database baseline is default-deny (0001 §1): every migration grants explicitly in the style of 0001 §7 — `revoke all on table … from public, anon, authenticated`; `grant select`, `grant insert (organization_id, <business columns>)`, `grant update (<business columns>, archived_at)` to `authenticated`; `grant all … to service_role`; a view gets `grant select … to authenticated`; every new function gets `revoke all … from public, anon, authenticated` and, when clients or check constraints call it, `grant execute … to authenticated, service_role`. `src/lib/qa/migrations.test.ts` checks, for every table with `organization_id`: RLS, a policy, both triggers, a grant to `authenticated` (or a `-- no client access: <reason>` line right above `create table`) and an entry in `scripts/qa-rls.cases.mjs`; it forbids `auth.uid()` (use `verified_uid()`) and any grant to `anon` or `public`.
- Every server action calls its guard — `assertModule(...)` for room data — as its first statement, before reading the form or any other work (`src/lib/qa/action-guards.test.ts` enforces it), throws only `ActionError(code)`, and calls `recordAuditEvent(...)` on success. Personal-preference actions (theme, sidebar, active room, own name, column prefs) are not audited.
- List and record pages guard with `requireModule(module, "view")` and gate every edit control with `hasModuleAccess(session, module, "edit")`; a page guard never demands "edit".
- Memberships are created only through the service client (`src/lib/platform/invites.ts`, seed scripts under `scripts/`); Phase 1 code never inserts into `organization_members`.
- `createAdminClient()` may be imported only from files under `src/lib/platform/`, `src/lib/actions/platform*.ts`, `src/lib/actions/team.ts`, `src/lib/telematics/`, and `scripts/`.
- Colours only through the tokens in `src/app/globals.css`. No hex, `rgb()`, `hsl()` or Tailwind palette classes (`bg-zinc-100`, `text-red-500`) anywhere else. Radius and text-size tokens exist (`rounded-control`, `rounded-small`, `rounded-panel`, `rounded-pill`, `text-label`, `text-secondary`): no raw `rounded-[…]` or `text-[…px]` where one fits.
- No new runtime dependency without a line in the task report saying why.
- Demo data is fictional. Nothing from `untitled folder/` may be copied into seed, tests or docs.
- Growing tables are read page by page with an explicit order. `.update()` and `.delete()` check affected rows when logic depends on them.

Added by Phase 1:
- Policies per table, named like 0001: `"<t> select"` — `organization_id in (select public.module_org_ids('<module>'))`; `"<t> insert"` (`with check`) and `"<t> update"` (`using` and `with check`) — `edit_org_ids('<module>')`; no delete policy or grant. Modules: `trucks`, `trailers`, `drivers` (also `teams`), `customers`, `places`; `equipment_assignments` is read with any of `drivers|trucks|trailers` and written with `drivers: edit`.
- A reference to another row of the room is a composite FK `(organization_id, x_id) references x (organization_id, id)`; every referenced table gets `unique (organization_id, id)`. A row of room A can never point at a row of room B.
- Unit numbers and driver numbers are stored trimmed and uppercased, match `^[A-Z0-9-]{1,20}$` (DB check), and are unique per room among non-archived rows (partial unique index `<table>_<column>_active_key`). The same number in two rooms is fine.
- State columns carry `check (x is null or public.is_us_state(x))`; the app parses them with `parseForm` kind `state`.
- Row types in `src/types/database.ts` are `export type X = { … }` (the file's style) and mirror the migration one to one: every column including `id`, `organization_id`, `created_at`, `updated_at`, `archived_at`; `date`/`timestamptz` → `string`, `int`/`numeric` → `number`, nullable → `| null`, enum columns typed by the model's union.
- Expiry columns are `date`; their tone comes only from `expiryTone()` (expired = bad, within 30 days = warn).
- Every edit form posts the row's raw `updated_at` string; updates go through `updateRecord()`, which refuses a stale write with `stale_record`.
- Forms never lose input: a failed action returns `FormState.values` and inputs use them as `defaultValue`.
- Lists and their CSV export share one `ListSpec`, one `FilterDef[]` and `planList()`; the grid schema is always `gridSchemaFor(spec, filters)`, used alike by `parseGridState`, `gridHref`, `DataGrid` and the export route; export gets the same rows as the screen, all pages. Every `ColumnDef` whose `cell` is not a plain string or number has `csv` (otherwise the export silently writes "").
- URLs: list `/<entity>?tab=…&sort=…&f.<key>=…&q=…&page=…`; record `&id=<uuid>`; create `?new=1`; edit `?edit=<uuid>`; export `/<entity>/export?<same grid params>`. Grid links come from `gridHref(pathname, schema, state, patch)` (it omits defaults and drops non-grid keys); dialog links from `withParams(pathname, searchParams, { new | edit | assign })`. Every grid has an `all` tab (all non-archived rows) just before `archived`, which holds archived records.
- Model, form and list modules (`src/lib/<entity>/{model,form,list}.ts`, `src/lib/masterdata/{form,list,expiry,pg-errors,diff}.ts`) import nothing server-only: client forms and the seed script (run by `tsx`) import them.
- qa-rls: each table gets a `CASES` entry `{ table, module, insertRow(orgId, ctx), patch }` for the generic matrix — `insertRow` returns a fresh number or name on every call (the matrix inserts several rows per room) — plus `{ table, module, custom(ctx) }` entries for bespoke rules. `ctx = { svc, anon, A, B, u: { ownerA, viewerA, memberA, adminA, ownerB, platform }, check(label, fn), expect: { denied(res, codes = ["42501"]), ok, rows, atLeast, count, none, includes, equals } }`; each user is `{ id, db }`; `viewerA` has view on every case module, `memberA` on none.
- `equipment_assignments` is written only through `assign_equipment()` and `release_equipment()`; no app code inserts, updates or deletes it directly.
- Geocoder provider comes from env `TMS_GEOCODER` (`none` default, `census`); no address leaves the machine unless it is `census`.
- A module's `built` flag in `src/lib/rights/modules.ts` flips to `true` in the task that lands its screen.

## Review Focus

1. Unit number collisions: `" t-1041 "` saved where `T-1041` exists in the same room must be a field error on Unit, including on restore of an archived truck whose number was reused meanwhile; the same `1041` in another room must save. (Task 1 tests)
2. Closing and reopening assignments: giving a truck that another driver holds must fail with `asset_taken` unless "take over" is confirmed, which closes the other driver's row; a closed row can never be reopened or back-dated; two simultaneous assigns of one truck leave exactly one open row. (Task 4 tests)
3. A driver terminated or archived while holding a truck and trailer: both open rows close at that moment, the equipment shows as free, and assigning to that driver is refused with `driver_inactive`; archiving a held truck likewise releases it. (Task 4 tests)
4. A place saved with no coordinates, only one of the two, or with the longitude sign dropped (`41.88, 87.63`): empty is allowed and the panel says stops there get no ETA; half or positive longitude is a field error. (Task 6 tests)
5. Two dispatchers edit the same truck: the second save must say the record changed and keep their input, not silently overwrite. (Task 1 tests)

---

### Task 1: Trucks and the shared master-data layer

**Files:**
- Create: `supabase/migrations/20261114130000_0002_trucks.sql` (Phase 1 numbers 0002–0007 assume Phase 0 Tasks 7–8 add no migration after `0001b`: confirm against the code at dispatch time)
- Modify: `src/types/database.ts`, `src/lib/rights/modules.ts`, `src/lib/errors/messages.ts`, `src/lib/format/datetime.ts`, `src/lib/format/us.ts`, `scripts/qa-rls.cases.mjs`, `src/lib/auth/home.test.ts`, `src/lib/shell/nav.test.ts`
- Create: `src/lib/masterdata/{form,list,expiry,pg-errors,diff}.ts`, `src/lib/masterdata/{run-list,mutate,export}.ts` (`import "server-only"`)
- Create: `src/components/masterdata/{master-list-page,entity-form,detail-blocks,status-label,expiry-value,archive-button,audit-feed}.tsx`
- Create: `src/lib/trucks/{model,form,list}.ts`, `src/lib/actions/trucks.ts`
- Create: `src/app/(app)/trucks/page.tsx`, `src/app/(app)/trucks/export/route.ts`, `src/components/trucks/{truck-columns,truck-detail,truck-form}.tsx`
- Test: `src/lib/masterdata/{form,list,expiry,pg-errors,diff,mutate}.test.ts`, `src/lib/trucks/form.test.ts`, `src/lib/format/datetime.test.ts` (extend), `src/lib/format/us.test.ts` (create; none exists)

**Interfaces:**
- Consumes (Phase 0, real paths): `@/lib/auth/guards` `requireModule`, `assertModule`; `@/lib/auth/session` `OrgSessionContext`; `@/lib/auth/module-access` `hasModuleAccess(s, module, level)`; `@/lib/audit/log` `recordAuditEvent({ organizationId, entityType, entityId, action, payload })`; `@/lib/actions/action-error` `ActionError`, `errorCode`; `@/lib/errors/messages` `errorMessage`; `@/lib/supabase/server` `createClient()`; `@/lib/supabase/paged` `readAll`; `@/lib/format/datetime` `todayIn`, `US_TIMEZONES: { value, label }[]`; `@/lib/format/us` `US_STATES: { code, name }[]`, `isUsState`; `@/lib/format/distance` `formatMiles`; `@/lib/auth/safe-next` `safeNextPath`; `@/lib/shell/params` `withParams`; `@/lib/shell/choices` `isUuid`. Grid: `@/lib/grid/types` `ColumnDef`, `FilterDef`, `GridTabDef`, `GridState` (`filters: { enums, texts, dates }`), `GridSchema`; `@/lib/grid/url-state` `parseGridState(searchParams, schema)`, `gridHref(pathname, schema, state, patch)`, `filterSchemas(defs)`; `@/lib/grid/query` `pageRange`; `@/lib/grid/prefs` `applyColumnPrefs`, `loadTablePrefs` (server-only); `@/lib/grid/csv` `toCsv`; `@/components/grid/data-grid` `DataGrid` (props `tableKey, pathname, searchParams, schema, state, columns, rows, total, tabs?, filters?, prefs, empty, exportHref?, footer?`; usage: `src/app/dev/ui/grid-demo.tsx`). UI `@/components/ui/*`: `Dialog({ open, title, closeHref, width? })`, `Field({ label, name, error?, hint? })` (`error` is the sentence), `Input`/`Select`/`Textarea` (native props), `Checkbox({ label })`, `Button`, `buttonClass(variant, size)`, `SubmitButton`, `Pill({ tone: "ok" | "warn" | "bad" | "neutral" })`, `StatusDot({ tone: StatusTone })`, `EmptyState({ title, body?, action? })`; shell `TopBar({ title, kpis?, action? })`, `DetailPanel({ title, closeHref, footer? })`.
- Produces SQL: `public.is_us_state(code text) returns boolean` (`immutable`, the 50 states + DC, exact uppercase match; `grant execute` to `authenticated, service_role`, since check constraints run it as the caller); table `trucks` (columns in Step 3).
- Produces TypeScript (later tasks use these names exactly):
```ts
// lib/masterdata/form.ts
export interface FormState { error?: string; fieldErrors?: Record<string, string>; values?: Record<string, string> }
export type FieldSpec =
  | { kind: "text"; required?: boolean; max?: number }                 // trimmed; "" → null; default max 200
  | { kind: "code"; required?: boolean; max?: number }                 // trim + uppercase, /^[A-Z0-9-]+$/
  | { kind: "enum"; values: readonly string[]; required?: boolean }
  | { kind: "int"; min: number; max: number; required?: boolean }
  | { kind: "decimal"; min: number; max: number; scale: number; required?: boolean } // commas allowed, rounded to scale
  | { kind: "date" | "state" | "email" | "phone" | "zip" | "vin" | "digits" | "uuid"; required?: boolean; max?: number }
  | { kind: "bool" }                                                   // "on" | "true" → true, else false
  | { kind: "tags"; maxItems: number; maxLength: number };             // comma list → lowercase, deduped
export type Parsed<S extends Record<string, FieldSpec>> = { [K in keyof S]: string | number | boolean | string[] | null };
export function parseForm<S extends Record<string, FieldSpec>>(input: FormData | Record<string, string>, schema: S): { ok: true; value: Parsed<S> } | { ok: false; fieldErrors: Record<string, string> };
export type ParseResult = { ok: true; value: Record<string, string | number | boolean | string[] | null> } | { ok: false; fieldErrors: Record<string, string> };
export function formValues(input: FormData): Record<string, string>;
// field codes: required, too_long, invalid, invalid_state, invalid_email, invalid_phone, invalid_zip, invalid_vin, invalid_date, out_of_range
// lib/masterdata/expiry.ts
export const EXPIRY_WARN_DAYS = 30; export function daysUntil(date: string, today: string): number;
export function expiryTone(date: string | null, today: string): "bad" | "warn" | null;
// lib/masterdata/list.ts
export interface StatusOption<S extends string = string> { value: S; label: string; tone: StatusTone }   // StatusTone from components/ui/status-dot
export type TabRule = { label: string; archived: boolean; eq?: Record<string, string | boolean>; isNull?: string[] };
export interface ListSpec { source: string; select: string; tabs: Record<string, TabRule>; defaultTab: string; search: string[];
  sort: Record<string, string>; defaultSort: { key: string; dir: "asc" | "desc" };
  filters: Record<string, { column: string }> }   // enum filter key → column; its values come from the screen's FilterDef[]
export interface ListPlan { source: string; select: string; archived: boolean; eq: [string, string | boolean][]; in: [string, string[]][];
  isNull: string[]; or: string | null; order: { column: string; ascending: boolean }[] }
export function statusTabs(options: readonly StatusOption[], column?: string): Record<string, TabRule>; // one tab per status, then "all" (label "All"), then "archived"
export function gridSchemaFor(spec: ListSpec, filters: FilterDef[]): GridSchema; // tabs = keys of spec.tabs, sortable = keys of spec.sort, filters = filterSchemas(filters), defaults from spec
export function sanitizeSearch(q: string): string;          // drops , ( ) * % \ and quotes, trims, max 60 (q is spliced into .or(); the grid only caps its length)
export function planList(spec: ListSpec, state: GridState): ListPlan;   // state.filters.enums[k] with spec.filters[k] → in; always appends { column: "id", ascending: true }
export function exportHref(pathname: string, schema: GridSchema, state: GridState): string; // gridHref(`${pathname}/export`, schema, state, { page: 1, id: null })
// lib/masterdata/pg-errors.ts
export function fieldErrorFromPg(err: { code?: string; message: string }, constraints: Record<string, string>): { field: string; code: "duplicate" | "invalid" } | null; // 23505 → duplicate, 23503/23514 → invalid
// lib/masterdata/diff.ts
export function diffValues(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { from: unknown; to: unknown }>; // "" ≡ null
// lib/masterdata/run-list.ts
export async function runList<Row>(plan: ListPlan, range: { page: number } | "all"): Promise<{ rows: Row[]; total: number }>; // "all" via readAll, cap 10000
export async function tabCounts(spec: ListSpec): Promise<Record<string, number>>;  // head counts per tab, ignores filters and q
// lib/masterdata/mutate.ts
export interface EntityTable { table: string; entityType: string; constraints: Record<string, string> }
export interface MutationCtx { supabase: SupabaseClient; organizationId: string }
export type MutationResult = { ok: true; id: string } | { ok: false; state: FormState };
export async function insertRecord(c: MutationCtx, t: EntityTable, values: Record<string, unknown>): Promise<MutationResult>;   // audit "create"
export async function updateRecord(c: MutationCtx, t: EntityTable, id: string, expectedUpdatedAt: string, values: Record<string, unknown>): Promise<MutationResult>; // audit "update" { changes }
export async function setArchived(c: MutationCtx, t: EntityTable, id: string, archived: boolean): Promise<MutationResult>;       // audit "archive" | "restore"
// lib/masterdata/export.ts
export async function csvExportResponse<Row>(o: { module: ModuleKey; spec: ListSpec; filters: FilterDef[]; tableKey: string; columns: ColumnDef<Row>[]; filename: string; request: Request }): Promise<Response>; // file `${filename}-${todayIn(tz)}.csv`
// lib/format/datetime.ts, lib/format/us.ts (additions)
export function formatDate(value: string, tz?: string): string;   // "2027-03-04" → "Mar 4, 2027"; a timestamp is shown in tz
export function normalizeUsPhone(raw: string): string | null;     // "(312) 555-0143", "+1 312.555.0143" → "+13125550143"; 7 digits → null
export function formatUsPhone(e164: string): string;              // "+13125550143" → "(312) 555-0143"
// components/masterdata (React 19 has no global JSX namespace: return ReactNode)
export function MasterListPage<Row extends { id: string }>(p: { module: ModuleKey; title: string; newLabel: string; pathname: string; tableKey: string;
  spec: ListSpec; columns: ColumnDef<Row>[]; filters?: FilterDef[]; searchParams: Record<string, string | string[] | undefined>;
  empty: { title: string; body: string }; renderDetail: (id: string, c: DetailCtx) => Promise<ReactNode>;   // returns the whole DetailPanel, or null when not visible
  renderForm: (mode: { kind: "new" } | { kind: "edit"; id: string }, c: { closeHref: string }) => Promise<ReactNode>; extraAction?: ReactNode }): Promise<ReactNode>;
export interface DetailCtx { canEdit: boolean; tz: string; closeHref: string; searchParams: Record<string, string | string[] | undefined>;
  href: (patch: Record<string, string | null>) => string }   // href = withParams(pathname, searchParams, patch)
export function EntityForm(p: { action: (prev: FormState, form: FormData) => Promise<FormState>; title: string; closeHref: string; returnTo: string;
  id?: string; updatedAt?: string; children: (s: FormState) => ReactNode }): ReactNode;  // "use client"; useActionState; Dialog open + hidden id, updated_at, returnTo
export function DetailSection(p: { title: string; children: ReactNode }): ReactNode;   // mockup .sec
export function KeyValues(p: { rows: { label: string; value: ReactNode }[] }): ReactNode; // mockup .kv
export function StatusLabel(p: { value: string; options: readonly StatusOption[] }): ReactNode; // StatusDot + label
export function ExpiryValue(p: { date: string | null; today: string }): ReactNode;    // "Mar 4, 2027" + Pill "Expired" (bad) / "In 12 days" (warn)
export function ArchiveButton(p: { id: string; archived: boolean; action: (id: string, archived: boolean) => Promise<void> }): ReactNode; // client; shows errorMessage(errorCode(e))
export function AuditFeed(p: { entityType: string; entityId: string; tz: string }): Promise<ReactNode>; // last 20, newest first; null when RLS returns none
// lib/trucks/model.ts
export const TRUCK_STATUSES: readonly StatusOption<"active" | "needs_repair" | "out_of_service" | "on_hold" | "for_sale" | "inactive">[];
export type TruckStatus = (typeof TRUCK_STATUSES)[number]["value"];
export const OWNERSHIP_OPTIONS: readonly { value: "owned" | "financed" | "operating_lease" | "trip_lease" | "owner_operator"; label: string }[];
export type Ownership = (typeof OWNERSHIP_OPTIONS)[number]["value"];
export const TRUCKS_TABLE: EntityTable;   // { table: "trucks", entityType: "truck", constraints: { trucks_unit_number_active_key: "unit_number", trucks_external_vehicle_id_active_key: "external_vehicle_id" } }
// lib/trucks/form.ts, lib/trucks/list.ts
export function parseTruckForm(input: FormData | Record<string, string>, today: string): ParseResult;
export const TRUCK_LIST: ListSpec;
export const TRUCK_FILTERS: FilterDef[];   // [{ key: "ownership", label: "Ownership", type: "enum", options: OWNERSHIP_OPTIONS }]
// lib/actions/trucks.ts  ("use server"; each awaits assertModule("trucks", "edit") first)
export async function saveTruck(prev: FormState, form: FormData): Promise<FormState>;  // new when no id; success → redirect(safeNextPath(returnTo) with id=<id>, new/edit removed)
export async function setTruckArchived(id: string, archived: boolean): Promise<void>;  // !isUuid(id) → ActionError("invalid_input"); failure → ActionError(state.error ?? first field error code)
// types/database.ts
export type Truck = { /* Step 3 columns; status: TruckStatus; ownership: Ownership */ };
```
- [ ] **Step 1: Write the failing tests** (values are contract):
```ts
// form.test.ts — Review Focus 1 (normalisation) and state typos
const s = { unit: { kind: "code", required: true, max: 20 }, st: { kind: "state" }, y: { kind: "int", min: 1980, max: 2027 },
  odo: { kind: "decimal", min: 0, max: 9999999, scale: 1 }, vin: { kind: "vin" }, d: { kind: "date" }, ph: { kind: "phone" }, tg: { kind: "tags", maxItems: 3, maxLength: 20 } } as const;
expect(parseForm({ unit: " t-1041 ", st: " il ", y: "2022", odo: "412,345.67", vin: "1fujhhdr2nlmk1234", d: "2027-02-28", ph: "(312) 555-0143", tg: "Dock, dock , Night" }, s))
  .toEqual({ ok: true, value: { unit: "T-1041", st: "IL", y: 2022, odo: 412345.7, vin: "1FUJHHDR2NLMK1234", d: "2027-02-28", ph: "+13125550143", tg: ["dock", "night"] } });
expect(parseForm({ unit: "", st: "ILL", y: "1979", odo: "-1", vin: "1FUJHHDR2NLMK123O", d: "2027-02-30", ph: "555-0143", tg: "" }, s))
  .toEqual({ ok: false, fieldErrors: { unit: "required", st: "invalid_state", y: "out_of_range", odo: "out_of_range", vin: "invalid_vin", d: "invalid_date", ph: "invalid_phone" } });
expect(parseForm({ unit: "10 41", st: "XX" }, s)).toMatchObject({ ok: false, fieldErrors: { unit: "invalid", st: "invalid_state" } });
expect(parseForm({ unit: "1041", st: "", y: "", odo: "", vin: "", d: "", ph: "", tg: "" }, s)).toMatchObject({ ok: true, value: { st: null, y: null, odo: null, vin: null, d: null, ph: null, tg: [] } });
// expiry.test.ts
const today = "2026-11-14";
expect(expiryTone("2026-11-13", today)).toBe("bad");
expect(expiryTone("2026-11-14", today)).toBe("warn");
expect(expiryTone("2026-12-14", today)).toBe("warn");   // 30 days
expect(expiryTone("2026-12-15", today)).toBeNull();     // 31 days
expect(expiryTone(null, today)).toBeNull();
expect(daysUntil("2027-03-01", "2027-02-28")).toBe(1);
// list.test.ts — also covers CSV export of a filtered list
const schema = gridSchemaFor(TRUCK_LIST, TRUCK_FILTERS);
const st = parseGridState({ tab: "needs_repair", "f.ownership": "owned,stolen", sort: "-unit", q: "10,4)" }, schema);   // the parser drops "stolen"
expect(planList(TRUCK_LIST, st)).toEqual({ source: "trucks", select: TRUCK_LIST.select, archived: false, eq: [["status", "needs_repair"]], in: [["ownership", ["owned"]]], isNull: [],
  or: "unit_number.ilike.%104%,vin.ilike.%104%,plate_number.ilike.%104%,make.ilike.%104%,model.ilike.%104%,vendor.ilike.%104%",
  order: [{ column: "unit_number", ascending: false }, { column: "id", ascending: true }] });
expect(planList(TRUCK_LIST, parseGridState({ tab: "archived" }, schema))).toMatchObject({ archived: true, eq: [] });
expect(planList(TRUCK_LIST, parseGridState({ tab: "all" }, schema))).toMatchObject({ archived: false, eq: [], isNull: [] });
const u = new URL(exportHref("/trucks", schema, parseGridState({ tab: "needs_repair", page: "3", id: UUID, q: "fl" }, schema)), "http://x");
expect(u.pathname).toBe("/trucks/export"); expect(Object.fromEntries(u.searchParams)).toEqual({ tab: "needs_repair", q: "fl" });
expect(exportHref("/trucks", schema, parseGridState({}, schema))).toBe("/trucks/export");   // defaults omitted
expect(Object.keys(TRUCK_LIST.tabs)).toEqual(["active", "needs_repair", "out_of_service", "on_hold", "for_sale", "inactive", "all", "archived"]);
// pg-errors.test.ts — Review Focus 1 (database side of the duplicate)
expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_unit_number_active_key"' }, TRUCKS_TABLE.constraints)).toEqual({ field: "unit_number", code: "duplicate" });
expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "other_key"' }, TRUCKS_TABLE.constraints)).toBeNull();
// diff.test.ts
expect(diffValues({ status: "active", vendor: null, year: 2022 }, { status: "needs_repair", vendor: "", year: 2022 })).toEqual({ status: { from: "active", to: "needs_repair" } });
// mutate.test.ts — stub MutationCtx.supabase, vi.mock("@/lib/audit/log") — Review Focus 5
it("refuses a stale update and records nothing", async () => { /* row updated_at "2026-11-14T15:00:00.123456+00:00", expected "…14:59:00…" → { ok: false, state: { error: "stale_record" } }; recordAuditEvent not called */ });
it("refuses when the guarded update touches 0 rows", async () => { /* .update().eq("id").eq("updated_at", expected).select("id") → [] → stale_record */ });
it("maps a duplicate on restore to a field error", async () => { /* setArchived(…, false) with 23505 trucks_unit_number_active_key → { ok: false, state: { fieldErrors: { unit_number: "duplicate" } } } */ });
it("records update with only the changed fields", async () => { /* payload { changes: { status: { from: "active", to: "on_hold" } } } */ });
// datetime.test.ts / us.test.ts
expect(formatDate("2027-03-04")).toBe("Mar 4, 2027");
expect(formatDate("2026-11-14T03:30:00Z", "America/Chicago")).toBe("Nov 13, 2026");
expect(normalizeUsPhone("+1 312.555.0143")).toBe("+13125550143"); expect(formatUsPhone("+13125550143")).toBe("(312) 555-0143");
// trucks/form.test.ts
expect(parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", year: "2028" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { year: "out_of_range" } }); // max = year(today) + 1
expect(parseTruckForm({ unit_number: "1041", status: "parked", ownership: "owned" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { status: "invalid" } });
```
- [ ] **Step 2:** Run `npm run test -- masterdata trucks format`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Write the migration. `is_us_state()`; `trucks`: `unit_number text not null check (unit_number ~ '^[A-Z0-9-]{1,20}$')`, `status text not null default 'active'` (6 values of 5.6), `vin text check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$')`, `make text`, `model text`, `year int check (year between 1980 and 2100)`, `plate_number text`, `plate_state text` (is_us_state check), `ownership text not null default 'owned'` (5 values), `vendor text`, `odometer_mi numeric(10,1) check (odometer_mi >= 0)`, `annual_inspection_expires_on date`, `registration_expires_on date`, `external_vehicle_id text`, `notes text`, `archived_at timestamptz`; `unique (organization_id, id)`; `trucks_unit_number_active_key` unique on `(organization_id, unit_number) where archived_at is null`; `trucks_external_vehicle_id_active_key` likewise where not null; policies, triggers and grants (column lists, `is_us_state` execute) per Global Constraints.
- [ ] **Step 4:** Run `npm run db:reset && npm run test -- migrations`. Expected: applies cleanly; the Phase 0 scanner passes.
- [ ] **Step 5:** Implement the pure modules (`form`, `expiry`, `list`, `pg-errors`, `diff`, `trucks/model|form|list`, format additions) and add field codes to `errorMessage`: `required` "Required.", `too_long` "Too long.", `invalid` "Check this value.", `invalid_state` "Use a 2-letter US state code.", `invalid_email` "Enter a valid email.", `invalid_phone` "Enter a 10-digit US phone number.", `invalid_zip` "Use a 5-digit ZIP or ZIP+4.", `invalid_vin` "A VIN has 17 letters and digits, without I, O or Q.", `invalid_date` "Enter a real date.", `out_of_range` "Out of range.", `duplicate` "Already used by another record in your company." (`stale_record`, `not_found` and `invalid_input` already exist in `messages.ts`: reuse them, do not redefine). TRUCK_LIST: tabs `statusTabs(TRUCK_STATUSES)`; sort keys `unit, status, year, make, odometer, inspection, registration`; filter `ownership`; default tab `active`, default sort `unit` asc.
- [ ] **Step 6:** Run `npm run test -- masterdata trucks format`. Expected: PASS.
- [ ] **Step 7:** Implement `run-list`, `mutate` (read the row; compare `updated_at` strings exactly; update with `.eq("updated_at", expected)` and require one row back; map pg errors through `fieldErrorFromPg`; audit `entityType` from `EntityTable`), `export` (`requireModule(module, "view")`, `parseGridState(Object.fromEntries(url.searchParams), gridSchemaFor(spec, filters))`, `planList` → `runList(…, "all")`, visible columns `applyColumnPrefs(columns, await loadTablePrefs(tableKey))`, `toCsv`, `Content-Disposition` file `${filename}-${todayIn(session.timezone)}.csv`, `text/csv; charset=utf-8`).
- [ ] **Step 8:** Implement the components. `MasterListPage`: `requireModule(module, "view")`; `canEdit = hasModuleAccess(session, module, "edit")`; `schema = gridSchemaFor(spec, filters ?? [])`, `state = parseGridState(searchParams, schema)`; `TopBar` `action` = `extraAction` plus the `newLabel` link to `withParams(pathname, searchParams, { new: "1" })` only when `canEdit`; `DataGrid` with `schema`, `searchParams`, `prefs = await loadTablePrefs(tableKey)`, `tabs` from `spec.tabs` + `tabCounts`, `exportHref(pathname, schema, state)`, `empty` = `EmptyState` with the create link when `canEdit`; grid and `renderDetail(state.id, { canEdit, tz: session.timezone, closeHref: gridHref(pathname, schema, state, { id: null }), searchParams, href })` side by side as in `grid-demo.tsx` (the entity's detail renders `DetailPanel` with `key` = id); `renderForm` only when `canEdit` and `new=1` or `isUuid(edit)`, with `closeHref` (also its `returnTo`) `withParams(pathname, searchParams, { new: null, edit: null })`. `EntityForm` is a client component, so each entity form (`truck-form.tsx` …) is `"use client"` too and receives the row as a prop (a render-prop child cannot cross from a server component). `AuditFeed` resolves actor names from `profiles`, labels "Created", "Changed status from Active to Needs repair", "Archived", "Restored", time in room tz.
- [ ] **Step 9:** Implement `saveTruck` / `setTruckArchived` and the screen: columns `Unit, Status, Year, Make, Model, VIN, Plate (number + state), Ownership, Vendor, Odometer (formatMiles), Inspection expires, Registration expires` (expiry cells via `ExpiryValue`; VIN and Vendor `defaultHidden`); detail sections `Details`, `Compliance`, `Notes`, `Changes` (AuditFeed); footer `Edit` and `ArchiveButton`; form fields in spec order with `defaultValue` from `state.values ?? row`; Edit link `c.href({ edit: id })`, only when `c.canEdit`. Empty state: "No trucks yet" / "Add your first truck to assign it to drivers and loads." Flip `trucks.built = true` (href `/trucks`). Two Phase 0 tests assume nothing is built and break: `src/lib/auth/home.test.ts` ("the real catalogue is not mutated…" asserts every `built === false`; "nothing built yet…" uses the real catalogue) and `src/lib/shell/nav.test.ts` (`navFor(session())` on the real catalogue → `["settings"]`). Make them use the existing fixture helpers (`built([])`, `CATALOGUE`) and compare the real catalogue with a copy taken at import, not with all-false; do not weaken them.
- [ ] **Step 10:** Add `CASES` entry `{ table: "trucks", module: "trucks", insertRow, patch: { notes: "qa" } }` (`insertRow` numbers units from a counter) and a `custom` entry for Review Focus 1, through `u.ownerA.db` / `u.ownerB.db`: owner A inserts `1041`; a second non-archived `1041` in A fails `denied(res, ["23505"])`; `" 1041"` fails `["23514"]`; owner B inserts `1041` in B; archive A's truck, insert a new `1041`, restoring the archived one fails `["23505"]`.
- [ ] **Step 11:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS. Open `/trucks` as the seeded owner (`owner@demo.tms.local`; confirm the seed exists at dispatch time — Phase 0 Task 8) in both themes, create, edit, archive, restore, export; compare table and panel with the mockup by one screenshot, then delete it.
- [ ] **Step 12: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 2: Trailers

**Files:**
- Create: `supabase/migrations/20261114130100_0003_trailers.sql`
- Modify: `src/types/database.ts`, `src/lib/rights/modules.ts`, `scripts/qa-rls.cases.mjs`
- Create: `src/lib/trailers/{model,form,list}.ts`, `src/lib/actions/trailers.ts`, `src/app/(app)/trailers/page.tsx`, `src/app/(app)/trailers/export/route.ts`, `src/components/trailers/{trailer-columns,trailer-detail,trailer-form}.tsx`
- Test: `src/lib/trailers/form.test.ts`

**Interfaces:**
- Consumes: everything Task 1 Produces; `OWNERSHIP_OPTIONS`, `Ownership` from `src/lib/trucks/model.ts`.
- Produces:
```ts
// lib/trailers/model.ts
export const TRAILER_STATUSES: readonly StatusOption<"active" | "needs_repair" | "out_of_service" | "for_sale" | "inactive">[];
export type TrailerStatus = (typeof TRAILER_STATUSES)[number]["value"];
export const EQUIPMENT_TYPES: readonly { value: "dry_van" | "reefer" | "flatbed" | "other"; label: string }[];
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number]["value"];
export const TRAILERS_TABLE: EntityTable;  // constraints { trailers_unit_number_active_key: "unit_number" }
export function parseTrailerForm(input: FormData | Record<string, string>, today: string): ParseResult;
export const TRAILER_LIST: ListSpec;       // tabs active, needs_repair, out_of_service, for_sale, inactive, all, archived
export const TRAILER_FILTERS: FilterDef[]; // equipment_type, ownership (enum)
// lib/actions/trailers.ts (each awaits assertModule("trailers", "edit") first)
export async function saveTrailer(prev: FormState, form: FormData): Promise<FormState>;
export async function setTrailerArchived(id: string, archived: boolean): Promise<void>;
// types/database.ts
export type Trailer = { /* Step 3 columns; status: TrailerStatus; equipment_type: EquipmentType; ownership: Ownership */ };
```
- [ ] **Step 1: Write the failing test:**
```ts
expect(parseTrailerForm({ unit_number: " 27734 ", status: "active", equipment_type: "dry_van", ownership: "owned", length_ft: "53" }, "2026-11-14"))
  .toMatchObject({ ok: true, value: { unit_number: "27734", length_ft: 53 } });
expect(parseTrailerForm({ unit_number: "27734", status: "on_hold", equipment_type: "dry_van", ownership: "owned" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { status: "invalid" } });
expect(parseTrailerForm({ unit_number: "27734", status: "active", equipment_type: "tanker", ownership: "owned", length_ft: "61" }, "2026-11-14"))
  .toMatchObject({ ok: false, fieldErrors: { equipment_type: "invalid", length_ft: "out_of_range" } });   // length 10..60
expect(Object.keys(TRAILER_LIST.tabs)).toEqual(["active", "needs_repair", "out_of_service", "for_sale", "inactive", "all", "archived"]);
```
- [ ] **Step 2:** Run `npm run test -- trailers`. Expected: FAIL.
- [ ] **Step 3:** Migration mirrors `trucks` with the trailer columns of spec 5.6: `equipment_type text not null default 'dry_van'`, `length_ft int check (length_ft between 10 and 60)`, no `model`, `odometer_mi` or `external_vehicle_id`; `trailers_unit_number_active_key`; `unique (organization_id, id)`. Run `npm run db:reset && npm run test -- migrations`. Expected: PASS.
- [ ] **Step 4:** Implement model, form, list (sort `unit, status, type, year, inspection, registration`; filters `equipment_type`, `ownership`; search `unit_number, vin, plate_number, make, vendor`), actions, screen (columns `Unit, Status, Type, Length, Year, Make, VIN, Plate, Ownership, Vendor, Inspection expires, Registration expires`), export route (`csvExportResponse({ module: "trailers", spec: TRAILER_LIST, filters: TRAILER_FILTERS, … })`). Flip `trailers.built`.
- [ ] **Step 5:** Add `CASES` entry `{ table: "trailers", module: "trailers", insertRow, patch: { notes: "qa" } }` (counter-numbered units). Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 3: Teams and drivers

**Files:**
- Create: `supabase/migrations/20261114130200_0004_drivers.sql`
- Modify: `src/types/database.ts`, `src/lib/rights/modules.ts`, `src/lib/errors/messages.ts`, `scripts/qa-rls.cases.mjs`, `scripts/qa-rls.mjs` (`sweep()` only)
- Create: `src/lib/drivers/{model,form,list}.ts`, `src/lib/drivers/filters.ts` (`server-only`), `src/lib/teams/{form,list}.ts`, `src/lib/masterdata/member-options.ts`, `src/lib/actions/{drivers,teams}.ts`
- Create: `src/app/(app)/drivers/page.tsx`, `src/app/(app)/drivers/export/route.ts`, `src/app/(app)/drivers/teams/page.tsx`, `src/app/(app)/drivers/teams/export/route.ts` (`MasterListPage` always links an export), `src/components/drivers/{driver-columns,driver-detail,driver-form}.tsx`, `src/components/teams/{team-columns,team-detail,team-form}.tsx`
- Test: `src/lib/drivers/form.test.ts`, `src/lib/teams/form.test.ts`

**Interfaces:**
- Consumes: Task 1 layer.
- Produces (this task defines the member picker Phase 0 left open — confirm against the code at dispatch time: if Phase 0 Task 7 shipped a member list in `src/lib/team/queries.ts`, build `listMemberOptions` on it instead of a second query):
```ts
// lib/drivers/model.ts
export const DRIVER_STATUSES: readonly StatusOption<"active" | "pre_hire" | "lead" | "suspended" | "terminated">[]; // labels Active, Pre-hire, Lead, Suspended, Terminated
export type DriverStatus = (typeof DRIVER_STATUSES)[number]["value"];
export const DRIVER_TYPES: readonly { value: "company" | "owner_operator"; label: string }[];
export type DriverType = (typeof DRIVER_TYPES)[number]["value"];
export const DRIVERS_TABLE: EntityTable;  // { drivers_driver_number_active_key: "driver_number", drivers_team_fk: "team_id", drivers_fleet_manager_fk: "fleet_manager_member_id" }
// lib/drivers/form.ts, lib/drivers/list.ts
export function parseDriverForm(input: FormData | Record<string, string>): ParseResult;
export const DRIVER_LIST: ListSpec;  // source "driver_list"; tabs active, pre_hire, lead, suspended, terminated, all, archived
// lib/drivers/filters.ts (server-only; the page and the export route share it)
export async function driverFilters(): Promise<FilterDef[]>;  // driver_type enum; team enum whose options are the room's non-archived teams (value id, label name)
// lib/teams/form.ts, lib/teams/list.ts
export const TEAMS_TABLE: EntityTable;    // { teams_name_active_key: "name", teams_manager_fk: "manager_member_id" }
export function parseTeamForm(input: FormData | Record<string, string>): ParseResult;
export const TEAM_LIST: ListSpec;    // source "team_list"; tabs all, archived
// lib/masterdata/member-options.ts (server-only)
export async function listMemberOptions(organizationId: string): Promise<{ value: string; label: string }[]>; // active members; label = profiles.full_name, else title; sorted by label
// lib/actions/drivers.ts, teams.ts (each awaits assertModule("drivers", "edit") first)
export async function saveDriver(prev: FormState, form: FormData): Promise<FormState>;
export async function setDriverArchived(id: string, archived: boolean): Promise<void>;
export async function saveTeam(prev: FormState, form: FormData): Promise<FormState>;
export async function setTeamArchived(id: string, archived: boolean): Promise<void>;
// types/database.ts
export type Team = { /* Step 3 columns */ };  export type TeamListRow = Team & { manager_name: string | null; driver_count: number };
export type Driver = { /* Step 3 columns = spec 5.6 drivers; status: DriverStatus; driver_type: DriverType */ };
export type DriverListRow = Driver & { team_name: string | null; fleet_manager_name: string | null };   // Task 4 adds truck/trailer fields
```
- [ ] **Step 1: Write the failing tests:**
```ts
const base = { driver_number: " d-107 ", first_name: "Ray", last_name: "Okafor", status: "active", driver_type: "company" };
expect(parseDriverForm({ ...base, phone: "312.555.0143", cdl_state: "il", email: "" })).toMatchObject({ ok: true, value: { driver_number: "D-107", phone: "+13125550143", cdl_state: "IL", email: null } });
expect(parseDriverForm({ ...base, status: "terminated" })).toMatchObject({ ok: false, fieldErrors: { terminated_on: "required" } });
expect(parseDriverForm({ ...base, status: "terminated", hired_on: "2026-05-01", terminated_on: "2026-04-30" })).toMatchObject({ ok: false, fieldErrors: { terminated_on: "before_hire" } });
expect(parseDriverForm({ ...base, first_name: " ", cdl_state: "ILL", home_state: "XX" })).toMatchObject({ ok: false, fieldErrors: { first_name: "required", cdl_state: "invalid_state", home_state: "invalid_state" } });
expect(parseTeamForm({ name: "  Team North " })).toEqual({ ok: true, value: { name: "Team North", manager_member_id: null } });
expect(Object.keys(DRIVER_LIST.tabs)).toEqual(["active", "pre_hire", "lead", "suspended", "terminated", "all", "archived"]);
expect(Object.keys(TEAM_LIST.tabs)).toEqual(["all", "archived"]);
```
- [ ] **Step 2:** Run `npm run test -- drivers teams`. Expected: FAIL.
- [ ] **Step 3:** Migration: `alter table organization_members add constraint organization_members_org_id_key unique (organization_id, id)`; `teams (name text not null, manager_member_id uuid, archived_at)` with `teams_name_active_key` on `(organization_id, lower(name)) where archived_at is null` and `teams_manager_fk (organization_id, manager_member_id) → organization_members (organization_id, id)`; `drivers` with the columns of spec 5.6 (`driver_number` code check, `status` default `'pre_hire'`, `driver_type` default `'company'`, state checks on `cdl_state` and `home_state`, `check (status <> 'terminated' or terminated_on is not null)`, `check (terminated_on is null or hired_on is null or terminated_on >= hired_on)`, `user_id uuid references auth.users`), `drivers_driver_number_active_key`, `drivers_team_fk (organization_id, team_id) → teams`, `drivers_fleet_manager_fk (organization_id, fleet_manager_member_id) → organization_members`, `unique (organization_id, id)`; both tables use module `drivers`. Views (`with (security_invoker = true)`, `grant select … to authenticated`): `driver_list` — `drivers.*`, `teams.name as team_name`, `profiles.full_name as fleet_manager_name`; `team_list` — `teams.*`, the manager's `profiles.full_name as manager_name`, `count` of non-archived drivers `as driver_count`. Run `npm run db:reset && npm run test -- migrations`. Expected: PASS.
- [ ] **Step 4:** Implement models, forms (`terminated_on` codes `required` and `before_hire`; add `before_hire` "Must be on or after the hire date." to `errorMessage`), lists (drivers: sort `name` → `last_name`, `number`, `status`, `team` → `team_name`, `cdl` → `cdl_expires_on`, `medical` → `medical_card_expires_on`; filters `driver_type` → `driver_type`, `team` → `team_id`, both enum (team ids are validated by `driverFilters()` options); search `first_name, last_name, driver_number, phone, email, cdl_number`; teams: sort `name`, search `name`), `driverFilters`, `listMemberOptions`, actions.
- [ ] **Step 5:** Screens. Drivers columns: `Name, Number, Status, Type, Team, Fleet manager, Phone (formatUsPhone), CDL expires, Medical card expires, Hired`; detail sections `Contact`, `License and medical` (ExpiryValue), `Employment`, `Notes`, `Changes`; `extraAction` link "Teams" → `/drivers/teams`; page and export route both pass `filters: await driverFilters()`. Teams page `/drivers/teams` (`tableKey: "teams"`, module `drivers`): `Name, Manager, Drivers (count)` from `team_list`; panel lists the team's non-archived drivers. Flip `drivers.built`.
- [ ] **Step 6:** Add generic `CASES` entries for `teams` and `drivers` (fresh name and number per `insertRow` call; `patch: { notes: "qa" }` for drivers, `{ name: "QA renamed team" }` for teams), appended `teams` then `drivers`, plus a `custom` entry: a driver in room A cannot reference a team or a member of room B (`denied(res, ["23503"])`). `sweep()` in `scripts/qa-rls.mjs` deletes leftovers table by table in `CASES` order, which fails on `teams` while drivers still point at them: change it to walk the cases in reverse (referencing tables first) and to include custom cases marked `sweep: true` (Task 4 uses it). Coordinator to confirm (touches a Phase 0 script).
- [ ] **Step 7:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 8: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 4: Equipment assignments

**Files:**
- Create: `supabase/migrations/20261114130300_0005_equipment_assignments.sql`
- Modify: `src/types/database.ts`, `src/lib/drivers/list.ts`, `src/lib/errors/messages.ts`, `scripts/qa-rls.cases.mjs`
- Modify: `src/components/drivers/{driver-columns,driver-detail}.tsx`, `src/components/trucks/truck-detail.tsx`, `src/components/trailers/trailer-detail.tsx`
- Create: `src/lib/equipment/{assignments,queries}.ts`, `src/lib/actions/equipment.ts`, `src/components/equipment/{assign-dialog,equipment-section,assignment-history}.tsx`
- Test: `src/lib/equipment/assignments.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3 (`trucks`, `trailers`, `drivers`, `DRIVER_LIST`, `DriverListRow`, `formatDate`, `FormState`).
- Produces SQL (pattern: KEPwise `20260916100000_150_assignment_history.sql`, `20261017120000_265_vehicle_assignment_guard.sql`):
  - `equipment_assignments (driver_id uuid not null, asset_type text not null check in ('truck','trailer'), truck_id uuid, trailer_id uuid, started_at timestamptz not null default now(), ended_at timestamptz, created_by uuid, note text)` plus the standard columns (`updated_at` with its trigger, `prevent_org_change`); check: exactly the id matching `asset_type` is set; `check (ended_at is null or ended_at >= started_at)`; composite FKs `(organization_id, driver_id|truck_id|trailer_id)`; partial unique indexes `equipment_assignments_driver_open_key (driver_id, asset_type)`, `equipment_assignments_truck_open_key (truck_id)`, `equipment_assignments_trailer_open_key (trailer_id)`, all `where ended_at is null`; policies: select for `drivers|trucks|trailers` view, insert/update for `drivers` edit; grants `select`, `insert (organization_id, driver_id, asset_type, truck_id, trailer_id, note)`, `update (ended_at)`; no delete.
  - `equipment_assignments_guard()` before insert/update/delete, active only when `current_user = 'authenticated'` (say in the header that `security definer` writers and the service role bypass it by design): insert forces `started_at = now()`, `ended_at = null`, `created_by = verified_uid()`; update allows only `ended_at` from null to a value within `now() ± 5 minutes` (every other column except `updated_at` `is not distinct from` old; a closed row raises `already_closed`); delete raises.
  - `assign_equipment(p_driver_id uuid, p_asset_type text, p_asset_id uuid, p_take_over boolean default false, p_note text default null) returns uuid` — `security invoker`; locks the driver row `for update` (the caller has `drivers: edit`) and the asset with `pg_advisory_xact_lock(hashtextextended(p_asset_id::text, 0))`, not `for update` — row locks need the UPDATE policy, i.e. `trucks|trailers: edit`, which the accepted rule (write = `drivers: edit`) does not demand (coordinator to confirm); raises `not_found` (not visible), `driver_inactive` (status `terminated` or archived), `asset_archived`; returns the open row id unchanged when the driver already holds this asset; closes the driver's open row of this type; if another driver holds the asset: `p_take_over` closes that row, else raises `asset_taken`; inserts the new row.
  - `release_equipment(p_assignment_id uuid) returns void` — `security invoker`; sets `ended_at = now()` on an open row, else raises `not_found`. Both functions: `grant execute … to authenticated, service_role`; trigger functions: `revoke all … from public, anon, authenticated`.
  - `close_assignments_on_driver_exit()` (`security definer`) after update on `drivers` when `status` becomes `terminated` or `archived_at` becomes non-null; `close_assignments_on_asset_archive()` (`security definer`, takes the same advisory lock on the asset id first) after update of `archived_at` on `trucks` and `trailers` when it becomes non-null. Both set `ended_at = now()` on open rows.
  - `driver_list` replaced (columns appended): `truck_id, truck_unit, truck_since, trailer_id, trailer_unit, trailer_since` from open rows.
- Produces TypeScript:
```ts
// types/database.ts
export type AssetType = "truck" | "trailer";
export type EquipmentAssignment = { /* columns above; asset_type: AssetType */ };
// DriverListRow gains: truck_id, truck_unit, truck_since, trailer_id, trailer_unit, trailer_since: string | null
// lib/equipment/assignments.ts
export type AssignmentErrorCode = "asset_taken" | "driver_inactive" | "asset_archived" | "not_found";
export function assignmentErrorCode(err: { code?: string; message: string }): AssignmentErrorCode | null; // raise messages above; 23505 on an *_open_key → asset_taken
export function periodLabel(a: { started_at: string; ended_at: string | null }, tz: string): string;      // "Mar 3, 2026 – Nov 2, 2026" | "Mar 3, 2026 – now"
// lib/equipment/queries.ts (server-only, user client)
export type AssignmentView = EquipmentAssignment & { driver_name: string; unit_number: string };
export async function listAssignments(by: { driverId: string } | { truckId: string } | { trailerId: string }, limit?: number): Promise<AssignmentView[]>; // started_at desc, id desc; default 20
export async function listAssignableAssets(type: AssetType): Promise<{ id: string; unit_number: string; holder: { driverId: string; name: string } | null }[]>; // non-archived, by unit_number
// lib/actions/equipment.ts (each awaits assertModule("drivers", "edit") first; audit entityType "driver", action "equipment_assigned" | "equipment_released", payload { asset_type, asset_id, unit_number, took_over_from })
export async function assignEquipment(prev: FormState, form: FormData): Promise<FormState>;  // driver_id, asset_type, asset_id, take_over, note, returnTo
export async function releaseEquipment(assignmentId: string): Promise<void>;
```
- [ ] **Step 1: Write the failing test:**
```ts
expect(assignmentErrorCode({ code: "P0001", message: "asset_taken" })).toBe("asset_taken");
expect(assignmentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "equipment_assignments_truck_open_key"' })).toBe("asset_taken");
expect(assignmentErrorCode({ code: "P0001", message: "driver_inactive" })).toBe("driver_inactive");
expect(assignmentErrorCode({ code: "42P01", message: "x" })).toBeNull();
expect(periodLabel({ started_at: "2026-03-03T15:00:00Z", ended_at: null }, "America/Chicago")).toBe("Mar 3, 2026 – now");
expect(periodLabel({ started_at: "2026-03-03T15:00:00Z", ended_at: "2026-11-03T04:00:00Z" }, "America/Chicago")).toBe("Mar 3, 2026 – Nov 2, 2026");
```
- [ ] **Step 2:** Run `npm run test -- equipment`. Expected: FAIL.
- [ ] **Step 3:** Write the migration (read both KEPwise migrations first; compare with `is distinct from`, never `<>`). Run `npm run db:reset && npm run test -- migrations`. Expected: PASS.
- [ ] **Step 4: Write the RLS and guard cases** in `scripts/qa-rls.cases.mjs` (one entry `{ table: "equipment_assignments", module: "drivers", custom, sweep: true }`; fixtures created through `u.ownerA.db`; RPC refusals checked with `denied(res, ["P0001"])` plus the message; as owner A unless stated) — Review Focus 2 and 3:
  - assign T1 → D1 returns an id; assign T1 → D1 again returns the same id;
  - assign T1 → D2 without take-over fails `asset_taken`; with take-over D1's row has `ended_at`, D2's is open;
  - `release_equipment` on D2's row closes it; assign T1 → D1 again creates a third row; the two closed rows are unchanged;
  - direct `update … set ended_at = null` on a closed row (guard: `already_closed`), `set started_at = '2020-01-01'` and `delete` (no column grant / no grant: `42501`) all fail; a direct insert naming `started_at` fails `42501`; one without it stores `started_at` within 5 s of now and `created_by` = the caller; a direct insert of a second open row for a held truck fails `["23505"]`;
  - two `assign_equipment(T3 → D3)` and `(T3 → D4)` without take-over via `Promise.all`: exactly one succeeds, one open row for T3;
  - D2 holds T2 and trailer R2; set D2 `status = 'terminated', terminated_on = today` → both rows closed; assign T2 → D2 fails `driver_inactive`;
  - D5 holds T4; archive T4 → row closed; assign T4 → D5 fails `asset_archived`;
  - `viewerA` reads rows and `assign_equipment` fails for it; set `memberA`'s `module_access` through `ctx.svc` to `{ trucks: "view" }` → reads rows, cannot assign; to `{ drivers: "edit", trucks: "view" }` → assigns successfully; restore `{}` at the end; owner B cannot assign A's truck; A cannot assign B's truck to A's driver.
- [ ] **Step 5:** Run `npm run qa:rls`. Expected: PASS; then prove the index bites by dropping `equipment_assignments_truck_open_key` locally, seeing the direct second-open-row case fail, and `npm run db:reset`. Note the result in the report.
- [ ] **Step 6:** Implement `assignments.ts`, `queries.ts`, actions (map with `assignmentErrorCode`; add messages: `asset_taken` "This unit is with another driver. Confirm take over to move it.", `driver_inactive` "Terminated or archived drivers cannot hold equipment.", `asset_archived` "This unit is archived."). Run `npm run test -- equipment`. Expected: PASS.
- [ ] **Step 7:** Screens. Drivers grid gains `Truck` and `Trailer` columns (sortable `truck` → `truck_unit`, `trailer` → `trailer_unit`; empty shows "—"). Driver panel section `Equipment`: current truck and trailer with "since <date>", buttons `Assign truck` / `Assign trailer` (or `Change`) linking `c.href({ assign: "truck" | "trailer" })` (`?id=<driver>&assign=…`), and `Release`; section `Equipment history` (closed rows, `periodLabel`); the driver detail renders `AssignDialog` when `c.searchParams.assign` is `truck` or `trailer`, closing to `c.href({ assign: null })`; Assign and Release (on every panel) only when `hasModuleAccess(s, "drivers", "edit")`, not the page's `canEdit`. `AssignDialog` (client island): select of `listAssignableAssets` labelled `1041` or `1041 · with Marcus Hill`; choosing a held unit shows a checkbox "Take it from <name>" posted as `take_over`; optional note. Truck and trailer panels gain `Driver` (current + Release) and `Driver history`.
- [ ] **Step 8:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 9: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 5: Customers

**Files:**
- Create: `supabase/migrations/20261114130400_0006_customers.sql`
- Modify: `src/types/database.ts`, `src/lib/rights/modules.ts`, `scripts/qa-rls.cases.mjs`
- Create: `src/lib/customers/{model,form,list}.ts`, `src/lib/actions/customers.ts`, `src/app/(app)/customers/page.tsx`, `src/app/(app)/customers/export/route.ts`, `src/components/customers/{customer-columns,customer-detail,customer-form}.tsx`
- Test: `src/lib/customers/form.test.ts`

**Interfaces:**
- Consumes: Task 1 layer.
- Produces:
```ts
export const CUSTOMER_STATUSES: readonly StatusOption<"active" | "prospect" | "inactive" | "do_not_use">[]; // labels Active, Potential, Inactive, Do not use; tones ok, blue, idle, bad
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number]["value"];
export const CUSTOMERS_TABLE: EntityTable;  // { customers_mc_number_active_key: "mc_number" }
export function normalizeMcNumber(raw: string): string | null;   // "MC-123456", "mc 123456", "123456" → "123456"; non-digits left or > 8 digits → null
export function parseCustomerForm(input: FormData | Record<string, string>): ParseResult;
export const CUSTOMER_LIST: ListSpec;   // tabs active, prospect, inactive, do_not_use, all, archived; no filters (CUSTOMER_FILTERS = [])
export async function saveCustomer(prev: FormState, form: FormData): Promise<FormState>;      // awaits assertModule("customers", "edit") first
export async function setCustomerArchived(id: string, archived: boolean): Promise<void>;
export type Customer = { /* Step 3 columns; status: CustomerStatus */ };
```
- [ ] **Step 1: Write the failing test:**
```ts
expect(normalizeMcNumber("MC-123456")).toBe("123456"); expect(normalizeMcNumber("mc 123456")).toBe("123456"); expect(normalizeMcNumber("MC12A")).toBeNull();
expect(parseCustomerForm({ name: " Northline Freight ", status: "active", mc_number: "MC-0451230", payment_terms_days: "", state: "oh", zip: "43125" }))
  .toMatchObject({ ok: true, value: { name: "Northline Freight", mc_number: "0451230", payment_terms_days: 30, state: "OH" } });
expect(parseCustomerForm({ name: "X", status: "potential", payment_terms_days: "181", zip: "4312", billing_email: "ap@" }))
  .toMatchObject({ ok: false, fieldErrors: { status: "invalid", payment_terms_days: "out_of_range", zip: "invalid_zip", billing_email: "invalid_email" } });
expect(Object.keys(CUSTOMER_LIST.tabs)).toEqual(["active", "prospect", "inactive", "do_not_use", "all", "archived"]);
```
- [ ] **Step 2:** Run `npm run test -- customers`. Expected: FAIL.
- [ ] **Step 3:** Migration: `customers` with spec 5.6 columns; address as `address_line1, city, state (is_us_state), zip check (zip ~ '^\d{5}(-\d{4})?$')`; `mc_number`/`dot_number text check (~ '^\d{1,8}$')`; `payment_terms_days int not null default 30 check (between 0 and 180)`; `status default 'active'`; `customers_mc_number_active_key` on `(organization_id, mc_number) where archived_at is null and mc_number is not null`; `unique (organization_id, id)` (Phase 2 loads reference it). Run `npm run db:reset && npm run test -- migrations`. Expected: PASS.
- [ ] **Step 4:** Implement model, form, list (sort `name, status, mc, terms, city`; search `name, mc_number, dot_number, contact_name, email, city`), actions, screen (columns `Name, Status, MC, DOT, Contact, Phone, Email, City, State, Terms`), detail sections `Contact`, `Billing` (billing email, terms "Net 30"), `Address`, `Notes`, `Changes`. Flip `customers.built`.
- [ ] **Step 5:** Add `CASES` entry `{ table: "customers", module: "customers", insertRow, patch: { notes: "qa" } }` (no MC number, so repeated inserts never collide). Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 6: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 6: Places, time zones and the geocoder seam

**Files:**
- Create: `supabase/migrations/20261114130500_0007_places.sql`
- Modify: `src/types/database.ts`, `src/lib/rights/modules.ts`, `src/lib/errors/messages.ts`, `scripts/qa-rls.cases.mjs`, `.env.example` (`TMS_GEOCODER=none`)
- Create: `src/lib/places/{timezone,geocode,model,form,list}.ts`, `src/lib/places/fixtures/census-match.json`, `src/lib/actions/places.ts`, `src/app/(app)/places/page.tsx`, `src/app/(app)/places/export/route.ts`, `src/components/places/{place-columns,place-detail,place-form}.tsx`
- Test: `src/lib/places/{timezone,geocode,form}.test.ts`

**Interfaces:**
- Consumes: Task 1 layer; `US_TIMEZONES: { value, label }[]` from `src/lib/format/datetime.ts` (values `America/New_York`, `America/Chicago`, `America/Denver`, `America/Phoenix`, `America/Los_Angeles`, `America/Anchorage`, `Pacific/Honolulu`; labels Eastern, Central, Mountain, Arizona, Pacific, Alaska, Hawaii), `US_STATES: { code, name }[]` from `src/lib/format/us.ts`.
- Produces:
```ts
// lib/places/timezone.ts — spec 10а.1: two-zone states get their main zone; result is always a US_TIMEZONES value
export function timezoneForState(state: string): string | null;
// lib/places/geocode.ts — spec 10а.1
export type GeocoderProvider = "none" | "census";
export interface GeocodeAddress { line1: string; city: string; state: string; zip: string | null }
export interface GeocodeResult { lat: number; lng: number; matchedAddress: string }
export function geocoderProvider(env?: Record<string, string | undefined>): GeocoderProvider;   // TMS_GEOCODER === "census" → "census", else "none"
export async function geocodeAddress(a: GeocodeAddress, opts?: { provider?: GeocoderProvider; fetch?: typeof fetch }): Promise<GeocodeResult | null>;
// census: GET https://geocoding.geo.census.gov/geocoder/locations/address?street=&city=&state=&zip=&benchmark=Public_AR_Current&format=json,
// AbortSignal.timeout(5000); first result.addressMatches[0] → { lat: coordinates.y, lng: coordinates.x, matchedAddress }; no match, non-200, timeout → null
// lib/places/model.ts, form.ts, list.ts
export const OVERNIGHT_PARKING: readonly { value: "yes" | "no" | "unknown"; label: string }[];
export const PLACES_TABLE: EntityTable;   // { table: "places", entityType: "place", constraints: {} }
export function parsePlaceForm(input: FormData | Record<string, string>): ParseResult;  // timezone empty → timezoneForState(state)
export const PLACE_LIST: ListSpec;       // tabs missing_coordinates (isNull lat), banned (eq is_banned true), all, archived; defaultTab "all"
export const PLACE_FILTERS: FilterDef[]; // overnight_parking enum
// lib/actions/places.ts (each awaits assertModule("places", "edit") first; findPlaceCoordinates writes nothing, so no audit)
export async function savePlace(prev: FormState, form: FormData): Promise<FormState>;
export async function setPlaceArchived(id: string, archived: boolean): Promise<void>;
export async function findPlaceCoordinates(prev: FormState, form: FormData): Promise<FormState>;  // provider "none" → { error: "geocoder_off" }; returns values with lat/lng filled, or { error: "geocode_no_match" }
export type Place = { /* Step 3 columns; overnight_parking: "yes" | "no" | "unknown"; tags: string[] */ };
```
- [ ] **Step 1: Write the failing tests:**
```ts
// timezone.test.ts
const want = { IL: "America/Chicago", TX: "America/Chicago", TN: "America/Chicago", ND: "America/Chicago", KS: "America/Chicago", NE: "America/Chicago",
  IN: "America/New_York", MI: "America/New_York", KY: "America/New_York", FL: "America/New_York", DC: "America/New_York", OH: "America/New_York",
  CO: "America/Denver", ID: "America/Denver", AZ: "America/Phoenix", OR: "America/Los_Angeles", NV: "America/Los_Angeles", AK: "America/Anchorage", HI: "Pacific/Honolulu" };
for (const [st, tz] of Object.entries(want)) expect(timezoneForState(st)).toBe(tz);
for (const { code } of US_STATES) expect(US_TIMEZONES.map((t) => t.value)).toContain(timezoneForState(code));
expect(timezoneForState("il")).toBe("America/Chicago"); expect(timezoneForState("XX")).toBeNull();
// geocode.test.ts
expect(geocoderProvider({})).toBe("none"); expect(geocoderProvider({ TMS_GEOCODER: "census" })).toBe("census");
it("never calls fetch when the provider is none", async () => { const f = vi.fn(); expect(await geocodeAddress(addr, { provider: "none", fetch: f })).toBeNull(); expect(f).not.toHaveBeenCalled(); });
it("reads the first census match", async () => { /* fixture → { lat: 41.8781, lng: -87.6298, matchedAddress: "…" }; URL has benchmark=Public_AR_Current, state=IL */ });
it("returns null on no match, HTTP 500 and a thrown fetch", async () => {});
// form.test.ts — Review Focus 4
const p = { name: "Prairie Foods DC", address_line1: "1200 W Fulton St", city: "Chicago", state: "il", zip: "60607" };
expect(parsePlaceForm({ ...p, lat: "", lng: "" })).toMatchObject({ ok: true, value: { lat: null, lng: null, timezone: "America/Chicago", geofence_radius_m: 500, overnight_parking: "unknown" } });
expect(parsePlaceForm({ ...p, lat: "41.8781", lng: "" })).toMatchObject({ ok: false, fieldErrors: { lng: "coordinates_incomplete" } });
expect(parsePlaceForm({ ...p, lat: "41.88", lng: "87.63" })).toMatchObject({ ok: false, fieldErrors: { lng: "out_of_range" } });   // lat 18..72, lng -180..-65
expect(parsePlaceForm({ ...p, state: "TX", city: "El Paso", timezone: "America/Denver" })).toMatchObject({ ok: true, value: { timezone: "America/Denver" } });
expect(parsePlaceForm({ ...p, timezone: "Europe/Berlin" })).toMatchObject({ ok: false, fieldErrors: { timezone: "invalid" } });
expect(parsePlaceForm({ ...p, state: "ILL" })).toMatchObject({ ok: false, fieldErrors: { state: "invalid_state" } });
expect(Object.keys(PLACE_LIST.tabs)).toEqual(["missing_coordinates", "banned", "all", "archived"]);   // "All" just before "Archived" (ruling); default tab "all" — coordinator to confirm the order
expect(PLACE_LIST.defaultTab).toBe("all");
```
- [ ] **Step 2:** Run `npm run test -- places`. Expected: FAIL.
- [ ] **Step 3:** Migration: `places` with spec 5.6 columns; `address_line1, city, state not null`; `lat numeric(9,6) check (lat between 18 and 72)`, `lng numeric(9,6) check (lng between -180 and -65)`, `check ((lat is null) = (lng is null))`; `timezone text not null check (timezone in (<the 7 values>))`; `geofence_radius_m int not null default 500 check (between 50 and 5000)`; `is_banned boolean not null default false`; `overnight_parking text not null default 'unknown'`; `tags text[] not null default '{}'`; `unique (organization_id, id)`. Run `npm run db:reset && npm run test -- migrations`. Expected: PASS.
- [ ] **Step 4:** Implement `timezone`, `geocode`, model, form (`tags` max 10 × 30; add messages `coordinates_incomplete` "Enter both latitude and longitude, or neither.", `geocoder_off` "Address lookup is off. Enter coordinates by hand.", `geocode_no_match` "No match for this address."), list (sort `name, city, state`; filter `overnight_parking`; search `name, address_line1, city, zip`). Run `npm run test -- places`. Expected: PASS.
- [ ] **Step 5:** Screens: columns `Name, City, State, ZIP, Time zone (US_TIMEZONES label), Coordinates ("41.8781, -87.6298" or warn Pill "Missing"), Overnight parking, Banned (bad Pill), Tags`. Form: changing State fills Time zone with `timezoneForState` unless the user changed it (client island); "Find coordinates" button only when `geocoderProvider()` is `census`. Panel: address, time zone, coordinates; without coordinates the line "No coordinates. Stops at this place will show no ETA."; banned places show a bad Pill "Banned". Flip `places.built`.
- [ ] **Step 6:** Add `CASES` entry `{ table: "places", module: "places", insertRow, patch: { notes: "qa" } }` and a `custom` entry: a direct insert with `lat` only, or `lng = 87.63`, fails `denied(res, ["23514"])`.
- [ ] **Step 7:** Run `npm run lint && npm run typecheck && npm run test && npm run qa:rls && npm run build`. Expected: PASS.
- [ ] **Step 8: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.

---

### Task 7: Phase 1 seed and end-to-end checks

**Files:**
- Create: `scripts/seed-data/master-data.ts`, `scripts/seed-master-data.ts`, `e2e/master-data.spec.ts`
- Modify: `scripts/seed.ts` (call `seedMasterData` for both rooms), `supabase/seed/README.md` — both from Phase 0 Task 8, still in progress while this plan was reconciled: confirm their structure against the code at dispatch time.
- Test: `src/lib/qa/seed-data.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6 (`parseTruckForm(input, today)`, `parseTrailerForm(input, today)`, `parseDriverForm(input)`, `parseTeamForm(input)`, `parseCustomerForm(input)`, `parsePlaceForm(input)`, `timezoneForState`); Phase 0 seed rooms "Demo Carrier" and "Other Carrier" with users `owner@`, `dispatch@` (edit on loads, dispatch, customers, places, drivers, trucks, trailers), `accounting@` (view on loads and customers), `nomodules@` (`@demo.tms.local`) and `owner@other.tms.local`; `e2e/helpers.ts` `signIn(page, who: "owner" | "dispatch" | "accounting" | "nomodules" | "platform" | "otherOwner")`, `USERS`, and the Playwright `webServer` block (Phase 0 Tasks 8–9). Confirm all of these against the code at dispatch time.
- Produces: `scripts/seed-data/master-data.ts` — `export const DEMO_MASTER_DATA: SeedMasterData` and `OTHER_ROOM_MASTER_DATA` (2 trucks numbered `1041` and `1042` and 1 driver, the demo room's numbers on purpose); `SeedMasterData = { trucks, trailers, teams: { name, managerEmail }[], drivers, assignments: { driverNumber, assetType, unitNumber, startedDaysAgo, endedDaysAgo: number | null }[], customers, places }`, each entity row being its form fields as strings, with expiry dates as day offsets from today so tones stay current.
- Produces: `scripts/seed-master-data.ts` — `export async function seedMasterData(admin: SupabaseClient, organizationId: string, data: SeedMasterData, today: string): Promise<{ created: number }>`; rows go through the `parse*Form` functions first; upserts by natural key (unit number, driver number, team name, customer name, place name); team managers resolved from `managerEmail` to the existing membership id (never inserts memberships); assignment rows only for drivers with none; a second run returns `created: 0`.
- Demo room content: 14 trucks `1031`–`1044` (`1031`–`1040` active, `1041`–`1044` needs_repair, out_of_service, on_hold, for_sale; Freightliner Cascadia, Volvo VNL, Kenworth T680, Peterbilt 579, International LT, years 2019–2025; `1031` inspection expired, `1033` and `1035` within 30 days); 16 trailers `27721`–`27736` (14 dry_van 53 ft, 1 reefer, 1 flatbed; 13 active, 1 needs_repair, 1 inactive, 1 for_sale); teams "Team North" (manager dispatch@) and "Team South" (manager owner@); 12 drivers `D-101`–`D-112` (one CDL expired, one medical card within 30 days); active drivers `D-101`–`D-109` hold trucks `1031`–`1039` and trailers `27721`–`27729`, plus 4 closed history rows; `D-110` pre_hire, `D-111` suspended, `D-112` terminated; 12 customers (well-known broker names allowed: TQL, C.H. Robinson, Coyote Logistics, Echo Global Logistics, RXO, Arrive Logistics, Uber Freight, Landstar, J.B. Hunt, Schneider, Werner, Hub Group; fictional MC numbers; 9 active, 1 prospect, 1 inactive, 1 do_not_use); 25 places with fictional facility names at these cities (lat, lng): Chicago IL 41.8781,-87.6298; Joliet IL 41.5250,-88.0817; Groveport OH 39.8784,-82.8838; Indianapolis IN 39.7684,-86.1581; Louisville KY 38.2527,-85.7585; Memphis TN 35.1495,-90.0490; Atlanta GA 33.7490,-84.3880; Charlotte NC 35.2271,-80.8431; Jacksonville FL 30.3322,-81.6557; Edison NJ 40.5187,-74.4121; Harrisburg PA 40.2732,-76.8867; Detroit MI 42.3314,-83.0458; Green Bay WI 44.5133,-88.0133; Minneapolis MN 44.9778,-93.2650; Kansas City MO 39.0997,-94.5786; Dallas TX 32.7767,-96.7970; Laredo TX 27.5306,-99.4803; El Paso TX 31.7619,-106.4850 (timezone America/Denver); Denver CO 39.7392,-104.9903; Salt Lake City UT 40.7608,-111.8910; Phoenix AZ 33.4484,-112.0740; Ontario CA 34.0633,-117.6509; Stockton CA 37.9577,-121.2908; Portland OR 45.5152,-122.6784; Kent WA 47.3809,-122.2348. Fictional people names; phones `+1312555 01xx`.

- [ ] **Step 1: Write the failing test** `src/lib/qa/seed-data.test.ts`:
```ts
const d = DEMO_MASTER_DATA, today = "2026-11-14";
expect([d.trucks.length, d.trailers.length, d.teams.length, d.drivers.length, d.customers.length, d.places.length]).toEqual([14, 16, 2, 12, 12, 25]);
it("passes the same form validation as the screens", () => { /* every row through its parse*Form (trucks and trailers also get today) → ok: true */ });
it("has unique unit and driver numbers", () => {});
it("gives every place a time zone from its state, except El Paso", () => { /* tz === timezoneForState(state) || (city === "El Paso" && tz === "America/Denver") */ });
it("never holds one unit twice or equips a terminated driver", () => { /* open rows: unique per unit and per (driver, type); none for status terminated */ });
it("has one expired and two soon-expiring truck inspections", () => { /* expiryTone over today + offsets → 1 bad, 2 warn */ });
```
- [ ] **Step 2:** Run `npm run test -- seed-data`. Expected: FAIL.
- [ ] **Step 3:** Write the data and `seedMasterData` (service client from the existing seed script; assignment history rows inserted with explicit `started_at`/`ended_at`, which the guard allows only outside the `authenticated` role). Run `npm run db:reset && npm run seed && npm run seed`. Expected: the second run reports `created 0` for both rooms; `npm run test -- seed-data` PASS.
- [ ] **Step 4:** Write `e2e/master-data.spec.ts`, signed in as `dispatch` (an ordinary employee) unless stated:
  - the sidebar shows Customers, Places, Drivers, Trucks, Trailers; `nomodules` opening `/trucks` directly is refused (redirect to its home, `/settings/profile`), never a 500;
  - Trucks: tab counts match the seed (Active 10, All 14); `1031` appears with its inspection Pill; creating unit `" 1041 "` shows "Already used by another record in your company." under Unit and keeps the typed VIN; creating `1099` opens its panel via `?id=`; archive moves it to Archived, restore brings it back;
  - concurrent edit (Review Focus 5): two pages open `?edit=` on `1032`; page A saves vendor "A"; page B saves vendor "B" → the stale message is shown and B's input stays in the field;
  - filtered export: filter Ownership = Owned, search `103`, click Export → the CSV has a header plus exactly the rows the grid shows (count from the footer total);
  - Drivers: the grid shows Truck and Trailer for D-101; assign truck `1040` (held by nobody) to pre-hire D-110 → the grid shows `1040`; assign D-101's truck to D-110 without take-over → error, with "Take it from …" → D-101's Truck is "—" and the truck panel history lists both drivers;
  - terminate D-102 with today's date (Review Focus 3) → its truck's panel shows no driver and the Release button is gone;
  - Places: create "QA Dock" in `tx`, city Laredo, no coordinates → Time zone prefilled Central; saved; panel says "No coordinates. Stops at this place will show no ETA."; it is listed under Missing coordinates;
  - Customers: create "QA Broker" with `MC-778812` → panel shows MC `778812`, terms Net 30;
  - `accounting` (view on loads and customers) sees Customers without a "New customer" button; `/customers?new=1` renders no dialog; the sidebar shows no Trucks;
  - `otherOwner` sees their own truck `1041`, and none of the demo room's trucks, drivers or places.
- [ ] **Step 5:** Run `npm run db:reset && npm run seed && npm run e2e`. Expected: all pass. Fix product bugs the tests expose in the owning files, not by weakening the tests.
- [ ] **Step 6:** Run `npm run qa`. Expected: lint, typecheck, test, build, qa:rls, e2e all green. Paste the summary lines into the report.
- [ ] **Step 7: Checkpoint.** Report changed paths; do not commit — the coordinator commits after review.
