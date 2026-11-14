-- 0008. Loads (spec 5.6 "Грузы", 5.9, 10а): loads, their ordered stops at
-- places, charges in cents, the append-only status history, documents (table
-- and private bucket; the screen is a later phase) and the per-room monthly
-- load numbers.
--
-- Rights: everything belongs to the loads module: read with loads:view; write
-- loads, stops and charges with loads:edit (the 0001 helpers). No delete of a
-- load (archived later through a function of Task 3); stops and charges of a
-- load are deleted and re-created when the load is edited.
--
-- What clients never write (no column grant; only the functions and triggers
-- of Task 3, and the seed as service_role, write them):
--   * loads.status, billing_status, load_number, delivered_at, cancelled_at,
--     archived_at, created_at, updated_at;
--   * load_stops.arrived_at, departed_at;
--   * any row of load_status_events, load_documents, load_number_counters.
--
-- References stay inside the room: every reference to another row is a
-- composite foreign key (organization_id, x_id) → x (organization_id, id).
--
-- Numbers: YYMM-NNNNN, a counter per room and month, the month taken in the
-- room's time zone. The before-insert trigger always overwrites what was sent;
-- the counter row is bumped in the inserting transaction, so a refused insert
-- rolls its number back (no gaps) and concurrent inserts queue on the row lock.
--
-- The three list views run with their owner's rights ON PURPOSE (ruling 10а.6:
-- a loads viewer sees customer, driver, truck and place names without those
-- modules). Each view is therefore its own gate: its where clause admits only
-- rows of rooms where the caller has the loads module, and every join is on
-- (organization_id, id), so a joined row is always of the load's own room.
-- security_barrier keeps a caller's filters from running before that gate.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

create table public.loads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Always issued by loads_assign_load_number (next_load_number); YYMM-NNNNN, more digits after 99999.
  load_number text not null check (load_number ~ '^\d{4}-\d{5,}$'),
  customer_id uuid not null,
  customer_ref text check (length(customer_ref) <= 100),
  status text not null default 'booked' check (status in (
    'booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded',
    'en_route_to_receiver', 'at_receiver', 'delivered', 'cancelled'
  )),
  billing_status text not null default 'not_ready' check (billing_status in (
    'not_ready', 'missing_paperwork', 'ready_to_bill', 'billed', 'paid'
  )),
  load_type text not null default 'spot' check (load_type in ('spot', 'contract', 'dedicated', 'internal')),
  dispatcher_member_id uuid,
  sales_rep_member_id uuid,
  driver_id uuid,
  truck_id uuid,
  trailer_id uuid,
  commodity text check (length(commodity) <= 200),
  weight_lb int check (weight_lb between 0 and 100000),
  loaded_mi numeric(10,1) check (loaded_mi between 0 and 10000),
  empty_mi numeric(10,1) check (empty_mi between 0 and 10000),
  -- True when the form filled the miles from the stops' coordinates (10а.2).
  loaded_mi_estimated boolean not null default false,
  empty_mi_estimated boolean not null default false,
  notes text check (length(notes) <= 2000),
  delivered_at timestamptz,
  cancelled_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loads_load_number_key unique (organization_id, load_number),
  -- Target of the composite foreign keys of stops, charges, events and documents.
  unique (organization_id, id),
  constraint loads_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id),
  constraint loads_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint loads_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint loads_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id),
  -- A membership is never deleted by the app (deactivated instead); if one is, the load loses the name, not its room.
  constraint loads_dispatcher_fk foreign key (organization_id, dispatcher_member_id)
    references public.organization_members (organization_id, id) on delete set null (dispatcher_member_id),
  constraint loads_sales_rep_fk foreign key (organization_id, sales_rep_member_id)
    references public.organization_members (organization_id, id) on delete set null (sales_rep_member_id),
  -- Spec 5.6: from assigned on, a load has a driver and a truck.
  constraint loads_crew_required check (status in ('booked', 'cancelled') or (driver_id is not null and truck_id is not null)),
  constraint loads_delivered_at_check check ((status = 'delivered') = (delivered_at is not null)),
  constraint loads_cancelled_at_check check ((status = 'cancelled') = (cancelled_at is not null)),
  -- Spec 5.6: billing moves only after delivery.
  constraint loads_billing_after_delivery check (billing_status = 'not_ready' or status = 'delivered')
);

