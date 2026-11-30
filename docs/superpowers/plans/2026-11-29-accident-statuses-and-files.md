# Accident statuses and room files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Accident cases get the statuses of owner decision 118 with "days open" and "days in status", and trucks, trailers, accidents and the company get files (upload, open, remove).

**Architecture:** Part A widens `accidents.status`, adds `status_changed_at` (set by a trigger) in migration 0034, and threads it through the safety model, actions, list, card, export, seed and audit feed. Part B adds one table `room_files` and one private bucket `room-files` in migration 0035, written only through definer functions; per-owner server actions mirror the load-document upload (sign → browser PUT → confirm with the stored bytes checked), and one Files section serves four cards.

**Tech Stack:** Next.js 16 App Router (server components, server actions), Supabase Postgres (RLS, `security definer` functions), Supabase Storage (private bucket, signed URLs), Vitest, `scripts/qa-rls.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-29-accident-statuses-and-files-design.md` (approved, decision 149; decisions 118, 145, 146).

## Global Constraints

- AGENTS.md in full. **No git commits or pushes** (this overrides the commit steps of the plan template): each task ends with a report of changed paths.
- Work only in `/Users/ruslan/Projects/TMS/.superpowers/fb1`. Never edit `supabase/migrations/*0032*` or `*0033*` (applied).
- Migrations: `supabase/migrations/20261129120000_0034_accident_statuses.sql`, `supabase/migrations/20261129130000_0035_room_files.sql`. Dry run only: `node /tmp/claude-501/pgtool/dry.mjs <file>` (runs the body in BEGIN … ROLLBACK). Never apply, never `db:reset`, `e2e`, `qa` or `qa:rls`: the coordinator applies after the owner's approval and runs qa:rls.
- `audit_required_rights` is rewritten whole: 0034 copies the body of 0032 and adds `('accident', 'status', 'safety', 'edit')`; 0035 copies 0034's body and adds the file rows of Task B1. `src/lib/audit/mapping.test.ts` (it parses the last migration that defines the function) guards the whole list against the code; each migration's self-test checks its new pairs and three old pairs of different modules (`load_document`/`create`, `fleet_option`/`create`, `invoice`/`create`) still answer as before.
- Guard first line of every action (`assertModule(module, "edit")`), room check second (`roomChanged`), `ActionError` only, `recordAuditEvent` with **literal** entity type and action at each call site (src/lib/audit/mapping.test.ts resolves only literals, constants and same-file wrappers).
- Every read filtered by the session room's `organization_id`; growing lists read in pages with an explicit order (`readAll` + `.order(...)`).
- UI text English, sentence case, no exclamation marks; colours only through tokens (`text-warn`, `text-muted`, `text-text2`, StatusDot tones `ok | warn | bad | blue | teal | idle`); `num` class for digits.
- Files: PDF, JPEG, PNG, HEIC, TIFF, 1 byte … 25 MB (26214400); reuse `src/lib/documents/file-check.ts` and `judgeStoredObject`.
- Tests: `npx vitest run --maxWorkers=2 <paths>`; `npx tsc --noEmit`; `npx eslint <changed files>`.
- Two helpers never edit the same file at once; the coordinator assigns files per task as listed.

## Review Focus

1. Two people change one accident's status at once → the second gets `stale_record` (the form keeps its values), never a silent overwrite. Pinned in Task A3.
2. A file whose name says one type and whose bytes are another (an iPhone HEIC named `.jpg`) → refused as `file_type_mismatch`, the object removed, no row. Pinned in Task B3.
3. An upload to an archived truck, trailer or accident → `not_found`; a **closed** accident still accepts files. Pinned in Tasks B1 (SQL self-test) and B3.
4. A `/files/<id>` link opened by someone who cannot see its owner (no trucks view, or another room) → plain 404, no signed URL. Pinned in Task B3 (route test) and B1 (qa-rls).
5. Days counted near midnight and across the DST change in the room's zone (an accident at 23:30 CT on Oct 31, viewed on Nov 2) → calendar days in the room's zone (2), not 24-hour periods. Pinned in Task A2.

---

## Part A — accident statuses and days

### Task A1: Migration 0034, types, qa-rls case

