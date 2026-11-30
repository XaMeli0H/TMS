-- 0043. Fuel card import: the Fleet One (Pilot) transaction report into the
-- truck expenses (unit_expenses of 0016).
--
-- fuel_card_lines keeps every line of every uploaded report: its key
-- (external_ref "<invoice>:<item>", once per room and source: a second
-- upload of the same line is a duplicate and is skipped), the day, the kind
-- (ULSD → fuel, DEFD → def), the report's unit label, the card, the driver's
-- name as printed, the station, the gallons, the amount in integer cents
-- (the report's Amt plus its Fees; fee_cents keeps the fee alone) and the
-- expense it became. A line whose unit matched a live truck of the room
-- becomes an expense at once (source 'fleetone', the same external_ref); an
-- unmatched line stays open (expense_id null) until someone assigns a truck
-- to its unit label or dismisses it (archived_at). Nothing is lost: an open
-- line shows on Accounting › Expenses › Import fuel card.
--
-- Writes go only through the three functions of section 4 (security
-- definer, each checking accounting edit in p_org, else forbidden 42501):
-- import_fuel_card_lines, assign_fuel_card_unit, dismiss_fuel_card_unit.
-- Reads: accounting view (RLS through module_org_ids). Matching a unit label
-- to a truck is the app's (src/lib/expenses/fuel-card.ts); the functions
-- only take a live truck of the same room (else the line stays open).
--
-- unit_expenses: source 'fleetone' is allowed; a unique (organization_id,
-- id) is added as the target of the line's composite foreign key.
--
-- audit_required_rights is replaced with 0035's list plus the fuel card
-- pairs (src/lib/actions/fuel-card.ts, behind assertModule("accounting",
-- "edit")): fuel_import import.applied (the upload, id = its import_id),
-- fuel_card_unit assign (id = the truck) and dismiss (id = the room).
--
-- Codes (P0001, the code as the message): fuel_lines_too_many,
-- fuel_line_invalid, fuel_unit_closed; forbidden (42501). The guard of
-- unit_expenses (date_in_future, expense_date_too_old) still applies.
--
-- Applies on a database that already holds data: a new table, new
-- functions, a widened check and a new unique constraint on a column that is
-- already the primary key; nothing existing is rewritten.

begin;

-- ── 1. unit_expenses: the new source and the composite key ────────────────

alter table public.unit_expenses drop constraint unit_expenses_source_check;
alter table public.unit_expenses
  add constraint unit_expenses_source_check check (source in ('manual', 'rts', 'ipass', 'fleetone'));
alter table public.unit_expenses
  add constraint unit_expenses_org_id_key unique (organization_id, id);

-- ── 2. Table ───────────────────────────────────────────────────────────────

create table public.fuel_card_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null default 'fleetone' check (source in ('fleetone')),
  -- "<invoice>:<item>" of the report; one invoice may hold a ULSD and a DEFD line.
  external_ref text not null check (length(external_ref) between 3 and 100),
  -- One upload: every line written by the same call.
  import_id uuid not null,
  file_name text not null check (length(file_name) between 1 and 200),
  occurred_on date not null,
  kind text not null check (kind in ('fuel', 'def')),
  -- The report's Unit as printed (may be empty).
  unit_label text not null check (length(unit_label) <= 20),
  card_ref text check (length(card_ref) <= 30),
  driver_name text check (length(driver_name) <= 120),
  vendor text check (length(vendor) <= 120),
  city text check (length(city) <= 80),
  state char(2) check (state ~ '^[A-Z]{2}$'),
  gallons numeric(10,3) not null check (gallons > 0 and gallons <= 100000),
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  fee_cents bigint not null default 0 check (fee_cents between 0 and amount_cents),
  odometer_mi numeric(10,1) check (odometer_mi > 0 and odometer_mi <= 9999999),
  -- Set once the line became an expense; never with archived_at.
  expense_id uuid,
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fuel_card_lines_ref_key unique (organization_id, source, external_ref),
  constraint fuel_card_lines_expense_fk foreign key (organization_id, expense_id)
    references public.unit_expenses (organization_id, id),
  constraint fuel_card_lines_open check (expense_id is null or archived_at is null)
);

-- The open lines of a room (the screen), by unit then day.
create index fuel_card_lines_open_idx on public.fuel_card_lines (organization_id, unit_label, occurred_on, id)
  where expense_id is null and archived_at is null;

