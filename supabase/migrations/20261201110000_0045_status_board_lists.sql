-- 0045: status changes, Fleet board layout, Fleet lists order (spec 2026-12-01,
-- group 2: points 17, 18, 15; decisions 354, 355, 370). Additive only.
--
--   1. fleet_board_layout: the room's hand choice (hide or show) and order of a
--      truck on the Fleet board. A separate table, so a move never touches
--      trucks.updated_at (an open truck form would turn stale).
--   2. fleet_list_entries: the room's order of the Fleet lists names (built-in
--      presets and its own options) and which presets are hidden in forms.
--   3. user_table_prefs.settings: a user's page size and the loose-trailers toggle.
--   4. fleet_board re-created as in 0042 with board_hidden, board_hidden_by_hand
--      and board_position appended.
--   5. move_fleet_board_unit(truck, 'up'|'down'|'top'): renumbers the room's board.

begin;

-- ── 1. fleet_board_layout ──────────────────────────────────────────────────

create table public.fleet_board_layout (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  hidden boolean,
  position integer check (position is null or position > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, truck_id),
  foreign key (organization_id, truck_id) references public.trucks (organization_id, id) on delete cascade
);

create trigger fleet_board_layout_set_updated_at
  before update on public.fleet_board_layout
  for each row execute function public.set_updated_at();
create trigger fleet_board_layout_prevent_org_change
  before update on public.fleet_board_layout
  for each row execute function public.prevent_org_change();

alter table public.fleet_board_layout enable row level security;

create policy "fleet_board_layout select" on public.fleet_board_layout
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks')));
create policy "fleet_board_layout insert" on public.fleet_board_layout
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('trucks')));
create policy "fleet_board_layout update" on public.fleet_board_layout
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('trucks')))
  with check (organization_id in (select public.edit_org_ids('trucks')));

revoke all on table public.fleet_board_layout from public, anon, authenticated;
grant select on table public.fleet_board_layout to authenticated;
grant insert (organization_id, truck_id, hidden, position) on table public.fleet_board_layout to authenticated;
grant update (hidden, position) on table public.fleet_board_layout to authenticated;
grant all on table public.fleet_board_layout to service_role;

-- ── 2. fleet_list_entries ──────────────────────────────────────────────────

create table public.fleet_list_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('trailer_type', 'ownership')),
  entry text not null check (length(entry) between 1 and 80),
  position integer not null check (position > 0),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, kind, entry),
  -- Only a built-in name is hidden; a room's own name is archived instead.
  check (not (hidden and entry like 'option:%'))
);

create trigger fleet_list_entries_set_updated_at
  before update on public.fleet_list_entries
  for each row execute function public.set_updated_at();
create trigger fleet_list_entries_prevent_org_change
  before update on public.fleet_list_entries
  for each row execute function public.prevent_org_change();

alter table public.fleet_list_entries enable row level security;

-- Read by whoever reads the fleet_options (the pickers); written by admins, as the options.
create policy "fleet_list_entries select" on public.fleet_list_entries
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks'))
         or organization_id in (select public.module_org_ids('trailers'))
         or organization_id in (select public.admin_org_ids()));
create policy "fleet_list_entries insert" on public.fleet_list_entries
  for insert to authenticated
  with check (organization_id in (select public.admin_org_ids()));
create policy "fleet_list_entries update" on public.fleet_list_entries
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

revoke all on table public.fleet_list_entries from public, anon, authenticated;
grant select on table public.fleet_list_entries to authenticated;
grant insert (organization_id, kind, entry, position, hidden) on table public.fleet_list_entries to authenticated;
grant update (position, hidden) on table public.fleet_list_entries to authenticated;
grant all on table public.fleet_list_entries to service_role;

-- ── 3. user_table_prefs.settings ───────────────────────────────────────────

alter table public.user_table_prefs add column settings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(settings) = 'object');
grant insert (settings) on table public.user_table_prefs to authenticated;
grant update (settings) on table public.user_table_prefs to authenticated;

-- ── 4. fleet_board with the layout ─────────────────────────────────────────

