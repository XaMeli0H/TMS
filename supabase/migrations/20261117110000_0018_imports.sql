-- 0018. Imports of master data (Phase 12,
-- docs/superpowers/specs/2026-11-16-phase-12-import-design.md).
--
-- A person with the edit right of a section (trucks, trailers, drivers,
-- customers, places: the module of the same name) uploads one xlsx or csv
-- file; the server reads it, compares it with the room's records, shows the
-- result and, when asked, writes the chosen rows through the same paths as the
-- forms (the user's client, RLS, the records' own audit rows). This migration
-- adds the journal of those uploads and what undo needs:
--
--   import_runs           one row per upload: section, file, who, the result
--                         per row, and whether it was applied or undone.
--   import_row_snapshots  one row per record a run writes, inserted before
--                         the write: the record "before" (null for a new one),
--                         the fields the run changes and the record's
--                         updated_at right after the write. Undo restores only
--                         records nobody changed since (same updated_at).
--   bucket "imports"      the uploaded file, <organization_id>/<run_id>/<file>,
--                         private, kept 90 days (the server removes older
--                         files when the room uploads again).
--
-- Rights: clients write none of this. The server writes runs, snapshots and
-- objects with the service key (src/lib/documents/imports.ts) after the
-- action's own guard (assertModule(<section>, "edit")) and binds every row to
-- the session's room. A client may read a run of its room only with the edit
-- right of the run's section (the History screen); snapshots and objects are
-- never readable by clients (the server signs a short-lived URL for the file
-- after its guard). No delete: a run is never removed; archived_at is there
-- for the rule of every table.
--
-- audit_required_rights is replaced with the same list as migration 0001 plus
-- the import pairs (one event per applied or undone upload, entity
-- "<section>_import", the run's id): the section's module at edit.
--
-- Applies on a database that already holds data: new tables, a new bucket and
-- a replaced pure function; nothing existing is altered.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Unknown until the file is read (marker, headers or the person's choice).
  section text check (section in ('trucks', 'trailers', 'drivers', 'customers', 'places')),
  status text not null default 'uploaded' check (status in ('uploaded', 'previewed', 'applied', 'undone')),
  file_name text not null check (length(file_name) between 1 and 200),
  -- <organization_id>/<id>/<name>: the object in the bucket "imports".
  file_path text not null check (
    length(file_path) <= 400
    and split_part(file_path, '/', 1) = organization_id::text
    and split_part(file_path, '/', 2) = id::text
    and length(split_part(file_path, '/', 3)) between 1 and 200
  ),
  file_kind text not null check (file_kind in ('xlsx', 'csv')),
  file_size_bytes integer not null check (file_size_bytes between 1 and 5242880),
  file_removed_at timestamptz,
  row_count integer check (row_count between 0 and 5000),
  created_by uuid references auth.users (id) on delete set null,
  -- The person's name at the time, for the History list (members of other modules cannot read profiles).
  created_by_name text not null default '' check (length(created_by_name) <= 200),
  applied_at timestamptz,
  -- Created, filled, updated, skipped, failed (counts).
  result_counts jsonb not null default '{}'::jsonb check (jsonb_typeof(result_counts) = 'object'),
  -- One entry per row of the file that was looked at: row number, outcome, record id, reason code.
  result_rows jsonb not null default '[]'::jsonb check (jsonb_typeof(result_rows) = 'array'),
  undone_at timestamptz,
  undone_by uuid references auth.users (id) on delete set null,
  undo_result jsonb check (undo_result is null or jsonb_typeof(undo_result) = 'object'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of the composite foreign key from import_row_snapshots.
  unique (organization_id, id),
  constraint import_runs_section_known check (status = 'uploaded' or section is not null),
  constraint import_runs_applied check ((status in ('applied', 'undone')) = (applied_at is not null)),
  constraint import_runs_undone check ((status = 'undone') = (undone_at is not null))
);

-- History: a room's applied runs, newest first.
create index import_runs_history_idx on public.import_runs (organization_id, created_at desc, id)
  where status in ('applied', 'undone');
-- The file sweep: a room's files that are still stored, oldest first.
create index import_runs_files_idx on public.import_runs (organization_id, created_at)
  where file_removed_at is null;

-- no client access: written and read by the server only (service key, after the action's guard); undo reads it
create table public.import_row_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid not null,
  row_number integer not null check (row_number between 1 and 1000000),
  -- Null until a new record is created.
  record_id uuid,
  action text not null check (action in ('created', 'filled', 'updated')),
  -- The record before the write; null for a created one.
  before jsonb check (before is null or jsonb_typeof(before) = 'object'),
  changed_fields text[] not null default '{}',
  state text not null default 'pending' check (state in ('pending', 'written', 'failed')),
  after_updated_at timestamptz,
  undo_state text check (undo_state in ('restored', 'archived', 'changed_since', 'failed')),
  undone_at timestamptz,
  -- The rule of every table; nothing archives a snapshot today.
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint import_row_snapshots_run_fk foreign key (organization_id, run_id)
    references public.import_runs (organization_id, id),
  constraint import_row_snapshots_before check ((action = 'created') = (before is null)),
  constraint import_row_snapshots_written check (state <> 'written' or (record_id is not null and after_updated_at is not null))
);

create index import_row_snapshots_run_idx on public.import_row_snapshots (organization_id, run_id, row_number, id);

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger import_runs_set_updated_at
  before update on public.import_runs
  for each row execute function public.set_updated_at();
create trigger import_runs_prevent_org_change
  before update on public.import_runs
  for each row execute function public.prevent_org_change();
create trigger import_row_snapshots_set_updated_at
  before update on public.import_row_snapshots
  for each row execute function public.set_updated_at();
create trigger import_row_snapshots_prevent_org_change
  before update on public.import_row_snapshots
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security, policies and privileges ─────────────────────────

alter table public.import_runs enable row level security;
alter table public.import_row_snapshots enable row level security;

-- A run of the room, for a member with the edit right of its section (the module of the same name).
create policy "import_runs select" on public.import_runs
  for select to authenticated
  using (section is not null and organization_id in (select public.edit_org_ids(section)));

-- Inert while authenticated has no grant on the table; it states who could read if one were ever added.
create policy "import_row_snapshots select" on public.import_row_snapshots
  for select to authenticated
  using (organization_id in (select public.admin_org_ids()));

revoke all on table public.import_runs, public.import_row_snapshots from public, anon, authenticated;
grant select on table public.import_runs to authenticated;
grant all on table public.import_runs, public.import_row_snapshots to service_role;

-- ── 4. Storage: the private bucket "imports" ───────────────────────────────
-- No policy for clients at all: the server uploads through a URL it signs
-- after its guard, reads the object with the service key, and sends a person
-- to the file through a signed URL valid for a minute. Other buckets are
-- untouched.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imports', 'imports', false, 5242880,
        array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv']::text[])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ── 5. The audit mapping, with the import pairs ────────────────────────────
-- Same rows as migration 0001 (src/lib/audit/mapping.test.ts reads the latest
-- migration that defines the function), plus the import events.

create or replace function public.audit_required_rights(p_entity_type text, p_action text)
returns table (module text, level text)
language sql
immutable
set search_path = ''
as $$
  select m.module, m.level
    from (values
      -- src/lib/masterdata/mutate.ts (insertRecord, updateRecord, setArchived) behind each module's
      -- assertModule(<module>, "edit"): customers, places, trucks, trailers, drivers (teams: drivers).
      ('customer', 'create', 'customers', 'edit'), ('customer', 'update', 'customers', 'edit'),
      ('customer', 'archive', 'customers', 'edit'), ('customer', 'restore', 'customers', 'edit'),
      ('place', 'create', 'places', 'edit'), ('place', 'update', 'places', 'edit'),
      ('place', 'archive', 'places', 'edit'), ('place', 'restore', 'places', 'edit'),
      ('truck', 'create', 'trucks', 'edit'), ('truck', 'update', 'trucks', 'edit'),
      ('truck', 'archive', 'trucks', 'edit'), ('truck', 'restore', 'trucks', 'edit'),
      ('trailer', 'create', 'trailers', 'edit'), ('trailer', 'update', 'trailers', 'edit'),
      ('trailer', 'archive', 'trailers', 'edit'), ('trailer', 'restore', 'trailers', 'edit'),
      ('team', 'create', 'drivers', 'edit'), ('team', 'update', 'drivers', 'edit'),
      ('team', 'archive', 'drivers', 'edit'), ('team', 'restore', 'drivers', 'edit'),
      ('driver', 'create', 'drivers', 'edit'), ('driver', 'update', 'drivers', 'edit'),
      ('driver', 'archive', 'drivers', 'edit'), ('driver', 'restore', 'drivers', 'edit'),
      -- src/lib/actions/equipment.ts: assertModule("drivers", "edit")
      ('driver', 'equipment_assigned', 'drivers', 'edit'), ('driver', 'equipment_released', 'drivers', 'edit'),
      -- src/lib/actions/loads.ts: assertModule("loads", "edit")
      ('load', 'create', 'loads', 'edit'), ('load', 'update', 'loads', 'edit'), ('load', 'assign', 'loads', 'edit'),
      ('load', 'advance', 'loads', 'edit'), ('load', 'step_back', 'loads', 'edit'), ('load', 'cancel', 'loads', 'edit'),
      -- setLoadBillingStatus: assertModule("loads", "view") and accounting edit
      ('load', 'billing_status', 'loads', 'view'), ('load', 'billing_status', 'accounting', 'edit'),
      -- src/lib/actions/documents.ts: confirmDocumentUpload and archiveDocument behind assertModule("loads", "edit");
      -- reviewDocument behind assertModule("loads", "view") and accounting edit
      ('load_document', 'create', 'loads', 'edit'), ('load_document', 'archive', 'loads', 'edit'),
      ('load_document', 'accept', 'loads', 'view'), ('load_document', 'accept', 'accounting', 'edit'),
      ('load_document', 'reject', 'loads', 'view'), ('load_document', 'reject', 'accounting', 'edit'),
      -- src/lib/actions/upload-links.ts: issueUploadLink and revokeUploadLink behind assertModule("loads", "edit")
      ('load_upload_link', 'issue', 'loads', 'edit'), ('load_upload_link', 'revoke', 'loads', 'edit'),
      -- src/lib/actions/team.ts: assertModule("admin", "edit")
      ('member', 'member.invited', 'admin', 'edit'), ('member', 'member.updated', 'admin', 'edit'),
      ('member', 'member.activated', 'admin', 'edit'), ('member', 'member.deactivated', 'admin', 'edit'),
      ('member', 'member.link_issued', 'admin', 'edit'),
      -- src/lib/actions/organization.ts: assertModule("admin", "edit")
      ('organization', 'organization.updated', 'admin', 'edit'),
      -- src/lib/actions/telematics.ts: assertModule("admin", "edit")
      ('telematics_connection', 'create', 'admin', 'edit'), ('telematics_connection', 'update', 'admin', 'edit'),
      ('telematics_connection', 'test', 'admin', 'edit'), ('telematics_connection', 'sync', 'admin', 'edit'),
      -- addTrucksFromProvider also writes trucks under RLS, so its row needs trucks edit too
      ('telematics_connection', 'import_trucks', 'admin', 'edit'), ('telematics_connection', 'import_trucks', 'trucks', 'edit'),
      -- ── Safety (Phase 7) ── src/lib/actions/safety.ts behind assertModule("safety", "edit"):
      -- saveComplianceItem, archiveComplianceItem; saveAccident, closeAccident, reopenAccident, setAccidentArchived
      ('compliance_item', 'create', 'safety', 'edit'), ('compliance_item', 'update', 'safety', 'edit'),
      ('compliance_item', 'archive', 'safety', 'edit'), ('compliance_item', 'restore', 'safety', 'edit'),
      ('accident', 'create', 'safety', 'edit'), ('accident', 'update', 'safety', 'edit'),
      ('accident', 'close', 'safety', 'edit'), ('accident', 'reopen', 'safety', 'edit'),
      ('accident', 'archive', 'safety', 'edit'), ('accident', 'restore', 'safety', 'edit'),
      -- ── end Safety ──
      -- ── Maintenance (Phase 8): src/lib/actions/maintenance.ts, every action behind assertModule("maintenance", "edit") ──
      ('repair_order', 'create', 'maintenance', 'edit'), ('repair_order', 'update', 'maintenance', 'edit'),
      ('repair_order', 'advance', 'maintenance', 'edit'), ('repair_order', 'step_back', 'maintenance', 'edit'),
      ('repair_order', 'cancel', 'maintenance', 'edit'),
      -- ── end Maintenance ──
      -- ── Payroll (Phase 10): src/lib/actions/payroll.ts, every action behind assertModule("payroll", "edit") ──
      ('driver_pay_terms', 'create', 'payroll', 'edit'), ('driver_pay_terms', 'update', 'payroll', 'edit'),
      ('driver_pay_item', 'create', 'payroll', 'edit'), ('driver_pay_item', 'archive', 'payroll', 'edit'),
      ('driver_settlement', 'create', 'payroll', 'edit'), ('driver_settlement', 'recalculate', 'payroll', 'edit'),
      ('driver_settlement', 'add_item', 'payroll', 'edit'), ('driver_settlement', 'remove_item', 'payroll', 'edit'),
      ('driver_settlement', 'approve', 'payroll', 'edit'), ('driver_settlement', 'mark_paid', 'payroll', 'edit'),
      ('driver_settlement', 'mark_sent', 'payroll', 'edit'), ('driver_settlement', 'void', 'payroll', 'edit'),
      -- ── end Payroll ──
      -- ── Truck expenses (Phase 11): src/lib/actions/expenses.ts, every action behind assertModule("accounting", "edit") ──
      ('unit_expense', 'create', 'accounting', 'edit'), ('unit_expense', 'update', 'accounting', 'edit'),
      ('unit_expense', 'archive', 'accounting', 'edit'),
      -- ── end Truck expenses ──
      -- src/lib/actions/accounting.ts (Phase 5): createInvoice, markInvoicePaid and voidInvoice behind
      -- assertModule("accounting", "edit"); saveAccountingSettings behind assertModule("admin", "edit")
      ('invoice', 'create', 'accounting', 'edit'), ('invoice', 'mark_paid', 'accounting', 'edit'),
      ('invoice', 'void', 'accounting', 'edit'),
      ('accounting_settings', 'update', 'admin', 'edit'),
      -- ── Imports (Phase 12): src/lib/actions/imports.ts, applyImport and undoImport behind
      -- assertModule(<section>, "edit"); one event per upload, entity "<section>_import" (the run) ──
      ('truck_import', 'import.applied', 'trucks', 'edit'), ('truck_import', 'import.undone', 'trucks', 'edit'),
      ('trailer_import', 'import.applied', 'trailers', 'edit'), ('trailer_import', 'import.undone', 'trailers', 'edit'),
      ('driver_import', 'import.applied', 'drivers', 'edit'), ('driver_import', 'import.undone', 'drivers', 'edit'),
      ('customer_import', 'import.applied', 'customers', 'edit'), ('customer_import', 'import.undone', 'customers', 'edit'),
      ('place_import', 'import.applied', 'places', 'edit'), ('place_import', 'import.undone', 'places', 'edit')
      -- ── end Imports ──
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 6. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_run uuid := gen_random_uuid();
  v_failed boolean;
begin
  foreach t in array array['public.import_runs', 'public.import_row_snapshots'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0018: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0018: authenticated may write %', t;
    end if;
  end loop;
  if not has_table_privilege('authenticated', 'public.import_runs', 'select') then
    raise exception '0018: authenticated cannot read import_runs (the History screen)';
  end if;
  if has_table_privilege('authenticated', 'public.import_row_snapshots', 'select')
     or has_any_column_privilege('authenticated', 'public.import_row_snapshots', 'select') then
    raise exception '0018: authenticated may read import_row_snapshots';
  end if;
  foreach t in array array['public.import_runs', 'public.import_row_snapshots'] loop
    if not exists (select 1 from pg_class c where c.oid = t::regclass and c.relrowsecurity) then
      raise exception '0018: RLS is off on %', t;
    end if;
  end loop;

  -- Storage: private, and no policy names the bucket.
  if not exists (select 1 from storage.buckets b where b.id = 'imports' and not b.public and b.file_size_limit = 5242880) then
    raise exception '0018: bucket imports missing, public or without its size limit';
  end if;
  if exists (select 1 from pg_policies p
              where p.schemaname = 'storage' and p.tablename = 'objects'
                and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%''imports''%') then
    raise exception '0018: a storage policy opens the bucket imports to clients';
  end if;

  -- The mapping: the import pairs need the section's edit right; the old pairs are still there.
  if (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('truck_import', 'import.applied') x) <> array['trucks:edit']
     or (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('place_import', 'import.undone') x) <> array['places:edit']
     or (select pg_catalog.array_agg(x.module || ':' || x.level order by x.module) from public.audit_required_rights('load', 'billing_status') x)
          <> array['accounting:edit', 'loads:view']
     or (select pg_catalog.count(*) from public.audit_required_rights('unit_expense', 'archive') x) <> 1
     or exists (select 1 from public.audit_required_rights('truck_import', 'create') x) then
    raise exception '0018: audit_required_rights answers wrongly';
  end if;
  if has_function_privilege('authenticated', 'public.audit_required_rights(text, text)', 'execute') then
    raise exception '0018: clients may execute audit_required_rights';
  end if;

  -- Row rules: the path names the room and the run; a snapshot of a created record has no "before";
  -- the run's room cannot change.
  insert into public.organizations (name, timezone) values ('0018 self-test', 'America/Chicago') returning id into v_org;
  begin
    v_failed := false;
    insert into public.import_runs (id, organization_id, file_name, file_path, file_kind, file_size_bytes)
    values (v_run, v_org, 'trucks.csv', gen_random_uuid()::text || '/' || v_run::text || '/trucks.csv', 'csv', 10);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0018: a file path outside the run''s room was accepted';
  end if;
  insert into public.import_runs (id, organization_id, file_name, file_path, file_kind, file_size_bytes)
  values (v_run, v_org, 'trucks.csv', v_org::text || '/' || v_run::text || '/trucks.csv', 'csv', 10);
  begin
    v_failed := false;
    update public.import_runs set status = 'previewed' where id = v_run;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0018: a previewed run without a section was accepted';
  end if;
  begin
    v_failed := false;
    insert into public.import_row_snapshots (organization_id, run_id, row_number, action, before)
    values (v_org, v_run, 3, 'created', '{}'::jsonb);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0018: a created snapshot with a "before" was accepted';
  end if;
  begin
    v_failed := false;
    update public.import_runs set organization_id = gen_random_uuid() where id = v_run;
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0018: a run moved to another room';
  end if;
  delete from public.import_runs where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
