-- 0042. Dispatchers and team drivers (design 2026-11-30-dispatchers, decisions 264 and 265).
--
-- No earlier migration is edited and no business data changes; the one fill is
-- derived (a settlement line's driver_id, copied from its settlement). Every
-- function below is a full copy of its latest body; changed lines say `-- 0042:`.
-- Views change only through `create or replace view`, new columns at the end.
--
--   1. Truck seats: equipment_assignments.seat (primary or co; trailer rows are
--      primary). One open row per truck and seat. A co seat is filled only while the
--      truck's primary seat is open (seat_primary_required). assign_equipment gains
--      p_seat (default primary, so an old caller keeps working). fleet_board keeps one
--      row per truck (the primary seat) and appends the co-driver;
--      fleet_unattached_trailers counts only a primary seat as "on a truck";
--      fleet_assignment_history appends the seat.
--   2. The team's second driver on a load: loads.co_driver_id (needs a driver, not
--      the same person). The driver's checks in sync_load_assignment apply to it,
--      save_load and assign_load (p_co_driver_id, default null) write it, a driver on
--      either seat of a live load cannot be archived. load_list, planner_load_list and
--      live_truck_list append the co-driver; load_form_options gives the truck's open
--      seats and the driver's seat.
--   3. Team pay (decision 265): each driver is paid at their own terms for all the
--      load's miles. driver_settlement_lines.driver_id (filled by a trigger from the
--      settlement); "paid once" becomes once per driver (load_id, kind, driver_id).
--      settlement_fill, settlement_build, payroll_unsettled and payroll_load_options
--      take loads of either seat.

begin;

-- ── 1. Truck seats ─────────────────────────────────────────────────────────

alter table public.equipment_assignments
  add column seat text not null default 'primary' check (seat in ('primary', 'co')),
  add constraint equipment_assignments_trailer_primary check (asset_type = 'truck' or seat = 'primary');

grant insert (seat) on table public.equipment_assignments to authenticated;

-- One open row per truck and seat (was: per truck). The error mapping reads the name.
drop index public.equipment_assignments_truck_open_key;
create unique index equipment_assignments_truck_open_key
  on public.equipment_assignments (truck_id, seat) where ended_at is null;

alter table public.equipment_assignments
  drop constraint equipment_assignments_truck_period_excl,
  add constraint equipment_assignments_truck_period_excl
    exclude using gist (truck_id with =, seat with =, tstzrange(started_at, ended_at) with &&) where (truck_id is not null);

-- Copied from 0005; the seat is immutable and a co seat needs an open primary seat.
create or replace function public.equipment_assignments_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_driver_archived timestamptz;
  v_asset uuid;
  v_asset_archived timestamptz;
