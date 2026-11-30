-- 0032. Fleet feedback, first round (feedback of 2026-11-29, items 4, 5, 6, 7).
--
-- No earlier migration is edited. What this adds:
--
--   1. fleet_options: the room's own trailer types and ownership names, kept by
--      a room admin in Settings › Fleet lists (decision 116: a list of the
--      room, not free text). A name is unique per room and kind among live
--      options; an archived option leaves the pickers, the units that have it
--      keep it. Every member who sees trucks or trailers reads the list.
--   2. trailers.equipment_type takes 'step_deck' (a preset) and 'custom'; the
--      custom type is trailers.equipment_type_option_id. trucks.ownership and
--      trailers.ownership take 'custom'; the custom name is ownership_option_id.
--      'custom' is set exactly when the option id is (a check per pair). The
--      option is of the room (composite foreign key) and of the right kind,
--      and a unit picks only a live one (guard_unit_fleet_options); keeping an
--      option that was archived later is allowed.
--   3. trucks.registration_no_expiry and trailers.registration_no_expiry: the
--      registration does not expire (a permanent plate), so the date is empty
--      on purpose and the form no longer asks for a date 30 years ahead. Every
--      expiry check already skips an empty date, so nothing else changes.
--   4. trucks.eld_mac_address (six pairs of hex digits, upper case, colons)
--      and trucks.toll_device_number (the iPass or E-ZPass transponder number);
--      each is unique per room among live trucks.
--   5. Column grants: the new columns are added to the client's insert and
--      update lists of trucks and trailers (0002, 0003).
--   6. audit_required_rights gains ('fleet_option', create | update | archive |
--      restore) at admin:edit (the list in force, 0031's, plus these four).
--   7. stats_fleet_ownership (0011) returns the own name of a 'custom' unit as
--      option_label (null for a preset), so Stats › Fleet draws one series per
--      name. The return type changes, so the function is dropped and created
--      again with 0011's grants; the body is 0011's plus the label.

begin;

-- ── 1. fleet_options ───────────────────────────────────────────────────────

create table public.fleet_options (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('trailer_type', 'ownership')),
  label text not null check (label = btrim(label) and length(label) between 1 and 40),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of the composite foreign keys (organization_id, *_option_id) from trucks and trailers.
  unique (organization_id, id)
);

create unique index fleet_options_label_active_key
  on public.fleet_options (organization_id, kind, lower(label)) where archived_at is null;
create index fleet_options_org_kind_idx on public.fleet_options (organization_id, kind, label);

create trigger fleet_options_set_updated_at
  before update on public.fleet_options
  for each row execute function public.set_updated_at();
create trigger fleet_options_prevent_org_change
  before update on public.fleet_options
  for each row execute function public.prevent_org_change();

-- The kind is the option's meaning: a trailer type never becomes an ownership name.
create or replace function public.guard_fleet_option_kind()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'fleet_option_kind_locked';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_fleet_option_kind() from public, anon, authenticated;
create trigger fleet_options_kind_locked
  before update of kind on public.fleet_options
  for each row execute function public.guard_fleet_option_kind();

alter table public.fleet_options enable row level security;

create policy "fleet_options select" on public.fleet_options
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks'))
         or organization_id in (select public.module_org_ids('trailers'))
         or organization_id in (select public.admin_org_ids()));
create policy "fleet_options insert" on public.fleet_options
  for insert to authenticated
  with check (organization_id in (select public.admin_org_ids()));
create policy "fleet_options update" on public.fleet_options
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

revoke all on table public.fleet_options from public, anon, authenticated;
grant select on table public.fleet_options to authenticated;
grant insert (organization_id, kind, label) on table public.fleet_options to authenticated;
grant update (label, archived_at) on table public.fleet_options to authenticated;
grant all on table public.fleet_options to service_role;

-- ── 2. Custom trailer type and ownership ───────────────────────────────────

alter table public.trailers drop constraint trailers_equipment_type_check;
alter table public.trailers add constraint trailers_equipment_type_check check (equipment_type in (
  'dry_van', 'reefer', 'flatbed', 'step_deck', 'other', 'custom'
));
alter table public.trailers drop constraint trailers_ownership_check;
alter table public.trailers add constraint trailers_ownership_check check (ownership in (
  'owned', 'financed', 'operating_lease', 'trip_lease', 'owner_operator', 'custom'
));
alter table public.trucks drop constraint trucks_ownership_check;
alter table public.trucks add constraint trucks_ownership_check check (ownership in (
  'owned', 'financed', 'operating_lease', 'trip_lease', 'owner_operator', 'custom'
));

