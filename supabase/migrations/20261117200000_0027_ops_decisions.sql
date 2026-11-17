-- 0027. Operations decisions of the owner (2026-11-17). Unreleased; 0001–0021
-- are in production and stay as they are: every function changed here is a
-- copy of its body in force (0008, with 0013's in_repair) plus the lines
-- marked with its decision.
--
--   * Decision 11 — sync_load_assignment: a truck newly put on a load is
--     refused when it is out of service (unit_out_of_service) or for sale
--     (unit_for_sale); a trailer when it is inactive (unit_inactive) or for
--     sale (unit_for_sale). After asset_archived, before the papers; the
--     column in DETAIL; an unchanged unit is not judged; the service role is
--     not judged (as every rule of 0008 rule e). Pure side:
--     src/lib/loads/assign-rules.ts unitRefusal. load_form_options' trucks and
--     trailers gain repair_problem, the open repair's problem, only where
--     0013's unit_open_repair already tells the caller (a maintenance viewer:
--     any unit; a loads member: a unit a live load of the room carries); the
--     key is left out otherwise, so a loads member still learns only
--     in_repair's yes or no about any other unit.
--   * Decision 12 — advance_load gains p_confirmed (default false). An arrival
--     whose leg from the previous stop's departure is at least 50
--     straight-line miles and shorter in minutes than miles / 75 mph is
--     step_too_fast unless confirmed (DETAIL "<minutes>;<miles>;<place>").
--     A confirmed too-fast step is marked in its status event
--     (load_status_events.time_confirmed, new nullable column; load_event_list
--     shows it as its last column). Pure side: status-machine.ts tooFastStep.
--   * Decision 13 — check_load_references: a dispatcher or sales rep newly
--     named must be an active member with the loads right
--     (member_has_loads_access, new); load_form_options' members gain
--     loads_access, so the pickers list only them while the list filters
--     still list everyone.
--
-- Data already stored is not checked or changed: the new refusals fire only
-- when a crew member or member reference is newly set; existing status events
-- get time_confirmed null.
--
-- Codes (P0001, the code as the message): unit_out_of_service, unit_for_sale,
-- unit_inactive, step_too_fast, and those of the copied functions.

begin;

-- ── 2. Decision 11: units newly put on a load (copy of 0008's sync_load_assignment; the status checks added) ──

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
    if new.truck_id is not null and (tg_op = 'INSERT' or new.truck_id is distinct from old.truck_id) then
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on, t.status into v_archived, v_first, v_second, v_status
        from public.trucks t where t.organization_id = new.organization_id and t.id = new.truck_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'truck_id';
        end if;
        -- Decision 11 (2026-11-17): a truck out of service or for sale.
        if v_status = 'out_of_service' then
          raise exception 'unit_out_of_service' using detail = 'truck_id';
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
        -- Decision 11 (2026-11-17): a trailer inactive or for sale.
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


-- ── 3. Decision 12: the confirmed time of a too-fast step ──────────────────

alter table public.load_status_events add column time_confirmed boolean;

comment on column public.load_status_events.time_confirmed is
  'true when advance_load stored a too-fast step (decision 12) at a time the person confirmed; null otherwise.';

-- Copy of 0008's log_load_status_change; the status event takes tms.status_confirmed.
create or replace function public.log_load_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bound boolean;
  v_recorded timestamptz := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  v_occurred timestamptz;
  v_note text;
  v_stop uuid;
  v_confirmed boolean;
begin
  if pg_catalog.current_setting('role', true) = 'service_role' then
    return null; -- the seed writes its replayed history itself
  end if;
  v_bound := pg_catalog.current_setting('tms.status_load', true) = new.id::text;
  if v_bound then
    v_occurred := nullif(pg_catalog.current_setting('tms.status_at', true), '')::timestamptz;
    v_note := nullif(pg_catalog.current_setting('tms.status_note', true), '');
    v_stop := nullif(pg_catalog.current_setting('tms.status_stop_id', true), '')::uuid;
    -- Decision 12: a too-fast step whose time the person confirmed (advance_load).
    v_confirmed := nullif(pg_catalog.current_setting('tms.status_confirmed', true), '')::boolean;
  end if;
  v_occurred := coalesce(v_occurred, v_recorded);
  if v_occurred > v_recorded + interval '5 minutes' then
    raise exception 'time_in_future';
  end if;
  if tg_op = 'INSERT' then
    insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, stop_id, occurred_at, recorded_at, actor_id, source, note)
    values (new.organization_id, new.id, 'status', null, new.status, null, v_occurred, v_recorded, public.verified_uid(), 'manual', null);
    return null;
  end if;
  if new.status is distinct from old.status then
    insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, stop_id, occurred_at, recorded_at, actor_id, source, note, time_confirmed)
    values (new.organization_id, new.id, 'status', old.status, new.status, v_stop, v_occurred, v_recorded, public.verified_uid(), 'manual', v_note, v_confirmed);
  end if;
  if new.billing_status is distinct from old.billing_status then
    insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, stop_id, occurred_at, recorded_at, actor_id, source, note)
    values (new.organization_id, new.id, 'billing_status', old.billing_status, new.billing_status, null, v_occurred, v_recorded, public.verified_uid(), 'manual', v_note);
  end if;
  return null;
