-- 0055: readers take a truck's trailer from its open row in public.truck_trailer_hooks (0054).
-- Trailer rows of equipment_assignments are history only and are no longer read for the current trailer.
-- Every changed line below is marked with "-- 0055:". Result columns keep names, types and order.

begin;

-- A busy view makes the file fail and roll back after 10 seconds of waiting for a lock,
-- instead of queueing every app query behind it (docs/deployment.md: run it again later).
set local lock_timeout = '10s';

-- ── 1. fleet_board: the trailer comes from the truck's open hook ───────────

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
  cd.id as co_driver_id,
  case when cd.id is null then null else cd.first_name || ' ' || cd.last_name end as co_driver_name,
  cd.phone as co_driver_phone,
  coalesce(fl.hidden, tr.status in ('inactive', 'for_sale')) as board_hidden,
  (fl.hidden is not null) as board_hidden_by_hand,
  fl.position as board_position,
  coalesce(tg.ids, '{}'::uuid[]) as tag_ids,
  coalesce(tg.list, '[]'::jsonb) as tags
from public.trucks tr
join public.organizations o on o.id = tr.organization_id
cross join lateral (select (now() at time zone o.timezone)::date as today) x
left join public.fleet_options tro
  on tro.organization_id = tr.organization_id and tro.id = tr.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tr.organization_id and ea.truck_id = tr.id and ea.asset_type = 'truck' and ea.ended_at is null
     and ea.seat = 'primary'
left join public.drivers d
  on d.organization_id = tr.organization_id and d.id = ea.driver_id
left join public.truck_trailer_hooks th -- 0055: the truck's open hook
  on th.organization_id = tr.organization_id and th.truck_id = tr.id and th.ended_at is null -- 0055
left join public.trailers tl
  on tl.organization_id = tr.organization_id and tl.id = th.trailer_id -- 0055
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.equipment_assignments ca
  on ca.organization_id = tr.organization_id and ca.truck_id = tr.id and ca.asset_type = 'truck' and ca.ended_at is null
     and ca.seat = 'co'
left join public.drivers cd
  on cd.organization_id = tr.organization_id and cd.id = ca.driver_id
left join public.fleet_board_layout fl
  on fl.organization_id = tr.organization_id and fl.truck_id = tr.id
left join lateral (
  select array_agg(t.id order by lower(t.name), t.id) as ids,
         jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'color', t.color) order by lower(t.name), t.id) as list
    from public.truck_tag_links k
    join public.truck_tags t on t.organization_id = k.organization_id and t.id = k.tag_id and t.archived_at is null
   where k.organization_id = tr.organization_id and k.truck_id = tr.id and k.archived_at is null
) tg on true
where tr.archived_at is null;

-- ── 2. fleet_unattached_trailers: live trailers with no open hook ──────────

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
  null::uuid as driver_id, -- 0055: a trailer has no driver of its own; the hook is on a truck
  null::text as driver_name, -- 0055
  null::timestamptz as archived_at,
  tl.home_place_id,
  hp.name as home_yard_name
from public.trailers tl
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.places hp
  on hp.organization_id = tl.organization_id and hp.id = tl.home_place_id
where tl.archived_at is null
  and not exists ( -- 0055: no open hook
    select 1 from public.truck_trailer_hooks h
     where h.organization_id = tl.organization_id and h.trailer_id = tl.id and h.ended_at is null);

-- ── 3. load_form_options: the trailer comes from the open hook of the truck ─

-- Copy of 0042: the driver's trailer is the open hook's trailer of the driver's open truck, in either
-- seat (a team shares its truck's trailer, as the 0054 move and "Assign driver" on a trailer card do);
-- each truck gets 'trailer_id' (its open hook trailer); a trailer's holder is the primary driver of its truck.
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
               'truck_id', et.truck_id, 'trailer_id', eh.trailer_id, -- 0055: the open hook of the driver's truck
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
        left join public.truck_trailer_hooks eh -- 0055: replaces the trailer assignment; either seat
          on eh.organization_id = et.organization_id and eh.truck_id = et.truck_id and eh.ended_at is null -- 0055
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
               'trailer_id', (select h.trailer_id from public.truck_trailer_hooks h -- 0055: the truck's open hook trailer
                                  where h.organization_id = t.organization_id and h.truck_id = t.id and h.ended_at is null), -- 0055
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
               'holder_name', (select hd.first_name || ' ' || hd.last_name -- 0055: the primary driver of the truck the trailer is hooked to
                                 from public.truck_trailer_hooks h -- 0055
                                 join public.equipment_assignments ea -- 0055
                                   on ea.organization_id = h.organization_id and ea.truck_id = h.truck_id and ea.asset_type = 'truck' and ea.ended_at is null and ea.seat = 'primary' -- 0055
                                 join public.drivers hd on hd.organization_id = ea.organization_id and hd.id = ea.driver_id
                                where h.organization_id = r.organization_id and h.trailer_id = r.id and h.ended_at is null))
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

-- ── 4. planner_driver_list: the trailer of the driver's truck (either seat) ─

-- Copy of 0042 (security options unchanged).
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
left join public.truck_trailer_hooks tw -- 0055: the open hook of the driver's truck, either seat
  on tw.organization_id = a.organization_id and tw.truck_id = a.truck_id and tw.ended_at is null -- 0055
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

-- ── 5. driver_list: the trailer of the driver's truck (either seat) ────────

-- Copy of 0005. The trailer comes from the open hook of the driver's truck, in either seat (a team
-- shares its truck's trailer); trailer_since is the hook's start. A viewer with neither trucks nor
-- trailers view cannot read the hook under security_invoker and sees a null trailer.
create or replace view public.driver_list with (security_invoker = true) as
select
  d.id,
  d.organization_id,
  d.driver_number,
  d.first_name,
  d.last_name,
  d.status,
  d.driver_type,
  d.phone,
  d.email,
  d.team_id,
  d.fleet_manager_member_id,
  d.user_id,
  d.cdl_number,
  d.cdl_state,
  d.cdl_expires_on,
  d.medical_card_expires_on,
  d.hired_on,
  d.terminated_on,
  d.home_city,
  d.home_state,
  d.external_driver_id,
  d.notes,
  d.archived_at,
  d.created_at,
  d.updated_at,
  t.name as team_name,
  fp.full_name as fleet_manager_name,
  tk.id as truck_id,
  tk.unit_number as truck_unit,
  case when tk.id is not null then eat.started_at end as truck_since,
  tl.id as trailer_id,
  tl.unit_number as trailer_unit,
  case when tl.id is not null then eth.started_at end as trailer_since -- 0055: the hook's start
from public.drivers d
left join public.teams t
  on t.organization_id = d.organization_id and t.id = d.team_id
left join public.organization_members fm
  on fm.organization_id = d.organization_id and fm.id = d.fleet_manager_member_id
left join public.profiles fp
  on fp.id = fm.user_id
left join public.equipment_assignments eat
  on eat.organization_id = d.organization_id and eat.driver_id = d.id and eat.asset_type = 'truck' and eat.ended_at is null
left join public.trucks tk
  on tk.organization_id = eat.organization_id and tk.id = eat.truck_id
left join public.truck_trailer_hooks eth -- 0055: the open hook of the driver's truck, either seat
  on eth.organization_id = eat.organization_id and eth.truck_id = eat.truck_id and eth.ended_at is null -- 0055
left join public.trailers tl
  on tl.organization_id = eth.organization_id and tl.id = eth.trailer_id; -- 0055

commit;