alter table public.trailers
  add column equipment_type_option_id uuid,
  add column ownership_option_id uuid,
  add constraint trailers_equipment_type_option_fk foreign key (organization_id, equipment_type_option_id)
    references public.fleet_options (organization_id, id),
  add constraint trailers_ownership_option_fk foreign key (organization_id, ownership_option_id)
    references public.fleet_options (organization_id, id),
  add constraint trailers_equipment_type_custom check ((equipment_type = 'custom') = (equipment_type_option_id is not null)),
  add constraint trailers_ownership_custom check ((ownership = 'custom') = (ownership_option_id is not null));

alter table public.trucks
  add column ownership_option_id uuid,
  add constraint trucks_ownership_option_fk foreign key (organization_id, ownership_option_id)
    references public.fleet_options (organization_id, id),
  add constraint trucks_ownership_custom check ((ownership = 'custom') = (ownership_option_id is not null));

create index trailers_equipment_type_option_idx on public.trailers (organization_id, equipment_type_option_id)
  where equipment_type_option_id is not null;
create index trailers_ownership_option_idx on public.trailers (organization_id, ownership_option_id)
  where ownership_option_id is not null;
create index trucks_ownership_option_idx on public.trucks (organization_id, ownership_option_id)
  where ownership_option_id is not null;

-- A unit picks a live option of the right kind. Runs as definer: the check must
-- see the option whatever the caller's rights on fleet_options; it reads only
-- the unit's own room.
create or replace function public.guard_unit_fleet_options()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_type uuid;
  v_kind text;
  v_archived timestamptz;
begin
  -- PL/pgSQL does not short-circuit: a truck has no equipment_type_option_id, so the
  -- trailer's column is read only on trailers, and OLD only on an update.
  if tg_table_name = 'trailers' then
    v_type := new.equipment_type_option_id;
    if tg_op = 'UPDATE' then
      if v_type is not distinct from old.equipment_type_option_id then
        v_type := null;
      end if;
    end if;
    if v_type is not null then
      select o.kind, o.archived_at into v_kind, v_archived
        from public.fleet_options o where o.organization_id = new.organization_id and o.id = v_type;
      if v_kind is distinct from 'trailer_type' then
        raise exception 'fleet_option_wrong_kind' using detail = 'equipment_type';
      end if;
      if v_archived is not null then
        raise exception 'fleet_option_archived' using detail = 'equipment_type';
      end if;
    end if;
  end if;
  v_type := new.ownership_option_id;
  if tg_op = 'UPDATE' then
    if v_type is not distinct from old.ownership_option_id then
      v_type := null;
    end if;
  end if;
  if v_type is not null then
    select o.kind, o.archived_at into v_kind, v_archived
      from public.fleet_options o where o.organization_id = new.organization_id and o.id = v_type;
    if v_kind is distinct from 'ownership' then
      raise exception 'fleet_option_wrong_kind' using detail = 'ownership';
    end if;
    if v_archived is not null then
      raise exception 'fleet_option_archived' using detail = 'ownership';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_unit_fleet_options() from public, anon, authenticated;

create trigger trailers_fleet_options
  before insert or update of equipment_type_option_id, ownership_option_id on public.trailers
  for each row execute function public.guard_unit_fleet_options();
create trigger trucks_fleet_options
  before insert or update of ownership_option_id on public.trucks
  for each row execute function public.guard_unit_fleet_options();

-- ── 3. Registration without an expiry date ─────────────────────────────────

alter table public.trucks
  add column registration_no_expiry boolean not null default false,
  add constraint trucks_registration_no_expiry check (not registration_no_expiry or registration_expires_on is null);
alter table public.trailers
  add column registration_no_expiry boolean not null default false,
  add constraint trailers_registration_no_expiry check (not registration_no_expiry or registration_expires_on is null);

-- ── 4. ELD MAC address and toll device of a truck ──────────────────────────

alter table public.trucks
  add column eld_mac_address text check (eld_mac_address ~ '^[0-9A-F]{2}(:[0-9A-F]{2}){5}$'),
  add column toll_device_number text check (toll_device_number = btrim(toll_device_number)
    and toll_device_number ~ '^[A-Z0-9-]{1,30}$');

create unique index trucks_eld_mac_address_active_key
  on public.trucks (organization_id, eld_mac_address) where archived_at is null and eld_mac_address is not null;