end;
$$;


-- Copy of 0008 section 9.7's load_event_list; time_confirmed appended as the last column.
create or replace view public.load_event_list with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.organization_id,
  e.load_id,
  e.field,
  e.from_status,
  e.to_status,
  e.stop_id,
  e.occurred_at,
  e.recorded_at,
  e.actor_id,
  e.source,
  e.note,
  e.created_at,
  public.room_actor_name(e.organization_id, e.actor_id) as actor_name,
  e.time_confirmed
from public.load_status_events e
where e.organization_id in (select public.module_org_ids('loads'));
;

-- advance_load gains p_confirmed (default false). A second overload with a default would make
-- every four-argument call ambiguous, so the old signature goes and the new one takes its grants.
drop function public.advance_load(uuid, uuid, timestamptz, timestamptz);

-- Copy of 0008's advance_load (the comment there describes steps 1-5); step 4b and the
-- confirmation setting added.
create function public.advance_load(p_org uuid, p_load_id uuid, p_expected_updated_at timestamptz, p_at timestamptz default null, p_confirmed boolean default false)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_ids uuid[];
  v_types text[];
  v_arr timestamptz[];
  v_dep timestamptz[];
  v_n int;
  v_i int;
  v_k int;
  v_now timestamptz;
  v_at timestamptz;
  v_latest timestamptz;
  v_entry_stop uuid;
  v_entry timestamptz;
  v_ref timestamptz;
  v_to text;
  v_stop uuid;
  v_stamp text;
  v_problem text;
  v_leg record;
  v_miles double precision;
  v_minutes double precision;
  v_too_fast boolean := false;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, false);
  v_now := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  v_at := pg_catalog.date_trunc('milliseconds', coalesce(p_at, v_now));
  select coalesce(pg_catalog.array_agg(s.id order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.stop_type order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.arrived_at order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.departed_at order by s.sequence), '{}')
    into v_ids, v_types, v_arr, v_dep
    from public.load_stops s where s.load_id = v.id;
  v_n := coalesce(pg_catalog.array_length(v_ids, 1), 0);
  for v_k in 1 .. v_n loop
    v_latest := greatest(v_latest, v_arr[v_k], v_dep[v_k]);
    if v_i is null and v_dep[v_k] is null then
      v_i := v_k;
    end if;
  end loop;

  -- The entry of the current status (statusEntry): only for a status of the trip.
  if v.status in ('en_route_to_shipper', 'en_route_to_receiver') then
    if v_i is not null and v_i > 1 then
      v_entry_stop := v_ids[v_i - 1];
    end if;
  elsif v.status in ('at_shipper', 'loaded', 'at_receiver') then
    v_entry_stop := v_ids[v_i];
  elsif v.status = 'delivered' then
    v_entry_stop := v_ids[v_n];
  end if;
  if v.status in ('en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver', 'delivered')
     and (v_i is not null or v.status = 'delivered') then
    select e.occurred_at into v_entry
      from public.load_status_events e
     where e.organization_id = v.organization_id and e.load_id = v.id
       and e.field = 'status' and e.note is null and e.to_status = v.status
       and e.stop_id is not distinct from v_entry_stop
     order by e.recorded_at desc, e.created_at desc, e.id desc
     limit 1;
  end if;
  v_ref := pg_catalog.date_trunc('milliseconds', greatest(v_latest, v_entry));

  -- 1. Time (stepTime): finite, then future, before the reference's minute, too old.
  if not pg_catalog.isfinite(v_at) then
    raise exception 'invalid_input' using detail = 'p_at';
  end if;
  if v_at > v_now + interval '5 minutes' then
    raise exception 'time_in_future';
  end if;
  if v_ref is not null and pg_catalog.date_trunc('minute', v_at, 'UTC') < pg_catalog.date_trunc('minute', v_ref, 'UTC') then
    raise exception 'time_before_previous'
      using detail = pg_catalog.to_char(v_ref at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  end if;
  if v_at < v_now - interval '1440 hours' then
    raise exception 'time_too_old';
  end if;
  -- The stored time: never after now, never before the reference.
  v_at := least(v_at, v_now);
  if v_ref is not null and v_at < v_ref then
    v_at := v_ref;
  end if;

  -- 2. The next step (nextStep). A route that is not pickup first … delivery
  -- last does not move from any status, booked included.
  if not (v_n >= 2 and v_types[1] = 'pickup' and v_types[v_n] = 'delivery') then
    v_to := null;
  elsif v.status = 'booked' then
    v_to := 'assigned';
  elsif v.status = 'assigned' then
    v_to := 'en_route_to_shipper';
  elsif v_i is null then
    v_to := null;
  elsif v.status in ('en_route_to_shipper', 'en_route_to_receiver') then
    if v_arr[v_i] is null
       and v.status = (case when v_types[v_i] = 'pickup' then 'en_route_to_shipper' else 'en_route_to_receiver' end) then
      v_to := case when v_types[v_i] = 'pickup' then 'at_shipper' else 'at_receiver' end;
      v_stop := v_ids[v_i];
      v_stamp := 'arrived_at';
    end if;
  elsif v.status = 'at_shipper' then
    if v_types[v_i] = 'pickup' and v_arr[v_i] is not null then
      v_to := 'loaded';
      v_stop := v_ids[v_i];
    end if;
  elsif v.status in ('loaded', 'at_receiver') then
    if v_arr[v_i] is not null and v_types[v_i] = (case when v.status = 'loaded' then 'pickup' else 'delivery' end) then
      if v_i < v_n then
        v_to := case when v_types[v_i + 1] = 'pickup' then 'en_route_to_shipper' else 'en_route_to_receiver' end;
      elsif v_types[v_i] = 'delivery' then
        v_to := 'delivered';
      end if;
      v_stop := v_ids[v_i];
      v_stamp := 'departed_at';
    end if;
  end if;
  if v_to is null then
    raise exception 'no_next_step';
  end if;

  -- 3. Crew (loads_crew_required), 4. its problem (lock order 2).
  if v.driver_id is null or v.truck_id is null then
    raise exception 'crew_required';
  end if;
  v_problem := public.load_crew_problem(p_org, v.driver_id, v.truck_id, v.trailer_id);
  if v_problem is not null then
    raise exception '%', pg_catalog.split_part(v_problem, ':', 1) using detail = pg_catalog.split_part(v_problem, ':', 2);
  end if;

  -- 4b. Decision 12 (2026-11-17), tooFastStep in status-machine.ts: an arrival at a stop after the
  -- departure from the previous stop, both places with coordinates, at least 50 straight-line miles
  -- apart (haversine, R 3958.8 mi), at a stored time sooner than miles / 75 mph after that departure,
  -- is asked, not refused: without p_confirmed it is step_too_fast, DETAIL
  -- "<whole minutes>;<rounded miles>;<the previous place's name>".
  if v_stamp = 'arrived_at' and v_i > 1 and v_dep[v_i - 1] is not null then
    select pa.lat::double precision as lat1, pa.lng::double precision as lng1, pb.lat::double precision as lat2, pb.lng::double precision as lng2, pa.name as prev_name
      into v_leg
      from public.load_stops sa
      join public.places pa on pa.organization_id = sa.organization_id and pa.id = sa.place_id
      join public.load_stops sb on sb.id = v_ids[v_i]
      join public.places pb on pb.organization_id = sb.organization_id and pb.id = sb.place_id
     where sa.id = v_ids[v_i - 1];
    if found and v_leg.lat1 is not null and v_leg.lng1 is not null and v_leg.lat2 is not null and v_leg.lng2 is not null then
      v_miles := 2 * 3958.8 * pg_catalog.asin(pg_catalog.sqrt(least(1::double precision, greatest(0::double precision,
                   pg_catalog.power(pg_catalog.sin(pg_catalog.radians(v_leg.lat2 - v_leg.lat1) / 2), 2)
                   + pg_catalog.cos(pg_catalog.radians(v_leg.lat1)) * pg_catalog.cos(pg_catalog.radians(v_leg.lat2))
                     * pg_catalog.power(pg_catalog.sin(pg_catalog.radians(v_leg.lng2 - v_leg.lng1) / 2), 2)))));
      v_minutes := pg_catalog.date_part('epoch', v_at - v_dep[v_i - 1]) / 60;
      v_too_fast := v_miles >= 50 and v_minutes < v_miles / 75 * 60;
    end if;
    if v_too_fast and not coalesce(p_confirmed, false) then
      raise exception 'step_too_fast'
        using detail = pg_catalog.floor(greatest(v_minutes, 0))::bigint::text || ';' || pg_catalog.round(v_miles)::bigint::text || ';' || coalesce(v_leg.prev_name, '');
    end if;
  end if;

  -- 5. Writes (order 3: the stop, then the load row already locked).
  perform public.set_status_intent(v.id, v_at, null, v_stop);
  perform pg_catalog.set_config('tms.status_confirmed', case when v_too_fast then 'true' else '' end, true);
  if v_stamp = 'arrived_at' then
    update public.load_stops s set arrived_at = v_at where s.id = v_stop;
  elsif v_stamp = 'departed_at' then
    update public.load_stops s set departed_at = v_at where s.id = v_stop;
  end if;
  update public.loads l
     set status = v_to,
         delivered_at = case when v_to = 'delivered' then v_at else l.delivered_at end
   where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
  perform pg_catalog.set_config('tms.status_confirmed', '', true);
  return v_to;
end;
$$;


revoke all on function public.advance_load(uuid, uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.advance_load(uuid, uuid, timestamptz, timestamptz, boolean) to authenticated;

-- ── 4. Decision 13: who may be a load's dispatcher or sales rep ───────────

-- An active member of room p_org who may view loads there, as accessLevel (src/lib/rights/access.ts)
-- and module_org_ids read it: the room has loads switched on, and the member is the owner, has
-- admin:edit or has loads view or edit. Not callable by clients.
create or replace function public.member_has_loads_access(p_org uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.organization_id = p_org and m.id = p_member and m.is_active
       and 'loads' = any (o.enabled_modules)
       and (m.is_owner
            or (m.module_access ->> 'admin') = 'edit'
            or (m.module_access ->> 'loads') in ('view', 'edit')));
$$;

revoke all on function public.member_has_loads_access(uuid, uuid) from public, anon, authenticated;

-- Copy of 0008's check_load_references; the loads-right check added at the end.
create or replace function public.check_load_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return new;
  end if;
  -- A customer of the room, neither archived nor do-not-use (an unknown or another room's id included).
  if (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id)
     and not exists (select 1 from public.customers c
                      where c.organization_id = new.organization_id and c.id = new.customer_id
                        and c.archived_at is null and c.status <> 'do_not_use') then
    raise exception 'invalid_choice' using detail = 'customer_id';
  end if;
  if new.dispatcher_member_id is not null
     and (tg_op = 'INSERT' or new.dispatcher_member_id is distinct from old.dispatcher_member_id)
     and exists (select 1 from public.organization_members m
                  where m.organization_id = new.organization_id and m.id = new.dispatcher_member_id and not m.is_active) then
    raise exception 'invalid_choice' using detail = 'dispatcher_member_id';
  end if;
  if new.sales_rep_member_id is not null
     and (tg_op = 'INSERT' or new.sales_rep_member_id is distinct from old.sales_rep_member_id)
     and exists (select 1 from public.organization_members m
                  where m.organization_id = new.organization_id and m.id = new.sales_rep_member_id and not m.is_active) then
    raise exception 'invalid_choice' using detail = 'sales_rep_member_id';
  end if;
  -- Decision 13 (2026-11-17): a dispatcher or sales rep newly named is an active member with the loads
  -- right (member_has_loads_access); an id that names no member of the room is left to the foreign key.
  if new.dispatcher_member_id is not null
     and (tg_op = 'INSERT' or new.dispatcher_member_id is distinct from old.dispatcher_member_id)
     and exists (select 1 from public.organization_members m where m.organization_id = new.organization_id and m.id = new.dispatcher_member_id)
     and not public.member_has_loads_access(new.organization_id, new.dispatcher_member_id) then
    raise exception 'invalid_choice' using detail = 'dispatcher_member_id';
  end if;
  if new.sales_rep_member_id is not null
     and (tg_op = 'INSERT' or new.sales_rep_member_id is distinct from old.sales_rep_member_id)
     and exists (select 1 from public.organization_members m where m.organization_id = new.organization_id and m.id = new.sales_rep_member_id)
     and not public.member_has_loads_access(new.organization_id, new.sales_rep_member_id) then
    raise exception 'invalid_choice' using detail = 'sales_rep_member_id';
  end if;
  return new;
end;
$$;


-- Copy of 0008's load_form_options (with 0013's in_repair): units gain repair_problem (only where unit_open_repair tells the caller), members loads_access.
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
                                  where o.organization_id = p_org and o.driver_id = d.id and o.archived_at is null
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
                                where ea.organization_id = t.organization_id and ea.truck_id = t.id and ea.ended_at is null),
               'last_drop', (select case when p.lat is not null then pg_catalog.jsonb_build_object('lat', p.lat, 'lng', p.lng) end
                               from public.loads l
                               join lateral (
                                 select s.place_id, s.appointment_start from public.load_stops s
                                  where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
                                  order by s.sequence desc limit 1) ls on true
                               join public.places p on p.organization_id = l.organization_id and p.id = ls.place_id
                              where l.organization_id = t.organization_id and l.truck_id = t.id
                                and l.status <> 'cancelled' and l.archived_at is null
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


-- The rights of the replaced functions, stated again as 0008 states them.
revoke all on function public.sync_load_assignment() from public, anon, authenticated;
revoke all on function public.check_load_references() from public, anon, authenticated;
revoke all on function public.log_load_status_change() from public, anon, authenticated;
revoke all on function public.load_form_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.load_form_options(uuid, uuid) to authenticated;

-- ── 5. Self-tests ────────────────────────────────────────────────────────────

do $$
begin
  if has_function_privilege('anon', 'public.advance_load(uuid, uuid, timestamptz, timestamptz, boolean)', 'execute')
     or not has_function_privilege('authenticated', 'public.advance_load(uuid, uuid, timestamptz, timestamptz, boolean)', 'execute') then
    raise exception '0027: advance_load must be callable by authenticated only';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'advance_load' and p.pronargs <> 5) then
    raise exception '0027: advance_load must have one signature';
  end if;
  if has_function_privilege('authenticated', 'public.member_has_loads_access(uuid, uuid)', 'execute') then
    raise exception '0027: member_has_loads_access is not callable by clients';
  end if;
end;
$$;

commit;
