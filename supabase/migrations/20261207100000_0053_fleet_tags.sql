-- 0053: Fleet tags and a locked board order (spec 2026-12-07 fleet tags and layout;
-- decisions 487, 488, 489). Additive only.
--
--   1. truck_tags: the room's own tags (a short name and a palette colour). Read by
--      trucks viewers, written by trucks editors; archived, never deleted.
--   2. truck_tag_links: which tags a truck carries. A removed tag is an archived
--      link; adding it again revives the same row.
--   3. fleet_board re-created as in 0045 with tag_ids and tags appended.
--   4. place_fleet_board_unit(truck, target, after): drop a truck before or after
--      another; takes the room's board lock, so two people dragging at once land
--      in turn. move_fleet_board_unit takes the same lock.
--   5. audit_required_rights: 0052's list plus the tag actions.

begin;

-- ── 1. truck_tags ──────────────────────────────────────────────────────────

create table public.truck_tags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 24),
  color text not null check (color in ('blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'violet', 'gray')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

-- A live name is unique in its room whatever its case; an archived tag frees its name.
create unique index truck_tags_live_name on public.truck_tags (organization_id, lower(name)) where archived_at is null;

create trigger truck_tags_set_updated_at
  before update on public.truck_tags
  for each row execute function public.set_updated_at();
create trigger truck_tags_prevent_org_change
  before update on public.truck_tags
  for each row execute function public.prevent_org_change();

alter table public.truck_tags enable row level security;

create policy "truck_tags select" on public.truck_tags
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks')));
create policy "truck_tags insert" on public.truck_tags
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('trucks')));
create policy "truck_tags update" on public.truck_tags
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('trucks')))
  with check (organization_id in (select public.edit_org_ids('trucks')));

revoke all on table public.truck_tags from public, anon, authenticated;
grant select on table public.truck_tags to authenticated;
grant insert (organization_id, name, color) on table public.truck_tags to authenticated;
grant update (name, color, archived_at) on table public.truck_tags to authenticated;
grant all on table public.truck_tags to service_role;

-- ── 2. truck_tag_links ─────────────────────────────────────────────────────

create table public.truck_tag_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  tag_id uuid not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, truck_id, tag_id),
  foreign key (organization_id, truck_id) references public.trucks (organization_id, id) on delete cascade,
  foreign key (organization_id, tag_id) references public.truck_tags (organization_id, id) on delete cascade
);

create index truck_tag_links_tag on public.truck_tag_links (organization_id, tag_id) where archived_at is null;

create trigger truck_tag_links_set_updated_at
  before update on public.truck_tag_links
  for each row execute function public.set_updated_at();
create trigger truck_tag_links_prevent_org_change
  before update on public.truck_tag_links
  for each row execute function public.prevent_org_change();

alter table public.truck_tag_links enable row level security;

create policy "truck_tag_links select" on public.truck_tag_links
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks')));
create policy "truck_tag_links insert" on public.truck_tag_links
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('trucks')));
create policy "truck_tag_links update" on public.truck_tag_links
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('trucks')))
  with check (organization_id in (select public.edit_org_ids('trucks')));

revoke all on table public.truck_tag_links from public, anon, authenticated;
grant select on table public.truck_tag_links to authenticated;
grant insert (organization_id, truck_id, tag_id) on table public.truck_tag_links to authenticated;
grant update (archived_at) on table public.truck_tag_links to authenticated;
grant all on table public.truck_tag_links to service_role;

-- ── 3. fleet_board with the tags ───────────────────────────────────────────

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
  fl.position as board_position, -- 0045
  coalesce(tg.ids, '{}'::uuid[]) as tag_ids, -- 0053
  coalesce(tg.list, '[]'::jsonb) as tags -- 0053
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
left join lateral ( -- 0053: the truck's live tags by name
  select array_agg(t.id order by lower(t.name), t.id) as ids,
         jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'color', t.color) order by lower(t.name), t.id) as list
    from public.truck_tag_links k
    join public.truck_tags t on t.organization_id = k.organization_id and t.id = k.tag_id and t.archived_at is null
   where k.organization_id = tr.organization_id and k.truck_id = tr.id and k.archived_at is null
) tg on true
where tr.archived_at is null;

-- ── 4. place_fleet_board_unit, and the lock for move_fleet_board_unit ───────

