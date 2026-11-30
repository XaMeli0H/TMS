-- 0040. Fleet board (feedback item 9, decision 141): one row per truck with
-- its driver, trailer and notes, the trailers without a driver, and the
-- history of who had which truck and trailer.
--
-- No earlier migration is edited. What this adds:
--
--   1. trucks.safety_notes (trimmed, 1..2000 characters; empty is null), added to
--      the client's insert and update column grants of trucks.
--   2. Three read-only views, all security_invoker = true, so the RLS of every table
--      underneath applies to the caller (a member without drivers view gets no driver
--      columns, without trucks view no rows). No security_barrier: no view filters on
--      its own, each base table's RLS is the barrier, and a barrier made the history
--      compute every period before ORDER BY and LIMIT.
--        fleet_board                one row per live truck
--        fleet_unattached_trailers  live trailers not on a truck: no open assignment,
--                                   or held by a driver who has no open truck
--        fleet_assignment_history   one row per equipment assignment period
--      Each carries organization_id and archived_at (always null) so the list
--      machinery reads them like any other list source.
--   3. Self-tests (the temporary rooms are removed in the same block).

begin;

-- ── 1. trucks.safety_notes ─────────────────────────────────────────────────

alter table public.trucks
  add column safety_notes text check (safety_notes = btrim(safety_notes) and length(safety_notes) between 1 and 2000);

grant insert (safety_notes) on table public.trucks to authenticated;
grant update (safety_notes) on table public.trucks to authenticated;

-- ── 2. Views ───────────────────────────────────────────────────────────────

-- papers_due: the paper kinds that are past or within 30 days of the room's today
-- (organizations.timezone): truck_inspection, truck_registration, trailer_inspection,
-- trailer_registration, driver_cdl, driver_medical (a registration without an
-- expiry has no date, 0032, so it is never due). open_repairs: repair orders of the truck or of its
-- trailer that are not completed or cancelled (what the caller's maintenance
-- rights show).
create view public.fleet_board with (security_invoker = true) as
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
  ]::text[], null) as papers_due
from public.trucks tr
join public.organizations o on o.id = tr.organization_id
cross join lateral (select (now() at time zone o.timezone)::date as today) x
left join public.fleet_options tro
  on tro.organization_id = tr.organization_id and tro.id = tr.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tr.organization_id and ea.truck_id = tr.id and ea.asset_type = 'truck' and ea.ended_at is null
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
where tr.archived_at is null;

-- Not on a truck: no open assignment (a loose trailer, driver columns empty), or held
-- by a driver who has no open truck assignment (driver columns say whose).
create view public.fleet_unattached_trailers with (security_invoker = true) as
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
  null::timestamptz as archived_at
from public.trailers tl
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tl.organization_id and ea.trailer_id = tl.id and ea.ended_at is null
left join public.drivers d
  on d.organization_id = ea.organization_id and d.id = ea.driver_id
where tl.archived_at is null
  and (ea.id is null
       or not exists (
         select 1 from public.equipment_assignments tk
          where tk.organization_id = tl.organization_id and tk.driver_id = ea.driver_id
            and tk.asset_type = 'truck' and tk.ended_at is null));

create view public.fleet_assignment_history with (security_invoker = true) as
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
  null::timestamptz as archived_at
from public.equipment_assignments ea
left join public.trucks tk on tk.organization_id = ea.organization_id and tk.id = ea.truck_id
left join public.trailers tt on tt.organization_id = ea.organization_id and tt.id = ea.trailer_id
left join public.drivers d on d.organization_id = ea.organization_id and d.id = ea.driver_id;

revoke all on table public.fleet_board, public.fleet_unattached_trailers, public.fleet_assignment_history from public, anon, authenticated;
grant select on table public.fleet_board, public.fleet_unattached_trailers, public.fleet_assignment_history to authenticated;
grant all on table public.fleet_board, public.fleet_unattached_trailers, public.fleet_assignment_history to service_role;

-- ── 3. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  v_org uuid;
  v_other uuid;
  v_truck uuid;
  v_truck2 uuid;
  v_trailer uuid;
  v_trailer2 uuid;
  v_trailer3 uuid;
  v_driver uuid;
  v_driver2 uuid;
  v_today date;
  v_row record;
  v_failed boolean;
  r text;
