# Load search, duplicate, FCFS, rate confirmation draft, trips — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group 3 of the colleague's points (3 and 5): dispatcher search, "Duplicate", FCFS stops, a load draft read from a rate confirmation by Claude Haiku, and trips of 2–5 loads with one shared stop order and miles counted once.

**Architecture:** One additive migration (0046) carries every schema change. Pure logic lives in `src/lib/loads/` (FCFS, drafts, rate-con parsing and matching) and a new `src/lib/trips/` (order rules, leg shares, totals); server actions guard first and call database functions that re-check the rules; screens reuse the load form, the list's selection bar and the card.

**Tech Stack:** Next.js 16 (App Router, server actions), Supabase Postgres (RLS, `security definer` functions, Vault), Vitest, Playwright, `@anthropic-ai/sdk` (new).

**Spec:** `docs/superpowers/specs/2026-12-02-loads-trips-rate-con-design.md` (approved, decision 383).

## Global Constraints

- No commits (AGENTS.md overrides the commit steps of the skill): each task ends with its tests green and a ledger line; the final report lists changed paths.
- Migration file `supabase/migrations/20261202100000_0046_trips_rate_con.sql`; 0044 and 0045 are not edited. Additions only; data in production stays as is.
- Every new table: `id uuid primary key default gen_random_uuid()`, `organization_id uuid not null references organizations`, `created_at`, `updated_at` + `set_updated_at()`, RLS on, policies through the helper functions, `prevent_org_change()`.
- Server actions: guard on the first line, only `ActionError(code)` thrown, `recordAuditEvent` on success; every read filtered by the session room's `organization_id`.
- `createAdminClient()` only in `src/lib/platform/`, `src/lib/actions/platform*.ts`, `src/lib/documents/`, `src/lib/telematics/`.
- UI text English, sentence case, no "!"; colours through tokens only; forms through `useFormAction`.
- Money integer cents; miles `numeric(10,1)` rounded to 0.1; "today" on the server `todayIn(tz)`.
- Model `claude-haiku-5-5`; key name `anthropic_api_key`; file ≤ 4 MB (PDF, JPEG, PNG); limit 100 reads per room per UTC day; timeout 30 s; no live model call in any test.
- Trip: 2–5 loads; trip number `T-YYMM-NNNNN`; split of a loaded leg equal among loads on board; empty leg to the load picked up at its end.
- Exact copy: "Search by load, customer, city, driver, dispatcher or unit, then press Enter"; "Duplicate"; "Load to copy not found"; "Fill from rate confirmation"; "Filled from <file name>. Check every field before saving"; "Broker on the document: <name>, MC <n>. Not found in customers"; "Load saved. The rate confirmation was not attached"; "Combine in trip"; "From trip <trip number>"; "Trip stop <n> of <m>"; "Anthropic API key"; "Replace"; "Remove".
- Commands: unit `npx vitest run <paths>`; whole suite `npm run test`; `npm run lint`; `npm run typecheck`. Database, seed and e2e run only on the owner's machine (`npm run qa`).

## Review Focus

1. A trip whose loads' crews differ, or a load already delivered or in another trip, offered to "Combine in trip" — refused with a readable message, nothing changed (Task 10 test `combine refuses mixed crews`).
2. A trip order posted from a stale panel (another dispatcher moved a stop or added a load meanwhile) — refused as stale, never written over (Task 10 test `save_trip_plan stale`, qa-rls case in Task 1).
3. Rounding: three loads sharing 100.0 loaded miles must sum to exactly 100.0 (33.4 + 33.3 + 33.3), never 99.9 (Task 9 test `split sums exactly`).
4. A rate confirmation in which the model returns a value of the wrong type or a nonsense state, ZIP, amount or date — dropped and listed, the rest still fills (Task 6 test `drops bad values and lists them`).
5. A load leaving a trip after billing started — its miles stay as they were (frozen), the remaining loads take the rest (Task 9 test `frozen load keeps miles`, Task 10 test `remove frozen load`).

---

### Task 1: Migration 0046 and types

