-- 0056: the Fleet "Assignment history" (/fleet/history) shows a trailer's hook periods.
-- Since 0054 a trailer is hooked to a truck (public.truck_trailer_hooks), not given to a driver, so its
-- periods no longer reached fleet_assignment_history. The view now appends one row per hook: the trailer
-- is the unit (asset_type 'trailer', trailer_id, unit_number), the truck it was on is in the two new
-- columns hooked_truck_id and hooked_truck_unit, and there is no driver and no seat. truck_id stays null
-- on a hook row: the row is the trailer's period (its link opens the trailer), and a reader that asks
-- for a truck's driver periods by truck_id gets no hook rows.
-- Changes no data. The first part is 0042's view unchanged; result columns keep names, types and order,
-- the two new ones come last. Every changed line is marked with "-- 0056:".

begin;

-- A busy view makes the file fail and roll back after 10 seconds of waiting for a lock,
-- instead of queueing every app query behind it (docs/deployment.md: run it again later).
set local lock_timeout = '10s';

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
  ea.seat, -- 0042
  null::uuid as hooked_truck_id, -- 0056
  null::text as hooked_truck_unit -- 0056
from public.equipment_assignments ea
left join public.trucks tk on tk.organization_id = ea.organization_id and tk.id = ea.truck_id
left join public.trailers tt on tt.organization_id = ea.organization_id and tt.id = ea.trailer_id
left join public.drivers d on d.organization_id = ea.organization_id and d.id = ea.driver_id
union all -- 0056: one row per hook of a trailer on a truck
select
  h.id, -- 0056
  h.organization_id, -- 0056
  h.started_at, -- 0056
  h.ended_at, -- 0056
  'trailer'::text, -- 0056: asset_type
  null::uuid, -- 0056: truck_id (the truck is hooked_truck_id)
  h.trailer_id, -- 0056
  ht.unit_number, -- 0056: the trailer's unit
  null::uuid, -- 0056: driver_id (a hook has no driver)
  null::text, -- 0056: driver_name
  -- 0056: who hooked it, as above; the hooks' RLS (0054) lets trucks or trailers readers through.
  case
    when h.created_by is null then null
    when not (h.organization_id in (select public.module_org_ids('trucks'))
              or h.organization_id in (select public.module_org_ids('trailers'))) then null
    when exists (select 1 from public.organization_members m where m.organization_id = h.organization_id and m.user_id = h.created_by)
      then (select p.full_name from public.profiles p where p.id = h.created_by)
    else 'Platform support'
  end, -- 0056: assigned_by_name
  h.note, -- 0056
  null::timestamptz, -- 0056: archived_at
  null::text, -- 0056: seat
  h.truck_id, -- 0056: hooked_truck_id
  hk.unit_number -- 0056: hooked_truck_unit
from public.truck_trailer_hooks h -- 0056
left join public.trailers ht on ht.organization_id = h.organization_id and ht.id = h.trailer_id -- 0056
left join public.trucks hk on hk.organization_id = h.organization_id and hk.id = h.truck_id; -- 0056

-- ── Self-test ───────────────────────────────────────────────────────────────

do $$
begin
  if exists (select 1 from pg_class c
              where c.oid = 'public.fleet_assignment_history'::regclass
                and not (c.reloptions @> array['security_invoker=true'] and not c.reloptions @> array['security_barrier=true'])) then
    raise exception '0056: fleet_assignment_history lost security_invoker';
  end if;
  if has_table_privilege('anon', 'public.fleet_assignment_history', 'select')
     or not has_table_privilege('authenticated', 'public.fleet_assignment_history', 'select') then
    raise exception '0056: wrong select grants on fleet_assignment_history';
  end if;
end $$;

-- Behaviour: a truck period and a hook period of one throwaway room. Every row is rolled back.
do $$
declare
  v_org uuid;
  v_truck uuid;
  v_trailer uuid;
  v_driver uuid;
  v_seat uuid;
  v_hook uuid;
  v_row public.fleet_assignment_history%rowtype;
begin
  begin
    insert into public.organizations (name) values ('0056 self-test') returning id into v_org;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'HT-1') returning id into v_truck;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'HT-X') returning id into v_trailer;
    insert into public.drivers (organization_id, driver_number, first_name, last_name)
      values (v_org, 'HT1', 'Hook', 'Check') returning id into v_driver;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id, seat)
      values (v_org, v_driver, 'truck', v_truck, 'primary') returning id into v_seat;
    insert into public.truck_trailer_hooks (organization_id, truck_id, trailer_id, note)
      values (v_org, v_truck, v_trailer, 'Yard 2') returning id into v_hook;

    if (select count(*) from public.fleet_assignment_history f where f.organization_id = v_org) <> 2 then
      raise exception '0056 behaviour: expected a truck row and a hook row, got %',
        (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f)) from public.fleet_assignment_history f where f.organization_id = v_org);
    end if;

    select * into v_row from public.fleet_assignment_history f where f.id = v_hook;
    if not (v_row.asset_type = 'trailer' and v_row.truck_id is null and v_row.trailer_id = v_trailer
            and v_row.unit_number = 'HT-X' and v_row.driver_id is null and v_row.driver_name is null
            and v_row.seat is null and v_row.note = 'Yard 2' and v_row.ended_at is null
            and v_row.archived_at is null and v_row.assigned_by_name is null
            and v_row.hooked_truck_id = v_truck and v_row.hooked_truck_unit = 'HT-1') then
      raise exception '0056 behaviour: the hook row is wrong: %', pg_catalog.to_jsonb(v_row);
    end if;

    select * into v_row from public.fleet_assignment_history f where f.id = v_seat;
    if not (v_row.asset_type = 'truck' and v_row.truck_id = v_truck and v_row.trailer_id is null
            and v_row.unit_number = 'HT-1' and v_row.driver_id = v_driver and v_row.driver_name = 'Hook Check'
            and v_row.seat = 'primary' and v_row.hooked_truck_id is null and v_row.hooked_truck_unit is null) then
      raise exception '0056 behaviour: the truck row is wrong: %', pg_catalog.to_jsonb(v_row);
    end if;

    -- An ended hook stays in the history with its end.
    update public.truck_trailer_hooks h set ended_at = h.started_at where h.id = v_hook;
    if (select f.ended_at from public.fleet_assignment_history f where f.id = v_hook) is null then
      raise exception '0056 behaviour: an ended hook lost its end';
    end if;

    raise exception '0056 self-test: undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null; -- every row of the self-test is rolled back
  end;
  if exists (select 1 from public.organizations o where o.name = '0056 self-test') then
    raise exception '0056: the behaviour self-test left something behind';
  end if;
end $$;

commit;