begin
  if not has_column_privilege('authenticated', 'public.trucks', 'safety_notes', 'insert')
     or not has_column_privilege('authenticated', 'public.trucks', 'safety_notes', 'update') then
    raise exception '0040: authenticated cannot write trucks.safety_notes';
  end if;
  foreach r in array array['fleet_board', 'fleet_unattached_trailers', 'fleet_assignment_history'] loop
    if has_table_privilege('anon', 'public.' || r, 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.' || r, 'insert,update,delete,truncate')
       or not has_table_privilege('authenticated', 'public.' || r, 'select') then
      raise exception '0040: wrong privileges on %', r;
    end if;
    if not exists (select 1 from pg_class c where c.oid = ('public.' || r)::regclass
                   and c.reloptions @> array['security_invoker=true']
                   and not c.reloptions @> array['security_barrier=true']) then
      raise exception '0040: % must be security_invoker without security_barrier', r;
    end if;
  end loop;

  insert into public.organizations (name) values ('0040 check') returning id into v_org;
  insert into public.organizations (name) values ('0040 other') returning id into v_other;
  select (now() at time zone o.timezone)::date into v_today from public.organizations o where o.id = v_org;

  insert into public.trucks (organization_id, unit_number, ownership, safety_notes, annual_inspection_expires_on, registration_no_expiry)
    values (v_org, 'F0040', 'owner_operator', 'Brake check every month', v_today + 10, true) returning id into v_truck;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'F0040B') returning id into v_truck2;
  insert into public.trucks (organization_id, unit_number) values (v_other, 'F0040O');
  insert into public.trailers (organization_id, unit_number, registration_expires_on) values (v_org, 'FT0040', v_today - 1) returning id into v_trailer;
  insert into public.trailers (organization_id, unit_number) values (v_org, 'FT0040B') returning id into v_trailer2;
  insert into public.drivers (organization_id, driver_number, first_name, last_name, phone, driver_type)
    values (v_org, 'F0040', 'Pat', 'Rivera', '+13125550140', 'company') returning id into v_driver;

  insert into public.trailers (organization_id, unit_number) values (v_org, 'FT0040C') returning id into v_trailer3;
  insert into public.drivers (organization_id, driver_number, first_name, last_name)
    values (v_org, 'F0040B', 'Sam', 'Okoye') returning id into v_driver2;

  begin
    insert into public.trucks (organization_id, unit_number, safety_notes) values (v_org, 'F0040X', ' padded ');
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0040: untrimmed safety notes were accepted'; end if;

  insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id) values (v_org, v_driver, 'truck', v_truck);
  insert into public.equipment_assignments (organization_id, driver_id, asset_type, trailer_id) values (v_org, v_driver, 'trailer', v_trailer);
  insert into public.equipment_assignments (organization_id, driver_id, asset_type, trailer_id) values (v_org, v_driver2, 'trailer', v_trailer3);

  select * into v_row from public.fleet_board where id = v_truck;
  if v_row.driver_name is distinct from 'Pat Rivera' or v_row.driver_phone is distinct from '+13125550140'
     or v_row.trailer_unit is distinct from 'FT0040' or not v_row.has_driver or not v_row.is_owner_operator
     or v_row.safety_notes is distinct from 'Brake check every month' or v_row.archived_at is not null
     or v_row.papers_due is distinct from array['truck_inspection', 'trailer_registration'] then
    raise exception '0040: fleet_board row is wrong: %', row_to_json(v_row);
  end if;
  select * into v_row from public.fleet_board where id = v_truck2;
  if v_row.has_driver or v_row.driver_id is not null or v_row.trailer_id is not null or v_row.open_repairs <> 0
     or v_row.is_owner_operator is distinct from false or cardinality(v_row.papers_due) <> 0 then
    raise exception '0040: fleet_board row of a truck without a driver is wrong: %', row_to_json(v_row);
  end if;
  if (select count(*) from public.fleet_board where organization_id = v_org) <> 2 then
    raise exception '0040: fleet_board counts wrongly';
  end if;

  -- Not on a truck: the loose trailer, and the one held by a driver with no truck. Not FT0040 (its driver has a truck).
  if (select array_agg(unit_number order by unit_number) from public.fleet_unattached_trailers where organization_id = v_org) is distinct from array['FT0040B', 'FT0040C']
     or (select driver_name from public.fleet_unattached_trailers where id = v_trailer2) is not null
     or (select driver_name from public.fleet_unattached_trailers where id = v_trailer3) is distinct from 'Sam Okoye' then
    raise exception '0040: fleet_unattached_trailers is wrong';
  end if;

  -- An ended period stays in the history; the truck then has no driver.
  update public.equipment_assignments set ended_at = now() where truck_id = v_truck;
  if (select count(*) from public.fleet_assignment_history where organization_id = v_org) <> 3
     or (select count(*) from public.fleet_assignment_history where organization_id = v_org and unit_number = 'F0040' and ended_at is not null and driver_name = 'Pat Rivera') <> 1
     or (select has_driver from public.fleet_board where id = v_truck) then
    raise exception '0040: fleet_assignment_history or the ended period is wrong';
  end if;
  -- The first driver's trailer is now on no truck.
  if (select driver_name from public.fleet_unattached_trailers where id = v_trailer) is distinct from 'Pat Rivera' then
    raise exception '0040: a trailer of a driver who lost the truck is not listed';
  end if;

  delete from public.equipment_assignments where organization_id in (v_org, v_other);
  delete from public.trucks where organization_id in (v_org, v_other);
  delete from public.trailers where organization_id in (v_org, v_other);
  delete from public.drivers where organization_id in (v_org, v_other);
  delete from public.organizations where id in (v_org, v_other);
end $$;

commit;