**Files:**
- Create: `supabase/migrations/20261202100000_0046_trips_rate_con.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `docs/deployment.md` (section 1, a 0046 note)
- Test: `src/lib/audit/mapping.test.ts` (new pairs present)

**Interfaces:**
- Produces (SQL, all `set search_path = ''`):
  - `load_stops.fcfs boolean not null default false`; `save_load` (copy of 0042's) reads `e ->> 'fcfs'` on insert and update.
  - `trip_number_counters (organization_id, period text check '^\d{4}$', last_value)`; `next_trip_number(p_org, p_at) returns text` → `'T-' || YYMM || '-' || lpad(n, 5)`; before-insert trigger on `trips`.
  - `trips (… trip_number text not null, notes text check length ≤ 2000, archived_at, unique (organization_id, id), unique (organization_id, trip_number))`.
  - `loads.trip_id uuid null`, foreign key `(organization_id, trip_id) references trips (organization_id, id)`; index on `(organization_id, trip_id)`; `trip_id` not in the client's update grant (written only by the functions below).
  - `trip_stop_order (… trip_id, stop_id unique references load_stops on delete cascade, position int not null, unique (trip_id, position) deferrable initially deferred)`.
  - `create_trip(p_org uuid, p_load_ids uuid[]) returns jsonb` → `{trip_id, trip_number, assigned: uuid[]}`. Raises `trip_size` (not 2–5), `trip_load_closed` (delivered, cancelled or archived), `trip_load_taken` (already in a trip), `trip_crew_mismatch` (different non-empty driver or truck), `forbidden`. Copies the crew onto crewless loads through `assign_load`; writes the default order (each load's stops by `appointment_start`, ties by load then sequence).
  - `save_trip_plan(p_org uuid, p_trip_id uuid, p_expected_updated_at timestamptz, p_order uuid[], p_miles jsonb) returns timestamptz` (new `trips.updated_at`). Under `pg_advisory_xact_lock(hashtextextended('trip:'||p_trip_id, 0))`. Raises `stale_record`, `trip_order_invalid` (not exactly the live loads' stops, a load's own sequence broken, or a departed stop moved), `trip_miles_frozen` (miles posted for a frozen load). `p_miles`: `[{load_id, loaded_mi, empty_mi, loaded_mi_estimated, empty_mi_estimated}]`.
  - `leave_trip(p_org uuid, p_load_id uuid) returns jsonb` → `{trip_id, ended boolean, remaining uuid[]}`; removes the load's order rows; a trip left with one load ends (that load leaves too, the trip gets `archived_at`).
  - `add_to_trip(p_org, p_trip_id, p_load_id, p_expected_updated_at) returns timestamptz` — same checks as `create_trip`; appends the load's stops after the last departed or at the end.
  - `assign_trip_crew(p_org, p_trip_id, p_driver_id, p_truck_id, p_trailer_id, p_co_driver_id) returns uuid[]` — `assign_load` on each non-delivered, non-cancelled load of the trip whose crew differs; returns the changed ids.
  - `trip_last_drop(p_org, p_trip_id) returns jsonb` `{lat,lng}` or null — the truck's latest delivery place, loads of this trip left out (same rule as `load_form_options.last_drop`).
  - `rate_con_reads (… member_id uuid null, file_bytes int, pages int null, outcome text check in ('ok','refused','failed','limit'), input_tokens int, output_tokens int)`; select policy loads view; insert by service role only.
  - `set_platform_secret(p_name, p_secret)`, `get_platform_secret(p_name)`, `has_platform_secret(p_name)` — Vault name `'platform:' || p_name`, same checks as 0009's room functions; service role only.
  - `load_list` recreated (copy of 0044's) with `first_pickup_fcfs`, `last_delivery_fcfs`, `current_stop_fcfs`, `trip_id`, `trip_number` appended; `planner_load_list` and `live_truck_list` recreated with the FCFS flag of each window they show appended.
  - `audit_required_rights` = 0045's list plus exactly: `trip,create`, `trip,reorder`, `trip,add_load`, `trip,remove_load`, `trip,end`, `trip,miles`, `trip,actual_miles` (all `loads,edit`); the closing check block wants these seven.
- Produces (TS): `LoadStopRow.fcfs: boolean`; `TripRow`; `TripStopOrderRow`; `RateConReadRow`; `LoadListRow` gains the five appended columns.

- [ ] **Step 1: Add the seven pairs to `mapping.test.ts`'s expected list; run `npx vitest run src/lib/audit/mapping.test.ts`.** Expected: FAIL (pairs missing from the migration's list).
- [ ] **Step 2: Write the migration** in the order of the Interfaces list; header comment in the style of 0044 (what, why, applies on data). Every function: `security definer` only where it writes tables the client may not; room check `p_org in (select public.edit_org_ids('loads'))` else `forbidden` 42501; trip and load reads filtered by `p_org`.
- [ ] **Step 3: Types and qa-rls cases** — cases: a member of room B cannot read room A's `trips`, `trip_stop_order`, `rate_con_reads`; a loads-view member cannot call `create_trip`; `save_trip_plan` with an old `updated_at` raises `stale_record`; `authenticated` cannot execute the platform secret functions.
- [ ] **Step 4: Run** `npx vitest run src/lib/audit/mapping.test.ts && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Deployment note** in `docs/deployment.md` section 1: 0046 before the app; set the key on `/platform/settings` after the release.

