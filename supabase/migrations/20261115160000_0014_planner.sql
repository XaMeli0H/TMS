-- 0014. Planner board, first version (Phase 9,
-- docs/superpowers/specs/2026-11-15-phase-9-planner-design.md): a week by
-- drivers for dispatchers. Read only: no table, no function, no write.
--
-- Two lean views, so the board never reads load_list (whose card-only
-- columns the view computes per row; AGENTS.md keeps them out of list reads):
--
--   planner_driver_list: the room's drivers who are neither terminated nor
--     archived, with the truck of their open truck assignment (at most one:
--     equipment_assignments_driver_open_key) and the dates of their CDL and
--     medical card. Gated on dispatch:view.
--   planner_load_list: the room's loads that are not archived and not
--     cancelled, with the customer, the first pickup and the last delivery
--     (by sequence, as load_list picks them) and the trip span. Gated on
--     dispatch:view AND loads:view (the board shows loads only to people who
--     may see loads, as the live map does).
--
-- The trip span (the one rule; src/lib/planner/span.ts only reads it):
--   trip_start = the first pickup's arrived_at, else its appointment_start;
--   trip_end   = the last delivery's departed_at, else the load's delivered_at,
--                else the last delivery's appointment_end, else its
--                appointment_start.
-- That is load_list's span (first_pickup_at → last_delivery_end ?? last_delivery_at,
-- the one src/lib/dispatch/load-estimate.ts queuedBehind uses) with the actual
-- stamps winning where the trip already has them. least/greatest keep start ≤ end
-- and make a one-sided span a point; a load without stops (only the service
-- key can write one) has neither, and the board shows it under "No dates".
--
-- Both views run with their owner's rights ON PURPOSE (a dispatcher sees the
-- driver names and truck numbers without the drivers or trucks module, the
-- ruling of load_list and live_truck_list). Each is therefore its own gate:
-- its where clause admits only rows of rooms where the caller has the module,
-- every join is on (organization_id, id), and security_barrier keeps a
-- caller's filters from running before that gate. Columns are listed one by
-- one, so a later `create or replace view` can append. Neither returns rows
-- to the service role (no user).

begin;

create view public.planner_driver_list with (security_invoker = false, security_barrier = true) as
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
  d.medical_card_expires_on as driver_medical_card_expires_on
from public.drivers d
left join public.equipment_assignments a
  on a.organization_id = d.organization_id and a.driver_id = d.id
 and a.asset_type = 'truck' and a.ended_at is null
left join public.trucks t
  on t.organization_id = a.organization_id and t.id = a.truck_id
where d.archived_at is null
  and d.status <> 'terminated'
  and d.organization_id in (select public.module_org_ids('dispatch'));

create view public.planner_load_list with (security_invoker = false, security_barrier = true) as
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
  greatest(sp.s, sp.e) as trip_end
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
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
  and l.organization_id in (select public.module_org_ids('dispatch'))
  and l.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.planner_driver_list, public.planner_load_list from public, anon, authenticated;
grant select on table public.planner_driver_list, public.planner_load_list to authenticated;
grant select on table public.planner_driver_list, public.planner_load_list to service_role;

-- ── Self-tests inside this transaction ─────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['public.planner_driver_list', 'public.planner_load_list'] loop
    -- anon: nothing; authenticated: read only.
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('anon', t, 'select,insert,update,references') then
      raise exception '0014: anon has a privilege on %', t;
    end if;
    if not has_table_privilege('authenticated', t, 'select') then
      raise exception '0014: authenticated cannot read %', t;
    end if;
    if has_table_privilege('authenticated', t, 'insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('authenticated', t, 'insert,update,references') then
      raise exception '0014: authenticated may write %', t;
    end if;
    -- Owner rights with a barrier, organization_id exposed.
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v'
         and 'security_barrier=true' = any (c.reloptions)
         and 'security_invoker=false' = any (c.reloptions)
    ) then
      raise exception '0014: % must be security_invoker=false and security_barrier=true', t;
    end if;
    if not exists (select 1 from pg_attribute a where a.attrelid = t::regclass and a.attname = 'organization_id' and not a.attisdropped) then
      raise exception '0014: % does not expose organization_id', t;
    end if;
  end loop;
end $$;

commit;