create index loads_organization_id_status_idx on public.loads (organization_id, status);
create index loads_organization_id_customer_id_idx on public.loads (organization_id, customer_id);
create index loads_organization_id_driver_id_idx on public.loads (organization_id, driver_id) where driver_id is not null;
create index loads_organization_id_truck_id_idx on public.loads (organization_id, truck_id) where truck_id is not null;

create table public.load_stops (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  sequence int not null check (sequence >= 1),
  stop_type text not null check (stop_type in ('pickup', 'delivery')),
  place_id uuid not null,
  -- The window is entered and shown in the place's time zone (stored as an instant).
  appointment_start timestamptz not null,
  appointment_end timestamptz,
  arrived_at timestamptz,
  departed_at timestamptz,
  reference text check (length(reference) <= 100),
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Deferred, so an edit may renumber stops inside one transaction. Its index also serves (load_id, sequence) reads.
  constraint load_stops_sequence_key unique (load_id, sequence) deferrable initially deferred,
  -- Target of load_status_events_stop_fk.
  unique (organization_id, id),
  constraint load_stops_appointment_order check (appointment_end is null or appointment_end >= appointment_start),
  constraint load_stops_departed_after_arrival check (departed_at is null or (arrived_at is not null and departed_at >= arrived_at)),
  -- Stops are parts of the load: they go with it (a load itself is never deleted by a client).
  constraint load_stops_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id) on delete cascade,
  constraint load_stops_place_fk foreign key (organization_id, place_id)
    references public.places (organization_id, id)
);

create table public.load_charges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  kind text not null check (kind in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'misc')),
  amount_cents bigint not null check (amount_cents >= 0),
  description text check (length(description) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_charges_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id) on delete cascade
);

create index load_charges_load_id_idx on public.load_charges (load_id);

-- Append-only history of status and billing status (spec 5.5): no updated_at,
-- no client write of any kind. A load with history cannot be deleted (no action).
create table public.load_status_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  field text not null default 'status' check (field in ('status', 'billing_status')),
  from_status text,
  to_status text not null,
  stop_id uuid,
  -- When the step happened (may be entered); recorded_at and actor_id say when and by whom it was recorded.
  occurred_at timestamptz not null default now(),
  recorded_at timestamptz not null default now(),
  actor_id uuid references auth.users (id) on delete set null,
  source text not null default 'manual' check (source in ('manual', 'telematics')),
  note text check (length(note) <= 2000),
  created_at timestamptz not null default now(),
  -- The values belong to the field they describe.
  constraint load_status_events_values check (
    (field = 'status'
      and to_status in ('booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded',
                        'en_route_to_receiver', 'at_receiver', 'delivered', 'cancelled')
      and (from_status is null or from_status in ('booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded',
                                                  'en_route_to_receiver', 'at_receiver', 'delivered', 'cancelled')))
    or (field = 'billing_status'
      and to_status in ('not_ready', 'missing_paperwork', 'ready_to_bill', 'billed', 'paid')
      and (from_status is null or from_status in ('not_ready', 'missing_paperwork', 'ready_to_bill', 'billed', 'paid')))
  ),
  constraint load_status_events_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  -- A stop un-reached by a step back may later be deleted by an edit: the event keeps its room and loses the stop.
  constraint load_status_events_stop_fk foreign key (organization_id, stop_id)
    references public.load_stops (organization_id, id) on delete set null (stop_id)
);

