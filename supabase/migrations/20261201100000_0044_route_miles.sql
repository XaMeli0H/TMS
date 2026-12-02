-- 0044. Route miles (group 1 of the colleague's points: addresses, the route
-- map, road miles, actual miles and RPM).
--
-- loads gets the miles actually driven: actual_loaded_mi and actual_empty_mi
-- (numeric(10,1), null or 0..10000), actual_mi_manual (a typed value; the
-- odometer sweep never overwrites it) and actual_mi_checked_at (the last
-- odometer attempt, so the sweep does not retry for ever; service role only).
-- Pay keeps reading loaded_mi and empty_mi (decision 360). A client with
-- loads edit may update the three actual columns, also on a billed or paid
-- load: guard_load_row is replaced to leave them out of its billing
-- comparison (actual miles are reporting data, not the invoice).
--
-- route_legs caches Apple road legs per room: from/to rounded to 4 decimals,
-- road_mi (null: Apple had no route), the line ([lat,lng] pairs, at most 300)
-- and fetched_at (src/lib/maps/route-server.ts refreshes after 90 days). It
-- is a cache: rows are refreshed by update, never deleted and never archived.
-- Read with loads view, written with loads edit (RLS).
--
-- create_place_from_suggestion(p_org, p_place) (decision 362): a member with
-- loads edit in p_org (else forbidden 42501) gets a place from an Apple
-- suggestion without places rights. One place per normalized address (lower
-- case, single spaces, trimmed line 1, city, state and the first 5 ZIP
-- characters): an advisory lock on it, then the oldest live match is
-- returned (created = false) or a new place is inserted (created = true).
-- The places checks still apply (state, ZIP, timezone, coordinates).
--
-- load_list is redefined from 0042's with actual_loaded_mi, actual_empty_mi
-- and actual_mi_manual appended (empty_mi and empty_mi_estimated are there).
--
-- audit_required_rights is replaced with 0043's list plus two pairs behind
-- assertModule("loads", "edit"): place created_from_suggestion
-- (src/lib/actions/load-pickers.ts) and load actual_miles
-- (src/lib/actions/loads.ts, setActualMiles).
--
-- Applies on a database that already holds data: new nullable columns and a
-- boolean with a default on loads, a new table, new and replaced functions,
-- a view with appended columns; nothing existing is rewritten.

begin;

-- ── 1. loads: actual miles ─────────────────────────────────────────────────

alter table public.loads
  add column actual_loaded_mi numeric(10,1) check (actual_loaded_mi between 0 and 10000),
  add column actual_empty_mi numeric(10,1) check (actual_empty_mi between 0 and 10000),
  add column actual_mi_manual boolean not null default false,
  add column actual_mi_checked_at timestamptz;

-- The typed correction (setActualMiles runs as the caller); actual_mi_checked_at
-- is the odometer sweep's (service role).
grant update (actual_loaded_mi, actual_empty_mi, actual_mi_manual) on table public.loads to authenticated;

-- Copy of 0008's guard_load_row; the actual miles stay writable on a billed or paid load.
create or replace function public.guard_load_row()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user is distinct from 'authenticated' then
    return new;
  end if;
  if old.archived_at is not null then
    raise exception 'not_found';
  end if;
  if old.status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if old.billing_status in ('billed', 'paid')
     and (pg_catalog.to_jsonb(new) - 'notes' - 'updated_at'
            - 'actual_loaded_mi' - 'actual_empty_mi' - 'actual_mi_manual' - 'actual_mi_checked_at')
         is distinct from
         (pg_catalog.to_jsonb(old) - 'notes' - 'updated_at'
            - 'actual_loaded_mi' - 'actual_empty_mi' - 'actual_mi_manual' - 'actual_mi_checked_at') then
    raise exception 'billing_started';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_load_row() from public, anon, authenticated;

-- ── 2. route_legs ──────────────────────────────────────────────────────────

create table public.route_legs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Rounded to 4 decimals (about 11 m): the same two places share a leg.
  from_lat numeric(8,4) not null check (from_lat between 18 and 72),
  from_lng numeric(8,4) not null check (from_lng between -180 and -65),
  to_lat numeric(8,4) not null check (to_lat between 18 and 72),
  to_lng numeric(8,4) not null check (to_lng between -180 and -65),
  -- Null: Apple had no road route for the leg.
  road_mi numeric(10,1) check (road_mi between 0 and 10000),
  -- [[lat, lng], ...], at most 300 points (LINE_MAX_POINTS).
  line jsonb check (line is null or (pg_catalog.jsonb_typeof(line) = 'array' and pg_catalog.jsonb_array_length(line) <= 300)),
  fetched_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint route_legs_key unique (organization_id, from_lat, from_lng, to_lat, to_lng)
);

