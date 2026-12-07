-- 0051: home time on the planner (colleague point 6, decisions 453 and 466).
--
--   1. driver_home_time: a driver's "home from .. to .." period (calendar days in the
--      room's zone, both ends included). Clients read it with dispatch:view; writes go
--      only through save_driver_home_time and archive_driver_home_time (dispatch:edit).
--   2. load_trip_days: a load's first and last trip day in the room's zone, from the same
--      span as planner_load_list (first pickup arrival or appointment, last delivery
--      departure, delivered_at, window end or start).
--   3. loads_home_time_check: a deferred constraint trigger on loads. Setting or changing
--      the driver or co-driver of a live load whose trip days meet an active period
--      raises driver_home_time (DETAIL starts_on..ends_on) at commit. It covers
--      save_load, assign_load, trips and imports alike. Re-dating the stops of a load
--      whose crew does not change is not checked (decision 466: the board marks it).
--   4. driver_board_state: one row per active driver with the facts the planner's status
--      is computed from (src/lib/planner/driver-status.ts).
--
-- New objects only; no data changes. Apply before the app is deployed.

-- ── 1. driver_home_time ─────────────────────────────────────────────────────

create table public.driver_home_time (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  starts_on date not null,
  ends_on date not null,
  note text check (length(note) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_home_time_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint driver_home_time_order check (ends_on >= starts_on),
  constraint driver_home_time_length check (ends_on - starts_on <= 89)
);

create index driver_home_time_driver_idx on public.driver_home_time (organization_id, driver_id, starts_on)
  where archived_at is null;

create trigger driver_home_time_set_updated_at before update on public.driver_home_time
  for each row execute function public.set_updated_at();
create trigger driver_home_time_prevent_org_change before update on public.driver_home_time
  for each row execute function public.prevent_org_change();

alter table public.driver_home_time enable row level security;

create policy "driver_home_time select" on public.driver_home_time
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch')));

revoke all on table public.driver_home_time from public, anon, authenticated;
grant select on table public.driver_home_time to authenticated;
grant all on table public.driver_home_time to service_role;

-- ── 2. Trip days and the active period ─────────────────────────────────────

-- The load's first and last trip day in the room's zone; both null without dates.
create or replace function public.load_trip_days(p_org uuid, p_load uuid, out first_day date, out last_day date)
language sql
stable
security definer
set search_path = ''
as $$
  select (least(sp.s, sp.e) at time zone o.timezone)::date,
         (greatest(sp.s, sp.e) at time zone o.timezone)::date
    from public.loads l
    join public.organizations o on o.id = l.organization_id
    left join lateral (
      select s.appointment_start, s.arrived_at
        from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
       order by s.sequence
       limit 1
    ) fp on true
    left join lateral (
      select s.appointment_start, s.appointment_end, s.departed_at
        from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
       order by s.sequence desc
       limit 1
    ) ld on true
    cross join lateral (
      select coalesce(fp.arrived_at, fp.appointment_start) as s,
             coalesce(ld.departed_at, l.delivered_at, ld.appointment_end, ld.appointment_start) as e
    ) sp
   where l.organization_id = p_org and l.id = p_load;
$$;

-- The first active period of the driver that meets [p_from, p_to]; a null row when none.
create or replace function public.driver_home_time_on(p_org uuid, p_driver uuid, p_from date, p_to date)
returns public.driver_home_time
language sql
stable
security definer
set search_path = ''
as $$
  select h.*
    from public.driver_home_time h
   where h.organization_id = p_org and h.driver_id = p_driver and h.archived_at is null
     and h.starts_on <= p_to and h.ends_on >= p_from
   order by h.starts_on, h.id
   limit 1;
$$;

-- ── 3. Writes ──────────────────────────────────────────────────────────────
-- Errors are the code as the message (P0001; forbidden: 42501).

-- Creates (p_id null) or edits a period. Locks the driver row, so an assignment of the
-- same driver (whose check locks it for share) waits for it, and the other way round.
create or replace function public.save_driver_home_time(
  p_org uuid, p_id uuid, p_driver uuid, p_starts date, p_ends date, p_note text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_other public.driver_home_time;
  v_old public.driver_home_time;
  v_load text;
  v_note text := nullif(pg_catalog.btrim(p_note), '');
begin
  if not (p_org in (select public.edit_org_ids('dispatch'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_starts is null then
    raise exception 'invalid_input' using detail = 'starts_on';
  end if;
  if p_ends is null or p_ends < p_starts or p_ends - p_starts > 89 then
    raise exception 'invalid_input' using detail = 'ends_on';
  end if;
  if v_note is not null and pg_catalog.length(v_note) > 200 then
    raise exception 'invalid_input' using detail = 'note';
  end if;
  perform 1 from public.drivers d
    where d.organization_id = p_org and d.id = p_driver and d.archived_at is null and d.status <> 'terminated'
    for update;
  if not found then
    raise exception 'invalid_choice' using detail = 'driver_id';
  end if;
  if p_id is not null then
    select h.* into v_old from public.driver_home_time h
      where h.organization_id = p_org and h.id = p_id and h.driver_id = p_driver and h.archived_at is null
      for update;
    if v_old.id is null then
      raise exception 'not_found';
    end if;
  end if;

  select h.* into v_other
    from public.driver_home_time h
   where h.organization_id = p_org and h.driver_id = p_driver and h.archived_at is null
     and h.id is distinct from p_id
     and h.starts_on <= p_ends and h.ends_on >= p_starts
   order by h.starts_on, h.id
   limit 1;
  if v_other.id is not null then
    raise exception 'home_time_overlap' using detail = v_other.starts_on::text || '..' || v_other.ends_on::text;
  end if;

  -- A load re-dated onto a saved period is allowed (decision 466): the board names the conflict. Editing such
  -- a period (its note, or shortening it) must still save, so an edit checks only the days it adds.
  select l.load_number into v_load
    from public.loads l
    cross join lateral public.load_trip_days(l.organization_id, l.id) t
   where l.organization_id = p_org and (l.driver_id = p_driver or l.co_driver_id = p_driver)
     and l.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
     and l.archived_at is null and l.imported_at is null
     and t.first_day <= p_ends and t.last_day >= p_starts
     and (p_id is null
          or (p_starts < v_old.starts_on and t.first_day <= least(p_ends, v_old.starts_on - 1))
          or (p_ends > v_old.ends_on and t.last_day >= greatest(p_starts, v_old.ends_on + 1)))
   order by t.first_day, l.load_number
   limit 1;
  if v_load is not null then
    raise exception 'home_time_load_conflict' using detail = v_load;
  end if;

  if p_id is null then
    insert into public.driver_home_time (organization_id, driver_id, starts_on, ends_on, note, created_by)
    values (p_org, p_driver, p_starts, p_ends, v_note, public.verified_uid())
    returning id into v_id;
  else
    update public.driver_home_time h
       set starts_on = p_starts, ends_on = p_ends, note = v_note
     where h.organization_id = p_org and h.id = p_id;
    v_id := p_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.archive_driver_home_time(p_org uuid, p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (p_org in (select public.edit_org_ids('dispatch'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.driver_home_time h
     set archived_at = pg_catalog.now()
   where h.organization_id = p_org and h.id = p_id and h.archived_at is null;
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

-- ── 4. The refusal at commit ───────────────────────────────────────────────

-- Checks only the seats this event set or changed, and only while the load (read again
-- at commit) still has that driver on a seat and is live.
create or replace function public.loads_home_time_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_from date;
  v_to date;
  v_d uuid;
  v_c uuid;
  v_seat uuid;
  h public.driver_home_time;
begin
  if tg_op = 'INSERT' then
    v_d := new.driver_id;
    v_c := new.co_driver_id;
  else
    if new.driver_id is distinct from old.driver_id then
      v_d := new.driver_id;
    end if;
    if new.co_driver_id is distinct from old.co_driver_id then
      v_c := new.co_driver_id;
    end if;
  end if;
  if v_d is null and v_c is null then
    return null;
  end if;

  select * into v from public.loads l where l.id = new.id;
  if not found or v.archived_at is not null or v.imported_at is not null or v.status in ('delivered', 'cancelled') then
    return null;
  end if;
  select t.first_day, t.last_day into v_from, v_to from public.load_trip_days(v.organization_id, v.id) t;
  if v_from is null then
    return null;
  end if;

  foreach v_seat in array array[v_d, v_c] loop
    if v_seat is not null and (v_seat = v.driver_id or v_seat = v.co_driver_id) then
      perform 1 from public.drivers d where d.organization_id = v.organization_id and d.id = v_seat for share;
      h := public.driver_home_time_on(v.organization_id, v_seat, v_from, v_to);
      if h.id is not null then
        raise exception 'driver_home_time' using detail = h.starts_on::text || '..' || h.ends_on::text;
      end if;
    end if;
  end loop;
  return null;
end;
$$;

create constraint trigger loads_home_time_check
  after insert or update of driver_id, co_driver_id on public.loads
  deferrable initially deferred
  for each row execute function public.loads_home_time_check();

-- ── 5. driver_board_state ──────────────────────────────────────────────────
-- Owner rights (OWNER_RIGHTS_VIEWS in scripts/qa-rls.cases.mjs): a dispatch viewer sees
-- the truck, its repair, the loads, home time and the last position without those
-- modules' rights, as planner_driver_list. The load columns are null without loads:view.

create view public.driver_board_state with (security_invoker = false, security_barrier = true) as
select
  d.id as driver_id,
  d.organization_id,
  a.truck_id,
  t.status as truck_status,
  -- Inline, as planner_driver_list's open_repairs: a view's owner rights cover tables, not
  -- functions, and unit_in_repair is closed to clients.
  exists (select 1
            from public.repair_orders ro
           where ro.organization_id = d.organization_id
             and ro.truck_id = a.truck_id
             and ro.archived_at is null
             and ro.status not in ('completed', 'cancelled')) as truck_in_repair,
  case when lv.ok then cl.id end as current_load_id,
  case when lv.ok then cl.status end as current_load_status,
  case when lv.ok then (
    select pg_catalog.max(x.delivered_at)
      from public.loads x
     where x.organization_id = d.organization_id and (x.driver_id = d.id or x.co_driver_id = d.id)
       and x.status = 'delivered' and x.archived_at is null
  ) end as last_delivered_at,
  hm.starts_on as home_starts_on,
  hm.ends_on as home_ends_on,
  pos.location_label,
  pos.located_at
from public.drivers d
join public.organizations o
  on o.id = d.organization_id
left join public.equipment_assignments a
  on a.organization_id = d.organization_id and a.driver_id = d.id
 and a.asset_type = 'truck' and a.ended_at is null
left join public.trucks t
  on t.organization_id = a.organization_id and t.id = a.truck_id
left join public.truck_positions pos
  on pos.organization_id = a.organization_id and pos.truck_id = a.truck_id
cross join lateral (
  select d.organization_id in (select public.module_org_ids('loads')) as ok
) lv
-- The current load: the earliest under way, else the earliest assigned.
left join lateral (
  select l.id, l.status
    from public.loads l
   where lv.ok and l.organization_id = d.organization_id and (l.driver_id = d.id or l.co_driver_id = d.id)
     and l.archived_at is null and l.imported_at is null
     and l.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
   order by (l.status = 'assigned'),
            (select coalesce(s.arrived_at, s.appointment_start) from public.load_stops s
              where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
              order by s.sequence limit 1) nulls last,
            l.created_at, l.id
   limit 1
) cl on true
-- The active period that covers today in the room's zone.
left join lateral (
  select h.starts_on, h.ends_on
    from public.driver_home_time h
   where h.organization_id = d.organization_id and h.driver_id = d.id and h.archived_at is null
     and h.starts_on <= (pg_catalog.now() at time zone o.timezone)::date
     and h.ends_on >= (pg_catalog.now() at time zone o.timezone)::date
   order by h.starts_on
   limit 1
) hm on true
where d.archived_at is null
  and d.status <> 'terminated'
  and d.organization_id in (select public.module_org_ids('dispatch'));

revoke all on table public.driver_board_state from public, anon, authenticated;
grant select on table public.driver_board_state to authenticated;
grant select on table public.driver_board_state to service_role;

-- ── 6. Rights ──────────────────────────────────────────────────────────────

revoke all on function public.load_trip_days(uuid, uuid) from public, anon, authenticated;
revoke all on function public.driver_home_time_on(uuid, uuid, date, date) from public, anon, authenticated;
revoke all on function public.loads_home_time_check() from public, anon, authenticated;
revoke all on function public.save_driver_home_time(uuid, uuid, uuid, date, date, text) from public, anon;
revoke all on function public.archive_driver_home_time(uuid, uuid) from public, anon;
grant execute on function public.save_driver_home_time(uuid, uuid, uuid, date, date, text) to authenticated;
grant execute on function public.archive_driver_home_time(uuid, uuid) to authenticated;
grant execute on function public.load_trip_days(uuid, uuid) to service_role;
grant execute on function public.driver_home_time_on(uuid, uuid, date, date) to service_role;