**Files:**
- Create: `supabase/migrations/20261129120000_0034_accident_statuses.sql`
- Modify: `src/types/database.ts` (AccidentStatus at L978, Accident at L980-1006)
- Modify: `scripts/qa-rls.cases.mjs` (new case + CASES entry next to the safety cases)

**Interfaces:**
- Produces: `AccidentStatus = "open" | "waiting_police_report" | "waiting_insurance" | "in_repair" | "closed"`; `Accident.status_changed_at: string`; view `accident_list` gains `status_changed_at` as its LAST column.

- [ ] **Step 1: Write the migration.** Header comment in the style of 0012/0025. Contents: drop and re-add `accidents_status_check` with the five values; `add column status_changed_at timestamptz`; `update public.accidents set status_changed_at = coalesce(closed_at, created_at)`; then `set not null`, `set default now()`; trigger function `accidents_status_changed_at()` (`before update of status`, `when (old.status is distinct from new.status)`, sets `new.status_changed_at := now()`), revoked from public/anon/authenticated; no client grant on `status_changed_at` (insert or update); `create or replace view public.accident_list` with the 0012 body unchanged and `a.status_changed_at` appended last; `audit_required_rights` = 0032's body + `('accident', 'status', 'safety', 'edit')`.
- [ ] **Step 2: Self-tests in the migration** (a DO block, rows removed at the end; comparisons with `IS DISTINCT FROM`): all five statuses accepted; `'pending'` refused (23514); a status change moves `status_changed_at` to now(); an edit of `notes` alone does not move it; closing without a note is still refused (`closing_note_required`); authenticated has no insert/update privilege on `status_changed_at`; `audit_required_rights('accident','status')` returns exactly `(safety, edit)`, and the three old pairs of Global Constraints answer as in 0032.
- [ ] **Step 3: Dry run.** `node /tmp/claude-501/pgtool/dry.mjs supabase/migrations/20261129120000_0034_accident_statuses.sql` → `dry run OK`.
- [ ] **Step 4: Types.** Update `AccidentStatus` and add `status_changed_at: string` to `Accident` (doc comment: set by the trigger when the status changes; existing rows got `closed_at` or `created_at`).
- [ ] **Step 5: qa-rls case `accidentStatusCase`.** Checks: safety:edit member of A moves an accident through all four open statuses (each update 1 row) and `status_changed_at` changes each time; editing `notes` keeps it; writing `status_changed_at` directly → 42501 (insert and update); `status: "pending"` → 23514; a viewer (safety:view) cannot update (0 rows or 42501, as the existing accidents case expects); room B's owner reads 0 of A's accidents with or without the room filter.
- [ ] **Step 6: Checks.** `npx tsc --noEmit` (expect errors only where `AccidentStatus` is matched exhaustively — list them for Task A2), `node --check scripts/qa-rls.cases.mjs`, `npx vitest run --maxWorkers=2 src/lib/qa/migrations.test.ts src/lib/qa/room-scope.test.ts`. Note: `src/lib/audit/mapping.test.ts` fails until Task A3 records `('accident','status')` — expected.

### Task A2: Pure logic — statuses, days, list spec, filters, feed line

**Files:**
- Modify: `src/lib/safety/model.ts` (ACCIDENT_STATUSES L116-119, ACCIDENT_FIELDS L150-172)
- Create: `src/lib/safety/days.ts`, `src/lib/safety/days.test.ts`
- Modify: `src/lib/safety/list.ts`, `src/lib/safety/model.test.ts`
- Modify: `src/lib/safety/queries.ts` (`accidentFilters` L179-190)
- Modify: `src/lib/audit/feed.ts` (next to the accident close/reopen lines L376-380), `src/lib/audit/feed.test.ts`