### Task 2: Search by dispatcher and trip number

**Files:** Modify `src/lib/loads/list.ts`; Test `src/lib/loads/list.test.ts`

- [ ] **Step 1: Test** `search includes dispatcher and trip`: `expect(LOAD_LIST.search).toEqual(expect.arrayContaining(["dispatcher_name", "trip_number"]))`; `expect(LOAD_LIST.searchHint).toBe("Search by load, customer, city, driver, dispatcher or unit, then press Enter")`; `LOAD_LIST_COLUMNS` contains `"trip_id"` and `"trip_number"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads/list.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** — append to `search` and `LOAD_LIST_COLUMNS`; new hint.
- [ ] **Step 4: Run** the same. Expected: PASS.

### Task 3: FCFS stops

**Files:**
- Create: `src/lib/loads/fcfs.ts`, `src/lib/loads/fcfs.test.ts`
- Modify: `src/lib/loads/validate.ts` (`StopInput.fcfs`), `src/lib/loads/form.ts` (parse `stops.N.fcfs` = "1"), `src/lib/loads/form-model.ts` (`StopRow.fcfs`, `setStopFcfs`), `src/components/loads/stops-editor.tsx` (a two-choice "Appointment" / "FCFS" per stop; FCFS labels the times "Opens" and "Closes", "Closes" optional), `src/components/loads/load-stops.tsx`, `src/components/loads/load-columns.tsx`, `src/components/live/unit-card.tsx`, `src/lib/planner/board.ts`, `src/lib/documents/driver-upload.ts` (pickup/delivery text), `src/lib/dispatch/eta.ts` (window end), `src/lib/audit/load-changes.ts` (fcfs in the stop diff), `src/lib/actions/loads.ts` (`StoredStop.fcfs`, stops read selects it)

**Interfaces:**
- Produces: `formatStopWindow(startIso: string, endIso: string | null, tz: string, fcfs: boolean, now?: Date, opts?: ZoneOption): string`; `stopDeadline(startIso: string, endIso: string | null, tz: string, fcfs: boolean): string` (ISO; FCFS: the end, else the end of the start's local day; appointment: `endIso ?? startIso`, as today).

- [ ] **Step 1: Tests** in `fcfs.test.ts`:
  - `formatStopWindow(s, e, "America/Chicago", true, now)` starts with `"FCFS "` and the rest equals `formatWindow(s, e, tz, now)`; with `false` it equals `formatWindow` exactly.
  - `stopDeadline("2026-12-03T14:00:00Z", null, "America/Chicago", true)` = `"2026-12-04T05:59:59.999Z"`; with an end it is the end; appointment without end is the start.
  - `parseLoadForm` with `stops.0.fcfs=1` gives `fcfs: true`, without it `false`; an FCFS stop with an end before its start is `end_before_start` as today.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads/fcfs.test.ts src/lib/loads/form.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `fcfs.ts`, the parse, the model field (new stops `false`; `initialLoadFormModel` reads `detail.stops[i].fcfs`), the editor toggle (`name="stops.N.fcfs" value="1"` checkbox styled as the two-choice control), then replace each `formatWindow` call on a stop window with `formatStopWindow` passing the row's FCFS flag, and the eta window end with `stopDeadline`.
- [ ] **Step 4: Run** `npx vitest run src/lib/loads src/lib/dispatch src/lib/planner src/components/loads src/lib/documents && npm run typecheck`. Expected: PASS (fixtures gain `fcfs: false`).

### Task 4: Load draft and "Duplicate"

**Files:**
- Create: `src/lib/loads/draft.ts`, `src/lib/loads/draft.test.ts`
- Modify: `src/lib/loads/form-model.ts`, `src/components/loads/load-form.tsx` (prop `draft?: LoadDraft`, note line above the form), `src/components/loads/load-form-dialog.tsx` (`?new=1&copy=<id>`), `src/lib/loads/urls.ts` (`copy` joins the dialog keys), `src/lib/loads/card.ts` (`CardOffers.duplicate`), `src/components/loads/load-card.tsx` (button "Duplicate" → `loadHref(..., { new: "1", copy: id })`)

**Interfaces:**
- Produces:
  ```ts
  interface DraftStop { stop_type: StopType; place: PlaceOption | null; fcfs: boolean; start_local: string; end_local: string; reference: string; notes: string; address_query: string }
  interface LoadDraft {
    customer: { id: string; name: string } | null;
    values: Partial<Record<"customer_ref" | "load_type" | "dispatcher_member_id" | "sales_rep_member_id" | "commodity" | "weight_lb" | "notes", string>>;
    charges: { kind: ChargeKind; amount: string; description: string }[];
    stops: DraftStop[];
    source: { kind: "copy"; loadNumber: string } | { kind: "rate_con"; fileName: string; problems: string[] };
  }
  duplicateDraft(d: LoadDetail): LoadDraft
  draftLoadFormModel(o: LoadFormOptions, draft: LoadDraft): LoadFormModel
  ```
  `values` feed the plain inputs as defaults; `address_query` pre-types the stop's place search when `place` is null.

- [ ] **Step 1: Tests** `duplicateDraft`: copies customer, load type, dispatcher, sales rep, commodity, weight, notes, charges (amount as dollars text), stops (type, place, fcfs, reference, notes) in sequence; `customer_ref`, crew, `start_local`, `end_local` are empty; `draftLoadFormModel` gives no ids, `locked: "none"`, untouched miles.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads/draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; `LoadFormDialog`: `copy` with `new=1` → `getLoadDetail` in the session room (archived → null) → `duplicateDraft`; not found → the form opens empty with the note "Load to copy not found". `cardOffers` gives `duplicate` with loads edit. Note text for a copy: "Copy of <load number>. Set the dates and crew".
- [ ] **Step 4: Run** `npx vitest run src/lib/loads src/components/loads`. Expected: PASS.

### Task 5: Platform key and Settings page

**Files:**
- Create: `src/lib/platform/secrets.ts`, `src/lib/platform/secrets.test.ts`, `src/lib/actions/platform-settings.ts`, `src/lib/actions/platform-settings.test.ts`, `src/app/(app)/platform/settings/page.tsx`, `src/components/platform/anthropic-key-form.tsx`
- Modify: the platform area's navigation (next to "Rooms")

**Interfaces:**
- Produces: `ANTHROPIC_KEY = "anthropic_api_key"`; `getPlatformSecret(admin, name): Promise<string | null>`; `hasPlatformSecret(admin, name): Promise<boolean>`; `setPlatformSecret(admin, name, value | null): Promise<void>` (same codes as `secret-store.ts`); `anthropicKeyConfigured(): Promise<boolean>` (server-only, cached per request); actions `saveAnthropicKey(_prev, form)` (field `key`, must start with `sk-ant-` and be ≤ 4096 characters → `invalid_key`) and `removeAnthropicKey(_prev, form)`, both `requirePlatform()` first, audit `recordPlatformOnlyAuditEvent` with actions `anthropic_key_set` / `anthropic_key_removed` and no value; `rateConUsage(days = 30): Promise<{ organizationId; roomName; reads; inputTokens; outputTokens }[]>`.

- [ ] **Step 1: Tests**: `setPlatformSecret` with a fake rpc gets `{ p_name: "anthropic_api_key", p_secret: "sk-ant-x" }` and trims; blank → `p_secret: null`; `saveAnthropicKey` without platform rights throws `ActionError("forbidden")` before reading the form; a key not starting with `sk-ant-` → `fieldErrors.key = "invalid_key"`; the audit payload has no `key`.
- [ ] **Step 2: Run** `npx vitest run src/lib/platform/secrets.test.ts src/lib/actions/platform-settings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; page: "Anthropic API key" with "Set" or "Not set", a password field, "Replace" (or "Save" when not set), "Remove"; below, "Rate confirmation reads, last 30 days" table (room, reads, input tokens, output tokens).
- [ ] **Step 4: Run** the same plus `npm run typecheck`. Expected: PASS.