create or replace view public.fleet_board with (security_invoker = true) as
select
  tr.id,
  tr.organization_id,
  tr.unit_number,
  tr.plate_number,
  tr.plate_state,
  tr.status,
  tr.ownership,
  tro.label as ownership_label,
  tr.vendor,
  tr.notes,
  tr.safety_notes,
  null::timestamptz as archived_at,
  (ea.id is not null) as has_driver,
  coalesce(tr.ownership = 'owner_operator' or d.driver_type = 'owner_operator', false) as is_owner_operator,
  d.id as driver_id,
  case when d.id is null then null else d.first_name || ' ' || d.last_name end as driver_name,
  d.phone as driver_phone,
  d.driver_type,
  tl.id as trailer_id,
  tl.unit_number as trailer_unit,
  tl.plate_number as trailer_plate,
  tl.equipment_type as trailer_equipment_type,
  tlt.label as trailer_type_label,
  tl.ownership as trailer_ownership,
  tlo.label as trailer_ownership_label,
  (select count(*)::int
     from public.repair_orders ro
    where ro.organization_id = tr.organization_id
      and ro.archived_at is null
      and ro.status not in ('completed', 'cancelled')
      and (ro.truck_id = tr.id or ro.trailer_id = tl.id)) as open_repairs,
  array_remove(array[
    case when tr.annual_inspection_expires_on <= x.today + 30 then 'truck_inspection' end,
    case when tr.registration_expires_on <= x.today + 30 then 'truck_registration' end,
    case when tl.annual_inspection_expires_on <= x.today + 30 then 'trailer_inspection' end,
    case when tl.registration_expires_on <= x.today + 30 then 'trailer_registration' end,
    case when d.cdl_expires_on <= x.today + 30 then 'driver_cdl' end,
    case when d.medical_card_expires_on <= x.today + 30 then 'driver_medical' end
  ]::text[], null) as papers_due,
  cd.id as co_driver_id, -- 0042
  case when cd.id is null then null else cd.first_name || ' ' || cd.last_name end as co_driver_name, -- 0042
  cd.phone as co_driver_phone, -- 0042
  coalesce(fl.hidden, tr.status in ('inactive', 'for_sale')) as board_hidden, -- 0045
  (fl.hidden is not null) as board_hidden_by_hand, -- 0045
  fl.position as board_position -- 0045
from public.trucks tr
join public.organizations o on o.id = tr.organization_id
cross join lateral (select (now() at time zone o.timezone)::date as today) x
left join public.fleet_options tro
  on tro.organization_id = tr.organization_id and tro.id = tr.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tr.organization_id and ea.truck_id = tr.id and ea.asset_type = 'truck' and ea.ended_at is null
     and ea.seat = 'primary' -- 0042
left join public.drivers d
  on d.organization_id = tr.organization_id and d.id = ea.driver_id
left join public.equipment_assignments ta
  on ta.organization_id = tr.organization_id and ta.driver_id = ea.driver_id and ta.asset_type = 'trailer' and ta.ended_at is null
left join public.trailers tl
  on tl.organization_id = tr.organization_id and tl.id = ta.trailer_id
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.equipment_assignments ca -- 0042: the co seat
  on ca.organization_id = tr.organization_id and ca.truck_id = tr.id and ca.asset_type = 'truck' and ca.ended_at is null
     and ca.seat = 'co'
left join public.drivers cd -- 0042
  on cd.organization_id = tr.organization_id and cd.id = ca.driver_id
left join public.fleet_board_layout fl -- 0045
  on fl.organization_id = tr.organization_id and fl.truck_id = tr.id
where tr.archived_at is null;

-- ── 5. move_fleet_board_unit ───────────────────────────────────────────────