**Interfaces:**
- Consumes: Task A1 types.
- Produces:
  - `ACCIDENT_STATUSES` (5 entries, in flow order): open "Open" warn; waiting_police_report "Waiting on police report" blue; waiting_insurance "Waiting on insurance" teal; in_repair "In repair" ok; closed "Closed" idle.
  - `OPEN_ACCIDENT_STATUSES = ["open", "waiting_police_report", "waiting_insurance", "in_repair"] as const`, `type OpenAccidentStatus`, `isOpenAccidentStatus(v: unknown): v is OpenAccidentStatus`.
  - `accidentDays(a: Pick<Accident, "occurred_at" | "status" | "closed_at" | "status_changed_at">, today: string, tz: string): { open: number; inStatus: number | null }` — calendar days in `tz` from the accident's local date to `today` (closed: to the closing local date); `inStatus` from the local date of `status_changed_at`, null when closed; never negative.
  - `caseLine(a, today, tz): string` — exact copy: closed → `Closed after N days` (`Closed the same day` for 0, `Closed after 1 day`); open → `Opened today` / `Open 1 day` / `Open N days`, then for any status other than `open`, or for `open` when inStatus ≠ open days: ` · <label> since today` / ` · <label> for 1 day` / ` · <label> for N days`.
  - `ACCIDENT_LIST`: tabs `open` `{ label: "Open", archived: false, in: { status: OPEN_ACCIDENT_STATUSES } }`, `closed` (eq closed), `all`, `archived`; `defaultTab: "open"`; `filters` adds `status: { column: "status" }`; `sort` adds `days_open: "occurred_at"` (more days = earlier date: the grid's "desc" for days must order by `occurred_at` asc — implement through the sort map's direction handling or a dedicated key, and test it) and `in_status: "status_changed_at"` (same inversion); `ACCIDENT_LIST_COLUMNS` gains `status_changed_at`.
  - `accidentFilters` adds `{ key: "status", label: "Status", type: "enum", options: <the four open statuses as { value, label }> }`.
  - Feed: action `status` on entity `accident` → `Changed status from <label> to <label>`; only labels of ACCIDENT_STATUSES are named (`unknown` otherwise, as `statusName` does for loads); `close` keeps "Closed" and its note line.
  - `ACCIDENT_FIELDS.status_changed_at = { label: "Status changed", hidden: true }`.

- [ ] **Step 1: Failing tests** in `days.test.ts`:
```ts
it("counts calendar days in the room's zone across the DST change", () => {
  expect(accidentDays({ occurred_at: "2026-11-01T04:30:00Z" /* Oct 31 23:30 CDT */, status: "open", closed_at: null, status_changed_at: "2026-11-01T04:30:00Z" }, "2026-11-02", "America/Chicago")).toEqual({ open: 2, inStatus: 2 });
});
it("freezes days open at the closing day and has no days in status when closed", () => { /* closed 3 local days after → { open: 3, inStatus: null } */ });
it("never goes negative for a future-dated accident", () => { /* occurred tomorrow → open 0 */ });
it("writes the case line", () => {
  expect(caseLine(openAt(0, "open", 0), today, tz)).toBe("Opened today");
  expect(caseLine(openAt(12, "waiting_insurance", 3), today, tz)).toBe("Open 12 days · Waiting on insurance for 3 days");
  expect(caseLine(openAt(1, "in_repair", 0), today, tz)).toBe("Open 1 day · In repair since today");
  expect(caseLine(closedAfter(15), today, tz)).toBe("Closed after 15 days");
  expect(caseLine(closedAfter(0), today, tz)).toBe("Closed the same day");
});
```
  plus model tests (`isOpenAccidentStatus` true for the four, false for `closed`, `"constructor"`, `null`), list tests (tab `open` covers the four; `status` filter column; the days sorts order oldest first for "desc"), and a feed test (`Changed status from Open to Waiting on insurance`; a stored `"weird"` reads `unknown`).
- [ ] **Step 2: Run them, see them fail.** `npx vitest run --maxWorkers=2 src/lib/safety src/lib/audit/feed.test.ts`.
- [ ] **Step 3: Implement** with the project's existing zone-date helper (the one behind `todayIn`); no new date library.
- [ ] **Step 4: Run, pass; `npx tsc --noEmit`; eslint on the changed files.**

### Task A3: Server actions

**Files:**
- Modify: `src/lib/actions/safety.ts` (closeAccident L242-277, reopenAccident L279-300; new `setAccidentStatus`)
- Modify: `src/lib/safety/form.ts` only if a status parser belongs there
- Create: `src/lib/actions/safety-status.test.ts` (pattern: `safety-close.test.ts`); modify `safety-close.test.ts`