### Task 6: Rate confirmation schema, parsing and matching

**Files:**
- Create: `src/lib/documents/rate-con-prompt.ts` (instruction text and `RATE_CON_SCHEMA`), `src/lib/loads/rate-con-draft.ts`, `src/lib/loads/rate-con-draft.test.ts`, `src/lib/loads/rate-con-fixtures.ts` (recorded outputs: a clean two-stop PDF answer, one with FCFS and lumper, one with junk values)

**Interfaces:**
- Produces:
  ```ts
  type RateConOutput = unknown; // the model's JSON, checked here
  interface RateConFacts { brokerName: string | null; brokerMc: string | null; draft: LoadDraft; problems: string[] }
  rateConDraft(output: unknown, fileName: string, ctx: { customers: { id: string; name: string; mc_number: string | null }[]; places: PlaceOption[] }): RateConFacts
  normalizeAddress(line1: string, city: string, state: string, zip: string): string // same rule as create_place_from_suggestion: lower case, single spaces, trimmed, ZIP first 5
  ```
  Schema fields (all optional, `additionalProperties: false`): `broker_name`, `broker_mc`, `load_number`, `commodity`, `weight_lb`, `total_rate`, `rate_lines[] {kind: linehaul|fuel_surcharge|other, amount, description}`, `stops[] {type: pickup|delivery, company, address, city, state, zip, date (MM/DD/YYYY), start_time, end_time (h:mm AM/PM), fcfs, reference, notes}`.