begin
  -- Definer functions (current_user = their owner), the service role and migrations pass.
  if current_user is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'assignment_append_only' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    -- The author is a fact of the moment of writing, not a posted value (the start: below, under the locks).
    new.ended_at := null;
    new.created_by := public.verified_uid();
    -- A mismatched type and id: the check constraint refuses the row with 23514.
    if not ((new.asset_type = 'truck' and new.truck_id is not null and new.trailer_id is null)
            or (new.asset_type = 'trailer' and new.trailer_id is not null and new.truck_id is null)) then
      new.started_at := pg_catalog.clock_timestamp();
      return new;
    end if;
    -- A new open row needs an active driver and a live unit, also for a direct insert.
    -- Same lock order as assign_equipment (re-entrant when called from it): driver row, then the unit.
    select d.status, d.archived_at into v_status, v_driver_archived
      from public.drivers d
     where d.id = new.driver_id and d.organization_id = new.organization_id
       for update;
    if not found then
      raise exception 'not_found';
    end if;
    if v_status = 'terminated' or v_driver_archived is not null then
      raise exception 'driver_inactive';
    end if;
    v_asset := coalesce(new.truck_id, new.trailer_id);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_asset::text, 0));
    if new.asset_type = 'truck' then
      select t.archived_at into v_asset_archived from public.trucks t
       where t.id = new.truck_id and t.organization_id = new.organization_id;
    else
      select t.archived_at into v_asset_archived from public.trailers t
       where t.id = new.trailer_id and t.organization_id = new.organization_id;
    end if;
    if not found then
      raise exception 'not_found';
    end if;
    if v_asset_archived is not null then
      raise exception 'asset_archived';
    end if;
    -- 0042: a co seat only next to an open primary seat of another driver (under the unit's lock).
    if new.asset_type = 'truck' and new.seat = 'co' and not exists (
         select 1 from public.equipment_assignments p
          where p.organization_id = new.organization_id and p.truck_id = new.truck_id
            and p.seat = 'primary' and p.ended_at is null and p.driver_id <> new.driver_id) then
      raise exception 'seat_primary_required';
    end if;
    new.started_at := pg_catalog.clock_timestamp();
    return new;
  end if;

  -- UPDATE: only closing an open row, at the database's clock. Compare with IS DISTINCT FROM: `<>` with a NULL is NULL.
  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.driver_id is distinct from old.driver_id
     or new.asset_type is distinct from old.asset_type
     or new.truck_id is distinct from old.truck_id
     or new.trailer_id is distinct from old.trailer_id
     or new.seat is distinct from old.seat -- 0042
     or new.started_at is distinct from old.started_at
     or new.created_by is distinct from old.created_by
     or new.note is distinct from old.note
     or new.created_at is distinct from old.created_at then
    raise exception 'assignment_immutable' using errcode = '42501';
  end if;
  if old.ended_at is not null then
    raise exception 'already_closed';
  end if;
  if new.ended_at is null then
    return new; -- an open row stays open: nothing changes
  end if;
  -- The database, not the client, decides when a row closes: whatever end was sent (past,
  -- future, the client's own clock) is replaced by the database's clock, the same expression
  -- every other writer uses, so periods never overlap and nothing is back- or forward-dated.
  new.ended_at := greatest(pg_catalog.clock_timestamp(), old.started_at);
  return new;
end;
$$;

-- The signature changes (p_seat): the old one goes, so no two overloads answer a named call.
drop function public.assign_equipment(uuid, uuid, text, uuid, boolean, text);

-- Copied from 0005. Gives `p_asset_id` (a truck or a trailer of room p_organization_id) to the
-- driver, in seat p_seat for a truck (0042; a trailer is always primary). Returns the open
-- row's id. Idempotent: when the driver already holds the unit in that seat, returns that row
-- unchanged. Closes the driver's open row of the same type. If another driver holds the seat:
-- with p_take_over that row is closed, otherwise asset_taken. Raises (message = code):
-- forbidden (42501), invalid_input (22023), not_found, driver_inactive, asset_archived,
-- asset_taken, seat_primary_required (0042: a co seat while the truck has no open primary seat).
create or replace function public.assign_equipment(
  p_organization_id uuid,
  p_driver_id uuid,
  p_asset_type text,
  p_asset_id uuid,
  p_take_over boolean default false,
  p_note text default null,
  p_seat text default 'primary' -- 0042
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_driver_archived timestamptz;
  v_asset_archived timestamptz;
  v_own_id uuid;
  v_own_asset uuid;
  v_own_seat text; -- 0042
  v_holder_id uuid;
  v_holder_driver uuid;
  v_key bigint;
  v_id uuid;
begin
  if public.verified_uid() is null
     or p_organization_id is null
     or p_organization_id not in (select public.edit_org_ids('drivers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_asset_type is null or p_asset_type not in ('truck', 'trailer') or p_driver_id is null or p_asset_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- 0042: a seat is primary or co, and only a truck has a co seat.
  if p_seat is null or p_seat not in ('primary', 'co') or (p_asset_type = 'trailer' and p_seat <> 'primary') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 1. The driver row.
  select d.status, d.archived_at into v_status, v_driver_archived
    from public.drivers d
   where d.id = p_driver_id and d.organization_id = p_organization_id
     for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_status = 'terminated' or v_driver_archived is not null then
    raise exception 'driver_inactive';
  end if;

  -- The unit must exist in this room and be visible to the caller (RLS).
  if p_asset_type = 'truck' then
    perform 1 from public.trucks t where t.id = p_asset_id and t.organization_id = p_organization_id;
  else
    perform 1 from public.trailers t where t.id = p_asset_id and t.organization_id = p_organization_id;
  end if;
  if not found then
    raise exception 'not_found';
  end if;

  -- The unit the driver gives up. While we hold the driver row, the driver's
  -- open row of this type can be closed by others (take-over, archive) but not
  -- replaced: a new one needs this lock.
  select coalesce(e.truck_id, e.trailer_id) into v_own_asset
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.driver_id = p_driver_id
     and e.asset_type = p_asset_type and e.ended_at is null;

  -- 2. Advisory locks: the new unit and the given-up one, in ascending key order.
  for v_key in
    select distinct k
      from pg_catalog.unnest(array[
             pg_catalog.hashtextextended(p_asset_id::text, 0),
             pg_catalog.hashtextextended(v_own_asset::text, 0)
           ]) as k
     where k is not null
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;

  -- Under the locks, read again (each statement sees what committed before it).
  if p_asset_type = 'truck' then
    select t.archived_at into v_asset_archived from public.trucks t where t.id = p_asset_id and t.organization_id = p_organization_id;
  else
    select t.archived_at into v_asset_archived from public.trailers t where t.id = p_asset_id and t.organization_id = p_organization_id;
  end if;
  if not found then
    raise exception 'not_found';
  end if;
  if v_asset_archived is not null then
    raise exception 'asset_archived';
  end if;

  select e.id, coalesce(e.truck_id, e.trailer_id), e.seat into v_own_id, v_own_asset, v_own_seat -- 0042: and the seat
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.driver_id = p_driver_id
     and e.asset_type = p_asset_type and e.ended_at is null;
  if v_own_asset = p_asset_id and v_own_seat = p_seat then -- 0042: the same unit in the same seat
    return v_own_id;
  end if;

  -- 0042: a co seat needs the truck's primary seat open, held by another driver.
  if p_seat = 'co' and not exists (
       select 1 from public.equipment_assignments p
        where p.organization_id = p_organization_id and p.truck_id = p_asset_id
          and p.seat = 'primary' and p.ended_at is null and p.driver_id <> p_driver_id) then
    raise exception 'seat_primary_required';
  end if;

  select e.id, e.driver_id into v_holder_id, v_holder_driver
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.ended_at is null
     and e.asset_type = p_asset_type
     and e.seat = p_seat -- 0042: the holder of this seat
     and (case when p_asset_type = 'truck' then e.truck_id else e.trailer_id end) = p_asset_id;
  if v_holder_id is not null then
    if not coalesce(p_take_over, false) then
      raise exception 'asset_taken';
    end if;
    -- 3. Rows.
    update public.equipment_assignments e set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
     where e.id = v_holder_id and e.ended_at is null;
  end if;

  if v_own_id is not null then
    update public.equipment_assignments e set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
     where e.id = v_own_id and e.ended_at is null;
  end if;

  insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id, trailer_id, note, seat) -- 0042: seat
  values (
    p_organization_id,
    p_driver_id,
    p_asset_type,
    case when p_asset_type = 'truck' then p_asset_id end,
    case when p_asset_type = 'trailer' then p_asset_id end,
    p_note,
    p_seat -- 0042
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text) to authenticated, service_role;

-- Copied from 0040: the driver join takes the primary seat only (one row per team truck);
-- the co-driver's id, name and phone are appended.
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
  cd.phone as co_driver_phone -- 0042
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
where tr.archived_at is null;

-- Copied from 0041: only a primary seat puts a driver's trailer "on a truck" (fleet_board shows
-- the primary driver's trailer), so a co-driver's own trailer stays visible here.
create or replace view public.fleet_unattached_trailers with (security_invoker = true) as
select
  tl.id,
  tl.organization_id,
  tl.unit_number,
  tl.status,
  tl.plate_number,
  tl.plate_state,
  tl.equipment_type,
  tlt.label as type_label,
  tl.ownership,
  tlo.label as ownership_label,
  d.id as driver_id,
  case when d.id is null then null else d.first_name || ' ' || d.last_name end as driver_name,
  null::timestamptz as archived_at,
  tl.home_place_id,
  hp.name as home_yard_name
from public.trailers tl
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tl.organization_id and ea.trailer_id = tl.id and ea.ended_at is null
left join public.drivers d
  on d.organization_id = ea.organization_id and d.id = ea.driver_id
left join public.places hp
  on hp.organization_id = tl.organization_id and hp.id = tl.home_place_id
where tl.archived_at is null
  and (ea.id is null
       or not exists (
         select 1 from public.equipment_assignments tk
          where tk.organization_id = tl.organization_id and tk.driver_id = ea.driver_id
            and tk.asset_type = 'truck' and tk.ended_at is null
            and tk.seat = 'primary')); -- 0042

-- Copied from 0040, the seat appended.
create or replace view public.fleet_assignment_history with (security_invoker = true) as
select
  ea.id,
  ea.organization_id,
  ea.started_at,
  ea.ended_at,
  ea.asset_type,
  ea.truck_id,
  ea.trailer_id,
  coalesce(tk.unit_number, tt.unit_number) as unit_number,
  d.id as driver_id,
  case when d.id is null then null else d.first_name || ' ' || d.last_name end as driver_name,
  -- As 0013's repair_order_event_list says it: a member or former member of the room by the
  -- profile's name, anyone else (a platform admin) as "Platform support"; only for a reader
  -- of drivers, trucks or trailers in the room (what the assignment rows' RLS lets through).
  case
    when ea.created_by is null then null
    when not (ea.organization_id in (select public.module_org_ids('drivers'))
              or ea.organization_id in (select public.module_org_ids('trucks'))
              or ea.organization_id in (select public.module_org_ids('trailers'))) then null
    when exists (select 1 from public.organization_members m where m.organization_id = ea.organization_id and m.user_id = ea.created_by)
      then (select p.full_name from public.profiles p where p.id = ea.created_by)
    else 'Platform support'
  end as assigned_by_name,
  ea.note,
  null::timestamptz as archived_at,
  ea.seat -- 0042
from public.equipment_assignments ea
left join public.trucks tk on tk.organization_id = ea.organization_id and tk.id = ea.truck_id
left join public.trailers tt on tt.organization_id = ea.organization_id and tt.id = ea.trailer_id
left join public.drivers d on d.organization_id = ea.organization_id and d.id = ea.driver_id;

-- ── Self-tests (section 1) ──────────────────────────────────────────────────

do $$
begin
  if not has_column_privilege('authenticated', 'public.equipment_assignments', 'seat', 'insert')
     or has_column_privilege('authenticated', 'public.equipment_assignments', 'seat', 'update') then
    raise exception '0042: wrong column grants on equipment_assignments.seat';
  end if;
  if has_function_privilege('anon', 'public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text)', 'execute') then
    raise exception '0042: wrong execute grants on assign_equipment';
  end if;
  if exists (select 1 from pg_class c
              where c.oid in ('public.fleet_board'::regclass, 'public.fleet_unattached_trailers'::regclass, 'public.fleet_assignment_history'::regclass)
                and not (c.reloptions @> array['security_invoker=true'] and not c.reloptions @> array['security_barrier=true'])) then
    raise exception '0042: a fleet view lost security_invoker';
  end if;
end $$;

-- ── 2. The team's second driver on a load ─────────────────────────────────

-- A co-driver needs a driver and is someone else. No status rule changes: booked and
-- assigned still follow the driver and the truck (loads_crew_required).
alter table public.loads
  add column co_driver_id uuid,
  add constraint loads_co_driver_fk foreign key (organization_id, co_driver_id)
    references public.drivers (organization_id, id),
  add constraint loads_co_driver_distinct check (co_driver_id is null or co_driver_id <> driver_id),
  add constraint loads_co_driver_needs_driver check (co_driver_id is null or driver_id is not null);

create index loads_organization_id_co_driver_id_idx on public.loads (organization_id, co_driver_id) where co_driver_id is not null;

-- save_load runs as the caller, like the driver column (0008).
grant insert (co_driver_id) on table public.loads to authenticated;
grant update (co_driver_id) on table public.loads to authenticated;

-- Copy of 0029's sync_load_assignment; the co-driver gets the driver's checks.
create or replace function public.sync_load_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_archived timestamptz;
  v_first date;
  v_second date;
  v_today date;
begin
  if pg_catalog.current_setting('role', true) = 'authenticated' then
    v_today := public.room_today(new.organization_id);
    -- Lock order 2: driver, truck, trailer. An unknown id is left to the composite foreign key (23503).
    if new.driver_id is not null and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id) then
      select d.status, d.archived_at, d.cdl_expires_on, d.medical_card_expires_on into v_status, v_archived, v_first, v_second
        from public.drivers d where d.organization_id = new.organization_id and d.id = new.driver_id for share;
      if found then
        if v_status = 'terminated' or v_archived is not null then
          raise exception 'driver_inactive' using detail = 'driver_id';
        end if;
        if v_status <> 'active' then
          raise exception 'driver_not_active' using detail = 'driver_id';
        end if;
        if v_first < v_today then
          raise exception 'driver_cdl_expired' using detail = 'driver_id';
        end if;
        if v_second < v_today then
          raise exception 'driver_medical_card_expired' using detail = 'driver_id';
        end if;
      end if;
    end if;
    -- 0042: the co-driver, the same four checks, its column in DETAIL (lock order: driver, co-driver, truck, trailer).
    if new.co_driver_id is not null and (tg_op = 'INSERT' or new.co_driver_id is distinct from old.co_driver_id) then
      select d.status, d.archived_at, d.cdl_expires_on, d.medical_card_expires_on into v_status, v_archived, v_first, v_second
        from public.drivers d where d.organization_id = new.organization_id and d.id = new.co_driver_id for share;
      if found then
        if v_status = 'terminated' or v_archived is not null then
          raise exception 'driver_inactive' using detail = 'co_driver_id';
        end if;
        if v_status <> 'active' then
          raise exception 'driver_not_active' using detail = 'co_driver_id';
        end if;
        if v_first < v_today then
          raise exception 'driver_cdl_expired' using detail = 'co_driver_id';
        end if;
        if v_second < v_today then
          raise exception 'driver_medical_card_expired' using detail = 'co_driver_id';
        end if;
      end if;
    end if;
    if new.truck_id is not null and (tg_op = 'INSERT' or new.truck_id is distinct from old.truck_id) then
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on, t.status into v_archived, v_first, v_second, v_status
        from public.trucks t where t.organization_id = new.organization_id and t.id = new.truck_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'truck_id';
        end if;
        -- Decision 11 (2026-11-17): a truck out of service or for sale; 0029: inactive too.
        if v_status = 'out_of_service' then
          raise exception 'unit_out_of_service' using detail = 'truck_id';
        end if;
        if v_status = 'inactive' then
          raise exception 'unit_inactive' using detail = 'truck_id';
        end if;
        if v_status = 'for_sale' then
          raise exception 'unit_for_sale' using detail = 'truck_id';
        end if;
        if v_first < v_today then
          raise exception 'unit_inspection_expired' using detail = 'truck_id';
        end if;
        if v_second < v_today then
          raise exception 'unit_registration_expired' using detail = 'truck_id';
        end if;
      end if;
    end if;
    if new.trailer_id is not null and (tg_op = 'INSERT' or new.trailer_id is distinct from old.trailer_id) then
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on, t.status into v_archived, v_first, v_second, v_status
        from public.trailers t where t.organization_id = new.organization_id and t.id = new.trailer_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'trailer_id';
        end if;
        -- Decision 11 (2026-11-17): a trailer inactive or for sale; 0029: out of service too.
        if v_status = 'out_of_service' then
          raise exception 'unit_out_of_service' using detail = 'trailer_id';
        end if;
        if v_status = 'inactive' then
          raise exception 'unit_inactive' using detail = 'trailer_id';
        end if;
        if v_status = 'for_sale' then
          raise exception 'unit_for_sale' using detail = 'trailer_id';
        end if;
        if v_first < v_today then
          raise exception 'unit_inspection_expired' using detail = 'trailer_id';
        end if;
        if v_second < v_today then
          raise exception 'unit_registration_expired' using detail = 'trailer_id';
        end if;
      end if;
    end if;
  end if;
  -- Booked ↔ assigned follows the crew (spec 5.6); later statuses keep loads_crew_required.
  if tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id or new.truck_id is distinct from old.truck_id then
    if new.status = 'booked' and new.driver_id is not null and new.truck_id is not null then
      new.status := 'assigned';
    elsif new.status = 'assigned' and (new.driver_id is null or new.truck_id is null) then
      new.status := 'booked';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_load_assignment() from public, anon, authenticated;

drop trigger loads_sync_assignment on public.loads;
create trigger loads_sync_assignment
  before insert or update of driver_id, co_driver_id, truck_id, trailer_id on public.loads -- 0042: co_driver_id
  for each row execute function public.sync_load_assignment();

-- Copy of 0008's refuse_archive_on_active_load; a co-driver on a live load holds the driver too.
create or replace function public.refuse_archive_on_active_load()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated'
     or old.archived_at is not null or new.archived_at is null then
    return new;
  end if;
  select l.load_number into v_number
    from public.loads l
   where l.organization_id = new.organization_id
     and l.archived_at is null
     and l.status in ('booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
     and case tg_table_name
           when 'drivers' then (l.driver_id = new.id or l.co_driver_id = new.id) -- 0042: either seat
           when 'trucks' then l.truck_id = new.id
           else l.trailer_id = new.id
         end
   order by l.load_number
   limit 1;
  if v_number is not null then
    raise exception '%', case tg_table_name when 'drivers' then 'driver_on_active_load' when 'trucks' then 'truck_on_active_load' else 'trailer_on_active_load' end
      using detail = v_number;
  end if;
  return new;
end;
$$;


revoke all on function public.refuse_archive_on_active_load() from public, anon, authenticated;

-- Copy of 0008's save_load; the co-driver is saved with the crew.
create or replace function public.save_load(
  p_org uuid,
  p_load_id uuid,
  p_expected_updated_at timestamptz,
  p_load jsonb,
  p_stops jsonb,
  p_charges jsonb
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v public.loads;
  v_id uuid;
  v_sid uuid[];
  v_stype text[];
  v_splace uuid[];
  v_m int;
  v_old_ids uuid[];
  v_old_types text[];
  v_old_places uuid[];
  v_old_arr timestamptz[];
  v_old_dep timestamptz[];
  v_old_n int;
  v_locked int;
  v_k int;
  v_j int;
  v_count int;
  v_charges jsonb := coalesce(p_charges, '[]'::jsonb);
  v_msg text;
  v_detail text;
  v_posted jsonb;
  v_stored jsonb;
  e jsonb;
begin
  if p_load_id is not null and (
       p_org is null or not (p_org in (select public.module_org_ids('loads')))
       or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null)) then
    raise exception 'not_found';
  end if;
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_load is null or pg_catalog.jsonb_typeof(p_load) <> 'object'
     or p_stops is null or pg_catalog.jsonb_typeof(p_stops) <> 'array'
     or pg_catalog.jsonb_typeof(v_charges) <> 'array' then
    raise exception 'invalid_input';
  end if;
  if p_load ? 'organization_id' and pg_catalog.lower(p_load ->> 'organization_id') is distinct from p_org::text then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_array_length(p_stops) > 20 then
    raise exception 'stops_invalid';
  end if;
  if pg_catalog.jsonb_array_length(v_charges) > 20 then
    raise exception 'invalid_input';
  end if;
  select pg_catalog.array_agg((t.e ->> 'id')::uuid order by t.o),
         pg_catalog.array_agg(t.e ->> 'stop_type' order by t.o),
         pg_catalog.array_agg((t.e ->> 'place_id')::uuid order by t.o)
    into v_sid, v_stype, v_splace
    from pg_catalog.jsonb_array_elements(p_stops) with ordinality as t(e, o);
  v_m := coalesce(pg_catalog.array_length(v_sid, 1), 0);

  if p_load_id is not null then
    select * into v from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null for update;
    if not found then
      raise exception 'not_found';
    end if;
    if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
      raise exception 'stale_record';
    end if;
    if v.status = 'cancelled' then
      raise exception 'load_cancelled';
    end if;

    -- validateStopEdit.
    select coalesce(pg_catalog.array_agg(s.id order by s.sequence), '{}'),
           coalesce(pg_catalog.array_agg(s.stop_type order by s.sequence), '{}'),
           coalesce(pg_catalog.array_agg(s.place_id order by s.sequence), '{}'),
           coalesce(pg_catalog.array_agg(s.arrived_at order by s.sequence), '{}'),
           coalesce(pg_catalog.array_agg(s.departed_at order by s.sequence), '{}')
      into v_old_ids, v_old_types, v_old_places, v_old_arr, v_old_dep
      from public.load_stops s where s.load_id = v.id;
    v_old_n := coalesce(pg_catalog.array_length(v_old_ids, 1), 0);
    if v.status in ('booked', 'assigned') then
      v_locked := 0;
    elsif v.status = 'delivered' then
      v_locked := v_old_n;
    else
      v_locked := v_old_n;
      for v_k in 1 .. v_old_n loop
        if v_old_dep[v_k] is null then
          v_locked := v_k;
          exit;
        end if;
      end loop;
    end if;
    if v_m < v_locked or (v.status = 'delivered' and v_m <> v_locked) then
      raise exception 'stop_locked' using detail = 'stops';
    end if;
    for v_k in 1 .. v_locked loop
      if v_sid[v_k] is distinct from v_old_ids[v_k] then
        raise exception 'stop_locked' using detail = 'stops';
      end if;
    end loop;
    for v_k in v_locked + 1 .. v_m loop
      if v_sid[v_k] = any (v_old_ids[1:v_locked]) then
        raise exception 'stop_locked' using detail = 'stops';
      end if;
    end loop;
    for v_k in 1 .. v_m loop
      if v_sid[v_k] is not null then
        if not (v_sid[v_k] = any (v_old_ids)) then
          raise exception 'stops_invalid' using detail = 'stops';
        end if;
        for v_j in 1 .. v_k - 1 loop
          if v_sid[v_j] = v_sid[v_k] then
            raise exception 'stops_invalid' using detail = 'stops';
          end if;
        end loop;
      end if;
    end loop;
    for v_k in 1 .. v_locked loop
      if v_stype[v_k] is distinct from v_old_types[v_k] then
        raise exception 'stop_locked' using detail = 'stops.' || (v_k - 1) || '.stop_type';
      end if;
      if v_old_arr[v_k] is not null and v_splace[v_k] is distinct from v_old_places[v_k] then
        raise exception 'stop_locked' using detail = 'stops.' || (v_k - 1) || '.place_id';
      end if;
    end loop;

    -- Money is frozen while billed or paid: the posted charges must be the stored ones.
    if v.billing_status in ('billed', 'paid') then
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', x.e ->> 'id', 'kind', x.e ->> 'kind', 'amount_cents', (x.e ->> 'amount_cents')::bigint,
               'description', nullif(x.e ->> 'description', '')) order by x.e ->> 'id'), '[]'::jsonb)
        into v_posted from pg_catalog.jsonb_array_elements(v_charges) as x(e);
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', c.id::text, 'kind', c.kind, 'amount_cents', c.amount_cents, 'description', c.description) order by c.id::text), '[]'::jsonb)
        into v_stored from public.load_charges c where c.load_id = v.id;
      if v_posted is distinct from v_stored then
        raise exception 'charges_locked';
      end if;
    end if;
  end if;

  -- The route: a pickup first, a delivery last.
  if v_m < 2 or v_stype[1] is distinct from 'pickup' or v_stype[v_m] is distinct from 'delivery' then
    raise exception 'stops_invalid' using detail = 'stops';
  end if;

  if p_load_id is null then
    insert into public.loads (organization_id, customer_id, customer_ref, load_type, dispatcher_member_id, sales_rep_member_id,
                              driver_id, co_driver_id, truck_id, trailer_id, commodity, -- 0042: co_driver_id
                              weight_lb, loaded_mi, empty_mi,
                              loaded_mi_estimated, empty_mi_estimated, notes)
    values (p_org, (p_load ->> 'customer_id')::uuid, p_load ->> 'customer_ref', p_load ->> 'load_type',
            (p_load ->> 'dispatcher_member_id')::uuid, (p_load ->> 'sales_rep_member_id')::uuid,
            (p_load ->> 'driver_id')::uuid, (p_load ->> 'co_driver_id')::uuid, (p_load ->> 'truck_id')::uuid, -- 0042: co_driver_id
            (p_load ->> 'trailer_id')::uuid,
            p_load ->> 'commodity', (p_load ->> 'weight_lb')::int, (p_load ->> 'loaded_mi')::numeric, (p_load ->> 'empty_mi')::numeric,
            coalesce((p_load ->> 'loaded_mi_estimated')::boolean, false), coalesce((p_load ->> 'empty_mi_estimated')::boolean, false),
            p_load ->> 'notes')
    returning id into v_id;
  else
    v_id := v.id;
    -- Always an update, so updated_at moves even when only stops or charges change.
    update public.loads l
       set customer_id = (p_load ->> 'customer_id')::uuid,
           customer_ref = p_load ->> 'customer_ref',
           load_type = p_load ->> 'load_type',
           dispatcher_member_id = (p_load ->> 'dispatcher_member_id')::uuid,
           sales_rep_member_id = (p_load ->> 'sales_rep_member_id')::uuid,
           driver_id = (p_load ->> 'driver_id')::uuid,
           co_driver_id = (p_load ->> 'co_driver_id')::uuid, -- 0042
           truck_id = (p_load ->> 'truck_id')::uuid,
           trailer_id = (p_load ->> 'trailer_id')::uuid,
           commodity = p_load ->> 'commodity',
           weight_lb = (p_load ->> 'weight_lb')::int,
           loaded_mi = (p_load ->> 'loaded_mi')::numeric,
           empty_mi = (p_load ->> 'empty_mi')::numeric,
           loaded_mi_estimated = coalesce((p_load ->> 'loaded_mi_estimated')::boolean, false),
           empty_mi_estimated = coalesce((p_load ->> 'empty_mi_estimated')::boolean, false),
           notes = p_load ->> 'notes'
     where l.id = v_id;
    delete from public.load_stops s
     where s.load_id = v_id and not (s.id = any (pg_catalog.array_remove(v_sid, null)));
  end if;

  for v_k in 1 .. v_m loop
    e := p_stops -> (v_k - 1);
    begin
    if v_sid[v_k] is null then
      insert into public.load_stops (organization_id, load_id, sequence, stop_type, place_id, appointment_start, appointment_end, reference, notes)
      values (p_org, v_id, v_k, e ->> 'stop_type', (e ->> 'place_id')::uuid, (e ->> 'appointment_start')::timestamptz,
              (e ->> 'appointment_end')::timestamptz, e ->> 'reference', e ->> 'notes');
    else
      update public.load_stops s
         set sequence = v_k, stop_type = e ->> 'stop_type', place_id = (e ->> 'place_id')::uuid,
             appointment_start = (e ->> 'appointment_start')::timestamptz, appointment_end = (e ->> 'appointment_end')::timestamptz,
             reference = e ->> 'reference', notes = e ->> 'notes'
       where s.id = v_sid[v_k] and s.load_id = v_id;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'stops_invalid' using detail = 'stops';
      end if;
    end if;
    exception when raise_exception then
      -- check_load_stop_place names the column; the form needs the row.
      get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
      if v_msg in ('invalid_choice', 'place_banned') and v_detail = 'place_id' then
        raise exception '%', v_msg using detail = 'stops.' || (v_k - 1) || '.place_id';
      end if;
      raise;
    end;
  end loop;

  -- Charges (unchanged while billed or paid: checked above, nothing to write).
  if p_load_id is null or v.billing_status not in ('billed', 'paid') then
    if p_load_id is not null then
      delete from public.load_charges c
       where c.load_id = v_id
         and not (c.id::text in (select x.e ->> 'id' from pg_catalog.jsonb_array_elements(v_charges) as x(e) where x.e ->> 'id' is not null));
    end if;
    -- In the posted order: sequence = position (the deferred unique key allows the renumbering).
    for v_k in 1 .. pg_catalog.jsonb_array_length(v_charges) loop
      e := v_charges -> (v_k - 1);
      if e ->> 'id' is null then
        insert into public.load_charges (organization_id, load_id, sequence, kind, amount_cents, description)
        values (p_org, v_id, v_k, e ->> 'kind', (e ->> 'amount_cents')::bigint, e ->> 'description');
      else
        update public.load_charges c
           set sequence = v_k, kind = e ->> 'kind', amount_cents = (e ->> 'amount_cents')::bigint, description = e ->> 'description'
         where c.id = (e ->> 'id')::uuid and c.load_id = v_id;
        get diagnostics v_count = row_count;
        if v_count <> 1 then
          raise exception 'invalid_input';
        end if;
      end if;
    end loop;
  end if;
  return v_id;
end;
$$;

-- Copy of 0008's assign_load with a seventh parameter (default null). The trigger checks the
-- co-driver when it changes; a billed or paid load refuses a change of it too.
drop function public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid);
create or replace function public.assign_load(
  p_org uuid,
  p_load_id uuid,
  p_expected_updated_at timestamptz,
  p_driver_id uuid,
  p_truck_id uuid,
  p_trailer_id uuid,
  p_co_driver_id uuid default null -- 0042: the team's second driver
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_problem text;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, false);
  if v.status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if v.billing_status in ('billed', 'paid')
     and (p_driver_id is distinct from v.driver_id or p_truck_id is distinct from v.truck_id or p_trailer_id is distinct from v.trailer_id
          or p_co_driver_id is distinct from v.co_driver_id) then -- 0042
    raise exception 'billing_started';
  end if;
  v_problem := public.load_crew_problem(p_org, p_driver_id, p_truck_id, p_trailer_id);
  if v_problem is not null then
    raise exception '%', pg_catalog.split_part(v_problem, ':', 1) using detail = pg_catalog.split_part(v_problem, ':', 2);
  end if;
  perform public.set_status_intent(v.id, null, null, null);
  update public.loads l set driver_id = p_driver_id, co_driver_id = p_co_driver_id, truck_id = p_truck_id, trailer_id = p_trailer_id where l.id = v.id; -- 0042: co_driver_id
  perform public.set_status_intent(null, null, null, null);
end;
$$;

revoke all on function public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid, uuid) to authenticated;