create unique index trucks_toll_device_number_active_key
  on public.trucks (organization_id, toll_device_number) where archived_at is null and toll_device_number is not null;

-- ── 5. Column grants ───────────────────────────────────────────────────────

grant insert (ownership_option_id, registration_no_expiry, eld_mac_address, toll_device_number)
  on table public.trucks to authenticated;
grant update (ownership_option_id, registration_no_expiry, eld_mac_address, toll_device_number)
  on table public.trucks to authenticated;
grant insert (equipment_type_option_id, ownership_option_id, registration_no_expiry)
  on table public.trailers to authenticated;
grant update (equipment_type_option_id, ownership_option_id, registration_no_expiry)
  on table public.trailers to authenticated;

-- ── 6. audit_required_rights (0031's list plus fleet_option) ───────────────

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

-- ── 7. stats_fleet_ownership with the own ownership name ──────────────────

drop function public.stats_fleet_ownership(uuid, date, date);
create function public.stats_fleet_ownership(p_org uuid, p_from date, p_to date)
returns table (month_start date, unit_type text, ownership text, option_label text, units int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_first date;
  v_last date;
  v_tz text;
begin
  select b.o_first, b.o_last into v_first, v_last from public.report_period(p_org, p_from, p_to) b;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  return query
    with mo as (
      select g::date as ms, ((g + interval '1 month')::timestamp at time zone v_tz) as end_at
        from pg_catalog.generate_series(pg_catalog.date_trunc('month', v_first::timestamp), pg_catalog.date_trunc('month', v_last::timestamp), interval '1 month') g
    ), u as (
      select 'truck'::text as t, x.ownership as own, x.ownership_option_id as opt, x.created_at as c, x.archived_at as a
        from public.trucks x where x.organization_id = p_org
      union all
      select 'trailer'::text, y.ownership, y.ownership_option_id, y.created_at, y.archived_at
        from public.trailers y where y.organization_id = p_org
    )
    select mo.ms, u.t, u.own, f.label, pg_catalog.count(*)::int
      from mo
      join u on u.c < mo.end_at and (u.a is null or u.a >= mo.end_at)
      left join public.fleet_options f on f.organization_id = p_org and f.id = u.opt
     group by 1, 2, 3, 4
     order by 1, 2, 3, 4;
end;
$$;
revoke all on function public.stats_fleet_ownership(uuid, date, date) from public, anon, authenticated;
grant execute on function public.stats_fleet_ownership(uuid, date, date) to authenticated;

-- ── 8. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  v_org uuid;
  v_other uuid;
  v_type uuid;
  v_own uuid;
  v_foreign uuid;
  v_old uuid;
  v_trailer uuid;
  v_truck uuid;
  v_failed boolean;
  c text;
begin
  if (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('fleet_option', 'create') x) <> array['admin:edit']
     or (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('fleet_option', 'restore') x) <> array['admin:edit']
     or not exists (select 1 from public.audit_required_rights('load_import', 'import.undone'))
     or not exists (select 1 from public.audit_required_rights('truck', 'update')) then
    raise exception '0032: audit_required_rights answers wrongly';
  end if;
  if has_table_privilege('anon', 'public.fleet_options', 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', 'public.fleet_options', 'delete,truncate,references,trigger') then
    raise exception '0032: a client role has a privilege it must not have on fleet_options';
  end if;
  foreach c in array array['id', 'organization_id', 'kind', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.fleet_options', c, 'update') then
      raise exception '0032: authenticated may update fleet_options.%', c;
    end if;
  end loop;
  foreach c in array array['ownership_option_id', 'registration_no_expiry', 'eld_mac_address', 'toll_device_number'] loop
    if not has_column_privilege('authenticated', 'public.trucks', c, 'insert')
       or not has_column_privilege('authenticated', 'public.trucks', c, 'update') then
      raise exception '0032: authenticated cannot write trucks.%', c;
    end if;
  end loop;
  foreach c in array array['equipment_type_option_id', 'ownership_option_id', 'registration_no_expiry'] loop
    if not has_column_privilege('authenticated', 'public.trailers', c, 'insert')
       or not has_column_privilege('authenticated', 'public.trailers', c, 'update') then
      raise exception '0032: authenticated cannot write trailers.%', c;
    end if;
  end loop;

  insert into public.organizations (name) values ('0032 check') returning id into v_org;
  insert into public.organizations (name) values ('0032 other') returning id into v_other;
  insert into public.fleet_options (organization_id, kind, label) values (v_org, 'trailer_type', 'Conestoga') returning id into v_type;
  insert into public.fleet_options (organization_id, kind, label) values (v_org, 'ownership', 'Leased from a partner') returning id into v_own;
  insert into public.fleet_options (organization_id, kind, label) values (v_other, 'ownership', 'Other room') returning id into v_foreign;
  insert into public.fleet_options (organization_id, kind, label, archived_at) values (v_org, 'ownership', 'Old lease', now()) returning id into v_old;

  -- A name is unique per room and kind, case-insensitively, among live options.
  begin
    insert into public.fleet_options (organization_id, kind, label) values (v_org, 'trailer_type', 'conestoga');
    v_failed := false;
  exception when unique_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: a duplicate trailer type name was accepted'; end if;

  insert into public.trailers (organization_id, unit_number, equipment_type, equipment_type_option_id, ownership, ownership_option_id)
    values (v_org, 'T0032', 'custom', v_type, 'custom', v_own) returning id into v_trailer;
  insert into public.trailers (organization_id, unit_number, equipment_type) values (v_org, 'T0032SD', 'step_deck');

  -- 'custom' goes with the option id and only with it.
  begin
    insert into public.trailers (organization_id, unit_number, equipment_type) values (v_org, 'T0032X', 'custom');
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: a custom trailer type without an option was accepted'; end if;

  -- Wrong kind, another room's option, an archived option: refused.
  begin
    insert into public.trucks (organization_id, unit_number, ownership, ownership_option_id) values (v_org, 'U0032A', 'custom', v_type);
    v_failed := false;
  exception when raise_exception then v_failed := sqlerrm = 'fleet_option_wrong_kind';
  end;
  if not v_failed then raise exception '0032: a trailer type was accepted as an ownership name'; end if;
  begin
    insert into public.trucks (organization_id, unit_number, ownership, ownership_option_id) values (v_org, 'U0032B', 'custom', v_foreign);
    v_failed := false;
  -- The guard runs before the foreign key: it does not find the option in the room.
  exception when raise_exception or foreign_key_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: another room''s option was accepted'; end if;
  begin
    insert into public.trucks (organization_id, unit_number, ownership, ownership_option_id) values (v_org, 'U0032C', 'custom', v_old);
    v_failed := false;
  exception when raise_exception then v_failed := sqlerrm = 'fleet_option_archived';
  end;
  if not v_failed then raise exception '0032: an archived option was accepted'; end if;

  -- A unit keeps an option archived after it was picked; an unrelated update still saves.
  update public.fleet_options set archived_at = now() where id = v_own;
  update public.trailers set notes = 'kept' where id = v_trailer;
  begin
    update public.fleet_options set kind = 'trailer_type' where id = v_own;
    v_failed := false;
  exception when raise_exception then v_failed := sqlerrm = 'fleet_option_kind_locked';
  end;
  if not v_failed then raise exception '0032: an option changed its kind'; end if;

  -- No expiry and a date do not go together; MAC and toll device formats and uniqueness.
  insert into public.trucks (organization_id, unit_number, registration_no_expiry, eld_mac_address, toll_device_number)
    values (v_org, 'U0032', true, '00:1A:2B:3C:4D:5E', '0140000001') returning id into v_truck;
  begin
    update public.trucks set registration_expires_on = current_date where id = v_truck;
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: a no-expiry registration took a date'; end if;
  begin
    insert into public.trucks (organization_id, unit_number, eld_mac_address) values (v_org, 'U0032D', '00-1a-2b-3c-4d-5e');
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: a malformed MAC address was accepted'; end if;
  begin
    insert into public.trucks (organization_id, unit_number, toll_device_number) values (v_org, 'U0032E', '0140000001');
    v_failed := false;
  exception when unique_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0032: one toll device on two trucks was accepted'; end if;

  begin
    v_failed := false;
    perform * from public.stats_fleet_ownership(gen_random_uuid(), '2030-01-01', '2030-12-31');
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception '0032: stats_fleet_ownership answered without a caller'; end if;
  if has_function_privilege('anon', 'public.stats_fleet_ownership(uuid, date, date)', 'execute')
     or not has_function_privilege('authenticated', 'public.stats_fleet_ownership(uuid, date, date)', 'execute') then
    raise exception '0032: wrong execute grants on stats_fleet_ownership';
  end if;

  delete from public.trucks where organization_id in (v_org, v_other);
  delete from public.trailers where organization_id in (v_org, v_other);
  delete from public.fleet_options where organization_id in (v_org, v_other);
  delete from public.organizations where id in (v_org, v_other);
end $$;

commit;