- [ ] **Step 1: Tests**:
  - clean fixture → customer matched by MC (`"MC 123456"` vs stored `"123456"`), `values.customer_ref` = load number, charges linehaul `"2,450.00"` and fuel `"310.00"`, stops in order with `start_local` `"2026-12-08T08:00"`, place matched by normalized address.
  - `drops bad values and lists them`: state `"Texas"`, ZIP `"7701"`, amount `"-5"`, date `"13/40/2026"`, weight `900000` → each field empty and `problems` names each ("State on stop 1 not read", …); the rest still fills.
  - unmatched broker → `customer` null and `problems` has `"Broker on the document: Acme Logistics, MC 998877. Not found in customers"`.
  - unmatched place → `place` null, `address_query` `"100 Main St, Dallas, TX 75201"`.
  - output not an object or `stops` not an array → empty draft, `problems` `["The document could not be read"]`.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads/rate-con-draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** — reuse `TEXT_LIMITS`, the state list and ZIP rule of places, `MAX_CHARGE_CENTS`; weight 1–200,000 lb; customer name match ignores case and punctuation and a trailing "inc", "llc"; an MC match wins over a name match.
- [ ] **Step 4: Run** the same. Expected: PASS.

### Task 7: Reading through the model

**Files:**
- Modify: `package.json` (`@anthropic-ai/sdk`, latest), `next.config.ts` (`experimental.serverActions.bodySizeLimit: "4mb"` — check the key in `node_modules/next/dist/docs/` first)
- Create: `src/lib/documents/rate-con.ts`, `src/lib/documents/rate-con.test.ts`, `src/lib/actions/rate-con.ts`, `src/lib/actions/rate-con.test.ts`

**Interfaces:**
- Produces:
  ```ts
  const RATE_CON_MODEL = "claude-haiku-5-5"; const RATE_CON_DAILY_LIMIT = 100; const RATE_CON_MAX_BYTES = 4 * 1024 * 1024; const RATE_CON_TIMEOUT_MS = 30_000;
  type ModelCall = (key: string, file: { bytes: Uint8Array; type: "pdf" | "jpeg" | "png" }) => Promise<{ outcome: "ok"; output: unknown; inputTokens: number; outputTokens: number } | { outcome: "refused" | "failed"; inputTokens: number; outputTokens: number }>;
  readRateCon(i: { organizationId: string; memberId: string | null; file: { bytes: Uint8Array; type: "pdf" | "jpeg" | "png" } }, deps?: { call?: ModelCall; now?: () => Date }): Promise<{ ok: true; output: unknown } | { ok: false; code: "rate_con_no_key" | "rate_con_limit" | "rate_con_refused" | "rate_con_failed" }>
  // action
  type RateConState = FormState & { draft?: LoadDraft };
  readRateConfirmation(form: FormData): Promise<RateConState>
  ```
  `anthropicCall: ModelCall` builds `new Anthropic({ apiKey, timeout: RATE_CON_TIMEOUT_MS, maxRetries: 0 })`, one `messages.create` with a `document` block (PDF) or `image` block (JPEG, PNG) plus the instruction, `max_tokens: 4096`, `output_config: { format: { type: "json_schema", schema: RATE_CON_SCHEMA } }`; `stop_reason === "refusal"` → refused; any SDK error or unparsable text → failed (logged by class name, never the key or the document).
  `readRateCon` counts today's (UTC) rows of `rate_con_reads` for the room; at 100 → logs `limit`, returns `rate_con_limit` without a call; every call logs its row (admin client).
  The action: `assertModule("loads", "edit")` first, `roomChanged`, file from `file` field, `checkFile` on the head (PDF, JPEG, PNG only, ≤ 4 MB → `file_too_large`, else `file_type_not_allowed`), `readRateCon`, then `rateConDraft` with the room's live customers and places (paged reads, ordered, room-filtered).