-- Copy of 0031's load_list: the other loads of either driver of a team; co_driver_id and co_driver_name appended.
create or replace view public.load_list with (security_invoker = false, security_barrier = true) as
select
  l.id,
  l.organization_id,
  l.load_number,
  l.customer_id,
  l.customer_ref,
  l.status,
  l.billing_status,
  l.load_type,
  l.dispatcher_member_id,
  l.sales_rep_member_id,
  l.driver_id,
  l.truck_id,
  l.trailer_id,
  l.commodity,
  l.weight_lb,
  l.loaded_mi,
  l.empty_mi,
  l.loaded_mi_estimated,
  l.empty_mi_estimated,
  l.notes,
  l.delivered_at,
  l.cancelled_at,
  l.archived_at,
  l.created_at,
  l.updated_at,
  c.name as customer_name,
  d.first_name || ' ' || d.last_name as driver_name,
  d.driver_number,
  d.status as driver_status,
  d.archived_at as driver_archived_at,
  t.unit_number as truck_unit,
  t.archived_at as truck_archived_at,
  tr.unit_number as trailer_unit,
  tr.archived_at as trailer_archived_at,
  dp.full_name as dispatcher_name,
  fp.appointment_start as first_pickup_at,
  fp.appointment_end as first_pickup_end,
  fp.place_name as first_pickup_place_name,
  fp.city as first_pickup_city,
  fp.state as first_pickup_state,
  fp.timezone as first_pickup_tz,
  ld.appointment_start as last_delivery_at,
  ld.appointment_end as last_delivery_end,
  ld.place_name as last_delivery_place_name,
  ld.city as last_delivery_city,
  ld.state as last_delivery_state,
  ld.timezone as last_delivery_tz,
  cs.id as current_stop_id,
  cs.sequence as current_stop_sequence,
  cs.stop_type as current_stop_type,
  cs.place_name as current_stop_place_name,
  cs.city as current_stop_city,
  cs.state as current_stop_state,
  cs.timezone as current_stop_tz,
  cs.lat as current_stop_lat,
  cs.lng as current_stop_lng,
  cs.appointment_start as current_stop_appointment_start,
  cs.appointment_end as current_stop_appointment_end,
  sc.stop_count,
  coalesce(ch.total_cents, 0)::bigint as total_cents,
  coalesce(ch.linehaul_cents, 0)::bigint as linehaul_cents,
  coalesce(ch.fuel_surcharge_cents, 0)::bigint as fuel_surcharge_cents,
  array_position(array[
    'booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded',
    'en_route_to_receiver', 'at_receiver', 'delivered', 'cancelled'
  ]::text[], l.status) as status_rank,
  -- Appended (fix round 1): the card says when a load's unit is not active.
  t.status as truck_status,
  tr.status as trailer_status,
  -- Appended (fix wave D): the card's warnings read the crew's dated papers,
  -- the other live loads of its driver, truck and trailer, and the list's
  -- search reads the trailer and every stop's place name and city.
  d.cdl_expires_on as driver_cdl_expires_on,
  d.medical_card_expires_on as driver_medical_card_expires_on,
  t.annual_inspection_expires_on as truck_inspection_expires_on,
  t.registration_expires_on as truck_registration_expires_on,
  tr.annual_inspection_expires_on as trailer_inspection_expires_on,
  tr.registration_expires_on as trailer_registration_expires_on,
  -- Other loads of the same room, not archived, assigned or under way, that
  -- name this load's driver (truck, trailer): under-way loads first, then by
  -- number; [] when there are none or no such crew member.
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     -- 0042: a team load's drivers, on either seat of the other load.
     where o.organization_id = l.organization_id and o.id <> l.id and o.archived_at is null
       and (o.driver_id in (l.driver_id, l.co_driver_id) or o.co_driver_id in (l.driver_id, l.co_driver_id))
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as driver_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.truck_id = l.truck_id and o.id <> l.id and o.archived_at is null
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as truck_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.trailer_id = l.trailer_id and o.id <> l.id and o.archived_at is null
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as trailer_other_loads,
  -- Every stop's place name and city, in route order, for the list's search
  -- (one text per load: a search matching two stops still finds one row).
  (select pg_catalog.string_agg(p.name || ' ' || p.city, ' / ' order by s.sequence)
     from public.load_stops s
     join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
    where s.organization_id = l.organization_id and s.load_id = l.id) as stop_search,
  -- Phase 4: the load's POD at a glance (src/lib/documents/pod.ts podState):
  -- accepted when a live POD is accepted, else pending when one awaits
  -- review, else none (no POD, or rejected ones only). One indexed probe of
  -- load_documents_pod_idx per load, so the list may select it.
  coalesce((
    select case when pg_catalog.bool_or(dd.review_status = 'accepted') then 'accepted'
                when pg_catalog.bool_or(dd.review_status = 'pending') then 'pending' end
      from public.load_documents dd
     where dd.load_id = l.id and dd.organization_id = l.organization_id and dd.kind = 'pod' and dd.archived_at is null
  ), 'none') as pod_state,
  -- ── Safety (Phase 7): the crew's Safety papers (crew_compliance above), card only (never LOAD_LIST_COLUMNS) ──
  public.crew_compliance(l.organization_id, 'driver', l.driver_id) as driver_compliance,
  public.crew_compliance(l.organization_id, 'truck', l.truck_id) as truck_compliance,
  public.crew_compliance(l.organization_id, 'trailer', l.trailer_id) as trailer_compliance,
  -- ── end Safety ──
  -- ── Maintenance (Phase 8): the open repair of the load's truck and trailer
  -- (unit_open_repair; its body is in 0013): {id, ro_number, problem, status,
  -- urgency} or null. The card reads them; the list's columns do not.
  public.unit_open_repair(l.organization_id, 'truck', l.truck_id) as truck_open_repair,
  public.unit_open_repair(l.organization_id, 'trailer', l.trailer_id) as trailer_open_repair,
  -- ── end Maintenance ──
  -- ── Load history (0031): appended; plain columns of the load, nothing computed per row ──
  l.imported_at,
  l.legacy_load_number,
  -- 0042: appended; the team's second driver.
  l.co_driver_id,
  cdr.first_name || ' ' || cdr.last_name as co_driver_name
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
left join public.drivers d
  on d.organization_id = l.organization_id and d.id = l.driver_id