create index load_status_events_load_id_occurred_at_idx on public.load_status_events (load_id, occurred_at);

-- Files of a load (spec 5.9); rows are written by a later phase's server code.
create table public.load_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  kind text not null check (kind in ('rate_confirmation', 'bol', 'pod', 'lumper_receipt', 'other')),
  -- Object name in the load-documents bucket: <organization_id>/<load_id>/<file>, always inside the row's room.
  file_path text not null check (length(file_path) between 1 and 1024 and split_part(file_path, '/', 1) = organization_id::text),
  review_status text not null default 'pending' check (review_status in ('pending', 'accepted', 'rejected')),
  uploaded_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_documents_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id)
);

create index load_documents_load_id_idx on public.load_documents (load_id);

-- no client access: written only by next_load_number()
create table public.load_number_counters (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- YYMM in the room's time zone.
  period text not null check (period ~ '^\d{4}$'),
  last_value int not null check (last_value >= 0),
  primary key (organization_id, period)
);

-- ── 2. Numbering ───────────────────────────────────────────────────────────

-- The next number of room p_org for the month of p_at in the room's time zone.
-- Owner rights: it writes load_number_counters, which no client may touch.
-- Callable by service_role only; clients get numbers through the insert trigger.
create or replace function public.next_load_number(p_org uuid, p_at timestamptz default now())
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
    raise exception 'next_load_number: room and time are required' using errcode = '22004';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  if v_tz is null then
    raise exception 'next_load_number: unknown room' using errcode = '23503';
  end if;
  v_period := pg_catalog.to_char(p_at at time zone v_tz, 'YYMM');
  insert into public.load_number_counters as c (organization_id, period, last_value)
  values (p_org, v_period, 1)
  on conflict (organization_id, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  -- Five digits at least, never truncated: 100000 stays six digits.
  return v_period || '-' || pg_catalog.lpad(v_value::text, greatest(5, pg_catalog.length(v_value::text)), '0');
end;
$$;

-- Before insert on loads: always overwrites load_number with an issued one.
-- Owner rights, to call next_load_number. A client (authenticated) must hold
-- loads:edit in the row's room before a counter row is even locked; the
-- insert policy checks the same afterwards. The month is that of created_at
-- (now() for every client insert: clients cannot set created_at).
create or replace function public.assign_load_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('role', true) = 'authenticated'
     and not exists (select 1 from public.edit_org_ids('loads') e where e = new.organization_id) then
    raise exception 'loads_edit_required' using errcode = '42501';
  end if;
  new.load_number := public.next_load_number(new.organization_id, coalesce(new.created_at, pg_catalog.now()));
  return new;
end;
$$;

revoke all on function public.next_load_number(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.next_load_number(uuid, timestamptz) to service_role;
revoke all on function public.assign_load_number() from public, anon, authenticated;

-- ── 3. Triggers ────────────────────────────────────────────────────────────

create trigger loads_assign_load_number
  before insert on public.loads
  for each row execute function public.assign_load_number();
create trigger loads_set_updated_at
  before update on public.loads
  for each row execute function public.set_updated_at();
create trigger loads_prevent_org_change
  before update on public.loads
  for each row execute function public.prevent_org_change();

create trigger load_stops_set_updated_at
  before update on public.load_stops
  for each row execute function public.set_updated_at();
create trigger load_stops_prevent_org_change
  before update on public.load_stops
  for each row execute function public.prevent_org_change();

create trigger load_charges_set_updated_at
  before update on public.load_charges
  for each row execute function public.set_updated_at();
create trigger load_charges_prevent_org_change
  before update on public.load_charges
  for each row execute function public.prevent_org_change();

create trigger load_status_events_prevent_org_change
  before update on public.load_status_events
  for each row execute function public.prevent_org_change();

create trigger load_documents_set_updated_at
  before update on public.load_documents
  for each row execute function public.set_updated_at();
create trigger load_documents_prevent_org_change
  before update on public.load_documents
  for each row execute function public.prevent_org_change();

create trigger load_number_counters_prevent_org_change
  before update on public.load_number_counters
  for each row execute function public.prevent_org_change();

-- ── 4. Row level security and policies ─────────────────────────────────────

alter table public.loads enable row level security;
alter table public.load_stops enable row level security;
alter table public.load_charges enable row level security;
alter table public.load_status_events enable row level security;
alter table public.load_documents enable row level security;
alter table public.load_number_counters enable row level security;

create policy "loads select" on public.loads
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));
create policy "loads insert" on public.loads
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "loads update" on public.loads
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('loads')))
  with check (organization_id in (select public.edit_org_ids('loads')));