- [ ] **Step 1: Tests** with a fake `call` and a fake admin client: no key → `rate_con_no_key`, no call; 100 rows today → `rate_con_limit`, a `limit` row written, no call; refused → `rate_con_refused` and a row with tokens; ok → output returned and an `ok` row; the action without loads edit throws before reading the form; a 5 MB file → `fieldErrors.file = "file_too_large"`; a `.docx` → `file_type_not_allowed`. Error messages: `rate_con_no_key` "Reading rate confirmations is not set up", `rate_con_limit` "Today's limit of 100 rate confirmations is reached", `rate_con_refused` "The document could not be read", `rate_con_failed` "The document could not be read. Try again or fill the form by hand".
- [ ] **Step 2: Run** `npx vitest run src/lib/documents/rate-con.test.ts src/lib/actions/rate-con.test.ts`. Expected: FAIL.
- [ ] **Step 3: `npm install @anthropic-ai/sdk`**; read its `messages` types for `output_config` and the error classes before writing `anthropicCall`; implement.
- [ ] **Step 4: Run** the same plus `npm run typecheck && npm run lint`. Expected: PASS.

### Task 8: Rate confirmation in the form and attaching the file

**Files:**
- Create: `src/components/loads/rate-con-button.tsx`
- Modify: `src/components/loads/load-form.tsx` (button for a new load when the key is set; applying a draft remounts the form fields from it; the file kept in a hidden `rate_con_file` input through `DataTransfer`), `src/components/loads/load-form-dialog.tsx` (`rateCon={await anthropicKeyConfigured()}`), `src/components/loads/stops-editor.tsx` (pre-typed place search from `address_query`), `src/lib/documents/storage.ts` (`storeOfficeDocument`), `src/lib/actions/loads.ts` (create path attaches), `src/lib/loads/urls.ts` (`notice=rate_con_not_attached`), `src/components/loads/load-card.tsx` (the notice)
- Test: `src/lib/actions/save-load.test.ts`, `src/components/loads/load-form.test.tsx`

**Interfaces:**
- Consumes: `readRateConfirmation`, `LoadDraft`, `draftLoadFormModel`.
- Produces: `storeOfficeDocument(organizationId: string, userId: string, loadId: string, kind: LoadDocumentKind, file: File): Promise<{ id: string } | { error: string }>` — `checkFile`, upload to `documentPath(...)` with the admin client, `fileDocument`, removes the object on a failed insert.