-- 0042: the co-driver.
left join public.drivers cdr
  on cdr.organization_id = l.organization_id and cdr.id = l.co_driver_id
left join public.trucks t
  on t.organization_id = l.organization_id and t.id = l.truck_id
left join public.trailers tr
  on tr.organization_id = l.organization_id and tr.id = l.trailer_id
left join public.organization_members dm
  on dm.organization_id = l.organization_id and dm.id = l.dispatcher_member_id
left join public.profiles dp
  on dp.id = dm.user_id
-- First pickup by sequence.
left join lateral (
  select s.appointment_start, s.appointment_end, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence.
left join lateral (
  select s.appointment_start, s.appointment_end, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1
) ld on true
-- Current stop (10а.4): the first one not yet departed.
left join lateral (
  select s.id, s.sequence, s.stop_type, s.appointment_start, s.appointment_end,
         p.name as place_name, p.city, p.state, p.timezone, p.lat, p.lng
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.departed_at is null
   order by s.sequence
   limit 1
) cs on true
cross join lateral (
  select count(*)::int as stop_count
    from public.load_stops s
   where s.organization_id = l.organization_id and s.load_id = l.id
) sc
cross join lateral (
  select sum(x.amount_cents) as total_cents,
         sum(x.amount_cents) filter (where x.kind = 'linehaul') as linehaul_cents,
         sum(x.amount_cents) filter (where x.kind = 'fuel_surcharge') as fuel_surcharge_cents
    from public.load_charges x
   where x.organization_id = l.organization_id and x.load_id = l.id
) ch
where l.archived_at is null
  and l.organization_id in (select public.module_org_ids('loads'));

-- Copy of 0031's planner_load_list: co_driver_id and co_driver_name appended.
create or replace view public.planner_load_list with (security_invoker = false, security_barrier = true) as
select
  l.id,
  l.organization_id,
  l.load_number,
  l.customer_ref,
  l.status,
  l.driver_id,
  c.name as customer_name,
  fp.city as first_pickup_city,
  fp.state as first_pickup_state,
  fp.appointment_start as first_pickup_at,
  fp.appointment_end as first_pickup_end,
  fp.timezone as first_pickup_tz,
  ld.city as last_delivery_city,
  ld.state as last_delivery_state,
  ld.appointment_start as last_delivery_at,
  ld.appointment_end as last_delivery_end,
  least(sp.s, sp.e) as trip_start,
  greatest(sp.s, sp.e) as trip_end,
  -- 0042: appended; the team's second driver.
  l.co_driver_id,
  cdr.first_name || ' ' || cdr.last_name as co_driver_name
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
-- 0042: the co-driver.
left join public.drivers cdr
  on cdr.organization_id = l.organization_id and cdr.id = l.co_driver_id
-- First pickup by sequence (load_list's fp, with its arrival).
left join lateral (
  select s.appointment_start, s.appointment_end, s.arrived_at, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence (load_list's ld, with its departure).
left join lateral (
  select s.appointment_start, s.appointment_end, s.departed_at, p.city, p.state
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1
) ld on true
cross join lateral (
  select coalesce(fp.arrived_at, fp.appointment_start) as s,
         coalesce(ld.departed_at, l.delivered_at, ld.appointment_end, ld.appointment_start) as e
) sp
where l.archived_at is null
  and l.status <> 'cancelled'
  -- 0031: imported history is not planned.
  and l.imported_at is null
  and l.organization_id in (select public.module_org_ids('dispatch'))
  and l.organization_id in (select public.module_org_ids('loads'));

-- Copy of 0031's load_form_options: the driver's seat and dispatcher; either seat of a team
-- load makes a driver busy; the truck's holder is its primary seat; the open seats appended.
create or replace function public.load_form_options(p_org uuid, p_exclude_load_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_today := public.room_today(p_org);
  return pg_catalog.jsonb_build_object(
    'drivers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', d.id, 'name', d.first_name || ' ' || d.last_name, 'driver_number', d.driver_number, 'status', d.status,
               'truck_id', et.truck_id, 'trailer_id', er.trailer_id,
               -- 0042: the driver's seat in that truck and the dispatcher who runs the driver.
               'seat', et.seat, 'fleet_manager_member_id', d.fleet_manager_member_id,
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when d.cdl_expires_on < v_today then 'cdl' end,
                            case when d.medical_card_expires_on < v_today then 'medical_card' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'driver', d.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  -- 0042: either seat of a team load.
                                  where o.organization_id = p_org and (o.driver_id = d.id or o.co_driver_id = d.id) and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb))
             order by d.last_name, d.first_name, d.id)
        from public.drivers d
        left join public.equipment_assignments et
          on et.organization_id = d.organization_id and et.driver_id = d.id and et.asset_type = 'truck' and et.ended_at is null
        left join public.equipment_assignments er
          on er.organization_id = d.organization_id and er.driver_id = d.id and er.asset_type = 'trailer' and er.ended_at is null
       where d.organization_id = p_org and d.archived_at is null and d.status <> 'terminated'), '[]'::jsonb),
    'trucks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', t.id, 'unit_number', t.unit_number, 'status', t.status,
               -- Maintenance (Phase 8): an open repair (unit_in_repair, 0013); the picker marks it.
               'in_repair', public.unit_in_repair(p_org, 'truck', t.id),
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when t.annual_inspection_expires_on < v_today then 'inspection' end,
                            case when t.registration_expires_on < v_today then 'registration' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'truck', t.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  where o.organization_id = p_org and o.truck_id = t.id and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb),
               'holder_name', (select hd.first_name || ' ' || hd.last_name
                                 from public.equipment_assignments ea
                                 join public.drivers hd on hd.organization_id = ea.organization_id and hd.id = ea.driver_id
                                -- 0042: the primary seat (a team truck has two open rows).
                                where ea.organization_id = t.organization_id and ea.truck_id = t.id and ea.ended_at is null and ea.seat = 'primary'),
               -- 0042: the open seats, for filling the crew from the truck.
               'primary_driver_id', (select ea.driver_id from public.equipment_assignments ea
                                      where ea.organization_id = t.organization_id and ea.truck_id = t.id and ea.ended_at is null and ea.seat = 'primary'),
               'co_driver_id', (select ea.driver_id from public.equipment_assignments ea
                                 where ea.organization_id = t.organization_id and ea.truck_id = t.id and ea.ended_at is null and ea.seat = 'co'),
               'last_drop', (select case when p.lat is not null then pg_catalog.jsonb_build_object('lat', p.lat, 'lng', p.lng) end
                               from public.loads l
                               join lateral (
                                 select s.place_id, s.appointment_start from public.load_stops s
                                  where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
                                  order by s.sequence desc limit 1) ls on true
                               join public.places p on p.organization_id = l.organization_id and p.id = ls.place_id
                              where l.organization_id = t.organization_id and l.truck_id = t.id
                                and l.status <> 'cancelled' and l.archived_at is null
                                and l.imported_at is null -- 0031: history's city places have no coordinates
                                and l.id is distinct from p_exclude_load_id
                              order by ls.appointment_start desc, l.created_at desc
                              limit 1))
             -- Decision 11: the problem only where unit_open_repair (0013) tells this caller; no key otherwise.
             || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('repair_problem', public.unit_open_repair(p_org, 'truck', t.id) ->> 'problem'))
             order by t.unit_number, t.id)
        from public.trucks t
       where t.organization_id = p_org and t.archived_at is null), '[]'::jsonb),
    'trailers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', r.id, 'unit_number', r.unit_number, 'status', r.status,
               -- Maintenance (Phase 8): an open repair (unit_in_repair, 0013); the picker marks it.
               'in_repair', public.unit_in_repair(p_org, 'trailer', r.id),
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when r.annual_inspection_expires_on < v_today then 'inspection' end,
                            case when r.registration_expires_on < v_today then 'registration' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'trailer', r.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  where o.organization_id = p_org and o.trailer_id = r.id and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb),
               'holder_name', (select hd.first_name || ' ' || hd.last_name
                                 from public.equipment_assignments ea
                                 join public.drivers hd on hd.organization_id = ea.organization_id and hd.id = ea.driver_id
                                where ea.organization_id = r.organization_id and ea.trailer_id = r.id and ea.ended_at is null))
             || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('repair_problem', public.unit_open_repair(p_org, 'trailer', r.id) ->> 'problem'))
             order by r.unit_number, r.id)
        from public.trailers r
       where r.organization_id = p_org and r.archived_at is null), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', x.id, 'name', x.name, 'loads_access', public.member_has_loads_access(p_org, x.id)) order by pg_catalog.lower(x.name), x.id)
        from (select m.id, coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), nullif(pg_catalog.btrim(m.title), ''), 'Unnamed member') as name
                from public.organization_members m
                left join public.profiles pr on pr.id = m.user_id
               where m.organization_id = p_org and m.is_active) x), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.load_form_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.load_form_options(uuid, uuid) to authenticated;