**Interfaces:**
- Consumes: Task A2 (`isOpenAccidentStatus`, `ACCIDENT_STATUSES`).
- Produces: `setAccidentStatus(_prev: FormState, form: FormData): Promise<FormState>`. Fields: `id`, `updated_at` (raw), `status`, `returnTo`, the room field. Order: `assertModule("safety", "edit")`, `roomChanged`, parse (`invalid_input`; `fieldErrors.status = "invalid_choice"` for anything but the four open statuses, `closed` included: closing goes through Close), read the live row in the room (`status`, `updated_at`; missing, archived or closed → `not_found`), same status → `{}` without writing, update `.eq("organization_id").eq("id").neq("status", "closed").is("archived_at", null).eq("updated_at", updatedAt).select("id")` and require exactly 1 row (else `stale_record`), audit `status` with `{ from, to }` (literal entity "accident"), revalidate, redirect to `safeNextPath(returnTo, …)` as closeAccident does.
- `closeAccident` closes from any open status (`.neq("status", "closed")` instead of `.eq("status", "open")`) and adds `from` to its audit payload (read the row first, as above).
- `renderAccidentForm` rule (Task A4) and `saveAccident` must accept edits in any open status: check `saveAccident`'s own status condition and widen it the same way.

- [ ] **Step 1: Failing tests**: guard refusal → throws before reading the form; room changed → `room_changed`; `status=closed` → `fieldErrors.status = "invalid_choice"`; stale `updated_at` (update returns 0 rows) → `stale_record` with the values kept; an archived or closed accident → `not_found`; success writes once and audits `{ entityType: "accident", action: "status", payload: { from: "open", to: "waiting_insurance" } }`; the same status writes nothing and audits nothing; close from `in_repair` succeeds and audits `from: "in_repair"`.
- [ ] **Step 2: Fail, implement, pass.** Then `npx vitest run --maxWorkers=2 src/lib/actions/safety src/lib/audit/mapping.test.ts src/lib/qa/action-guards.test.ts` — mapping now passes for `('accident','status')`.

### Task A4: Screens, export, seed

