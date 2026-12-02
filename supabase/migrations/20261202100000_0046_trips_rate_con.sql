-- 0046: FCFS stops, trips, rate confirmation reads, platform secrets (spec 2026-12-02,
-- group 3: points 3 and 5; decision 383). Additive only: no existing row changes.
--
--   1. load_stops.fcfs: the stop's window is "first come, first served" (open hours),
--      not an appointment. save_load re-created as in 0042 with fcfs written.
--   2. trips: 2 to 5 loads run by one crew with one shared stop order. Numbered
--      T-YYMM-NNNNN per room. loads.trip_id is written only by the functions below.
--   3. trip_stop_order: the shared order of the trip's stops.
--   4. create_trip, add_to_trip, leave_trip, save_trip_plan, assign_trip_crew,
--      trip_last_drop.
--   5. rate_con_reads: one row per rate confirmation read (daily limit, usage).
--   6. Platform secrets in Vault (the Anthropic key shared by every room).
--   7. save_load writes fcfs; load_list, planner_load_list and load_stop_list re-created with
--      the FCFS flags (and the trip on load_list) appended; busy lists skip loads of the same trip.
--   8. audit_required_rights with the trip actions.

begin;

-- ── 1. load_stops.fcfs ─────────────────────────────────────────────────────

alter table public.load_stops add column fcfs boolean not null default false;

grant insert (fcfs) on table public.load_stops to authenticated;
grant update (fcfs) on table public.load_stops to authenticated;

-- ── 2. trips ───────────────────────────────────────────────────────────────

-- No client access: written only by next_trip_number().
create table public.trip_number_counters (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  period text not null check (period ~ '^\d{4}$'),
  last_value int not null check (last_value >= 0),
  primary key (organization_id, period)
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  trip_number text not null,
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, trip_number)
);

-- The next trip number of room p_org for the month of p_at in the room's time zone.
create or replace function public.next_trip_number(p_org uuid, p_at timestamptz default now())
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_period text;
  v_value int;