-- Runs as the caller (RLS applies): the truck must be visible, and the upsert
-- needs trucks edit in its room. The order is the board's: the live trucks that
-- are not hidden on the board (same rule as fleet_board.board_hidden) by
-- position (nulls last), unit number, id; every one of them gets a position
-- 10, 20, 30... so later moves are one renumbering. A hidden truck is not in
-- the order: moving it is invalid_input (22023).
create or replace function public.move_fleet_board_unit(p_truck uuid, p_to text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_org uuid;
  v_ids uuid[];
  v_i int;
begin
  if p_to is null or p_to not in ('up', 'down', 'top') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select t.organization_id into v_org from public.trucks t where t.id = p_truck and t.archived_at is null;
  if v_org is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select array_agg(t.id order by fl.position nulls last, t.unit_number, t.id) into v_ids
    from public.trucks t
    left join public.fleet_board_layout fl on fl.organization_id = t.organization_id and fl.truck_id = t.id
   where t.organization_id = v_org and t.archived_at is null
     and not coalesce(fl.hidden, t.status in ('inactive', 'for_sale'));
  v_i := array_position(v_ids, p_truck);
  if v_i is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_to = 'top' and v_i > 1 then
    v_ids := array[p_truck] || v_ids[1:v_i - 1] || v_ids[v_i + 1:];
  elsif p_to = 'up' and v_i > 1 then
    v_ids := v_ids[1:v_i - 2] || array[p_truck, v_ids[v_i - 1]] || v_ids[v_i + 1:];
  elsif p_to = 'down' and v_i < array_length(v_ids, 1) then
    v_ids := v_ids[1:v_i - 1] || array[v_ids[v_i + 1], p_truck] || v_ids[v_i + 2:];
  end if;
  insert into public.fleet_board_layout (organization_id, truck_id, position)
  select v_org, x.id, (x.n * 10)::int
    from unnest(v_ids) with ordinality as x(id, n)
  on conflict (organization_id, truck_id) do update set position = excluded.position
    where public.fleet_board_layout.position is distinct from excluded.position;
end;
$$;

revoke all on function public.move_fleet_board_unit(uuid, text) from public, anon, authenticated;
grant execute on function public.move_fleet_board_unit(uuid, text) to authenticated, service_role;

-- ── 6. Self-checks ─────────────────────────────────────────────────────────

do $$
declare
  v_org uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_ids uuid[];
begin
  if not exists (select 1 from pg_class c where c.oid = 'public.fleet_board'::regclass
                 and c.reloptions @> array['security_invoker=true']
                 and not c.reloptions @> array['security_barrier=true']) then
    raise exception '0045: fleet_board must be security_invoker without security_barrier';
  end if;
  if has_table_privilege('authenticated', 'public.fleet_board', 'insert,update,delete,truncate')
     or not has_table_privilege('authenticated', 'public.fleet_board', 'select') then
    raise exception '0045: wrong privileges on fleet_board';
  end if;
  if not has_column_privilege('authenticated', 'public.user_table_prefs', 'settings', 'update') then
    raise exception '0045: authenticated cannot update user_table_prefs.settings';
  end if;

  -- The renumbering, as the migration owner (RLS does not apply to it).
  insert into public.organizations (name) values ('0045 check') returning id into v_org;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'A1') returning id into v_a;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'B2') returning id into v_b;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'C3') returning id into v_c;
  perform public.move_fleet_board_unit(v_c, 'top');
  select array_agg(truck_id order by position) into v_ids from public.fleet_board_layout where organization_id = v_org;
  if v_ids is distinct from array[v_c, v_a, v_b] then
    raise exception '0045: top gave %', v_ids;
  end if;
  perform public.move_fleet_board_unit(v_b, 'up');
  perform public.move_fleet_board_unit(v_c, 'down');
  select array_agg(truck_id order by position) into v_ids from public.fleet_board_layout where organization_id = v_org;
  if v_ids is distinct from array[v_b, v_c, v_a] then
    raise exception '0045: up/down gave %', v_ids;
  end if;
  update public.trucks set status = 'inactive' where id = v_c;
  if not (select board_hidden and not board_hidden_by_hand from public.fleet_board where id = v_c) then
    raise exception '0045: an inactive truck must be hidden by its status';
  end if;
  begin
    perform public.move_fleet_board_unit(v_c, 'up');
    raise exception '0045: a hidden truck must not be movable';
  exception when sqlstate '22023' then
    null;
  end;
  insert into public.fleet_board_layout (organization_id, truck_id, hidden) values (v_org, v_c, false)
    on conflict (organization_id, truck_id) do update set hidden = excluded.hidden;
  if (select board_hidden or not board_hidden_by_hand from public.fleet_board where id = v_c) then
    raise exception '0045: the hand choice must win over the status';
  end if;
  delete from public.organizations where id = v_org;
end;
$$;

-- ── Audit rights: 0044's list plus the board and fleet list rows ─────────────

do $$
begin
  perform pg_catalog.set_config('tms.audit_rights_before_0045', coalesce((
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
      ('fuel_card_unit', 'assign', 'accounting', 'edit'), ('fuel_card_unit', 'dismiss', 'accounting', 'edit'),
      -- ── Route miles (0044), behind assertModule("loads", "edit"): a place from an Apple suggestion
      -- (src/lib/actions/load-pickers.ts, id = the place) and the typed actual miles (src/lib/actions/loads.ts) ──
      ('place', 'created_from_suggestion', 'loads', 'edit'),
      ('load', 'actual_miles', 'loads', 'edit'),
      -- ── Status, board and lists (0045): the board's hiding and order (src/lib/actions/fleet-board.ts, behind
      -- assertModule("trucks", "edit"), id = the truck) and a fleet list's order (src/lib/actions/fleet-options.ts,
      -- behind assertModule("admin", "edit"), id = the room) ──
      ('truck', 'board_visibility', 'trucks', 'edit'), ('truck', 'board_order', 'trucks', 'edit'),
      ('fleet_option', 'reorder', 'admin', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- The audit list: 0044's rows kept, exactly the three rows of this migration added.
do $$
declare
  v_before text[] := pg_catalog.string_to_array(nullif(pg_catalog.current_setting('tms.audit_rights_before_0045', true), ''), ';');
  v_after text[];
  v_added text[];
  v_want text[] := array['fleet_option,reorder,admin,edit', 'truck,board_order,trucks,edit', 'truck,board_visibility,trucks,edit'];
begin
  select pg_catalog.array_agg(x.pair order by x.pair) into v_after
    from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
            from pg_catalog.regexp_matches(
                   (select p.prosrc from pg_catalog.pg_proc p
                     where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                   '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x;
  if coalesce(pg_catalog.cardinality(v_before), 0) < 100 then
    raise exception '0045: the audit list in force before this migration was not read (% rows)', pg_catalog.cardinality(v_before);
  end if;
  if exists (select 1 from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after))) then
    raise exception '0045: audit_required_rights lost rows: %',
      (select pg_catalog.string_agg(b.pair, '; ') from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after)));
  end if;
  select pg_catalog.array_agg(a.pair order by a.pair) into v_added
    from pg_catalog.unnest(v_after) a (pair) where not (a.pair = any (v_before));
  if v_added is distinct from v_want then
    raise exception '0045: audit_required_rights added % instead of %', v_added, v_want;
  end if;
end $$;

commit;