**Files:**
- Modify: `src/components/safety/accident-columns.tsx` (new columns after `status`: `days_open` "Days open", `in_status` "In status"; numeric cells, `—` for a closed case's In status; csv functions)
- Modify: `src/components/safety/accident-detail.tsx` (case line under the status line; Edit and Close for any open status; the status form)
- Create: `src/components/safety/accident-status-form.tsx` + `.test.tsx`
- Modify: `src/app/(app)/safety/accidents/page.tsx` only if the columns need `today`
- Modify: `scripts/seed-data/safety.ts`, `scripts/seed-steps/safety.ts`, `src/lib/qa/seed-safety.test.ts`

**Interfaces:**
- Consumes: Tasks A2 (`caseLine`, `accidentDays`, `OPEN_ACCIDENT_STATUSES`), A3 (`setAccidentStatus`).
- Produces: `AccidentStatusForm({ id, updatedAt, status, returnTo }: { id: string; updatedAt: string; status: OpenAccidentStatus; returnTo: string })` — client component on `useFormAction(setAccidentStatus)`: a Select of the four open statuses (current one selected), SubmitButton "Change status" (pending "Changing"), the room field, errors through FormAlert/field errors.

- [ ] **Step 1: Failing tests**: the form posts `status` and keeps the chosen value after `stale_record`; the card shows `Open 12 days · Waiting on insurance for 3 days` for such a row and `Closed after 15 days` for a closed one; Edit and Change status are absent without safety edit; the list has the Days open and In status columns (CSV headers "Days open", "In status").
- [ ] **Step 2: Fail, implement, pass.** The columns' `today` comes from the list context's room calendar (`ListContext` has the room's today and zone: `src/lib/masterdata/list.ts` "What cells that depend on the room's calendar need").
- [ ] **Step 3: Seed.** `SAFETY_ACCIDENTS` covers every status at least once (fictional), each with `statusDaysAgo`; the seed step inserts `status` and `status_changed_at` (service key may write it); closed ones keep `closed_at` and `closing_note`. Update `seed-safety.test.ts` to assert every status appears.
- [ ] **Step 4: Checks** for the touched paths, `npx tsc --noEmit`, eslint.

---

## Part B — room files

### Task B1: Migration 0035, types, qa-rls cases, registries

**Files:**
- Create: `supabase/migrations/20261129130000_0035_room_files.sql`
- Modify: `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `src/lib/qa/room-scope.test.ts` (ROOM_TABLES + ROOM_FUNCTIONS)

**Interfaces:**
- Produces (types):
```ts
export type RoomFileOwnerType = "truck" | "trailer" | "accident" | "company";
export type RoomFileKind =
  | "registration" | "insurance" | "inspection" | "title" | "lease" | "photo" | "other"
  | "police_report" | "insurance_claim" | "repair_estimate" | "driver_statement" | "citation"
  | "insurance_certificate" | "operating_authority" | "w9" | "ifta_license";
export type RoomFile = { id: string; organization_id: string; owner_type: RoomFileOwnerType; truck_id: string | null; trailer_id: string | null; accident_id: string | null; kind: RoomFileKind; file_path: string; original_name: string; size_bytes: number; mime: LoadDocumentMime; uploaded_by: string | null; archived_at: string | null; created_at: string; updated_at: string };
export type RoomFileListRow = RoomFile & { uploaded_by_name: string | null };
```
- Produces (SQL, all `security definer`, `set search_path = ''`, raising the stable codes `not_found`, `forbidden` (42501), `invalid_choice`, `invalid_input`, `file_too_large`, `document_file_missing`, `conflict`, `stale_record` as `document_add`/`document_archive` do):
  - table `room_files` per the spec (owner check: exactly the owner column of `owner_type`, all null for company; kind check per owner type with the lists of the spec; `file_path` unique and matching `^<org>/<owner_type>/<owner id>/<uuid>\.(pdf|jpg|png|heic|tif)$` with the company's owner id = the room id; mime ↔ extension check as `load_documents`; sizes 1..26214400; composite FKs `(organization_id, truck_id|trailer_id|accident_id)`), indexes for the per-owner live list `(organization_id, owner_type, coalesce(truck_id, trailer_id, accident_id), created_at desc) where archived_at is null`, triggers `set_updated_at`, `prevent_org_change`, RLS on.
  - select policy: truck `module_org_ids('trucks')`, trailer `module_org_ids('trailers')`, accident `module_org_ids('safety')`, company `member_org_ids()`; no insert/update/delete policy or grant for clients (`grant select` only).
  - view `room_file_list` (`security_invoker = true`, so the table's RLS decides) = all columns + `public.room_actor_name(organization_id, uploaded_by) as uploaded_by_name`; check `room_actor_name` is executable by `authenticated`, else make the view owner-rights with the same per-owner gate and add it to `OWNER_RIGHTS_VIEWS` in `scripts/qa-rls.cases.mjs`.
  - `room_file_object_problem(p_org uuid, p_owner_type text, p_owner_id uuid, p_path text, p_size bigint, p_mime text) returns text` — `document_object_problem` for bucket `room-files` and this path form.
  - `room_file_add(p_org uuid, p_actor uuid, p_owner_type text, p_owner_id uuid, p_kind text, p_file_path text, p_original_name text, p_size_bytes bigint, p_mime text) returns uuid` — service role only; the actor's edit right on the owner's module (`trucks`, `trailers`, `safety`; company: `admin`) decided as `document_add` decides loads edit; the owner must exist in the room and not be archived (closed accidents allowed; company: the room not archived).
  - `room_file_archive(p_org uuid, p_file_id uuid, p_expected_updated_at timestamptz) returns void` — authenticated; view right on the owner's module (else `not_found`), edit right (else `forbidden`), owner not archived (`not_found`), `stale_record`; sets `archived_at`.
  - `room_file_object_release(p_org uuid, p_owner_type text, p_owner_id uuid, p_path text) returns boolean` and `room_file_objects_sweep(p_org uuid, p_owner_type text, p_owner_id uuid, p_limit int) returns setof text` — service role only, as their load versions (L3449, L3483 of 0008).
  - bucket `room-files`: private, `file_size_limit` 26214400, the five mime types; one select policy for `authenticated`: `bucket_id = 'room-files'` and `(storage.foldername(name))[1]` in the rooms where the caller may view folder `[2]`'s owner type (the same four rules, compared as text).
  - `audit_required_rights` = 0034's body + `('truck','file_added','trucks','edit')`, `('truck','file_removed','trucks','edit')`, the same for `trailer`/`trailers` and `accident`/`safety`, and `('organization','file_added','admin','edit')`, `('organization','file_removed','admin','edit')`.
- [ ] **Step 1: Write the migration** with a self-test DO block: privileges (no client write on the table, view or bucket; execute grants exactly as above); the owner and kind checks (a `police_report` on a truck refused, a truck file with an accident id refused); `room_file_add` for each owner type with a fake stored object in `storage.objects` (as 0008's self-tests do), refused for an archived truck (`not_found`), accepted for a closed accident, refused for an actor without the module's edit right (`forbidden`); `room_file_archive` stale → `stale_record`; each of the 8 new `audit_required_rights` pairs answers its module and `edit`, and the three old pairs of Global Constraints plus `('accident','status')` answer as in 0034.
- [ ] **Step 2: Dry run** → `dry run OK`.
- [ ] **Step 3: Types; registries** (`room_files` in ROOM_TABLES; `room_file_add`, `room_file_archive`, `room_file_object_problem`, `room_file_object_release`, `room_file_objects_sweep` in ROOM_FUNCTIONS).
- [ ] **Step 4: qa-rls cases**: a trucks viewer reads truck files of A but not accident files; a safety viewer the reverse; a plain member (no modules) reads company files only; owner B reads none of A's; no client insert/update/delete (42501) on `room_files`; clients cannot call `room_file_add`, release or sweep; `room_file_archive` by a trucks viewer → `forbidden`, by a trucks editor → done; storage: a trucks viewer can sign a URL for a truck file object and not for an accident file object; anon nothing. Cases needing direct database access (not the API) are marked like the existing Docker-only ones.
- [ ] **Step 5: Checks**: `npx tsc --noEmit`, `node --check scripts/qa-rls.cases.mjs`, `npx vitest run --maxWorkers=2 src/lib/qa/migrations.test.ts src/lib/qa/room-scope.test.ts`. `mapping.test.ts` fails until Task B3 — expected.

### Task B2: Pure logic — kinds, paths, the file plan

**Files:**
- Create: `src/lib/documents/room-file-kinds.ts` + test, `src/lib/documents/room-file-paths.ts` + test
- Modify: `src/lib/documents/upload-plan.ts` + `upload-plan.test.ts`

**Interfaces:**
- Consumes: Task B1 types (may start once the types exist).
- Produces:
  - `ROOM_FILE_KINDS: Record<RoomFileOwnerType, readonly RoomFileKind[]>` (the spec's lists, in that order), `ROOM_FILE_KIND_LABELS: Record<RoomFileKind, string>` — Registration, Insurance, Inspection, Title, Lease, Photo, Other, Police report, Insurance claim, Repair estimate, Driver statement, Citation, Insurance certificate, Operating authority, W-9, IFTA license; `isRoomFileKind(owner: RoomFileOwnerType, v: unknown): v is RoomFileKind` (own-property safe: `"constructor"` is false).
  - `ROOM_FILE_MODULE: Record<RoomFileOwnerType, ModuleKey> = { truck: "trucks", trailer: "trailers", accident: "safety", company: "admin" }`.
  - `roomFilePath(org: string, owner: RoomFileOwner, file: string, ext: StoredExtension): string` (throws on non-lowercase uuids or a foreign extension), `parseRoomFilePath(path: string): { org: string; owner: RoomFileOwner; file: string; ext: StoredExtension } | null`, `isRoomFilePathFor(path: string, org: string, owner: RoomFileOwner): boolean`, with `type RoomFileOwner = { type: RoomFileOwnerType; id: string }` exported from `room-file-paths.ts` (the company's id is the room id).
  - `planFile(input: { name: unknown; size: unknown }): FilePlan` with `FilePlan = { ok: true; name: string; size: number; ext: StoredExtension; mime: LoadDocumentMime } | { ok: false; field: "file"; code: string }`; `planUpload` keeps its behaviour and calls `planFile` after its kind check (its existing tests unchanged and passing).
- [ ] **Step 1: Failing tests**: kinds per owner exactly as listed; `isRoomFileKind("truck", "police_report") === false`; a path round-trips through `parseRoomFilePath`; `isRoomFilePathFor` is false for another room, another owner type, another owner id, an upper-case uuid, `../`, a `.exe`; `planFile` codes (`required`, `file_name_too_long`, `invalid_input`, `file_empty`, `file_too_large`, `file_type_not_allowed`).
- [ ] **Step 2: Fail, implement, pass, tsc, eslint.**

### Task B3: Storage, actions, view route

**Files:**
- Create: `src/lib/documents/room-files.ts` (service key; `import "server-only"`), `src/lib/documents/room-file-queries.ts` (`listRoomFiles`), `src/lib/actions/room-files.ts` (`"use server"`) + `src/lib/actions/room-files.test.ts`, `src/app/(app)/files/[id]/route.ts` + `route.test.ts`
- Modify: `src/lib/documents/db-errors.ts` (only if a new code is needed), `src/lib/errors/messages.ts` (only new codes)

**Interfaces:**
- Consumes: B1 (functions, bucket, types), B2 (kinds, paths, `planFile`), `judgeStoredObject`, `readHead`, `SNIFF_BYTES`, `UploadTicket`/`StartUploadState` types from `src/lib/actions/documents.ts`.
- Produces:
  - `room-files.ts`: `signRoomFileUpload(org, owner, path): Promise<{ signedUrl: string } | null>`, `readStoredRoomFile(org, owner, path): Promise<{ size: number; contentType: string | null; head: Uint8Array } | null>`, `removeUnfiledRoomFile(org, owner, path): Promise<boolean>`, `sweepUnfiledRoomFiles(org, owner): Promise<number>`, `fileRoomFile(org, actorId, doc: { owner: RoomFileOwner; kind: RoomFileKind; path: string; name: string; size: number; mime: LoadDocumentMime }): Promise<{ id: string } | { error: { code?: string; message: string } }>` — each refuses a path outside `isRoomFilePathFor`, as `storage.ts` does.
  - `room-file-queries.ts`: `listRoomFiles(organizationId: string, owner: RoomFileOwner): Promise<RoomFileListRow[]>` — `room_file_list`, room filter, owner filter, `archived_at is null`, ordered `created_at desc, id desc`, read in pages.
  - Twelve actions, each a thin export with its literal guard first and a literal audit entity, delegating to same-file helpers: `startTruckFileUpload(form)`, `confirmTruckFileUpload(form)`, `archiveTruckFile(_prev, form)`; the same for `Trailer` (`"trailers"`), `Accident` (`"safety"`), `Company` (`"admin"`; owner id = the session's room, no `owner_id` field). Start/confirm/archive return `StartUploadState` / `FormState` / `FormState` exactly as `startDocumentUpload` / `confirmDocumentUpload` / `archiveDocument` do. Audit: `file_added` with `{ file_id, kind }` after a confirm, `file_removed` with `{ file_id, kind }` after an archive; entity id = the owner's id (the room id for company). Revalidate the owner's page (`/trucks`, `/trailers`, `/safety/accidents`, `/settings/company`).
  - `GET /files/[id]`: `await requireSession()` first; no room → 404; read `room_file_list` by the session room and `id`, live only; sign with the user's client (`createSignedUrl(path, 60)`); 302 with `cache-control: no-store` and `referrer-policy: no-referrer`; anything else a plain 404 (as `src/app/(app)/loads/documents/[id]/file/route.ts`).
- [ ] **Step 1: Failing tests** (mock the Supabase clients as `src/lib/actions/documents*.test.ts` do): each guard runs before the form is read (12 actions); a kind of another owner → `fieldErrors.kind = "invalid_choice"`; a HEIC stored as `.jpg` → `fieldErrors.file = "file_type_mismatch"` and `removeUnfiledRoomFile` called; `room_file_add` answering `not_found` (archived owner) → `{ error: "not_found" }` and the object removed; success audits `{ entityType: "truck", action: "file_added", entityId: <truck id> }`; company actions use the room id and `"organization"`; archive stale → `stale_record`. Route: 404 for a malformed id, for a row the RLS read does not return, for an archived file; 302 to the signed URL otherwise.
- [ ] **Step 2: Fail, implement, pass**; then `npx vitest run --maxWorkers=2 src/lib/actions/room-files.test.ts "src/app/(app)/files" src/lib/audit/mapping.test.ts src/lib/qa/action-guards.test.ts src/lib/qa/admin-client-scope.test.ts src/lib/qa/page-guards.test.ts src/lib/qa/room-scope.test.ts`.

### Task B4: The Files section and its four places

**Files:**
- Create: `src/components/files/files-section.tsx` (server), `src/components/files/file-forms.tsx` (client) + tests
- Modify: `src/components/trucks/truck-detail.tsx` (after Compliance, L89), `src/components/trailers/trailer-detail.tsx` (after Compliance, L88), `src/components/safety/accident-detail.tsx` (after Outcome), `src/app/(app)/settings/company/page.tsx`, `src/app/(app)/settings/sections.ts`, `src/lib/audit/feed.ts` + test

**Interfaces:**
- Consumes: B2, B3.
- Produces: `FilesSection(p: { organizationId: string; owner: RoomFileOwner; canEdit: boolean; tz: string; returnTo: string }): Promise<ReactNode>` — a DetailSection "Files": rows `<b>{label}</b> · {original_name}`, a byline "uploaded by … · <day time>" and size (`formatFileSize`), "View" (`/files/<id>`, new tab), and with `canEdit` a "Remove" with a confirm step; "No files yet" when empty; with `canEdit` an upload form (kind Select of the owner's kinds, file input through `PhoneFilePicker`, progress, `putFile`), wired to the owner's three actions passed as props; all on `useFormAction`.
- Placement rules: truck and trailer cards: `canEdit = c.canEdit && !archived`; accident card: the same (a closed case still edits files; an archived one does not); Settings › Company: page guard becomes `await requireSession()` with a room check (no room → the profile page's behaviour), the company form `readOnly` without `admin: edit`, `FilesSection` with `owner = { type: "company", id: s.organization.id }` and `canEdit = hasModuleAccess(s, "admin", "edit")`; `SETTINGS_SECTIONS` company `admin: false`.
- Feed: `file_added` → `Added a file: <kind label>`, `file_removed` → `Removed a file: <kind label>` (only listed kinds named; `a file` otherwise), for entities truck, trailer, accident, organization.
- [ ] **Step 1: Failing tests**: the section lists rows newest first with View links to `/files/<id>`; no upload or Remove without edit; "No files yet"; the upload form offers only the owner's kinds; Settings › Company renders for a member without admin (read-only form, files listed, no upload); the feed lines.
- [ ] **Step 2: Fail, implement, pass**; checks on the touched paths, `npx tsc --noEmit`, eslint.

### Task B5: Seed and e2e

**Files:**
- Modify: `scripts/seed-steps/documents.ts` (or a new step registered where documents' is) and its seed test in `src/lib/qa/`
- Create: an e2e spec in the Playwright test directory (`playwright.config.ts` testDir)

- [ ] **Step 1: Seed** two tiny fictional PDFs the way `scripts/seed-steps/documents.ts` uploads load documents (L96, L252): a `registration` on one demo truck and an `insurance_certificate` on the company, through `room_file_add` with the demo owner as actor; idempotent like the rest of the seed.
- [ ] **Step 2: e2e spec** (written, not run in this session: `npm run e2e` resets the shared database): upload a PDF on a truck card, see it listed, open View (200), Remove it; move an accident to "Waiting on insurance" and see the case line; a member without admin sees company files read-only.
- [ ] **Step 3: Checks**: `npx tsc --noEmit`, eslint, the seed's unit test.

---

## Order and parallel waves (the coordinator's schedule)

- Wave 1: A1 (coordinator), then in parallel A2 and B2.
- Wave 2: A3 and B1 in parallel (no shared files).
- Wave 3: A4 and B3 in parallel (no shared files; `messages.ts` only in B3).
- Wave 4: B4 (touches `accident-detail.tsx` after A4), then B5.
- After every task: an Opus review of that task (spec compliance, then code quality), fixes, re-check. At the end: a full `npx vitest run --maxWorkers=2` alone on the machine, the owner's card for applying 0034 and 0035, qa:rls (after telling fb2), a browser check on port 3207, and the final review by two agents.
