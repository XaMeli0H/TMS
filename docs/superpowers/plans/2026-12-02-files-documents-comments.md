# Company files, load documents and comments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group 5 of the colleague's points (10, 14, 13): company files in folders, two document kinds, a papers complete tab, load comments.

**Architecture:** One migration (0048) carries every schema change. Company files get their own tables and bucket; the folder decides the right, and one SQL helper answers it for rows, views and storage. Uploads follow the two-step flow of `src/lib/actions/room-files.ts`.

**Tech Stack:** Next.js 16, Supabase Postgres, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-02-files-documents-comments-design.md` (approved, decision 413).

## Global Constraints

- No commits. Each task ends with green tests and a ledger line.
- Migration `supabase/migrations/20261203100000_0048_files_comments.sql`; 0001-0047 are not edited. Copied functions and views start from their latest version.
- New tables: `id`, `organization_id`, `created_at`, `updated_at` with trigger, row security, `prevent_org_change()`; clients only select; writes through functions.
- Actions: guard first, only `ActionError(code)`, `recordAuditEvent` on success; reads filtered by the session room; forms through `useFormAction`.
- UI text English, sentence case, no "!"; colour tokens only; "today" is `todayIn(tz)`.
- Database, seed and e2e run only on the owner's machine; no `src`, migration or e2e edits while such a run reads the tree.

## Review Focus

1. A person with only Accounting (or only Safety) reads the other group's file row, storage object or audit event: nothing (Task 1 `folder rights`).
2. A file moved from Safety to Accounting: the old readers lose the row and the object at once (Task 1 `moved file`).
3. A file linked to a load, opened by a person without loads view: no load number in the row, search or export (Task 1 `hidden link`).
4. A revised rate confirmation that is rejected or archived: does not make the papers complete (Task 2 `revised rejected`).
5. A comment edited after 15 minutes, by another person, or on an archived load: refused by the database (Task 1 `comment window`).

### Task 1: Migration 0048 and types

**Files:** Create the migration; modify `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `scripts/storage-backup-lib.mjs`, `.github/workflows/backup.yml`, `docs/deployment.md`, `src/lib/documents/db-errors.ts`; test `src/lib/audit/mapping.test.ts`.

**Produces (SQL):**
- Folder keys, fixed in code and check: `company_documentation, accidents, driver_qualification, hours_of_service, vehicle_maintenance, drug_alcohol, ifta` (safety); `accounting, factoring` (accounting).
- `company_folder_module(p_key text) returns text` (immutable; null for an unknown key).
- `company_folder_order (folder_key, position, unique (organization_id, folder_key))`; no row means the default order.
- `company_file_categories (folder_key, name 1..60, position, archived_at)`; live name unique per folder, case ignored.
- `company_files (folder_key, category_id, name 1..255, note <= 500, document_date, expires_on, driver_id, truck_id, trailer_id, load_id: at most one, file_path, size_bytes, mime, uploaded_by, archived_at)`; a category must be of the same room and folder.
- View `company_file_list` (security_barrier, own gate as `room_file_list`): folder right decides the row; `link_type`, `link_id`, `link_label` are null without view of the linked record's module.
- `company_file_add` (service role), `company_file_update`, `company_file_move`, `company_file_archive`, `company_category_save`, `company_category_archive` (`category_not_empty`), `company_folder_move`, `company_category_move`; `company_file_object_release`, `company_file_objects_sweep` (service role). Stale rows raise `stale_record`.
- `company_files_usage(p_org) returns bigint` for folder readers.
- Bucket `company-files`, path `<org>/<uuid>.<ext>`; its select policy reads the live row's folder.
- `load_documents` kinds plus `permit`, `revised_rate_confirmation`; `document_add` takes both, `upload_link_add_document` takes only `permit`; `invoice_papers_missing_row` accepts the revised kind as `rate_confirmation`.
- `load_comments (load_id, body 1..2000, author_id, edited_at, removed_at, removed_by)`; `load_comment_add`, `load_comment_edit`, `load_comment_remove`; view `load_comment_list` gives a null body for a removed one.
- `audit_required_rights` with the new actions: folder module edit, loads edit. Company file events use entity types `company_file_safety` and `company_file_accounting`.

- [ ] Failing type and audit mapping tests, then the migration with a self-check that removes its own rows
- [ ] qa-rls cases: `folder rights`, `moved file`, `hidden link`, `module off`, `other room`, `category not empty`, `comment window`, `permit by driver`, `revised by driver refused`
- [ ] Static checks; the database run waits for the owner

### Task 2: Pure rules

**Files:** Create `src/lib/company-files/{folders,list,paths}.ts`, `src/lib/loads/comments.ts` with tests; modify `src/lib/documents/kinds.ts`, `src/lib/accounting/papers.ts`.
**Produces:** `FOLDERS`, `folderModule(key)`, `visibleFolders(session)`, `orderedFolders(keys, rows)`, `expiryState(date, today): "expired" | "soon" | "ok" | null`, `companyFilePath(org, file, ext)`, `moveChangesReaders(from, to)`, `canEditComment(comment, userId, now)`.
- [ ] Tests first: day 0 and day 30 are soon, yesterday is expired; 15:00 allowed, 15:01 refused; `revised rejected`
- [ ] Code, green

### Task 3: Company file actions and download

**Files:** Create `src/lib/company-files/storage.ts` and `queries.ts`, `src/lib/actions/company-files.ts`, `src/app/(app)/files/company/[id]/route.ts`, tests. `createAdminClient` is allowed only in listed folders, so the storage side lives in `src/lib/documents/company-files.ts`.
- [ ] Guard tests first: no right, view only, another room, module off; then code

### Task 4: Files screen and menu

**Files:** Create `src/app/(app)/files/page.tsx`, `src/components/company-files/*`; modify `src/lib/shell/nav.ts`.
- [ ] Nav tests first (safety only, accounting only, neither); folder list, categories, upload, edit, move with confirmation, order mode, search, 50 a page, space used

### Task 5: Company files on the cards of drivers, trucks, trailers and loads

- [ ] Section hidden without a folder right; tests first

### Task 6: Papers complete and document kinds on screen

- [ ] Tab and count on the ready list, count on the menu item, kind menus of the office and the driver link

### Task 7: Load comments

- [ ] Actions with guards, section on the load card, tests first

### Task 8: Seed, e2e, release note, request document, full checks, one Opus review, one fix pass