-- Copy of 0017's live_truck_list: one row per truck (the primary seat), the co-driver appended.
create or replace view public.live_truck_list with (security_invoker = false, security_barrier = true) as
select
  t.id as truck_id,
  t.organization_id,
  t.unit_number,
  t.status as truck_status,
  a.driver_id,
  d.first_name || ' ' || d.last_name as driver_name,
  al.id as active_load_id,
  -- Spec 10а.5: free = active truck with a driver and no active load.
  (t.status = 'active' and a.driver_id is not null and al.id is null) as is_free,
  p.lat,
  p.lng,
  p.heading_deg,
  p.speed_mph,
  p.located_at,
  p.location_label,
  h.duty_status,
  h.drive_remaining_min,
  h.shift_remaining_min,
  h.cycle_remaining_min,
  h.captured_at as hos_captured_at,
  -- New in 0017, last (create or replace view only appends columns): the live
  -- map names a truck by its plate, the unit number when it has none.
  t.plate_number,
  -- 0042: appended; a team truck's co-driver.
  co.driver_id as co_driver_id,
  cd.first_name || ' ' || cd.last_name as co_driver_name
from public.trucks t
left join public.equipment_assignments a
  on a.organization_id = t.organization_id and a.truck_id = t.id
 and a.asset_type = 'truck' and a.ended_at is null
 and a.seat = 'primary' -- 0042: one row per truck