create trigger fuel_card_lines_set_updated_at
  before update on public.fuel_card_lines
  for each row execute function public.set_updated_at();
create trigger fuel_card_lines_prevent_org_change
  before update on public.fuel_card_lines
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security, policies and privileges ─────────────────────────

alter table public.fuel_card_lines enable row level security;

create policy "fuel_card_lines select" on public.fuel_card_lines
  for select to authenticated
  using (organization_id in (select public.module_org_ids('accounting')));

-- Clients read; every write goes through the functions of section 4.
revoke all on table public.fuel_card_lines from public, anon, authenticated;
grant select on table public.fuel_card_lines to authenticated;
grant all on table public.fuel_card_lines to service_role;

-- ── 4. Writes ─────────────────────────────────────────────────────────────

-- The expense of one open line on a live truck of the room; returns its id.
-- Internal: called by the two functions below after their rights check.
create or replace function public.fuel_card_line_expense(p_line public.fuel_card_lines, p_truck uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, gallons,
                                    state, vendor, odometer_mi, notes, source, external_ref)
  values (p_line.organization_id, p_line.kind, p_line.occurred_on, p_truck, p_line.amount_cents, p_line.gallons,
          p_line.state, p_line.vendor, p_line.odometer_mi,
          pg_catalog.left(pg_catalog.concat_ws(' · ', 'Fleet One',
            nullif(pg_catalog.concat_ws(', ', p_line.city, p_line.state::text), ''),
            case when p_line.fee_cents > 0 then 'fee $' || pg_catalog.to_char(p_line.fee_cents / 100.0, 'FM999990.00') end,
            nullif(p_line.driver_name, '')), 500),
          p_line.source, p_line.external_ref)
  returning id into v_id;
  update public.fuel_card_lines set expense_id = v_id where id = p_line.id;
  return v_id;
end;
$$;

revoke all on function public.fuel_card_line_expense(public.fuel_card_lines, uuid) from public, anon, authenticated;