create policy "load_stops select" on public.load_stops
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));
create policy "load_stops insert" on public.load_stops
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "load_stops update" on public.load_stops
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('loads')))
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "load_stops delete" on public.load_stops
  for delete to authenticated
  using (organization_id in (select public.edit_org_ids('loads')));

create policy "load_charges select" on public.load_charges
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));
create policy "load_charges insert" on public.load_charges
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "load_charges update" on public.load_charges
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('loads')))
  with check (organization_id in (select public.edit_org_ids('loads')));
create policy "load_charges delete" on public.load_charges
  for delete to authenticated
  using (organization_id in (select public.edit_org_ids('loads')));

create policy "load_status_events select" on public.load_status_events
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

create policy "load_documents select" on public.load_documents
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

-- Inert while authenticated has no grant on the table; it states who could read if one were ever added.
create policy "load_number_counters select" on public.load_number_counters
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

-- ── 5. Table privileges ────────────────────────────────────────────────────
-- Column lists keep ids, timestamps, numbers, statuses and stop times out of client hands.

revoke all on table public.loads, public.load_stops, public.load_charges, public.load_status_events,
  public.load_documents, public.load_number_counters from public, anon, authenticated;

grant select on table public.loads to authenticated;
grant insert (organization_id, customer_id, customer_ref, load_type, dispatcher_member_id, sales_rep_member_id,
  driver_id, truck_id, trailer_id, commodity, weight_lb, loaded_mi, empty_mi, loaded_mi_estimated,
  empty_mi_estimated, notes) on table public.loads to authenticated;
grant update (customer_id, customer_ref, load_type, dispatcher_member_id, sales_rep_member_id,
  driver_id, truck_id, trailer_id, commodity, weight_lb, loaded_mi, empty_mi, loaded_mi_estimated,
  empty_mi_estimated, notes) on table public.loads to authenticated;

grant select, delete on table public.load_stops to authenticated;
grant insert (organization_id, load_id, sequence, stop_type, place_id, appointment_start, appointment_end,
  reference, notes) on table public.load_stops to authenticated;
grant update (sequence, stop_type, place_id, appointment_start, appointment_end, reference, notes)
  on table public.load_stops to authenticated;

grant select, delete on table public.load_charges to authenticated;
grant insert (organization_id, load_id, kind, amount_cents, description) on table public.load_charges to authenticated;
grant update (kind, amount_cents, description) on table public.load_charges to authenticated;

grant select on table public.load_status_events to authenticated;
grant select on table public.load_documents to authenticated;

grant all on table public.loads, public.load_stops, public.load_charges, public.load_status_events,
  public.load_documents, public.load_number_counters to service_role;

-- ── 6. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose (see the header); security_barrier so no caller
-- filter is evaluated before the where clause. Columns are listed one by one:
-- nothing of a joined table is exposed beyond the named columns.

create view public.load_list with (security_invoker = false, security_barrier = true) as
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
  ]::text[], l.status) as status_rank
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
left join public.drivers d
  on d.organization_id = l.organization_id and d.id = l.driver_id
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