create trigger route_legs_set_updated_at
  before update on public.route_legs
  for each row execute function public.set_updated_at();
create trigger route_legs_prevent_org_change
  before update on public.route_legs
  for each row execute function public.prevent_org_change();

alter table public.route_legs enable row level security;

create policy "route_legs select" on public.route_legs
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));
create policy "route_legs insert" on public.route_legs
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "route_legs update" on public.route_legs
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('loads')))
  with check (organization_id in (select public.edit_org_ids('loads')));

-- No delete: a stale leg is refreshed in place.
revoke all on table public.route_legs from public, anon, authenticated;
grant select on table public.route_legs to authenticated;
grant insert (organization_id, from_lat, from_lng, to_lat, to_lng, road_mi, line, fetched_at)
  on table public.route_legs to authenticated;
grant update (road_mi, line, fetched_at) on table public.route_legs to authenticated;
grant all on table public.route_legs to service_role;

-- ── 3. create_place_from_suggestion (decision 362) ─────────────────────────

-- The address key: lower case, single spaces, trimmed; ZIP to 5 characters.
create or replace function public.place_address_key(p_line1 text, p_city text, p_state text, p_zip text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_line1, '')), '\s+', ' ', 'g'))
    || '|' || pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_city, '')), '\s+', ' ', 'g'))
    || '|' || pg_catalog.lower(pg_catalog.btrim(coalesce(p_state, '')))
    || '|' || pg_catalog.left(pg_catalog.btrim(coalesce(p_zip, '')), 5);
$$;

revoke all on function public.place_address_key(text, text, text, text) from public, anon, authenticated;

create or replace function public.create_place_from_suggestion(p_org uuid, p_place jsonb)
returns table (id uuid, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_line1 text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_place ->> 'address_line1', '')), '\s+', ' ', 'g');
  v_city text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_place ->> 'city', '')), '\s+', ' ', 'g');
  v_state text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_place ->> 'state', '')));
  v_zip text := nullif(pg_catalog.btrim(coalesce(p_place ->> 'zip', '')), '');
  v_name text := nullif(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_place ->> 'name', '')), '\s+', ' ', 'g'), '');
  v_key text;
  v_id uuid;
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_place is null or pg_catalog.jsonb_typeof(p_place) <> 'object' then
    raise exception 'place_invalid';
  end if;
  v_key := public.place_address_key(v_line1, v_city, v_state, v_zip);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_org::text || '|' || v_key));

  select p.id into v_id
    from public.places p
   where p.organization_id = p_org and p.archived_at is null
     and public.place_address_key(p.address_line1, p.city, p.state, p.zip) = v_key
   order by p.created_at, p.id
   limit 1;
  if v_id is not null then
    return query select v_id, false;
    return;
  end if;

  insert into public.places (organization_id, name, address_line1, city, state, zip, lat, lng, timezone)
  values (p_org, pg_catalog.left(coalesce(v_name, v_line1), 200), v_line1, v_city, v_state, v_zip,
          (p_place ->> 'lat')::numeric, (p_place ->> 'lng')::numeric, p_place ->> 'timezone')
  returning places.id into v_id;
  return query select v_id, true;
end;
$$;

revoke all on function public.create_place_from_suggestion(uuid, jsonb) from public, anon;
grant execute on function public.create_place_from_suggestion(uuid, jsonb) to authenticated;

-- ── 4. load_list: the actual miles appended ────────────────────────────────

-- Copy of 0042's load_list; actual_loaded_mi, actual_empty_mi and actual_mi_manual appended.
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
  cdr.first_name || ' ' || cdr.last_name as co_driver_name,
  -- 0044: appended; the miles actually driven (odometer or typed).
  l.actual_loaded_mi,
  l.actual_empty_mi,
  l.actual_mi_manual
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