begin
  if p_org is null or p_at is null then
    raise exception 'next_trip_number: room and time are required' using errcode = '22004';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  if v_tz is null then
    raise exception 'next_trip_number: unknown room' using errcode = '23503';
  end if;
  v_period := pg_catalog.to_char(p_at at time zone v_tz, 'YYMM');
  insert into public.trip_number_counters as c (organization_id, period, last_value)
  values (p_org, v_period, 1)
  on conflict (organization_id, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  return 'T-' || v_period || '-' || pg_catalog.lpad(v_value::text, greatest(5, pg_catalog.length(v_value::text)), '0');
end;
$$;

-- Before insert on trips: always overwrites trip_number with an issued one.
create or replace function public.assign_trip_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.trip_number := public.next_trip_number(new.organization_id, coalesce(new.created_at, pg_catalog.now()));
  return new;
end;
$$;

revoke all on function public.next_trip_number(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.next_trip_number(uuid, timestamptz) to service_role;
revoke all on function public.assign_trip_number() from public, anon, authenticated;

create trigger trips_assign_trip_number
  before insert on public.trips
  for each row execute function public.assign_trip_number();
create trigger trips_set_updated_at
  before update on public.trips
  for each row execute function public.set_updated_at();
create trigger trips_prevent_org_change
  before update on public.trips
  for each row execute function public.prevent_org_change();

create trigger trip_number_counters_prevent_org_change
  before update on public.trip_number_counters
  for each row execute function public.prevent_org_change();

-- RLS on the counters as on every room table (load_number_counters, 0008); clients hold no privilege on them.
alter table public.trip_number_counters enable row level security;
create policy "trip_number_counters select" on public.trip_number_counters
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

alter table public.trips enable row level security;
create policy "trips select" on public.trips
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

revoke all on table public.trips, public.trip_number_counters from public, anon, authenticated;
grant select on table public.trips to authenticated;
grant all on table public.trips, public.trip_number_counters to service_role;

alter table public.loads add column trip_id uuid;
alter table public.loads add constraint loads_trip_fk
  foreign key (organization_id, trip_id) references public.trips (organization_id, id);
create index loads_trip_idx on public.loads (organization_id, trip_id) where trip_id is not null;

-- ── 3. trip_stop_order ─────────────────────────────────────────────────────

create table public.trip_stop_order (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  trip_id uuid not null,
  stop_id uuid not null unique references public.load_stops (id) on delete cascade,
  position int not null check (position >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trip_stop_order_position_key unique (trip_id, position) deferrable initially deferred,
  foreign key (organization_id, trip_id) references public.trips (organization_id, id) on delete cascade
);

create trigger trip_stop_order_set_updated_at
  before update on public.trip_stop_order
  for each row execute function public.set_updated_at();
create trigger trip_stop_order_prevent_org_change
  before update on public.trip_stop_order
  for each row execute function public.prevent_org_change();

alter table public.trip_stop_order enable row level security;
create policy "trip_stop_order select" on public.trip_stop_order
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

revoke all on table public.trip_stop_order from public, anon, authenticated;
grant select on table public.trip_stop_order to authenticated;
grant all on table public.trip_stop_order to service_role;

-- ── 4. Trip functions ──────────────────────────────────────────────────────
-- Owner rights: they write loads.trip_id, trips and trip_stop_order, which no
-- client may. Each checks loads:edit in p_org first and reads only p_org's rows.

-- Raises forbidden unless the caller may edit loads in p_org.
create or replace function public.require_trip_edit(p_org uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

-- Locks trip p_trip_id of p_org (live), checks p_expected when given; returns its row.
create or replace function public.lock_trip(p_org uuid, p_trip_id uuid, p_expected timestamptz)
returns public.trips
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.trips;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('trip:' || coalesce(p_trip_id::text, ''), 0));
  select * into v from public.trips t
   where t.id = p_trip_id and t.organization_id = p_org and t.archived_at is null
   for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected is not null and v.updated_at <> p_expected then
    raise exception 'stale_record';
  end if;
  return v;
end;
$$;

-- Checks a load may join a trip (locked by the caller): live, open, in no trip.
create or replace function public.trip_load_problem(v public.loads)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when v.status in ('delivered', 'cancelled') then 'trip_load_closed'
    when v.trip_id is not null then 'trip_load_taken'
  end;
$$;

-- Gives load v the crew (driver, co-driver, truck, trailer) when it has none of its own.
create or replace function public.trip_copy_crew(p_org uuid, v public.loads, p_crew public.loads)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if v.driver_id is null and v.truck_id is null and (p_crew.driver_id is not null or p_crew.truck_id is not null) then
    perform public.assign_load(p_org, v.id, v.updated_at, p_crew.driver_id, p_crew.truck_id,
                               coalesce(v.trailer_id, p_crew.trailer_id), p_crew.co_driver_id);
    return true;
  end if;
  return false;
end;
$$;

-- Writes the default shared order of trip p_trip: departed stops first by departure,
-- then the rest by appointment (a stop never ahead of its own load's earlier stops).
create or replace function public.trip_write_default_order(p_org uuid, p_trip uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from public.trip_stop_order o where o.trip_id = p_trip and o.organization_id = p_org;
  insert into public.trip_stop_order (organization_id, trip_id, stop_id, position)
  select p_org, p_trip, x.id, pg_catalog.row_number() over (
           order by x.departed_at is null, x.departed_at, x.run_max, x.load_id, x.sequence)
    from (
      select s.id, s.load_id, s.sequence, s.departed_at,
             max(s.appointment_start) over (partition by s.load_id order by s.sequence) as run_max
        from public.load_stops s
        join public.loads l on l.id = s.load_id and l.organization_id = p_org
       where s.organization_id = p_org and l.trip_id = p_trip and l.archived_at is null) x;
end;
$$;

-- Combines loads p_load_ids of p_org into a new trip. A load with no crew of its own
-- gets the others' crew (returned in assigned).
create or replace function public.create_trip(p_org uuid, p_load_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_rows public.loads[];
  v public.loads;
  v_crew public.loads;
  v_trip public.trips;
  v_assigned uuid[] := '{}';
  v_problem text;
begin
  perform public.require_trip_edit(p_org);
  select pg_catalog.array_agg(distinct x) into v_ids from pg_catalog.unnest(p_load_ids) x where x is not null;
  if v_ids is null or pg_catalog.array_length(v_ids, 1) not between 2 and 5 then
    raise exception 'trip_size';
  end if;
  perform 1 from public.loads l
    where l.organization_id = p_org and l.id = any (v_ids) and l.archived_at is null
    order by l.id for update;
  select pg_catalog.array_agg(l order by l.id) into v_rows
    from public.loads l
   where l.organization_id = p_org and l.id = any (v_ids) and l.archived_at is null;
  if coalesce(pg_catalog.array_length(v_rows, 1), 0) <> pg_catalog.array_length(v_ids, 1) then
    raise exception 'not_found';
  end if;
  foreach v in array v_rows loop
    v_problem := public.trip_load_problem(v);
    if v_problem is not null then
      raise exception '%', v_problem;
    end if;
    if v.driver_id is not null or v.truck_id is not null then
      if v_crew.id is null then
        v_crew := v;
      elsif v.driver_id is distinct from v_crew.driver_id or v.truck_id is distinct from v_crew.truck_id then
        raise exception 'trip_crew_mismatch';
      end if;
    end if;
  end loop;
  foreach v in array v_rows loop
    if v_crew.id is not null and public.trip_copy_crew(p_org, v, v_crew) then
      v_assigned := v_assigned || v.id;
    end if;
  end loop;
  insert into public.trips (organization_id, trip_number) values (p_org, '') returning * into v_trip;
  update public.loads l set trip_id = v_trip.id where l.organization_id = p_org and l.id = any (v_ids);
  perform public.trip_write_default_order(p_org, v_trip.id);
  return pg_catalog.jsonb_build_object('trip_id', v_trip.id, 'trip_number', v_trip.trip_number,
                                       'assigned', pg_catalog.to_jsonb(v_assigned));
end;
$$;

-- Adds load p_load_id to trip p_trip_id; its stops go to the end of the order.
-- Returns the trip's new updated_at.
create or replace function public.add_to_trip(p_org uuid, p_trip_id uuid, p_load_id uuid, p_expected_updated_at timestamptz)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v public.loads;
  v_crew public.loads;
  v_problem text;
  v_count int;
  v_max int;
begin
  perform public.require_trip_edit(p_org);
  v_trip := public.lock_trip(p_org, p_trip_id, p_expected_updated_at);
  select * into v from public.loads l
   where l.organization_id = p_org and l.id = p_load_id and l.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_problem := public.trip_load_problem(v);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  select pg_catalog.count(*) into v_count from public.loads l
   where l.organization_id = p_org and l.trip_id = p_trip_id and l.archived_at is null;
  if v_count >= 5 then
    raise exception 'trip_size';
  end if;
  select * into v_crew from public.loads l
   where l.organization_id = p_org and l.trip_id = p_trip_id and l.archived_at is null
     and (l.driver_id is not null or l.truck_id is not null)
   order by l.status in ('delivered', 'cancelled'), l.updated_at desc
   limit 1;
  if v_crew.id is not null and (v.driver_id is not null or v.truck_id is not null)
     and (v.driver_id is distinct from v_crew.driver_id or v.truck_id is distinct from v_crew.truck_id) then
    raise exception 'trip_crew_mismatch';
  end if;
  if v_crew.id is not null then
    perform public.trip_copy_crew(p_org, v, v_crew);
  end if;
  update public.loads l set trip_id = p_trip_id where l.id = v.id;
  select coalesce(max(o.position), 0) into v_max from public.trip_stop_order o where o.trip_id = p_trip_id;
  insert into public.trip_stop_order (organization_id, trip_id, stop_id, position)
  select p_org, p_trip_id, s.id, v_max + pg_catalog.row_number() over (order by s.sequence)
    from public.load_stops s where s.organization_id = p_org and s.load_id = v.id;
  update public.trips t set notes = t.notes where t.id = p_trip_id returning t.updated_at into v_trip.updated_at;
  return v_trip.updated_at;
end;
$$;

-- Takes load p_load_id out of its trip. A trip left with one load ends: that load
-- leaves too and the trip is archived.
create or replace function public.leave_trip(p_org uuid, p_load_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trip_id uuid;
  v_remaining uuid[];
  v_ended boolean := false;
begin
  perform public.require_trip_edit(p_org);
  select l.trip_id into v_trip_id from public.loads l
   where l.organization_id = p_org and l.id = p_load_id and l.archived_at is null;
  if v_trip_id is null then
    raise exception 'not_found';
  end if;
  perform public.lock_trip(p_org, v_trip_id, null);
  update public.loads l set trip_id = null where l.id = p_load_id and l.organization_id = p_org;
  delete from public.trip_stop_order o
   where o.trip_id = v_trip_id
     and o.stop_id in (select s.id from public.load_stops s where s.load_id = p_load_id);
  select pg_catalog.array_agg(l.id order by l.id) into v_remaining from public.loads l
   where l.organization_id = p_org and l.trip_id = v_trip_id and l.archived_at is null;
  if coalesce(pg_catalog.array_length(v_remaining, 1), 0) <= 1 then
    update public.loads l set trip_id = null where l.organization_id = p_org and l.trip_id = v_trip_id;
    delete from public.trip_stop_order o where o.trip_id = v_trip_id;
    update public.trips t set archived_at = pg_catalog.now() where t.id = v_trip_id;
    v_ended := true;
  else
    update public.trips t set notes = t.notes where t.id = v_trip_id;
  end if;
  return pg_catalog.jsonb_build_object('trip_id', v_trip_id, 'ended', v_ended,
                                       'remaining', pg_catalog.to_jsonb(coalesce(v_remaining, '{}')));
end;
$$;

-- Saves trip p_trip_id's shared order p_order (every stop of its live loads, once) and
-- the computed miles p_miles [{load_id, loaded_mi, empty_mi, loaded_mi_estimated,
-- empty_mi_estimated}]. A frozen load (delivered, cancelled or billing started) keeps
-- its miles. Returns the trip's new updated_at.
create or replace function public.save_trip_plan(p_org uuid, p_trip_id uuid, p_expected_updated_at timestamptz,
                                                 p_order uuid[], p_miles jsonb)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_n int;
  v_bad int;
  e jsonb;
  v public.loads;
begin
  perform public.require_trip_edit(p_org);
  v_trip := public.lock_trip(p_org, p_trip_id, p_expected_updated_at);
  if p_expected_updated_at is null then
    raise exception 'stale_record';
  end if;
  if p_order is null or (select pg_catalog.count(distinct x) from pg_catalog.unnest(p_order) x) <> pg_catalog.cardinality(p_order) then
    raise exception 'trip_order_invalid';
  end if;
  -- Exactly the stops of the trip's live loads.
  select pg_catalog.count(*) into v_n
    from public.load_stops s join public.loads l on l.id = s.load_id
   where s.organization_id = p_org and l.organization_id = p_org and l.trip_id = p_trip_id and l.archived_at is null;
  select pg_catalog.count(*) into v_bad
    from pg_catalog.unnest(p_order) x
   where not exists (select 1 from public.load_stops s join public.loads l on l.id = s.load_id
                      where s.id = x and s.organization_id = p_org and l.trip_id = p_trip_id and l.archived_at is null);
  if v_bad > 0 or v_n <> pg_catalog.cardinality(p_order) then
    raise exception 'trip_order_invalid';
  end if;
  -- Each load's own sequence kept; departed stops first, in departure order.
  select pg_catalog.count(*) into v_bad from (
    select s.load_id, s.sequence, s.departed_at, o.pos,
           pg_catalog.lag(s.sequence) over (partition by s.load_id order by o.pos) as prev_seq,
           pg_catalog.lag(s.departed_at) over (order by o.pos) as prev_dep,
           pg_catalog.lag(s.departed_at is not null) over (order by o.pos) as prev_departed
      from pg_catalog.unnest(p_order) with ordinality as o(id, pos)
      join public.load_stops s on s.id = o.id) q
   where (q.prev_seq is not null and q.sequence < q.prev_seq)
      or (q.departed_at is not null and q.prev_departed is false)
      or (q.departed_at is not null and q.prev_dep is not null and q.departed_at < q.prev_dep);
  if v_bad > 0 then
    raise exception 'trip_order_invalid';
  end if;
  delete from public.trip_stop_order o where o.trip_id = p_trip_id;
  insert into public.trip_stop_order (organization_id, trip_id, stop_id, position)
  select p_org, p_trip_id, o.id, o.pos from pg_catalog.unnest(p_order) with ordinality as o(id, pos);

  if p_miles is not null and pg_catalog.jsonb_typeof(p_miles) = 'array' then
    for e in select * from pg_catalog.jsonb_array_elements(p_miles) loop
      select * into v from public.loads l
       where l.organization_id = p_org and l.id = (e ->> 'load_id')::uuid and l.trip_id = p_trip_id and l.archived_at is null
       for update;
      if not found then
        raise exception 'trip_order_invalid';
      end if;
      if v.status in ('delivered', 'cancelled') or v.billing_status <> 'not_ready' then
        raise exception 'trip_miles_frozen';
      end if;
      update public.loads l
         set loaded_mi = (e ->> 'loaded_mi')::numeric,
             empty_mi = (e ->> 'empty_mi')::numeric,
             loaded_mi_estimated = coalesce((e ->> 'loaded_mi_estimated')::boolean, false),
             empty_mi_estimated = coalesce((e ->> 'empty_mi_estimated')::boolean, false)
       where l.id = v.id
         and (l.loaded_mi, l.empty_mi, l.loaded_mi_estimated, l.empty_mi_estimated)
             is distinct from ((e ->> 'loaded_mi')::numeric, (e ->> 'empty_mi')::numeric,
                               coalesce((e ->> 'loaded_mi_estimated')::boolean, false),
                               coalesce((e ->> 'empty_mi_estimated')::boolean, false));
    end loop;
  end if;
  update public.trips t set notes = t.notes where t.id = p_trip_id returning t.updated_at into v_trip.updated_at;
  return v_trip.updated_at;
end;
$$;

-- Gives the crew to every open load of trip p_trip_id whose crew differs.
-- Returns the ids of the loads that changed.
create or replace function public.assign_trip_crew(p_org uuid, p_trip_id uuid, p_driver_id uuid, p_truck_id uuid,
                                                   p_trailer_id uuid, p_co_driver_id uuid default null)
returns uuid[]
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_changed uuid[] := '{}';
begin
  perform public.require_trip_edit(p_org);
  perform public.lock_trip(p_org, p_trip_id, null);
  for v in select * from public.loads l
            where l.organization_id = p_org and l.trip_id = p_trip_id and l.archived_at is null
              and l.status not in ('delivered', 'cancelled')
            order by l.id for update loop
    if (v.driver_id, v.truck_id, v.trailer_id, v.co_driver_id)
       is distinct from (p_driver_id, p_truck_id, p_trailer_id, p_co_driver_id) then
      perform public.assign_load(p_org, v.id, v.updated_at, p_driver_id, p_truck_id, p_trailer_id, p_co_driver_id);
      v_changed := v_changed || v.id;
    end if;
  end loop;
  return v_changed;
end;
$$;

-- The truck's latest delivery place before trip p_trip_id (its own loads left out),
-- {lat, lng} or null: the same rule as load_form_options.last_drop.
create or replace function public.trip_last_drop(p_org uuid, p_trip_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when p.lat is not null then pg_catalog.jsonb_build_object('lat', p.lat, 'lng', p.lng) end
    from public.loads l
    join lateral (
      select s.place_id, s.appointment_start from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
       order by s.sequence desc limit 1) ls on true
    join public.places p on p.organization_id = l.organization_id and p.id = ls.place_id
   where p_org in (select public.module_org_ids('loads'))
     and l.organization_id = p_org
     and l.truck_id = (select t.truck_id from public.loads t
                        where t.organization_id = p_org and t.trip_id = p_trip_id and t.archived_at is null
                          and t.truck_id is not null
                        order by t.status in ('delivered', 'cancelled'), t.updated_at desc limit 1)
     and l.status <> 'cancelled' and l.archived_at is null
     and l.imported_at is null
     and l.trip_id is distinct from p_trip_id
   order by ls.appointment_start desc, l.created_at desc
   limit 1;
$$;

revoke all on function public.require_trip_edit(uuid) from public, anon, authenticated;
revoke all on function public.lock_trip(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.trip_load_problem(public.loads) from public, anon, authenticated;
revoke all on function public.trip_copy_crew(uuid, public.loads, public.loads) from public, anon, authenticated;
revoke all on function public.trip_write_default_order(uuid, uuid) from public, anon, authenticated;
revoke all on function public.create_trip(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.add_to_trip(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.leave_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.save_trip_plan(uuid, uuid, timestamptz, uuid[], jsonb) from public, anon, authenticated;
revoke all on function public.assign_trip_crew(uuid, uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.trip_last_drop(uuid, uuid) from public, anon, authenticated;
grant execute on function public.create_trip(uuid, uuid[]) to authenticated;
grant execute on function public.add_to_trip(uuid, uuid, uuid, timestamptz) to authenticated;
grant execute on function public.leave_trip(uuid, uuid) to authenticated;
grant execute on function public.save_trip_plan(uuid, uuid, timestamptz, uuid[], jsonb) to authenticated;
grant execute on function public.assign_trip_crew(uuid, uuid, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.trip_last_drop(uuid, uuid) to authenticated;

-- ── 5. rate_con_reads ──────────────────────────────────────────────────────

create table public.rate_con_reads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  member_id uuid,
  file_bytes int not null check (file_bytes >= 0),
  pages int check (pages is null or pages >= 0),
  outcome text not null check (outcome in ('ok', 'refused', 'failed', 'limit')),
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index rate_con_reads_org_created_idx on public.rate_con_reads (organization_id, created_at desc);

create trigger rate_con_reads_set_updated_at
  before update on public.rate_con_reads
  for each row execute function public.set_updated_at();
create trigger rate_con_reads_prevent_org_change
  before update on public.rate_con_reads
  for each row execute function public.prevent_org_change();

alter table public.rate_con_reads enable row level security;
create policy "rate_con_reads select" on public.rate_con_reads
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

revoke all on table public.rate_con_reads from public, anon, authenticated;
grant select on table public.rate_con_reads to authenticated;
grant all on table public.rate_con_reads to service_role;

-- ── 6. Platform secrets ────────────────────────────────────────────────────
-- As 0009's room secrets, named 'platform:<name>'. Service role only.

create or replace function public.set_platform_secret(p_name text, p_secret text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_id uuid;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  v_name := 'platform:' || p_name;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_name, 0));
  if p_secret is null or p_secret ~ '^\s*$' then
    delete from vault.secrets s where s.name = v_name;
    return;
  end if;
  if pg_catalog.length(p_secret) > 4096 or p_secret ~ '[[:cntrl:]]' then
    raise exception 'invalid_secret_value';
  end if;
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'TMS platform secret');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;

create or replace function public.get_platform_secret(p_name text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  select d.decrypted_secret into v_secret from vault.decrypted_secrets d where d.name = 'platform:' || p_name;
  return nullif(v_secret, '');
end;
$$;

create or replace function public.has_platform_secret(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  return exists (select 1 from vault.secrets s where s.name = 'platform:' || p_name);
end;
$$;

revoke all on function public.set_platform_secret(text, text) from public, anon, authenticated;
revoke all on function public.get_platform_secret(text) from public, anon, authenticated;
revoke all on function public.has_platform_secret(text) from public, anon, authenticated;
grant execute on function public.set_platform_secret(text, text) to service_role;
grant execute on function public.get_platform_secret(text) to service_role;
grant execute on function public.has_platform_secret(text) to service_role;

-- ── 7a. save_load with fcfs ────────────────────────────────────────────────

-- Copy of 0042's save_load; each stop's fcfs written (0046).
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
      insert into public.load_stops (organization_id, load_id, sequence, stop_type, place_id, appointment_start, appointment_end, reference, notes, fcfs)
      values (p_org, v_id, v_k, e ->> 'stop_type', (e ->> 'place_id')::uuid, (e ->> 'appointment_start')::timestamptz,
              (e ->> 'appointment_end')::timestamptz, e ->> 'reference', e ->> 'notes',
              coalesce((e ->> 'fcfs')::boolean, false)); -- 0046
    else
      update public.load_stops s
         set sequence = v_k, stop_type = e ->> 'stop_type', place_id = (e ->> 'place_id')::uuid,
             appointment_start = (e ->> 'appointment_start')::timestamptz, appointment_end = (e ->> 'appointment_end')::timestamptz,
             reference = e ->> 'reference', notes = e ->> 'notes',
             fcfs = coalesce((e ->> 'fcfs')::boolean, false) -- 0046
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


-- ── 7b. Views with the FCFS flags ─────────────────────────────────────────

-- Copy of 0044's load_list; first_pickup_fcfs, last_delivery_fcfs, current_stop_fcfs, trip_id and
-- trip_number appended (0046). A load of the same trip is not 'other' in the busy lists.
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
       and (l.trip_id is null or o.trip_id is distinct from l.trip_id) -- 0046: same trip is not busy
       and (o.driver_id in (l.driver_id, l.co_driver_id) or o.co_driver_id in (l.driver_id, l.co_driver_id))
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as driver_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.truck_id = l.truck_id and o.id <> l.id and o.archived_at is null
       and (l.trip_id is null or o.trip_id is distinct from l.trip_id) -- 0046: same trip is not busy
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as truck_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.trailer_id = l.trailer_id and o.id <> l.id and o.archived_at is null
       and (l.trip_id is null or o.trip_id is distinct from l.trip_id) -- 0046: same trip is not busy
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
  cdr.first_name || ' ' || cdr.last_name as co_driver_name,
  -- 0044: appended; the miles actually driven (odometer or typed).
  l.actual_loaded_mi,
  l.actual_empty_mi,
  l.actual_mi_manual,
  -- 0046: appended; FCFS windows and the trip.
  fp.fcfs as first_pickup_fcfs,
  ld.fcfs as last_delivery_fcfs,
  cs.fcfs as current_stop_fcfs,
  l.trip_id,
  tp.trip_number
from public.loads l
left join public.trips tp on tp.organization_id = l.organization_id and tp.id = l.trip_id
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
  select s.appointment_start, s.appointment_end, s.fcfs, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence.
left join lateral (
  select s.appointment_start, s.appointment_end, s.fcfs, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1
) ld on true
-- Current stop (10а.4): the first one not yet departed.
left join lateral (
  select s.id, s.sequence, s.stop_type, s.appointment_start, s.appointment_end, s.fcfs,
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


-- Copy of 0042's planner_load_list; first_pickup_fcfs and last_delivery_fcfs appended (0046).
-- The stop's fcfs for the card, the edit form, Duplicate, the trip panel and the live ETA
-- (0008's view, the column appended; its grants stay).
create or replace view public.load_stop_list with (security_invoker = false, security_barrier = true) as
select
  s.id,
  s.organization_id,
  s.load_id,
  s.sequence,
  s.stop_type,
  s.place_id,
  s.appointment_start,
  s.appointment_end,
  s.arrived_at,
  s.departed_at,
  s.reference,
  s.notes,
  s.created_at,
  s.updated_at,
  p.name as place_name,
  p.city as place_city,
  p.state as place_state,
  p.timezone as place_timezone,
  p.lat as place_lat,
  p.lng as place_lng,
  p.is_banned as place_is_banned,
  s.fcfs
from public.load_stops s
join public.places p
  on p.organization_id = s.organization_id and p.id = s.place_id
where s.organization_id in (select public.module_org_ids('loads'));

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
  cdr.first_name || ' ' || cdr.last_name as co_driver_name,
  -- 0046: appended.
  fp.fcfs as first_pickup_fcfs,
  ld.fcfs as last_delivery_fcfs
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
-- 0042: the co-driver.
left join public.drivers cdr
  on cdr.organization_id = l.organization_id and cdr.id = l.co_driver_id
-- First pickup by sequence (load_list's fp, with its arrival).
left join lateral (
  select s.appointment_start, s.appointment_end, s.fcfs, s.arrived_at, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence (load_list's ld, with its departure).
left join lateral (
  select s.appointment_start, s.appointment_end, s.fcfs, s.departed_at, p.city, p.state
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


-- ── 8. audit_required_rights: 0045's list plus the trip actions ────────────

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
      ('trip', 'actual_miles', 'loads', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

commit;