left join public.drivers d
  on d.organization_id = t.organization_id and d.id = a.driver_id
-- 0042: the co seat.
left join public.equipment_assignments co
  on co.organization_id = t.organization_id and co.truck_id = t.id
 and co.asset_type = 'truck' and co.ended_at is null and co.seat = 'co'
left join public.drivers cd
  on cd.organization_id = t.organization_id and cd.id = co.driver_id
left join lateral (
  select l.id
    from public.loads l
    left join lateral (
      select s.appointment_start
        from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
       order by s.sequence
       limit 1
    ) fp on true
   where l.organization_id = t.organization_id and l.truck_id = t.id and l.archived_at is null
     and l.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
   order by (l.status = 'assigned'), fp.appointment_start asc nulls last, l.id
   limit 1
) al on true
left join public.truck_positions p
  on p.organization_id = t.organization_id and p.truck_id = t.id
left join public.driver_hos h
  on h.organization_id = t.organization_id and h.driver_id = a.driver_id
where t.archived_at is null
  and t.organization_id in (select public.module_org_ids('dispatch'));


-- ── Self-tests (section 2) ──────────────────────────────────────────────────

do $$
begin
  if not has_column_privilege('authenticated', 'public.loads', 'co_driver_id', 'insert')
     or not has_column_privilege('authenticated', 'public.loads', 'co_driver_id', 'update') then
    raise exception '0042: wrong column grants on loads.co_driver_id';
  end if;
  if has_function_privilege('anon', 'public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid, uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid, uuid)', 'execute') then
    raise exception '0042: wrong execute grants on assign_load';
  end if;
  if not exists (select 1 from pg_trigger g
                  where g.tgrelid = 'public.loads'::regclass and g.tgname = 'loads_sync_assignment'
                    and (select a.attnum from pg_attribute a where a.attrelid = g.tgrelid and a.attname = 'co_driver_id') = any (g.tgattr::int2[])) then
    raise exception '0042: loads_sync_assignment does not watch co_driver_id';
  end if;
  if exists (select 1 from pg_class c
              where c.oid in ('public.load_list'::regclass, 'public.planner_load_list'::regclass, 'public.live_truck_list'::regclass)
                and not (c.reloptions @> array['security_barrier=true'])) then
    raise exception '0042: a load view lost security_barrier';
  end if;
end $$;

-- ── 3. Team pay (decision 265) ──────────────────────────────────────────────

-- Each driver of a team load is paid at their own terms for all its miles: a
-- load is paid once per driver, not once. A line carries its settlement's
-- driver; a trigger fills it, so every writer (the functions, the seed) agrees.
alter table public.driver_settlement_lines add column driver_id uuid;

update public.driver_settlement_lines x
   set driver_id = s.driver_id
  from public.driver_settlements s
 where s.id = x.settlement_id and x.driver_id is null;

alter table public.driver_settlement_lines
  alter column driver_id set not null,
  add constraint driver_settlement_lines_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id);

create or replace function public.set_settlement_line_driver()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select s.driver_id into new.driver_id
    from public.driver_settlements s
   where s.organization_id = new.organization_id and s.id = new.settlement_id;
  return new;
end;
$$;

revoke all on function public.set_settlement_line_driver() from public, anon, authenticated;

create trigger driver_settlement_lines_set_driver
  before insert or update of settlement_id, driver_id on public.driver_settlement_lines
  for each row execute function public.set_settlement_line_driver();

drop index public.driver_settlement_lines_load_once;
-- A load is paid once per driver: at most one live line of each kind per load and driver.
create unique index driver_settlement_lines_load_once on public.driver_settlement_lines (load_id, kind, driver_id) where is_live and load_id is not null;

-- A driver change on a load with live lines keeps 0015's rule (none beyond
-- billing_started on a billed or paid load, guard_load_row); the co-driver
-- follows it unchanged.

-- Copy of 0031's settlement_fill: the loads of either seat, paid once per driver.
create or replace function public.settlement_fill(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s public.driver_settlements;
  t public.driver_pay_terms;
  r record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_seq int := 0;
  v_base bigint;
  v_amount bigint;
  v_loads int := 0;
  v_loaded numeric := 0;
  v_empty numeric := 0;
  v_lh bigint := 0;
  v_fsc bigint := 0;
  v_det bigint := 0;
  v_balance bigint;
  v_escrow bigint;
begin
  select * into s from public.driver_settlements x where x.id = p_id;
  select * into t from public.driver_pay_terms x where x.organization_id = s.organization_id and x.driver_id = s.driver_id;
  if not found then
    raise exception 'no_pay_terms';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = s.organization_id;
  v_from := (s.week_start::timestamp) at time zone v_tz;
  v_to := ((s.week_start + 7)::timestamp) at time zone v_tz;
  delete from public.driver_settlement_lines x where x.settlement_id = s.id;

  for r in
    select l.id, l.load_number, l.loaded_mi, l.empty_mi, l.delivered_at,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'linehaul'), 0)::bigint as linehaul,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'fuel_surcharge'), 0)::bigint as fsc,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'detention'), 0)::bigint as det,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
             order by st.sequence limit 1) as origin,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
             order by st.sequence desc limit 1) as dest
      from public.loads l
     where l.organization_id = s.organization_id and (l.driver_id = s.driver_id or l.co_driver_id = s.driver_id) -- 0042: either seat
       and l.status = 'delivered' and l.archived_at is null
       -- 0031: imported history is never paid through a settlement.
       and l.imported_at is null
       and l.delivered_at >= v_from and l.delivered_at < v_to
       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.driver_id = s.driver_id and x.is_live) -- 0042: paid once per driver
     order by l.delivered_at, l.load_number, l.id
  loop
    v_loads := v_loads + 1;
    v_loaded := v_loaded + coalesce(r.loaded_mi, 0);
    v_empty := v_empty + coalesce(r.empty_mi, 0);
    v_lh := v_lh + r.linehaul;
    v_fsc := v_fsc + r.fsc;
    v_det := v_det + r.det;
    v_seq := v_seq + 1;
    if t.pay_method = 'per_mile' then
      v_amount := pg_catalog.round(coalesce(r.loaded_mi, 0) * t.loaded_rate_mills / 10)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.loaded_rate_mills, v_amount);
    else
      v_base := r.linehaul + case when t.percent_includes_fuel then r.fsc else 0 end;
      v_amount := pg_catalog.round(v_base * t.pay_percent / 100)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.pay_percent, v_base, v_amount);
    end if;
    if t.empty_rate_mills is not null and coalesce(r.empty_mi, 0) > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'empty_miles', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.empty_mi, t.empty_rate_mills, pg_catalog.round(r.empty_mi * t.empty_rate_mills / 10)::bigint);
    end if;
    if t.detention_share_pct > 0 and r.det > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'detention', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              t.detention_share_pct, r.det, pg_catalog.round(r.det * t.detention_share_pct / 100)::bigint);
    end if;
  end loop;

  if t.escrow_weekly_cents > 0 then
    v_balance := public.escrow_balance_of(s.organization_id, s.driver_id, s.id);
    v_escrow := case when t.escrow_target_cents is null then t.escrow_weekly_cents
                     else least(t.escrow_weekly_cents, greatest(t.escrow_target_cents - v_balance, 0)) end;
    if v_escrow > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'escrow', v_balance, -v_escrow);
    end if;
  end if;

  update public.driver_pay_items i
     set settlement_id = s.id
   where i.organization_id = s.organization_id and i.driver_id = s.driver_id
     and i.settlement_id is null and i.archived_at is null and i.item_on <= s.pay_on;
  for r in
    select i.id, i.kind, i.amount_cents, i.note, l.load_number
      from public.driver_pay_items i
      left join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
     where i.organization_id = s.organization_id and i.settlement_id = s.id
     order by i.item_on, i.created_at, i.id
  loop
    v_seq := v_seq + 1;
    insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, pay_item_id, load_number, description, amount_cents)
    values (s.organization_id, s.id, v_seq, r.kind, r.id, r.load_number, r.note,
            case when r.kind in ('advance', 'fine', 'deduction') then -r.amount_cents else r.amount_cents end);
  end loop;

  update public.driver_settlements x
     set pay_method = t.pay_method, loads_count = v_loads, loaded_mi = v_loaded, empty_mi = v_empty,
         linehaul_cents = v_lh, fuel_surcharge_cents = v_fsc, detention_cents = v_det
   where x.id = s.id;
  perform public.settlement_refresh_totals(s.id);
