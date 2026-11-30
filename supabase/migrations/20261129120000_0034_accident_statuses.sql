-- 0034. Accident case statuses (feedback item 10, owner decision 118;
-- docs/superpowers/specs/2026-11-29-accident-statuses-and-files-design.md):
-- Open → Waiting on police report → Waiting on insurance → In repair → Closed,
-- and the time of the last status change, from which the screens count the
-- days a case has been in its status.
--
-- accidents.status takes the four open statuses and closed (the check is
-- replaced). The rules of 0012/0025 stay: closed_at is set exactly when the
-- status is closed, and a case is closed only with a note. The status of an
-- open case may move to any other open status (src/lib/actions/safety.ts
-- setAccidentStatus; closing stays closeAccident).
--
-- status_changed_at: set to now() by the trigger accidents_status_changed_at
-- when the status changes, and on insert by its default. Existing rows get
-- closed_at (closed cases) or created_at (open ones); the backfill runs with
-- set_updated_at disabled, so no case looks edited by this migration. No
-- client may write it: the column is in neither column grant of 0012.
-- accident_list appends it as its last column.
--
-- audit_required_rights: 0032's list plus ('accident', 'status', 'safety',
-- 'edit'). The whole list is checked against the code by
-- src/lib/audit/mapping.test.ts, and the self-test compares the list in
-- force before this migration with the new one: every old row stays and the
-- only new row is the accident's status, so a database whose list is not
-- 0032's (rows another migration added, or lost) stops here unchanged.

begin;

-- ── 1. Statuses ────────────────────────────────────────────────────────────

alter table public.accidents drop constraint accidents_status_check;
alter table public.accidents add constraint accidents_status_check
  check (status in ('open', 'waiting_police_report', 'waiting_insurance', 'in_repair', 'closed'));

-- ── 2. When the status last changed ────────────────────────────────────────

alter table public.accidents add column status_changed_at timestamptz;
alter table public.accidents disable trigger accidents_set_updated_at;
update public.accidents set status_changed_at = coalesce(closed_at, created_at);
alter table public.accidents enable trigger accidents_set_updated_at;
alter table public.accidents
  alter column status_changed_at set default now(),
  alter column status_changed_at set not null;

create or replace function public.accidents_status_changed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status_changed_at := pg_catalog.now();
  return new;
end;
$$;
revoke all on function public.accidents_status_changed_at() from public, anon, authenticated;

create trigger accidents_status_changed_at
  before update of status on public.accidents
  for each row
  when (old.status is distinct from new.status)
  execute function public.accidents_status_changed_at();

-- ── 3. The accident list: the time of the last status change ──────────────
-- The body of 0012 unchanged, status_changed_at appended. Its grants stay
-- (create or replace keeps them); they are stated again for clarity.

create or replace view public.accident_list with (security_invoker = false, security_barrier = true) as
select
  a.id,
  a.organization_id,
  a.occurred_at,
  a.driver_id,
  a.truck_id,
  a.trailer_id,
  a.load_id,
  a.city,
  a.state,
  a.description,
  a.severity,
  a.dot_recordable,
  a.injuries,
  a.fatalities,
  a.tow_away,
  a.citation_issued,
  a.preventable,
  a.damage_estimate_cents,
  a.status,
  a.closed_at,
  a.closing_note,
  a.notes,
  a.archived_at,
  a.created_at,
  a.updated_at,
  d.first_name || ' ' || d.last_name as driver_name,
  d.driver_number,
  t.unit_number as truck_unit,
  tr.unit_number as trailer_unit,
  l.load_number,
  -- New in 0034, last (create or replace view only appends columns).
  a.status_changed_at
from public.accidents a
left join public.drivers d on d.organization_id = a.organization_id and d.id = a.driver_id
left join public.trucks t on t.organization_id = a.organization_id and t.id = a.truck_id
left join public.trailers tr on tr.organization_id = a.organization_id and tr.id = a.trailer_id
left join public.loads l on l.organization_id = a.organization_id and l.id = a.load_id
where a.organization_id in (select public.module_org_ids('safety'));

revoke all on table public.accident_list from public, anon, authenticated;
grant select on table public.accident_list to authenticated;
grant select on table public.accident_list to service_role;

-- ── 4. audit_required_rights (0032's list plus the accident's status) ──────