create view public.load_stop_list with (security_invoker = false, security_barrier = true) as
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
  p.is_banned as place_is_banned
from public.load_stops s
join public.places p
  on p.organization_id = s.organization_id and p.id = s.place_id
-- The stop's room is its load's room (load_stops_load_fk).
where s.organization_id in (select public.module_org_ids('loads'));

create view public.load_event_list with (security_invoker = false, security_barrier = true) as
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
  -- Only the name; actor_id is written by the database (Task 3), never by a client.
  ap.full_name as actor_name
from public.load_status_events e
left join public.profiles ap
  on ap.id = e.actor_id
-- The event's room is its load's room (load_status_events_load_fk).
where e.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.load_list, public.load_stop_list, public.load_event_list from public, anon, authenticated;
grant select on table public.load_list, public.load_stop_list, public.load_event_list to authenticated;
grant select on table public.load_list, public.load_stop_list, public.load_event_list to service_role;

-- ── 7. Storage: the private bucket load-documents (spec 5.9) ──────────────
-- Object names are <organization_id>/<load_id>/<file>. The first folder is the
-- room: compared as text with the caller's room ids (never cast to uuid, so a
-- malformed name is simply no match, not an error). Read with loads:view,
-- upload with loads:edit and exactly two folders with no empty, "." or ".."
-- segment; no update or delete policy (clients cannot overwrite, move or
-- remove), nothing for anon. Other buckets are untouched: every policy here
-- names this bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('load-documents', 'load-documents', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff']::text[])
on conflict (id) do update set public = false;

create policy "load-documents select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'load-documents'
    and (storage.foldername(name))[1] in (select r::text from public.module_org_ids('loads') r)
  );
create policy "load-documents insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'load-documents'
    and (storage.foldername(name))[1] in (select r::text from public.edit_org_ids('loads') r)
    and array_length(storage.foldername(name), 1) = 2
    and name !~ '(^|/)\.{0,2}(/|$)'
  );