-- Runs as the caller (RLS applies), like move_fleet_board_unit (0045). Both take the
-- room's board lock first and read the order after it, so concurrent moves are applied
-- one after another and the order stays a permutation of the visible trucks.
-- A truck or target hidden on the board is invalid_input (22023); a truck or target
-- that is not a live truck the caller sees, or of another room, is not_found (P0002).
create or replace function public.place_fleet_board_unit(p_truck uuid, p_target uuid, p_after boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_org uuid;
  v_target_org uuid;
  v_ids uuid[];
  v_i int;
begin
  if p_truck is null or p_target is null or p_after is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select t.organization_id into v_org from public.trucks t where t.id = p_truck and t.archived_at is null;
  select t.organization_id into v_target_org from public.trucks t where t.id = p_target and t.archived_at is null;
  if v_org is null or v_target_org is distinct from v_org then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_truck = p_target then
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fleet_board:' || v_org::text, 0));
  select array_agg(t.id order by fl.position nulls last, t.unit_number, t.id) into v_ids
    from public.trucks t
    left join public.fleet_board_layout fl on fl.organization_id = t.organization_id and fl.truck_id = t.id
   where t.organization_id = v_org and t.archived_at is null
     and not coalesce(fl.hidden, t.status in ('inactive', 'for_sale'));
  if array_position(v_ids, p_truck) is null or array_position(v_ids, p_target) is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_ids := array_remove(v_ids, p_truck);
  v_i := array_position(v_ids, p_target);
  if p_after then
    v_ids := v_ids[1:v_i] || array[p_truck] || v_ids[v_i + 1:];
  else
    v_ids := v_ids[1:v_i - 1] || array[p_truck] || v_ids[v_i:];
  end if;
  insert into public.fleet_board_layout (organization_id, truck_id, position)
  select v_org, x.id, (x.n * 10)::int
    from unnest(v_ids) with ordinality as x(id, n)
  on conflict (organization_id, truck_id) do update set position = excluded.position
    where public.fleet_board_layout.position is distinct from excluded.position;
end;
$$;

revoke all on function public.place_fleet_board_unit(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.place_fleet_board_unit(uuid, uuid, boolean) to authenticated, service_role;

-- 0045's body with the board lock taken before the order is read.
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fleet_board:' || v_org::text, 0)); -- 0053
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

-- ── 5. Audit rights (0053): src/lib/actions/fleet-tags.ts behind assertModule("trucks", "edit"):
-- a tag's create, update and archive (id = the tag) and a truck's tags (id = the truck). The board
-- placement audits as 0045's ('truck', 'board_order'). The function is replaced whole; the rows
-- above the new block are copied from 0052 unchanged.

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
      ('fleet_option', 'reorder', 'admin', 'edit'),
      -- ── Trips (0046), behind assertModule("loads", "edit") (src/lib/actions/trips.ts, id = the trip) ──
      ('trip', 'create', 'loads', 'edit'), ('trip', 'reorder', 'loads', 'edit'),
      ('trip', 'add_load', 'loads', 'edit'), ('trip', 'remove_load', 'loads', 'edit'),
      ('trip', 'end', 'loads', 'edit'), ('trip', 'miles', 'loads', 'edit'),
      ('trip', 'actual_miles', 'loads', 'edit'),
      -- ── Charges and factoring (0047): src/lib/actions/pending-charges.ts behind assertModule("loads", "edit"),
      -- id = the load; src/lib/actions/accounting.ts behind assertModule("accounting", "edit") ──
      ('load', 'pending_add', 'loads', 'edit'), ('load', 'pending_approve', 'loads', 'edit'),
      ('load', 'pending_reject', 'loads', 'edit'),
      ('invoice', 'factor', 'accounting', 'edit'), ('invoice', 'unfactor', 'accounting', 'edit'),
      -- ── Company files and load comments (0048): src/lib/actions/company-files.ts behind assertModule of the folder's
      -- module (safety or accounting, "edit"); src/lib/actions/load-comments.ts behind assertModule("loads", "edit") ──
      ('company_file_safety', 'create', 'safety', 'edit'), ('company_file_safety', 'update', 'safety', 'edit'),
      ('company_file_safety', 'move', 'safety', 'edit'), ('company_file_safety', 'archive', 'safety', 'edit'),
      ('company_file_accounting', 'create', 'accounting', 'edit'), ('company_file_accounting', 'update', 'accounting', 'edit'),
      ('company_file_accounting', 'move', 'accounting', 'edit'), ('company_file_accounting', 'archive', 'accounting', 'edit'),
      ('company_folder_safety', 'create', 'safety', 'edit'), ('company_folder_safety', 'update', 'safety', 'edit'),
      ('company_folder_safety', 'archive', 'safety', 'edit'), ('company_folder_safety', 'reorder', 'safety', 'edit'),
      ('company_folder_accounting', 'create', 'accounting', 'edit'), ('company_folder_accounting', 'update', 'accounting', 'edit'),
      ('company_folder_accounting', 'archive', 'accounting', 'edit'), ('company_folder_accounting', 'reorder', 'accounting', 'edit'),
      ('load', 'comment_add', 'loads', 'edit'), ('load', 'comment_edit', 'loads', 'edit'),
      ('load', 'comment_remove', 'loads', 'edit'),
      -- ── Home time (0051) and photo requests (0052): behind assertModule("dispatch", "edit"); id = the period or the truck ──
      ('driver_home_time', 'driver_home_time.saved', 'dispatch', 'edit'),
      ('driver_home_time', 'driver_home_time.archived', 'dispatch', 'edit'),
      ('truck', 'truck.photo_requested', 'dispatch', 'edit'),
      -- ── Fleet tags (0053): src/lib/actions/fleet-tags.ts behind assertModule("trucks", "edit") ──
      ('truck_tag', 'create', 'trucks', 'edit'), ('truck_tag', 'update', 'trucks', 'edit'),
      ('truck_tag', 'archive', 'trucks', 'edit'), ('truck', 'tags', 'trucks', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 6. Self-checks ─────────────────────────────────────────────────────────

do $$
declare
  v_org uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_t1 uuid;
  v_t2 uuid;
  v_ids uuid[];
  v_row record;
begin
  if not exists (select 1 from pg_class c where c.oid = 'public.fleet_board'::regclass
                 and c.reloptions @> array['security_invoker=true']
                 and not c.reloptions @> array['security_barrier=true']) then
    raise exception '0053: fleet_board must be security_invoker without security_barrier';
  end if;
  if has_table_privilege('authenticated', 'public.truck_tags', 'delete')
     or has_table_privilege('authenticated', 'public.truck_tag_links', 'delete') then
    raise exception '0053: nobody deletes tags or links';
  end if;
  if not exists (select 1 from public.audit_required_rights('truck_tag', 'archive'))
     or not exists (select 1 from public.audit_required_rights('truck', 'tags'))
     or not exists (select 1 from public.audit_required_rights('truck', 'truck.photo_requested')) then
    raise exception '0053: audit rights lost a row';
  end if;

  -- As the migration owner (RLS does not apply to it).
  insert into public.organizations (name) values ('0053 check') returning id into v_org;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'A1') returning id into v_a;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'B2') returning id into v_b;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'C3') returning id into v_c;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'D4') returning id into v_d;

  perform public.place_fleet_board_unit(v_d, v_a, false);
  perform public.place_fleet_board_unit(v_a, v_c, true);
  select array_agg(truck_id order by position) into v_ids from public.fleet_board_layout where organization_id = v_org;
  if v_ids is distinct from array[v_d, v_b, v_c, v_a] then
    raise exception '0053: place gave %', v_ids;
  end if;
  perform public.place_fleet_board_unit(v_b, v_b, true);
  update public.trucks set status = 'inactive' where id = v_c;
  begin
    perform public.place_fleet_board_unit(v_a, v_c, false);
    raise exception '0053: a hidden target must be refused';
  exception when sqlstate '22023' then
    null;
  end;
  begin
    perform public.place_fleet_board_unit(v_a, gen_random_uuid(), false);
    raise exception '0053: an unknown target must be not_found';
  exception when sqlstate 'P0002' then
    null;
  end;

  insert into public.truck_tags (organization_id, name, color) values (v_org, 'Team', 'blue') returning id into v_t1;
  insert into public.truck_tags (organization_id, name, color) values (v_org, 'Reefer', 'teal') returning id into v_t2;
  begin
    insert into public.truck_tags (organization_id, name, color) values (v_org, 'team', 'red');
    raise exception '0053: a live name must be unique whatever its case';
  exception when unique_violation then
    null;
  end;
  insert into public.truck_tag_links (organization_id, truck_id, tag_id) values (v_org, v_a, v_t1), (v_org, v_a, v_t2);
  select tag_ids, tags into v_row from public.fleet_board where id = v_a;
  if v_row.tag_ids is distinct from array[v_t2, v_t1] or v_row.tags->0->>'name' <> 'Reefer' or v_row.tags->0->>'color' <> 'teal' then
    raise exception '0053: tags gave % %', v_row.tag_ids, v_row.tags;
  end if;
  update public.truck_tags set archived_at = now() where id = v_t1;
  update public.truck_tag_links set archived_at = now() where tag_id = v_t2;
  select tag_ids, tags into v_row from public.fleet_board where id = v_a;
  if v_row.tag_ids <> '{}'::uuid[] or v_row.tags <> '[]'::jsonb then
    raise exception '0053: archived tags and links must not show, got % %', v_row.tag_ids, v_row.tags;
  end if;
  insert into public.truck_tags (organization_id, name, color) values (v_org, 'TEAM', 'gray');
  delete from public.organizations where id = v_org;
end;
$$;

commit;