end;
$$;

revoke all on function public.settlement_fill(uuid) from public, anon, authenticated;

-- Copies of 0031's settlement_build, payroll_unsettled and payroll_load_options: either seat.
create or replace function public.settlement_build(p_org uuid, p_week_start date)
returns table (settlement_id uuid, driver_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_id uuid;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not (p_org in (select public.edit_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 or p_week_start > public.room_today(p_org) then
    raise exception 'week_invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payroll:' || p_org::text, 0));
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  for d in
    select dr.id, t.pay_method
      from public.drivers dr
      join public.driver_pay_terms t on t.organization_id = dr.organization_id and t.driver_id = dr.id
     where dr.organization_id = p_org
       and not exists (select 1 from public.driver_settlements x
                        where x.organization_id = p_org and x.driver_id = dr.id and x.week_start = p_week_start and x.status <> 'void')
       and (exists (select 1 from public.loads l
                     where l.organization_id = p_org and (l.driver_id = dr.id or l.co_driver_id = dr.id) and l.status = 'delivered' and l.archived_at is null -- 0042: either seat
                       and l.imported_at is null -- 0031
                       and l.delivered_at >= v_from and l.delivered_at < v_to
                       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.driver_id = dr.id and x.is_live)) -- 0042: per driver
            or exists (select 1 from public.driver_pay_items i
                        where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                          and i.archived_at is null and i.item_on <= p_week_start + 10))
     order by dr.driver_number, dr.id
  loop
    insert into public.driver_settlements (organization_id, driver_id, week_start, week_end, pay_on, pay_method, created_by)
    values (p_org, d.id, p_week_start, p_week_start + 6, p_week_start + 10, d.pay_method, public.verified_uid())
    returning id into v_id;
    perform public.settlement_fill(v_id);
    settlement_id := v_id;
    driver_id := d.id;
    return next;
  end loop;
end;
$$;

create or replace function public.payroll_unsettled(p_org uuid, p_week_start date)
returns table (driver_id uuid, driver_number text, driver_name text, driver_type text, has_terms boolean, loads_count int, items_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 then
    raise exception 'week_invalid';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  return query
    select x.id, x.driver_number, x.driver_name, x.driver_type, x.has_terms, x.loads_count, x.items_count
      from (
        select dr.id, dr.driver_number, pg_catalog.concat_ws(' ', dr.first_name, dr.last_name) as driver_name, dr.driver_type,
               exists (select 1 from public.driver_pay_terms t where t.organization_id = p_org and t.driver_id = dr.id) as has_terms,
               (select pg_catalog.count(*)::int from public.loads l
                 where l.organization_id = p_org and (l.driver_id = dr.id or l.co_driver_id = dr.id) and l.status = 'delivered' and l.archived_at is null -- 0042: either seat
                   and l.imported_at is null -- 0031
                   and l.delivered_at >= v_from and l.delivered_at < v_to
                   and not exists (select 1 from public.driver_settlement_lines z where z.load_id = l.id and z.driver_id = dr.id and z.is_live)) as loads_count, -- 0042: per driver
               (select pg_catalog.count(*)::int from public.driver_pay_items i
                 where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                   and i.archived_at is null and i.item_on <= p_week_start + 10) as items_count
          from public.drivers dr
         where dr.organization_id = p_org
           and not exists (select 1 from public.driver_settlements s
                            where s.organization_id = p_org and s.driver_id = dr.id and s.week_start = p_week_start and s.status <> 'void')
      ) x
     where x.loads_count > 0 or x.items_count > 0
     order by x.driver_number, x.id
     limit 1000;
end;
$$;

create or replace function public.payroll_load_options(p_org uuid, p_driver_id uuid)
returns table (id uuid, load_number text, status text, route text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select l.id, l.load_number, l.status,
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
                             order by st.sequence limit 1), ''), '—')
           || ' → ' ||
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
                             order by st.sequence desc limit 1), ''), '—')
      from public.loads l
     where l.organization_id = p_org and (l.driver_id = p_driver_id or l.co_driver_id = p_driver_id) and l.archived_at is null -- 0042: either seat
       and l.imported_at is null -- 0031
       and l.status in ('delivered', 'cancelled')
     order by coalesce(l.delivered_at, l.cancelled_at) desc, l.load_number desc, l.id
     limit 50;
end;
$$;

revoke all on function public.settlement_build(uuid, date) from public, anon, authenticated;
revoke all on function public.payroll_unsettled(uuid, date) from public, anon, authenticated;
revoke all on function public.payroll_load_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.settlement_build(uuid, date) to authenticated;
grant execute on function public.payroll_unsettled(uuid, date) to authenticated;
grant execute on function public.payroll_load_options(uuid, uuid) to authenticated;

do $$
begin
  if exists (select 1 from public.driver_settlement_lines x join public.driver_settlements s on s.id = x.settlement_id
              where x.driver_id is distinct from s.driver_id) then
    raise exception '0042: a settlement line names another driver than its settlement';
  end if;
  if pg_catalog.pg_get_indexdef('public.driver_settlement_lines_load_once'::regclass) not like '%(load_id, kind, driver_id)%' then
    raise exception '0042: driver_settlement_lines_load_once is not per driver';
  end if;
end $$;

-- ── 4. Reassigning dispatchers, the board's row details, the summary ───────

-- A member's name as load_form_options gives it (0031).
create or replace function public.member_display_name(p_org uuid, p_member uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), nullif(pg_catalog.btrim(m.title), ''), 'Unnamed member')
    from public.organization_members m
    left join public.profiles pr on pr.id = m.user_id
   where m.organization_id = p_org and m.id = p_member;
$$;

revoke all on function public.member_display_name(uuid, uuid) from public, anon, authenticated;

-- Drivers → dispatcher (spec §3). drivers edit; loads edit too when their open loads
-- move. The target is checked as decision 13 (member_has_loads_access), or null for
-- "No dispatcher". Open loads: not delivered, cancelled or archived, the driver on
-- either seat; moved only when their dispatcher is empty or the driver's previous one,
-- the rest are counted as kept. Returns the changed rows for the action's audit:
-- { drivers: [{id, from}], loads: [{id, from}], loads_kept }.
create or replace function public.reassign_drivers_dispatcher(p_org uuid, p_driver_ids uuid[], p_to uuid, p_move_loads boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_was uuid[];
  v_drivers jsonb;
  v_loads jsonb := '[]'::jsonb;
  v_kept int := 0;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('drivers'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(p_move_loads, false) and not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_driver_ids is null or pg_catalog.cardinality(p_driver_ids) = 0 or pg_catalog.cardinality(p_driver_ids) > 500 then
    raise exception 'invalid_input';
  end if;
  if p_to is not null and not public.member_has_loads_access(p_org, p_to) then
    raise exception 'invalid_choice' using detail = 'dispatcher_member_id';
  end if;

  select coalesce(pg_catalog.array_agg(x.id order by x.id), '{}'), coalesce(pg_catalog.array_agg(x.was order by x.id), '{}')
    into v_ids, v_was
    from (select d.id, d.fleet_manager_member_id as was
            from public.drivers d
           where d.organization_id = p_org and d.id = any (p_driver_ids) and d.archived_at is null
           order by d.id
             for update) x;

  with changed as (
    update public.drivers d
       set fleet_manager_member_id = p_to
      from unnest(v_ids, v_was) w(id, was)
     where d.organization_id = p_org and d.id = w.id and w.was is distinct from p_to
    returning d.id, w.was
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'from', c.was) order by c.id), '[]'::jsonb)
    into v_drivers from changed c;

  if coalesce(p_move_loads, false) and pg_catalog.cardinality(v_ids) > 0 then
    with open_loads as (
      select l.id, l.dispatcher_member_id as was,
             (l.dispatcher_member_id is null
              or exists (select 1 from unnest(v_ids, v_was) w(id, was)
                          where (w.id = l.driver_id or w.id = l.co_driver_id) and w.was = l.dispatcher_member_id)) as follows
        from public.loads l
       where l.organization_id = p_org and l.archived_at is null
         and l.status not in ('delivered', 'cancelled')
         and (l.driver_id = any (v_ids) or l.co_driver_id = any (v_ids))
         and l.dispatcher_member_id is distinct from p_to
       order by l.id
         for update
    ), moved as (
      update public.loads l
         set dispatcher_member_id = p_to
        from open_loads o
       where l.organization_id = p_org and l.id = o.id and o.follows
      returning l.id, o.was
    )
    select coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'from', m.was) order by m.id) from moved m), '[]'::jsonb),
           (select pg_catalog.count(*)::int from open_loads o where not o.follows)
      into v_loads, v_kept;
  end if;

  return pg_catalog.jsonb_build_object('drivers', v_drivers, 'loads', v_loads, 'loads_kept', v_kept);