-- ── 8. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
begin
  -- anon: nothing on tables, views and functions.
  foreach t in array array['public.loads', 'public.load_stops', 'public.load_charges', 'public.load_status_events',
                           'public.load_documents', 'public.load_number_counters',
                           'public.load_list', 'public.load_stop_list', 'public.load_event_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0008: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'truncate,references,trigger') then
      raise exception '0008: authenticated has truncate, references or trigger on %', t;
    end if;
  end loop;
  foreach t in array array['public.next_load_number(uuid, timestamptz)', 'public.assign_load_number()'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0008: a client role may execute %', t;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.next_load_number(uuid, timestamptz)', 'execute') then
    raise exception '0008: service_role cannot execute next_load_number';
  end if;

  -- Owner-rights functions: empty search_path.
  foreach t in array array['public.next_load_number(uuid, timestamptz)', 'public.assign_load_number()'] loop
    if not exists (select 1 from pg_proc p where p.oid = t::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0008: % must be security definer with search_path = ''''', t;
    end if;
  end loop;

  -- Columns clients never write.
  foreach r in array array['id', 'status', 'billing_status', 'load_number', 'delivered_at', 'cancelled_at', 'archived_at', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.loads', r, 'insert') or has_column_privilege('authenticated', 'public.loads', r, 'update') then
      raise exception '0008: authenticated may write loads.%', r;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.loads', 'organization_id', 'update') then
    raise exception '0008: authenticated may update loads.organization_id';
  end if;
  if has_table_privilege('authenticated', 'public.loads', 'delete') then
    raise exception '0008: authenticated may delete loads';
  end if;
  foreach r in array array['id', 'arrived_at', 'departed_at', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.load_stops', r, 'insert') or has_column_privilege('authenticated', 'public.load_stops', r, 'update') then
      raise exception '0008: authenticated may write load_stops.%', r;
    end if;
  end loop;
  foreach r in array array['organization_id', 'load_id'] loop
    if has_column_privilege('authenticated', 'public.load_stops', r, 'update') or has_column_privilege('authenticated', 'public.load_charges', r, 'update') then
      raise exception '0008: authenticated may move a stop or charge (%)', r;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.load_charges', r, 'insert') or has_column_privilege('authenticated', 'public.load_charges', r, 'update') then
      raise exception '0008: authenticated may write load_charges.%', r;
    end if;
  end loop;
  foreach t in array array['public.load_status_events', 'public.load_documents'] loop
    if has_table_privilege('authenticated', t, 'insert,update,delete') or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0008: authenticated may write %', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.load_number_counters', 'select,insert,update,delete')
     or has_any_column_privilege('authenticated', 'public.load_number_counters', 'select,insert,update') then
    raise exception '0008: authenticated has a privilege on load_number_counters';
  end if;
  -- The columns the forms do write are granted (a missing grant would break Task 3 silently).
  if not (has_column_privilege('authenticated', 'public.loads', 'customer_id', 'insert')
          and has_column_privilege('authenticated', 'public.loads', 'notes', 'update')
          and has_column_privilege('authenticated', 'public.load_stops', 'appointment_start', 'update')
          and has_table_privilege('authenticated', 'public.load_stops', 'delete')
          and has_column_privilege('authenticated', 'public.load_charges', 'amount_cents', 'update')
          and has_table_privilege('authenticated', 'public.load_charges', 'delete')) then
    raise exception '0008: a form column or delete right is missing for authenticated';
  end if;

  -- Views: read-only, owner rights with a barrier, organization_id exposed.
  foreach t in array array['public.load_list', 'public.load_stop_list', 'public.load_event_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update,delete') then
      raise exception '0008: authenticated may write the view %', t;
    end if;
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v'
         and 'security_barrier=true' = any (c.reloptions)
         and 'security_invoker=false' = any (c.reloptions)
    ) then
      raise exception '0008: % must be security_invoker=false and security_barrier=true', t;
    end if;
    if not exists (select 1 from pg_attribute a where a.attrelid = t::regclass and a.attname = 'organization_id' and not a.attisdropped) then
      raise exception '0008: % does not expose organization_id', t;
    end if;
  end loop;

  -- The sequence key is deferred.
  if not exists (select 1 from pg_constraint where conname = 'load_stops_sequence_key' and condeferrable and condeferred) then
    raise exception '0008: load_stops_sequence_key must be deferrable initially deferred';
  end if;

  -- Storage: private bucket, exactly a select and an insert policy for it.
  if not exists (select 1 from storage.buckets b where b.id = 'load-documents' and not b.public) then
    raise exception '0008: bucket load-documents missing or public';
  end if;
  if (select count(*) from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%load-documents%') <> 2
     or exists (select 1 from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%load-documents%'
         and (p.cmd not in ('SELECT', 'INSERT') or p.roles <> '{authenticated}'::name[])) then
    raise exception '0008: storage policies of load-documents are not exactly select and insert for authenticated';
  end if;

  -- Numbering: room time zone, monthly counters, padding without truncation.
  insert into public.organizations (name, timezone) values ('0008 self-test', 'America/Chicago') returning id into v_org;
  if public.next_load_number(v_org, '2030-12-01T05:59:00Z') <> '3011-00001'
     or public.next_load_number(v_org, '2030-12-01T06:00:00Z') <> '3012-00001'
     or public.next_load_number(v_org, '2030-11-15T12:00:00Z') <> '3011-00002' then
    raise exception '0008: next_load_number does not count per month of the room''s zone';
  end if;
  update public.load_number_counters set last_value = 99999 where organization_id = v_org and period = '3012';
  if public.next_load_number(v_org, '2030-12-20T12:00:00Z') <> '3012-100000' then
    raise exception '0008: next_load_number truncates after 99999';
  end if;
  delete from public.organizations where id = v_org;
end $$;

commit;