- [ ] **Step 1: Tests**: `saveLoad` create with a valid `rate_con_file` calls `storeOfficeDocument` with kind `rate_confirmation` after `save_load` and audits the document; when it fails the redirect carries `notice=rate_con_not_attached` and the load stays saved; on an edit the field is ignored. Form: after a draft is applied the note "Filled from rc-1234.pdf. Check every field before saving" and each problem line show; the customer field holds the matched customer.
- [ ] **Step 2: Run** `npx vitest run src/lib/actions/save-load.test.ts src/components/loads/load-form.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The button is hidden without the key or on an edit; while reading it shows "Reading…" and disables itself; an error shows on the form and keeps what was typed.
- [ ] **Step 4: Run** `npx vitest run src/lib/actions src/components/loads`. Expected: PASS.

### Task 9: Trip logic (pure)

**Files:** Create `src/lib/trips/plan.ts`, `src/lib/trips/plan.test.ts`, `src/lib/trips/types.ts`

**Interfaces:**
- Produces:
  ```ts
  interface TripStop { stop_id: string; load_id: string; sequence: number; stop_type: StopType; appointment_start: string; departed: boolean; lat: number | null; lng: number | null; name: string }
  interface TripLoad { id: string; load_number: string; frozen: boolean; loaded_mi: number | null; empty_mi: number | null; total_cents: number; linehaul_cents: number; fuel_surcharge_cents: number }
  type Miles = { loaded_mi: number | null; empty_mi: number | null };
  defaultOrder(stops: TripStop[]): string[]
  orderProblem(stops: TripStop[], order: string[]): null | "trip_order_invalid"
  moveInOrder(stops: TripStop[], order: string[], stopId: string, delta: -1 | 1): string[] | null // null when the move breaks a rule
  withNewStops(order: string[], stops: TripStop[]): string[] // a stop not in the order goes after its load's previous stop, or before its next one when first; departed prefix kept
  legShares(ordered: TripStop[], legMiles: { miles: number; empty: boolean }[] | null): Map<string, Miles> // legMiles from routeFor over the chain (sequence = position); null → every load null
  withFrozen(shares: Map<string, Miles>, loads: TripLoad[]): Map<string, Miles> // frozen keep stored; the trip total minus frozen goes to the others in their shares' proportion
  splitTotal(total: number, weights: Map<string, number>): Map<string, number> // 0.1 units, largest remainder, equal when every weight is 0
  tripTotals(loads: TripLoad[], miles: Map<string, Miles>): { grossCents: number; loadedMi: number | null; emptyMi: number | null; rpmLoadedCents: number | null; rpmAllCents: number | null }
  ```
  Leg rule: a leg between positions k and k+1 is loaded by every load whose first pickup position ≤ k and last delivery position ≥ k+1, split equally; with none on board it is empty and goes to `empty_mi` of the load of stop k+1; the leg from the last drop goes to `empty_mi` of the first stop's load. RPM basis as the load card's today (`src/lib/loads/card-miles.ts`).

- [ ] **Step 1: Tests**:
  - `split sums exactly`: `splitTotal(100, {a:1,b:1,c:1})` → 33.4, 33.3, 33.3 (sum 100.0).
  - `legShares` for A-pickup, B-pickup, A-delivery, B-delivery with legs 10 (empty), 50, 100, 40: A loaded 50+50=100, empty 10; B loaded 50+40=90; sum 190 + 10 empty.
  - a gap leg (A delivered, then B picked up) of 30 → B's `empty_mi` 30.
  - `frozen load keeps miles`: A frozen at 120 loaded, trip loaded 190 → B gets 70.
  - `orderProblem`: a delivery before its own pickup → invalid; a departed stop moved after a not-departed one → invalid; a missing stop → invalid.
  - `withNewStops`: B's new delivery inserted right after B's previous stop.
  - `tripTotals` RPM = linehaul basis cents / miles, rounded to the cent.
- [ ] **Step 2: Run** `npx vitest run src/lib/trips`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.

### Task 10: Trip actions and hooks into the load actions

**Files:**
- Create: `src/lib/trips/queries.ts` (`getTrip(organizationId, tripId): Promise<TripDetail | null>`: the trip, its loads as `TripLoad`, its stops as `TripStop`, the order), `src/lib/trips/recalc.ts`, `src/lib/actions/trips.ts`, `src/lib/actions/trips.test.ts`
- Modify: `src/lib/actions/loads.ts` (`saveLoad`, `assignLoad`, `cancelLoad`), `src/lib/loads/warnings.ts` and `src/lib/loads/pickers.ts` (same-trip loads not busy), `src/lib/loads/queries.ts` (`LoadDetail.trip`: `{ id, trip_number, load_ids, stopIndex: Record<stop_id, number>, stopCount }`)

**Interfaces:**
- Produces:
  - `recalcTrip(supabase, organizationId, tripId, opts?: { order?: string[]; typed?: { loaded_mi?: number; empty_mi?: number } }): Promise<{ updatedAt: string } | { error: string }>` — reads `getTrip`, orders (`opts.order` or stored + `withNewStops`), `trip_last_drop`, `routeFor` over the chain, `legShares` → `withFrozen` (or `splitTotal` of a typed total), calls `save_trip_plan`.
  - Actions (each `assertModule("loads", "edit")` first, `FormState` results, audit per row):
    - `combineLoadsInTrip(_prev, form)` (field `ids` repeated) → `create_trip`, `recalcTrip`, audit `trip/create` with `{load_ids}` and `load/assign` for each `assigned` id; redirects to `/loads?trip=<id>`.
    - `moveTripStop(_prev, form)` (`trip_id`, `updated_at`, `stop_id`, `delta`) → `moveInOrder` then `recalcTrip({order})`; audit `trip/reorder`.
    - `addLoadToTrip`, `removeLoadFromTrip` → `add_to_trip` / `leave_trip`; a load that leaves gets its standalone miles back unless frozen (the same computation as `saveLoad`'s, extracted as `standaloneMiles(supabase, organizationId, loadId)`); audit `trip/add_load`, `trip/remove_load`, `trip/end` when it ended.
    - `setTripMiles(_prev, form)` (`loaded_mi`, `empty_mi`) → refused `trip_miles_frozen` when a load is frozen; audit `trip/miles`.
    - `setTripActualMiles(_prev, form)` → splits by planned shares and writes each load's actual columns with `actual_mi_manual = true`; audit `trip/actual_miles`.
  - `saveLoad` on a trip load: posted miles ignored (the stored ones kept), after `save_load` → `recalcTrip`; a crew change → `assign_trip_crew` and an audit `load/assign` for each returned id. `assignLoad` on a trip load → `assign_trip_crew`. `cancelLoad` on a trip load → `leave_trip` + `recalcTrip` of the rest.
  - Messages: `trip_size` "A trip has 2 to 5 loads", `trip_load_closed` "Delivered or cancelled loads cannot join a trip", `trip_load_taken` "A load is already in another trip", `trip_crew_mismatch` "The loads have different drivers or trucks", `trip_order_invalid` "That order breaks a load's own stop order", `trip_miles_frozen` "A load of this trip is delivered or billed. Its miles stay as they are".

- [ ] **Step 1: Tests** (fake supabase as in `save-load.test.ts`): `combine refuses mixed crews` (rpc error `trip_crew_mismatch` → form error, no audit); combine ok → audit `trip/create` and one `load/assign` per assigned id; `save_trip_plan stale` → `stale_record`; `remove frozen load` keeps its miles (no miles update for it) and recalculates the rest; `saveLoad` of a trip load posts the stored miles, not the posted ones, and calls `save_trip_plan` after `save_load`; the guard throws before any read for a loads-view user; `loadWarnings` with a same-trip busy load shows no busy warning.
- [ ] **Step 2: Run** `npx vitest run src/lib/actions/trips.test.ts src/lib/actions/save-load.test.ts src/lib/loads/warnings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/lib && npm run typecheck`. Expected: PASS.

### Task 11: Trip screens

**Files:**
- Create: `src/components/trips/trip-panel.tsx`, `src/components/trips/combine-button.tsx`, `src/components/trips/trip-panel.test.tsx`
- Modify: `src/app/(app)/loads/page.tsx` (selection bar gets "Combine in trip"; `?trip=<id>` opens the panel, page guard stays loads view), `src/lib/loads/urls.ts` (`trip` param), `src/components/loads/load-card.tsx` ("Trip T-…" link and trip RPM next to the load's), `src/components/loads/miles-fields.tsx` (read-only with "From trip <trip number>"), `src/components/loads/load-stops.tsx` ("Trip stop 2 of 5"), `src/components/loads/load-columns.tsx` (optional "Trip" column, hidden by default), `src/components/loads/route-map.tsx` (accept the chain's stops)

- [ ] **Step 1: Tests**: the panel lists stops in the shared order with "Move up" / "Move down" disabled where `moveInOrder` returns null; totals row shows trip gross, loaded and all-mile RPM; edit controls hidden without loads edit; the card of a trip load shows "Trip T-2612-00004" linking to `/loads?trip=<id>`; miles fields read-only with "From trip T-2612-00004".
- [ ] **Step 2: Run** `npx vitest run src/components/trips src/components/loads`. Expected: FAIL.
- [ ] **Step 3: Implement.** Panel sections: stops (order, load number, place, window via `formatStopWindow`), loads (number, customer, gross, loaded and empty share, RPM; "Remove from trip"), "Add load" (a load number picker of the room's open loads with the same crew or none), "Trip miles" (typed totals, hidden when a load is frozen), "Actual miles", the route map of the chain.
- [ ] **Step 4: Run** the same plus `npm run typecheck && npm run lint`. Expected: PASS.

### Task 12: Actual miles of a trip from the odometer

**Files:** Modify `src/lib/telematics/actual-after-delivery.ts`; Test `src/lib/telematics/actual-after-delivery.test.ts` (create if absent)

- [ ] **Step 1: Tests**: a trip load delivered while another trip load is open → no odometer read; the last delivery of the trip → one read over the chain (first pickup's departure, or the empty leg's start, to the last delivery's arrival) split by `splitTotal` in the planned shares' proportion; a load with `actual_mi_manual` keeps its value and its share is left out of the split.
- [ ] **Step 2: Run** `npx vitest run src/lib/telematics`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.

### Task 13: Seed, e2e, documents

**Files:** Modify `scripts/seed.ts` (one FCFS stop; one trip of two loads with computed miles), `e2e/loads.spec.ts`; Create `e2e/trips.spec.ts`, `e2e/platform-settings.spec.ts`; Modify `docs/requests/2026-11-30-colleague-13-points.md` (points 3 and 5 status), `docs/releases/` note for dispatchers

- [ ] **Step 1: e2e** (owner's machine): duplicate a load and see the stops copied without dates; a FCFS stop shows "FCFS" on the card; combine two loads, see the trip panel, and the two loads' loaded miles sum to the trip's; the platform settings page saves and removes a key (`ANTHROPIC_FAKE=1` env makes `anthropicCall` return a recorded fixture — test-only seam, refused in production by `NODE_ENV`).
- [ ] **Step 2: Run** `npm run lint && npm run typecheck && npm run test`. Expected: PASS. Then the owner runs `npm run qa`.