-- ── 5. audit_required_rights (0043's list plus the route miles rows) ───────

do $$
begin
  perform pg_catalog.set_config('tms.audit_rights_before_0044', coalesce((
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
      ('load', 'actual_miles', 'loads', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 6. Self-tests inside this transaction (nothing is written) ─────────────

do $$
declare
  t text;
  v_before text[] := pg_catalog.string_to_array(nullif(pg_catalog.current_setting('tms.audit_rights_before_0044', true), ''), ';');
  v_after text[];
  v_added text[];
  v_want text[] := array['load,actual_miles,loads,edit', 'place,created_from_suggestion,loads,edit'];
begin
  -- loads: the client writes the typed actual miles, never the sweep's mark.
  foreach t in array array['actual_loaded_mi', 'actual_empty_mi', 'actual_mi_manual'] loop
    if not has_column_privilege('authenticated', 'public.loads', t, 'update')
       or has_column_privilege('authenticated', 'public.loads', t, 'insert') then
      raise exception '0044: wrong column grants on loads.%', t;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.loads', 'actual_mi_checked_at', 'update') then
    raise exception '0044: a client may write loads.actual_mi_checked_at';
  end if;

  -- route_legs: read, insert and refresh; no delete, nothing for anon; RLS on.
  if has_table_privilege('authenticated', 'public.route_legs', 'delete')
     or has_table_privilege('anon', 'public.route_legs', 'select')
     or not has_table_privilege('authenticated', 'public.route_legs', 'select')
     or has_column_privilege('authenticated', 'public.route_legs', 'id', 'insert')
     or has_column_privilege('authenticated', 'public.route_legs', 'organization_id', 'update')
     or not has_column_privilege('authenticated', 'public.route_legs', 'road_mi', 'update') then
    raise exception '0044: route_legs privileges are wrong';
  end if;
  if not exists (select 1 from pg_catalog.pg_class c where c.oid = 'public.route_legs'::pg_catalog.regclass and c.relrowsecurity) then
    raise exception '0044: route_legs without RLS';
  end if;

  -- Functions: execute, definer and search_path as designed.
  if has_function_privilege('anon', 'public.create_place_from_suggestion(uuid, jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.create_place_from_suggestion(uuid, jsonb)', 'execute') then
    raise exception '0044: execute on create_place_from_suggestion is wrong';
  end if;
  foreach t in array array['public.place_address_key(text, text, text, text)', 'public.guard_load_row()'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0044: a client may execute %', t;
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_proc p
              where p.pronamespace = 'public'::regnamespace
                and p.proname in ('create_place_from_suggestion', 'place_address_key', 'guard_load_row')
                and (not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
                     or p.prosecdef is distinct from (p.proname = 'create_place_from_suggestion'))) then
    raise exception '0044: search_path or security definer flags are not as designed';
  end if;

  -- The address key ignores case, spacing and the ZIP+4 tail.
  if public.place_address_key('  4500  amon carter BLVD ', 'fort  worth', 'tx', '76155-1234')
     is distinct from public.place_address_key('4500 Amon Carter Blvd', 'Fort Worth', 'TX', '76155') then
    raise exception '0044: place_address_key does not normalize';
  end if;

  -- load_list keeps its barrier and has the appended columns.
  if exists (select 1 from pg_class c where c.oid = 'public.load_list'::regclass
              and not (c.reloptions @> array['security_barrier=true'])) then
    raise exception '0044: load_list lost security_barrier';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute a
       where a.attrelid = 'public.load_list'::regclass and not a.attisdropped
         and a.attname in ('actual_loaded_mi', 'actual_empty_mi', 'actual_mi_manual', 'empty_mi', 'empty_mi_estimated')) <> 5 then
    raise exception '0044: load_list misses a miles column';
  end if;

  -- The audit list: 0043's rows kept, exactly the two route miles rows added.
  select pg_catalog.array_agg(x.pair order by x.pair) into v_after
    from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
            from pg_catalog.regexp_matches(
                   (select p.prosrc from pg_catalog.pg_proc p
                     where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                   '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x;
  if coalesce(pg_catalog.cardinality(v_before), 0) < 100 then
    raise exception '0044: the audit list in force before this migration was not read (% rows)', pg_catalog.cardinality(v_before);
  end if;
  if exists (select 1 from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after))) then
    raise exception '0044: audit_required_rights lost rows: %',
      (select pg_catalog.string_agg(b.pair, '; ') from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after)));
  end if;
  select pg_catalog.array_agg(a.pair order by a.pair) into v_added
    from pg_catalog.unnest(v_after) a (pair) where not (a.pair = any (v_before));
  if v_added is distinct from v_want then
    raise exception '0044: audit_required_rights added % instead of %', v_added, v_want;
  end if;
end $$;

commit;