-- A live truck of the room, else null.
create or replace function public.fuel_card_live_truck(p_org uuid, p_truck uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.id from public.trucks t
   where t.organization_id = p_org and t.id = p_truck and t.archived_at is null;
$$;

revoke all on function public.fuel_card_live_truck(uuid, uuid) from public, anon, authenticated;

-- One upload of a report (accounting edit in p_org). p_lines: an array of
-- objects {external_ref, occurred_on, kind, unit_label, card_ref,
-- driver_name, vendor, city, state, gallons, amount_cents, fee_cents,
-- odometer_mi, truck_id} (at most 5000). A line already stored (any state)
-- is a duplicate; a line with a live truck of the room becomes an expense;
-- any other line stays open. Answers {import_id, created, unmatched,
-- duplicates}. All or nothing: a refused value fails the whole call.
create or replace function public.import_fuel_card_lines(p_org uuid, p_file_name text, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import uuid := gen_random_uuid();
  v_item jsonb;
  v_line public.fuel_card_lines;
  v_truck uuid;
  v_created integer := 0;
  v_unmatched integer := 0;
  v_duplicates integer := 0;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_lines is null or pg_catalog.jsonb_typeof(p_lines) <> 'array' then
    raise exception 'fuel_line_invalid';
  end if;
  if pg_catalog.jsonb_array_length(p_lines) > 5000 then
    raise exception 'fuel_lines_too_many';
  end if;
  for v_item in select e from pg_catalog.jsonb_array_elements(p_lines) e loop
    if pg_catalog.jsonb_typeof(v_item) <> 'object' then
      raise exception 'fuel_line_invalid';
    end if;
    insert into public.fuel_card_lines (organization_id, external_ref, import_id, file_name, occurred_on, kind, unit_label,
                                        card_ref, driver_name, vendor, city, state, gallons, amount_cents, fee_cents,
                                        odometer_mi, created_by)
    values (p_org, v_item ->> 'external_ref', v_import, p_file_name, (v_item ->> 'occurred_on')::date, v_item ->> 'kind',
            coalesce(v_item ->> 'unit_label', ''), nullif(v_item ->> 'card_ref', ''), nullif(v_item ->> 'driver_name', ''),
            nullif(v_item ->> 'vendor', ''), nullif(v_item ->> 'city', ''), nullif(v_item ->> 'state', ''),
            (v_item ->> 'gallons')::numeric, (v_item ->> 'amount_cents')::bigint, coalesce((v_item ->> 'fee_cents')::bigint, 0),
            (v_item ->> 'odometer_mi')::numeric, public.verified_uid())
    on conflict on constraint fuel_card_lines_ref_key do nothing
    returning * into v_line;
    if v_line.id is null then
      v_duplicates := v_duplicates + 1;
      continue;
    end if;
    v_truck := case when v_item ->> 'truck_id' is null then null
                    else public.fuel_card_live_truck(p_org, (v_item ->> 'truck_id')::uuid) end;
    if v_truck is null then
      v_unmatched := v_unmatched + 1;
    else
      perform public.fuel_card_line_expense(v_line, v_truck);
      v_created := v_created + 1;
    end if;
    v_line := null;
  end loop;
  return pg_catalog.jsonb_build_object('import_id', v_import, 'created', v_created,
                                       'unmatched', v_unmatched, 'duplicates', v_duplicates);
exception
  -- A value the table refuses (a cast or a check) is a bad line, not a crash.
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
       or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'fuel_line_invalid';
end;
$$;

revoke all on function public.import_fuel_card_lines(uuid, text, jsonb) from public, anon;
grant execute on function public.import_fuel_card_lines(uuid, text, jsonb) to authenticated;

-- Every open line of a unit label becomes an expense of a live truck of the
-- room (accounting edit). Answers the number of expenses made; no open line
-- of that label, or a truck not live in the room, is fuel_unit_closed.
create or replace function public.assign_fuel_card_unit(p_org uuid, p_unit_label text, p_truck uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.fuel_card_lines;
  v_n integer := 0;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_unit_label is null or p_truck is null or public.fuel_card_live_truck(p_org, p_truck) is null then
    raise exception 'fuel_unit_closed';
  end if;
  for v_line in
    select * from public.fuel_card_lines l
     where l.organization_id = p_org and l.unit_label = p_unit_label
       and l.expense_id is null and l.archived_at is null
     order by l.occurred_on, l.id
       for update
  loop
    perform public.fuel_card_line_expense(v_line, p_truck);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'fuel_unit_closed';
  end if;
  return v_n;
end;
$$;

revoke all on function public.assign_fuel_card_unit(uuid, text, uuid) from public, anon;
grant execute on function public.assign_fuel_card_unit(uuid, text, uuid) to authenticated;

-- Every open line of a unit label is dismissed (archived), never an expense
-- (accounting edit). Answers the number of lines; none is fuel_unit_closed.
create or replace function public.dismiss_fuel_card_unit(p_org uuid, p_unit_label text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.fuel_card_lines l set archived_at = now()
   where l.organization_id = p_org and l.unit_label = p_unit_label
     and l.expense_id is null and l.archived_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'fuel_unit_closed';
  end if;
  return v_n;
end;
$$;

revoke all on function public.dismiss_fuel_card_unit(uuid, text) from public, anon;
grant execute on function public.dismiss_fuel_card_unit(uuid, text) to authenticated;

-- ── 5. audit_required_rights (0035's list plus the fuel card rows) ─────────

do $$
begin
  perform pg_catalog.set_config('tms.audit_rights_before_0043', coalesce((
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
      ('fleet_option', 'archive', 'admin', 'edit'), ('fleet_option', 'restore', 'admin', 'edit'),
      -- ── Room files (0035): src/lib/actions/room-files.ts, each owner's actions behind assertModule(<module>, "edit"):
      -- trucks, trailers, safety (accidents) and admin (the company's files: entity organization, id the room) ──
      ('truck', 'file_added', 'trucks', 'edit'), ('truck', 'file_removed', 'trucks', 'edit'),
      ('trailer', 'file_added', 'trailers', 'edit'), ('trailer', 'file_removed', 'trailers', 'edit'),
      ('accident', 'file_added', 'safety', 'edit'), ('accident', 'file_removed', 'safety', 'edit'),
      ('organization', 'file_added', 'admin', 'edit'), ('organization', 'file_removed', 'admin', 'edit'),
      -- ── Fuel card (0043): src/lib/actions/fuel-card.ts, every action behind assertModule("accounting", "edit"):
      -- an upload (the import's id), a unit's lines assigned to a truck (the truck) or dismissed (the room) ──
      ('fuel_import', 'import.applied', 'accounting', 'edit'),
      ('fuel_card_unit', 'assign', 'accounting', 'edit'), ('fuel_card_unit', 'dismiss', 'accounting', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 6. Self-tests inside this transaction ──────────────────────────────────

-- 6.1 Shapes, privileges and the audit list (nothing is written).
do $$
declare
  t text;
  v_before text[] := pg_catalog.string_to_array(nullif(pg_catalog.current_setting('tms.audit_rights_before_0043', true), ''), ';');
  v_after text[];
  v_added text[];
  v_want text[] := array['fuel_card_unit,assign,accounting,edit', 'fuel_card_unit,dismiss,accounting,edit',
                         'fuel_import,import.applied,accounting,edit'];
begin
  if has_table_privilege('authenticated', 'public.fuel_card_lines', 'insert')
     or has_table_privilege('authenticated', 'public.fuel_card_lines', 'update')
     or has_table_privilege('authenticated', 'public.fuel_card_lines', 'delete')
     or has_table_privilege('anon', 'public.fuel_card_lines', 'select')
     or not has_table_privilege('authenticated', 'public.fuel_card_lines', 'select') then
    raise exception '0043: fuel_card_lines privileges are wrong';
  end if;
  if has_column_privilege('authenticated', 'public.unit_expenses', 'source', 'insert')
     or has_column_privilege('authenticated', 'public.unit_expenses', 'external_ref', 'insert') then
    raise exception '0043: a client may write source or external_ref';
  end if;
  foreach t in array array['public.fuel_card_line_expense(public.fuel_card_lines, uuid)', 'public.fuel_card_live_truck(uuid, uuid)'] loop
    if has_function_privilege('authenticated', t, 'execute') or has_function_privilege('anon', t, 'execute') then
      raise exception '0043: a client may execute %', t;
    end if;
  end loop;
  foreach t in array array['public.import_fuel_card_lines(uuid, text, jsonb)', 'public.assign_fuel_card_unit(uuid, text, uuid)',
                           'public.dismiss_fuel_card_unit(uuid, text)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0043: execute on % is wrong', t;
    end if;
  end loop;
  if not exists (select 1 from pg_catalog.pg_class c where c.oid = 'public.fuel_card_lines'::pg_catalog.regclass and c.relrowsecurity) then
    raise exception '0043: fuel_card_lines without RLS';
  end if;

  select pg_catalog.array_agg(x.pair order by x.pair) into v_after
    from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
            from pg_catalog.regexp_matches(
                   (select p.prosrc from pg_catalog.pg_proc p
                     where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                   '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x;
  if coalesce(pg_catalog.cardinality(v_before), 0) < 100 then
    raise exception '0043: the audit list in force before this migration was not read (% rows)', pg_catalog.cardinality(v_before);
  end if;
  if exists (select 1 from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after))) then
    raise exception '0043: audit_required_rights lost rows: %',
      (select pg_catalog.string_agg(b.pair, '; ') from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after)));
  end if;
  select pg_catalog.array_agg(a.pair order by a.pair) into v_added
    from pg_catalog.unnest(v_after) a (pair) where not (a.pair = any (v_before));
  if v_added is distinct from v_want then
    raise exception '0043: audit_required_rights added % instead of %', v_added, v_want;
  end if;
end $$;

-- 6.2 Behaviour, undone by rolling back its inner block: a room with an
-- accounting editor and an accounting viewer, trucks 24 (live) and 77
-- (archived), one upload with a matched, an unmatched and a repeated line,
-- then assign and dismiss. Signing in sets request.jwt.claims for this
-- transaction only. Without the right to write auth.users and auth.sessions
-- the block is skipped with a warning (qa:rls covers the reads).
do $$
declare
  v_org uuid;
  v_editor uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_truck uuid;
  v_parked uuid;
  v_r jsonb;
  v_n integer;
  v_code text;
  v_lines jsonb;
begin
  if not (has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
          and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false)) then
    raise warning '0043: % cannot write auth.users and auth.sessions; the behaviour self-test is skipped', current_user;
    return;
  end if;
  begin
    insert into public.organizations (name) values ('0043 self-test') returning id into v_org;
    insert into auth.users (id, email, raw_user_meta_data) values
      (v_editor, '0043-editor-' || v_editor::text || '@example.invalid', '{"full_name": "Self-test Editor"}'::jsonb),
      (v_viewer, '0043-viewer-' || v_viewer::text || '@example.invalid', '{"full_name": "Self-test Viewer"}'::jsonb);
    insert into auth.sessions (id, user_id) values (v_editor, v_editor), (v_viewer, v_viewer);
    insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
      (v_org, v_editor, false, '{"accounting": "edit"}'::jsonb),
      (v_org, v_viewer, false, '{"accounting": "view"}'::jsonb);
    insert into public.trucks (organization_id, unit_number) values (v_org, '24') returning id into v_truck;
    insert into public.trucks (organization_id, unit_number, archived_at) values (v_org, '77', now()) returning id into v_parked;

    v_lines := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('external_ref', '9001:ULSD', 'occurred_on', public.room_today(v_org), 'kind', 'fuel',
        'unit_label', '024', 'vendor', 'TEST STOP 1', 'city', 'AMARILLO', 'state', 'TX', 'gallons', 100.5,
        'amount_cents', 45050, 'fee_cents', 50, 'truck_id', v_truck),
      pg_catalog.jsonb_build_object('external_ref', '9001:DEFD', 'occurred_on', public.room_today(v_org), 'kind', 'def',
        'unit_label', '77', 'gallons', 5, 'amount_cents', 2000, 'truck_id', v_parked),
      pg_catalog.jsonb_build_object('external_ref', '9002:ULSD', 'occurred_on', public.room_today(v_org), 'kind', 'fuel',
        'unit_label', '77', 'gallons', 50, 'amount_cents', 20000));

    -- The viewer is refused.
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_viewer, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_viewer)::text, true);
    v_code := null;
    begin
      perform public.import_fuel_card_lines(v_org, 'test.csv', v_lines);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from '42501 forbidden' then
      raise exception '0043 behaviour: the viewer''s import answered %', v_code;
    end if;

    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_editor, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_editor)::text, true);
    v_r := public.import_fuel_card_lines(v_org, 'test.csv', v_lines);
    if (v_r ->> 'created')::int <> 1 or (v_r ->> 'unmatched')::int <> 2 or (v_r ->> 'duplicates')::int <> 0 then
      raise exception '0043 behaviour: the first upload answered %', v_r;
    end if;
    if not exists (select 1 from public.unit_expenses e
                    where e.organization_id = v_org and e.source = 'fleetone' and e.external_ref = '9001:ULSD'
                      and e.truck_id = v_truck and e.amount_cents = 45050 and e.gallons = 100.5 and e.state = 'TX'
                      and e.notes = 'Fleet One · AMARILLO, TX · fee $0.50') then
      raise exception '0043 behaviour: the matched line''s expense is wrong: %',
        (select pg_catalog.to_jsonb(e) from public.unit_expenses e where e.organization_id = v_org);
    end if;
    v_r := public.import_fuel_card_lines(v_org, 'test.csv', v_lines);
    if (v_r ->> 'created')::int <> 0 or (v_r ->> 'unmatched')::int <> 0 or (v_r ->> 'duplicates')::int <> 3 then
      raise exception '0043 behaviour: the repeated upload answered %', v_r;
    end if;

    -- A bad line fails the whole call with fuel_line_invalid.
    v_code := null;
    begin
      perform public.import_fuel_card_lines(v_org, 'bad.csv', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('external_ref', '9003:ULSD', 'occurred_on', 'not a day', 'kind', 'fuel',
          'unit_label', '24', 'gallons', 1, 'amount_cents', 100)));
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 fuel_line_invalid' then
      raise exception '0043 behaviour: a bad day answered %', v_code;
    end if;

    -- An archived truck is refused; the live one takes both open lines of "77".
    v_code := null;
    begin
      perform public.assign_fuel_card_unit(v_org, '77', v_parked);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 fuel_unit_closed' then
      raise exception '0043 behaviour: assigning to an archived truck answered %', v_code;
    end if;
    v_n := public.assign_fuel_card_unit(v_org, '77', v_truck);
    if v_n <> 2 or exists (select 1 from public.fuel_card_lines l where l.organization_id = v_org and l.expense_id is null) then
      raise exception '0043 behaviour: assign answered % and left open lines', v_n;
    end if;
    v_code := null;
    begin
      perform public.dismiss_fuel_card_unit(v_org, '77');
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 fuel_unit_closed' then
      raise exception '0043 behaviour: dismissing a closed unit answered %', v_code;
    end if;

    perform pg_catalog.set_config('request.jwt.claims', '', true);
    raise exception '0043 self-test: undo';
  exception when raise_exception then
    if sqlerrm is distinct from '0043 self-test: undo' then
      raise;
    end if;
  end;
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.organizations o where o.name = '0043 self-test')
     or exists (select 1 from auth.users u where u.id in (v_editor, v_viewer)) then
    raise exception '0043: the behaviour self-test left something behind';
  end if;
end $$;

commit;