end;
$$;

revoke all on function public.reassign_drivers_dispatcher(uuid, uuid[], uuid, boolean) from public, anon, authenticated;
grant execute on function public.reassign_drivers_dispatcher(uuid, uuid[], uuid, boolean) to authenticated;

-- Loads → dispatcher (spec §3). loads edit; the target as above. A cancelled, billed
-- or paid load keeps its dispatcher (the client rules load_cancelled and
-- billing_started) and is counted as kept. Returns { loads: [{id, from}], loads_kept }.
create or replace function public.reassign_loads_dispatcher(p_org uuid, p_load_ids uuid[], p_to uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_loads jsonb;
  v_kept int;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_load_ids is null or pg_catalog.cardinality(p_load_ids) = 0 or pg_catalog.cardinality(p_load_ids) > 500 then
    raise exception 'invalid_input';
  end if;
  if p_to is not null and not public.member_has_loads_access(p_org, p_to) then
    raise exception 'invalid_choice' using detail = 'dispatcher_member_id';
  end if;
  with picked as (
    select l.id, l.dispatcher_member_id as was,
           (l.status <> 'cancelled' and l.billing_status not in ('billed', 'paid')) as movable
      from public.loads l
     where l.organization_id = p_org and l.id = any (p_load_ids) and l.archived_at is null
       and l.dispatcher_member_id is distinct from p_to
     order by l.id
       for update
  ), moved as (
    update public.loads l
       set dispatcher_member_id = p_to
      from picked p
     where l.organization_id = p_org and l.id = p.id and p.movable
    returning l.id, p.was
  )
  select coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'from', m.was) order by m.id) from moved m), '[]'::jsonb),
         (select pg_catalog.count(*)::int from picked p where not p.movable)
    into v_loads, v_kept;
  return pg_catalog.jsonb_build_object('loads', v_loads, 'loads_kept', v_kept);
end;
$$;

revoke all on function public.reassign_loads_dispatcher(uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.reassign_loads_dispatcher(uuid, uuid[], uuid) to authenticated;

-- Copy of 0014's planner_driver_list with the row details of spec §5 appended:
-- the dispatcher, the truck's other seat, the driver's trailer, and the next
-- availability (the last delivery of the driver's latest open load on either seat;
-- with none, the home city and state, now).
create or replace view public.planner_driver_list with (security_invoker = false, security_barrier = true) as
select
  d.id as driver_id,
  d.organization_id,
  d.driver_number,
  d.first_name || ' ' || d.last_name as driver_name,
  d.status as driver_status,
  a.truck_id,
  t.unit_number as truck_unit,
  -- Company rules (2026-11-16): the papers sync_load_assignment (0008) checks,
  -- so the board does not offer "Assign here" on a driver who would be refused.
  d.cdl_expires_on as driver_cdl_expires_on,
  d.medical_card_expires_on as driver_medical_card_expires_on,
  -- 0042: the row details.
  d.fleet_manager_member_id as dispatcher_member_id,
  case when d.fleet_manager_member_id is not null
       then coalesce(nullif(pg_catalog.btrim(fp.full_name), ''), nullif(pg_catalog.btrim(fm.title), ''), 'Unnamed member') end as dispatcher_name,
  (select p.first_name || ' ' || p.last_name
     from public.equipment_assignments o
     join public.drivers p on p.organization_id = o.organization_id and p.id = o.driver_id
    where o.organization_id = a.organization_id and o.truck_id = a.truck_id and o.asset_type = 'truck'
      and o.ended_at is null and o.driver_id <> d.id
    order by o.seat, o.id
    limit 1) as co_seat_driver_name,
  tw.trailer_id,
  tr.unit_number as trailer_unit,
  tr.equipment_type,
  -- The next availability comes from the loads: none without the loads right (security review),
  -- as planner_load_list needs dispatch and loads.
  case when not lv.ok then null when nx.load_id is not null then nx.city else d.home_city end as next_available_city,
  case when not lv.ok then null when nx.load_id is not null then nx.state else d.home_state end as next_available_state,
  case when not lv.ok then null when nx.load_id is not null then nx.at else pg_catalog.now() end as next_available_at
from public.drivers d
left join public.equipment_assignments a
  on a.organization_id = d.organization_id and a.driver_id = d.id
 and a.asset_type = 'truck' and a.ended_at is null
left join public.trucks t
  on t.organization_id = a.organization_id and t.id = a.truck_id
left join public.organization_members fm
  on fm.organization_id = d.organization_id and fm.id = d.fleet_manager_member_id
left join public.profiles fp
  on fp.id = fm.user_id
left join lateral (
  select w.trailer_id from public.equipment_assignments w
   where w.organization_id = d.organization_id and w.driver_id = d.id and w.asset_type = 'trailer' and w.ended_at is null
   order by w.started_at desc, w.id
   limit 1
) tw on true
left join public.trailers tr
  on tr.organization_id = d.organization_id and tr.id = tw.trailer_id
cross join lateral (
  select d.organization_id in (select public.module_org_ids('loads')) as ok
) lv
left join lateral (
  select l.id as load_id, pl.city, pl.state, coalesce(st.appointment_end, st.appointment_start) as at
    from public.loads l
    join lateral (
      select s.place_id, s.appointment_start, s.appointment_end from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
       order by s.sequence desc
       limit 1
    ) st on true
    join public.places pl on pl.organization_id = l.organization_id and pl.id = st.place_id
   where lv.ok and l.organization_id = d.organization_id and (l.driver_id = d.id or l.co_driver_id = d.id)
     and l.archived_at is null and l.status not in ('delivered', 'cancelled')
   order by coalesce(st.appointment_end, st.appointment_start) desc, l.id desc
   limit 1
) nx on true
where d.archived_at is null
  and d.status <> 'terminated'
  and d.organization_id in (select public.module_org_ids('dispatch'));

-- The dispatcher summary above the board (spec §6): one row per dispatcher (null for
-- "No dispatcher") of room p_org: their drivers (active, not archived), those with no
-- open load on either seat, the open loads the member dispatches, and the loads (not
-- cancelled) whose last delivery falls in the room's Monday week.
create or replace function public.dispatcher_summary(p_org uuid)
returns table (member_id uuid, name text, drivers int, available_now int, open_loads int, delivering_this_week int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_mon date;
begin
  -- Load counts: dispatch and loads, as planner_load_list (security review).
  if p_org is null or not (p_org in (select public.module_org_ids('dispatch')))
     or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_mon := public.room_today(p_org);
  v_mon := v_mon - (pg_catalog.date_part('isodow', v_mon)::int - 1);
  return query
    with dr as (
      select d.fleet_manager_member_id as m,
             not exists (select 1 from public.loads l
                          where l.organization_id = d.organization_id and (l.driver_id = d.id or l.co_driver_id = d.id)
                            and l.archived_at is null and l.status not in ('delivered', 'cancelled')) as free
        from public.drivers d
       where d.organization_id = p_org and d.archived_at is null and d.status <> 'terminated'
    ), ld as (
      select l.dispatcher_member_id as m,
             l.status not in ('delivered', 'cancelled') as open,
             coalesce(((select s.appointment_start from public.load_stops s
                         where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
                         order by s.sequence desc limit 1) at time zone v_tz)::date between v_mon and v_mon + 6, false) as this_week
        from public.loads l
       where l.organization_id = p_org and l.archived_at is null and l.status <> 'cancelled' and l.imported_at is null
    ), keys as (
      select dr.m from dr union select ld.m from ld where ld.open or ld.this_week
    )
    select k.m,
           case when k.m is null then null else public.member_display_name(p_org, k.m) end,
           (select pg_catalog.count(*)::int from dr where dr.m is not distinct from k.m),
           (select pg_catalog.count(*)::int from dr where dr.m is not distinct from k.m and dr.free),
           (select pg_catalog.count(*)::int from ld where ld.m is not distinct from k.m and ld.open),
           (select pg_catalog.count(*)::int from ld where ld.m is not distinct from k.m and ld.this_week)
      from keys k
     order by k.m is null, pg_catalog.lower(public.member_display_name(p_org, k.m)), k.m;
end;
$$;

revoke all on function public.dispatcher_summary(uuid) from public, anon, authenticated;
grant execute on function public.dispatcher_summary(uuid) to authenticated;

-- Dispatchers Task 6: the "Change dispatcher" picker. The active members of the
-- room who may work loads (decision 13, member_has_loads_access, closed to
-- clients), by name. For anyone who sees drivers or loads in the room; the
-- reassign functions check the chosen member again.
create or replace function public.dispatcher_options(p_org uuid)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or not (p_org in (select public.module_org_ids('drivers')) or p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select x.id, x.name
      from (select m.id, coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), nullif(pg_catalog.btrim(m.title), ''), 'Unnamed member') as name
              from public.organization_members m
              left join public.profiles pr on pr.id = m.user_id
             where m.organization_id = p_org and m.is_active) x
     where public.member_has_loads_access(p_org, x.id)
     order by pg_catalog.lower(x.name), x.id;
end;
$$;

revoke all on function public.dispatcher_options(uuid) from public, anon, authenticated;
grant execute on function public.dispatcher_options(uuid) to authenticated;

commit;