-- The list in force before this migration, kept for the self-test of section 5
-- (a setting of this transaction only), which compares it with the new one.
do $$
begin
  perform pg_catalog.set_config('tms.audit_rights_before_0034', coalesce((
    select pg_catalog.string_agg(x.pair, ';' order by x.pair)
      from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
              from pg_catalog.regexp_matches(
                     (select p.prosrc from pg_catalog.pg_proc p
                       where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                     '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x), ''), true);
end $$;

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
      -- 0034: setAccidentStatus (the case's status, decision 118)
      ('accident', 'status', 'safety', 'edit'),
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
      -- assertModule("accounting", "edit"); saveAccountingSettings and saveQboItemNames behind assertModule("admin", "edit")
      ('invoice', 'create', 'accounting', 'edit'), ('invoice', 'mark_paid', 'accounting', 'edit'),
      ('invoice', 'void', 'accounting', 'edit'),
      ('accounting_settings', 'update', 'admin', 'edit'),
      -- ── Imports (Phase 12, 0018): src/lib/actions/imports.ts, applyImport and undoImport behind
      -- assertModule(<section>, "edit"); one event per upload, entity "<section>_import" (the run) ──
      ('truck_import', 'import.applied', 'trucks', 'edit'), ('truck_import', 'import.undone', 'trucks', 'edit'),
      ('trailer_import', 'import.applied', 'trailers', 'edit'), ('trailer_import', 'import.undone', 'trailers', 'edit'),
      ('driver_import', 'import.applied', 'drivers', 'edit'), ('driver_import', 'import.undone', 'drivers', 'edit'),
      ('customer_import', 'import.applied', 'customers', 'edit'), ('customer_import', 'import.undone', 'customers', 'edit'),
      ('place_import', 'import.applied', 'places', 'edit'), ('place_import', 'import.undone', 'places', 'edit'),
      -- ── end Imports ──
      -- ── QuickBooks file (0022): markInvoicesInQboFile behind assertModule("accounting", "edit") ──
      ('invoice', 'qbo_exported', 'accounting', 'edit'),
      -- ── Load history (0031): applyImport and undoImport of the section loads behind assertModule("loads", "edit") ──
      ('load_import', 'import.applied', 'loads', 'edit'), ('load_import', 'import.undone', 'loads', 'edit'),
      -- ── Fleet lists (0032): src/lib/actions/fleet-options.ts, every action behind assertModule("admin", "edit") ──
      ('fleet_option', 'create', 'admin', 'edit'), ('fleet_option', 'update', 'admin', 'edit'),
      ('fleet_option', 'archive', 'admin', 'edit'), ('fleet_option', 'restore', 'admin', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 5. Self-tests inside this transaction ──────────────────────────────────
-- Comparisons use IS DISTINCT FROM, so a missing (null) value fails them.

do $$
declare
  t text;
  v_org uuid;
  v_id uuid;
  v_before timestamptz;
  v_row public.accidents;
  v_failed boolean;
  v_now timestamptz := pg_catalog.now();
  v_rights_before text[] := pg_catalog.string_to_array(nullif(pg_catalog.current_setting('tms.audit_rights_before_0034', true), ''), ';');
  v_rights_after text[];
  v_rights_added text[];
begin
  -- Rights: no client writes status_changed_at; clients cannot run the trigger function.
  if has_column_privilege('authenticated', 'public.accidents', 'status_changed_at', 'insert')
     or has_column_privilege('authenticated', 'public.accidents', 'status_changed_at', 'update') then
    raise exception '0034: authenticated may write accidents.status_changed_at';
  end if;
  if has_function_privilege('anon', 'public.accidents_status_changed_at()', 'execute')
     or has_function_privilege('authenticated', 'public.accidents_status_changed_at()', 'execute') then
    raise exception '0034: a client may execute accidents_status_changed_at';
  end if;
  if (select pg_catalog.count(*) from pg_trigger g where g.tgrelid = 'public.accidents'::regclass
       and g.tgname = 'accidents_status_changed_at' and not g.tgisinternal) <> 1 then
    raise exception '0034: the trigger accidents_status_changed_at is missing';
  end if;
  if (select c.column_name from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'accident_list'
       order by c.ordinal_position desc limit 1) is distinct from 'status_changed_at' then
    raise exception '0034: status_changed_at is not the last column of accident_list';
  end if;
  if exists (select 1 from public.accidents where status_changed_at is null) then
    raise exception '0034: an accident has no status_changed_at';
  end if;

  -- audit_required_rights before and after: every row of the list in force before this migration is
  -- still there, and the only new row is ('accident', 'status', 'safety', 'edit'). A list in force that
  -- is not 0032's (rows a later-dated migration added, or rows lost) stops the migration here.
  select pg_catalog.array_agg(x.pair order by x.pair) into v_rights_after
    from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
            from pg_catalog.regexp_matches(
                   (select p.prosrc from pg_catalog.pg_proc p
                     where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                   '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x;
  if coalesce(pg_catalog.cardinality(v_rights_before), 0) < 100 then
    raise exception '0034: the audit list in force before this migration was not read (% rows)', pg_catalog.cardinality(v_rights_before);
  end if;
  if exists (select 1 from pg_catalog.unnest(v_rights_before) b (pair) where not (b.pair = any (v_rights_after))) then
    raise exception '0034: audit_required_rights lost rows: %',
      (select pg_catalog.string_agg(b.pair, '; ') from pg_catalog.unnest(v_rights_before) b (pair) where not (b.pair = any (v_rights_after)));
  end if;
  select pg_catalog.array_agg(a.pair order by a.pair) into v_rights_added
    from pg_catalog.unnest(v_rights_after) a (pair) where not (a.pair = any (v_rights_before));
  if v_rights_added is distinct from array['accident,status,safety,edit'] then
    raise exception '0034: audit_required_rights added % instead of {accident,status,safety,edit}', v_rights_added;
  end if;

  -- The function answers them: the new pair, and old pairs of four modules as before.
  if (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('accident', 'status') r)
       is distinct from array['safety:edit'] then
    raise exception '0034: wrong rights for (accident, status)';
  end if;
  if (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('load_document', 'create') r)
       is distinct from array['loads:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('fleet_option', 'create') r)
       is distinct from array['admin:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('invoice', 'create') r)
       is distinct from array['accounting:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('accident', 'close') r)
       is distinct from array['safety:edit'] then
    raise exception '0034: an older audit_required_rights pair changed';
  end if;

  -- Behaviour (the rows are removed below).
  insert into public.organizations (name) values ('0034 self-test') returning id into v_org;
  insert into public.accidents (organization_id, occurred_at, description, status_changed_at)
    values (v_org, v_now - interval '9 days', 'Self-test', v_now - interval '5 days')
    returning id into v_id;
  -- Every open status is accepted, and each change moves status_changed_at to now.
  foreach t in array array['waiting_police_report', 'waiting_insurance', 'in_repair', 'open'] loop
    update public.accidents set status_changed_at = v_now - interval '5 days' where id = v_id;
    update public.accidents set status = t where id = v_id;
    select * into v_row from public.accidents where id = v_id;
    if v_row.status is distinct from t or v_row.status_changed_at is distinct from v_now then
      raise exception '0034 behaviour: moving to % did not set status_changed_at', t;
    end if;
  end loop;
  -- An edit of another field keeps it.
  update public.accidents set status_changed_at = v_now - interval '2 days' where id = v_id;
  update public.accidents set notes = 'Adjuster called' where id = v_id;
  select * into v_row from public.accidents where id = v_id;
  if v_row.status_changed_at is distinct from v_now - interval '2 days' then
    raise exception '0034 behaviour: an edit of the notes moved status_changed_at';
  end if;
  -- Writing the same status again (a form posting the current one) keeps it too:
  -- the trigger's WHEN clause, not only its column list, decides.
  update public.accidents set status = status where id = v_id;
  select * into v_row from public.accidents where id = v_id;
  if v_row.status_changed_at is distinct from v_now - interval '2 days' then
    raise exception '0034 behaviour: writing the same status moved status_changed_at';
  end if;
  -- An unknown status is refused; a close still needs its note; a close with one moves the time.
  foreach t in array array[
    format($q$update public.accidents set status = 'pending' where id = %L$q$, v_id),
    format($q$update public.accidents set status = 'closed', closed_at = now() where id = %L$q$, v_id)] loop
    begin
      v_failed := false;
      execute t;
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0034 behaviour: accepted %', t;
    end if;
  end loop;
  update public.accidents set status = 'closed', closed_at = v_now, closing_note = 'Claim paid.' where id = v_id;
  select * into v_row from public.accidents where id = v_id;
  if v_row.status is distinct from 'closed' or v_row.status_changed_at is distinct from v_now then
    raise exception '0034 behaviour: closing did not set status_changed_at';
  end if;

  delete from public.accidents where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
