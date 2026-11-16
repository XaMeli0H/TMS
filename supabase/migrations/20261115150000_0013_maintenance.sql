-- 0013. Maintenance: repair orders (Phase 8, docs/superpowers/specs/2026-11-15-phase-8-maintenance-design.md).
-- A repair order is one problem of one truck or trailer: what happened, its
-- kind and urgency, who reported it and on which day, the vendor, the planned
-- day, the odometer (trucks), the parts and labor cost in cents, the vendor's
-- invoice number, notes and the day the work was completed. Its number is
-- RO-YYMM-NNNN, a counter per room and month (in the room's time zone), as
-- the loads' numbers (0008, next_load_number).
--
-- States: reported → scheduled → in_service → completed, and cancelled from
-- any state before completed. One step forward at a time
-- (repair_order_advance); one step back with a note (repair_order_step_back);
-- cancel with an optional note (repair_order_cancel). Entering scheduled needs
-- the planned day; completed needs the completion day (not after today in the
-- room's zone, not before the reported day) and both costs (zero is a cost).
-- src/lib/maintenance/status-machine.ts states the same rule, step for step;
-- scripts/qa-maintenance-parity.ts runs the same scenarios through both and
-- compares the codes and the states (part of `npm run qa:rls`). Change both
-- together.
--
-- Every change of state writes a row of repair_order_events (trigger
-- repair_orders_log_status: from, to, the note, the acting user, when).
--
-- Rights (module maintenance): repair orders and their history are read with
-- maintenance:view. A client inserts and edits a repair order's fields with
-- maintenance:edit (RLS and column grants: never its number, state,
-- completion day, room or unit); the state moves only through the three
-- owner-rights functions, each checking the room and maintenance:edit itself
-- (not_found when the repair order is not in p_org or the caller has no
-- maintenance:view there; forbidden without maintenance:edit). A cancelled
-- repair order is closed; a completed one keeps only its costs, vendor,
-- vendor invoice number and notes editable (repair_closed).
--
-- A repair order never changes its unit's status and never blocks a load.
-- The loads screens learn of a unit's open repair (a repair order in
-- service, or an urgent one not completed or cancelled) through two helpers
-- declared in 0008 with empty bodies, which this migration fills in:
-- unit_open_repair for load_list (a loads viewer only for units his room's
-- loads carry) and unit_in_repair, a yes or no for load_form_options' mark.
--
-- Codes (P0001, the code as the message; src/lib/maintenance/db-errors.ts):
-- not_found, forbidden (42501), stale_record, no_next_step,
-- scheduled_date_required, completed_date_required, completed_date_in_future,
-- completed_date_before_report, cost_required, invalid_input,
-- no_previous_step, note_required, note_too_long, cannot_cancel,
-- repair_closed, unit_archived, reported_date_invalid.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

-- no client access: written only by next_repair_order_number()
create table public.repair_order_number_counters (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- YYMM in the room's time zone.
  period text not null check (period ~ '^\d{4}$'),
  last_value int not null check (last_value >= 0),
  primary key (organization_id, period)
);

create table public.repair_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Always issued by repair_orders_assign_number (next_repair_order_number): RO-YYMM-NNNN, more digits after 9999.
  ro_number text not null check (ro_number ~ '^RO-\d{4}-\d{4,}$'),
  unit_type text not null check (unit_type in ('truck', 'trailer')),
  truck_id uuid,
  trailer_id uuid,
  problem text not null check (length(btrim(problem)) between 1 and 500),
  kind text not null default 'repair' check (kind in ('repair', 'preventive', 'inspection', 'tires', 'other')),
  urgency text not null default 'normal' check (urgency in ('low', 'normal', 'urgent')),
  reported_by text check (length(reported_by) <= 100),
  -- The day the problem was reported, in the room's zone.
  reported_on date not null,
  -- The vendor or shop doing the work.
  vendor text check (length(vendor) <= 200),
  scheduled_on date,
  odometer_mi numeric(10,1) check (odometer_mi >= 0),
  parts_cents bigint check (parts_cents >= 0 and parts_cents <= 100000000000),
  labor_cents bigint check (labor_cents >= 0 and labor_cents <= 100000000000),
  vendor_invoice_number text check (length(vendor_invoice_number) <= 100),
  notes text check (length(notes) <= 2000),
  status text not null default 'reported' check (status in ('reported', 'scheduled', 'in_service', 'completed', 'cancelled')),
  completed_on date,
  cancelled_at timestamptz,
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint repair_orders_number_key unique (organization_id, ro_number),
  -- Target of repair_order_events_repair_order_fk.
  unique (organization_id, id),
  constraint repair_orders_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint repair_orders_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id),
  -- Exactly the unit its type names.
  constraint repair_orders_unit check ((unit_type = 'truck') = (truck_id is not null) and (unit_type = 'trailer') = (trailer_id is not null)),
  -- An odometer is a truck's.
  constraint repair_orders_odometer check (odometer_mi is null or unit_type = 'truck'),
  -- Scheduled and later have their planned day.
  constraint repair_orders_scheduled check (status not in ('scheduled', 'in_service', 'completed') or scheduled_on is not null),
  -- The planned day is not before the report (fix wave 1115, item 4; guard_repair_order names it first).
  constraint repair_orders_scheduled_after_report check (scheduled_on is null or scheduled_on >= reported_on),
  -- Completed: its day (not before the report) and both costs.
  constraint repair_orders_completed check (
    (status = 'completed') = (completed_on is not null)
    and (status <> 'completed' or (parts_cents is not null and labor_cents is not null))
    and (completed_on is null or completed_on >= reported_on)
  ),
  constraint repair_orders_cancelled check ((status = 'cancelled') = (cancelled_at is not null))
);

-- The Maintenance tabs: a room's repair orders by state.
create index repair_orders_organization_id_status_idx on public.repair_orders (organization_id, status, reported_on desc);
-- A unit's repair orders (the unit cards, unit_open_repair).
create index repair_orders_truck_idx on public.repair_orders (organization_id, truck_id) where truck_id is not null;
create index repair_orders_trailer_idx on public.repair_orders (organization_id, trailer_id) where trailer_id is not null;

create table public.repair_order_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  repair_order_id uuid not null,
  -- null for the report itself.
  from_status text check (from_status in ('reported', 'scheduled', 'in_service', 'completed', 'cancelled')),
  to_status text not null check (to_status in ('reported', 'scheduled', 'in_service', 'completed', 'cancelled')),
  -- A step back's note (always), a cancellation's (optional).
  note text check (length(note) <= 500),
  actor_id uuid references auth.users (id) on delete set null,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint repair_order_events_repair_order_fk foreign key (organization_id, repair_order_id)
    references public.repair_orders (organization_id, id)
);

create index repair_order_events_repair_order_id_idx on public.repair_order_events (repair_order_id, occurred_at);

-- ── 2. Numbering ───────────────────────────────────────────────────────────

-- The next repair order number of room p_org for the month of p_at in the
-- room's time zone: RO-YYMM-NNNN. Owner rights: it writes
-- repair_order_number_counters, which no client may touch. Callable by
-- service_role only; clients get numbers through the insert trigger.
create or replace function public.next_repair_order_number(p_org uuid, p_at timestamptz default now())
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
    raise exception 'next_repair_order_number: room and time are required' using errcode = '22004';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  if v_tz is null then
    raise exception 'next_repair_order_number: unknown room' using errcode = '23503';
  end if;
  v_period := pg_catalog.to_char(p_at at time zone v_tz, 'YYMM');
  insert into public.repair_order_number_counters as c (organization_id, period, last_value)
  values (p_org, v_period, 1)
  on conflict (organization_id, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  -- Four digits at least, never truncated: 10000 stays five digits.
  return 'RO-' || v_period || '-' || pg_catalog.lpad(v_value::text, greatest(4, pg_catalog.length(v_value::text)), '0');
end;
$$;

-- Before insert on repair_orders: always overwrites ro_number with an issued
-- one. A client (authenticated) must hold maintenance:edit in the row's room
-- before a counter row is even locked; the insert policy checks the same
-- afterwards. The month is that of created_at (now() for a client insert).
create or replace function public.assign_repair_order_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('role', true) = 'authenticated'
     and not exists (select 1 from public.edit_org_ids('maintenance') e where e = new.organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  new.ro_number := public.next_repair_order_number(new.organization_id, coalesce(new.created_at, pg_catalog.now()));
  new.created_by := coalesce(new.created_by, public.verified_uid());
  return new;
end;
$$;

-- ── 3. Rules of the row and its history ───────────────────────────────────

-- Before insert or update on repair_orders (owner rights: a maintenance
-- editor may not see trucks or trailers):
--   * a new repair order names a unit that is not archived (unit_archived);
--   * the reported day is not after today in the room's zone
--     (reported_date_invalid; checked when it is set or changed);
--   * the planned day is not before the reported day
--     (scheduled_date_before_report; the table check holds it too, this
--     names it for the form; src/lib/maintenance/status-machine.ts
--     plannedDayError is the same rule);
--   * an edit that leaves the state alone: a cancelled repair order is
--     closed, a completed one changes only its costs, vendor, vendor invoice
--     number and notes (repair_closed). A change of state comes only from
--     the functions of section 6 (clients have no grant on status).
create or replace function public.guard_repair_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_archived timestamptz;
begin
  if tg_op = 'INSERT' then
    if new.unit_type = 'truck' then
      select t.archived_at into v_archived from public.trucks t where t.organization_id = new.organization_id and t.id = new.truck_id;
    else
      select r.archived_at into v_archived from public.trailers r where r.organization_id = new.organization_id and r.id = new.trailer_id;
    end if;
    if v_archived is not null then
      raise exception 'unit_archived';
    end if;
  elsif new.status is not distinct from old.status then
    if old.status = 'cancelled' then
      raise exception 'repair_closed';
    end if;
    if old.status = 'completed'
       and (new.problem, new.kind, new.urgency, new.reported_by, new.reported_on, new.scheduled_on, new.odometer_mi, new.archived_at)
           is distinct from (old.problem, old.kind, old.urgency, old.reported_by, old.reported_on, old.scheduled_on, old.odometer_mi, old.archived_at) then
      raise exception 'repair_closed';
    end if;
  end if;
  if (tg_op = 'INSERT' or new.reported_on is distinct from old.reported_on)
     and new.reported_on > public.room_today(new.organization_id) then
    raise exception 'reported_date_invalid';
  end if;
  if new.scheduled_on is not null and new.scheduled_on < new.reported_on then
    raise exception 'scheduled_date_before_report';
  end if;
  return new;
end;
$$;

-- After insert, and after an update that changes the state: one row of
-- repair_order_events, with the note the calling function set for this
-- statement (tms.repair_note, local to the transaction) and the acting user.
create or replace function public.log_repair_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;
  insert into public.repair_order_events (organization_id, repair_order_id, from_status, to_status, note, actor_id)
  values (new.organization_id, new.id, case when tg_op = 'UPDATE' then old.status end, new.status,
          nullif(pg_catalog.current_setting('tms.repair_note', true), ''), public.verified_uid());
  return null;
end;
$$;

revoke all on function public.next_repair_order_number(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.next_repair_order_number(uuid, timestamptz) to service_role;
revoke all on function public.assign_repair_order_number() from public, anon, authenticated;
revoke all on function public.guard_repair_order() from public, anon, authenticated;
revoke all on function public.log_repair_order_status() from public, anon, authenticated;

-- ── 4. Triggers ────────────────────────────────────────────────────────────

-- By name: the number (and its right check) first, then the guard.
create trigger repair_orders_assign_number
  before insert on public.repair_orders
  for each row execute function public.assign_repair_order_number();
create trigger repair_orders_guard
  before insert or update on public.repair_orders
  for each row execute function public.guard_repair_order();
create trigger repair_orders_set_updated_at
  before update on public.repair_orders
  for each row execute function public.set_updated_at();
create trigger repair_orders_prevent_org_change
  before update on public.repair_orders
  for each row execute function public.prevent_org_change();
create trigger repair_orders_log_status
  after insert or update of status on public.repair_orders
  for each row execute function public.log_repair_order_status();

create trigger repair_order_events_set_updated_at
  before update on public.repair_order_events
  for each row execute function public.set_updated_at();
create trigger repair_order_events_prevent_org_change
  before update on public.repair_order_events
  for each row execute function public.prevent_org_change();

create trigger repair_order_number_counters_prevent_org_change
  before update on public.repair_order_number_counters
  for each row execute function public.prevent_org_change();

-- ── 5. Row level security, policies and privileges ─────────────────────────

alter table public.repair_order_number_counters enable row level security;
alter table public.repair_orders enable row level security;
alter table public.repair_order_events enable row level security;

create policy "repair_order_number_counters select" on public.repair_order_number_counters
  for select to authenticated
  using (organization_id in (select public.module_org_ids('maintenance')));

create policy "repair_orders select" on public.repair_orders
  for select to authenticated
  using (organization_id in (select public.module_org_ids('maintenance')));
create policy "repair_orders insert" on public.repair_orders
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('maintenance')));
create policy "repair_orders update" on public.repair_orders
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('maintenance')))
  with check (organization_id in (select public.edit_org_ids('maintenance')));

create policy "repair_order_events select" on public.repair_order_events
  for select to authenticated
  using (organization_id in (select public.module_org_ids('maintenance')));

revoke all on table public.repair_order_number_counters, public.repair_orders, public.repair_order_events from public, anon, authenticated;
grant select on table public.repair_orders, public.repair_order_events to authenticated;
grant insert (organization_id, unit_type, truck_id, trailer_id, problem, kind, urgency, reported_by, reported_on, vendor,
              scheduled_on, odometer_mi, parts_cents, labor_cents, vendor_invoice_number, notes)
  on table public.repair_orders to authenticated;
grant update (problem, kind, urgency, reported_by, reported_on, vendor, scheduled_on, odometer_mi, parts_cents, labor_cents,
              vendor_invoice_number, notes)
  on table public.repair_orders to authenticated;
grant all on table public.repair_order_number_counters, public.repair_orders, public.repair_order_events to service_role;

-- ── 6. State functions ─────────────────────────────────────────────────────

-- Shared start of the state functions: the repair order p_id of room p_org
-- (not_found when it is not there, archived, or the caller has no
-- maintenance:view in p_org), maintenance:edit (forbidden), the row lock,
-- then the stale check against its updated_at. Not callable by clients.
create or replace function public.lock_repair_order(p_org uuid, p_id uuid, p_expected timestamptz)
returns public.repair_orders
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.repair_orders;
begin
  if public.verified_uid() is null or p_org is null or p_id is null
     or not (p_org in (select public.module_org_ids('maintenance')))
     or not exists (select 1 from public.repair_orders r where r.id = p_id and r.organization_id = p_org and r.archived_at is null) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('maintenance'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.repair_orders r where r.id = p_id and r.organization_id = p_org and r.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected is null or v.updated_at <> p_expected then
    raise exception 'stale_record';
  end if;
  return v;
end;
$$;

-- One step forward (advance in status-machine.ts): reported → scheduled
-- (scheduled_date_required without the planned day), scheduled → in_service,
-- in_service → completed with p_completed_on (completed_date_required when
-- null, completed_date_in_future after today in the room's zone,
-- completed_date_before_report before the reported day) and the costs: each
-- the argument, else the stored one (cost_required when either is still
-- missing, invalid_input when negative). Anything else: no_next_step.
create or replace function public.repair_order_advance(
  p_org uuid,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_completed_on date default null,
  p_parts_cents bigint default null,
  p_labor_cents bigint default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.repair_orders;
  v_parts bigint;
  v_labor bigint;
begin
  v := public.lock_repair_order(p_org, p_id, p_expected_updated_at);
  if v.status = 'reported' then
    if v.scheduled_on is null then
      raise exception 'scheduled_date_required';
    end if;
    update public.repair_orders r set status = 'scheduled' where r.id = v.id;
  elsif v.status = 'scheduled' then
    update public.repair_orders r set status = 'in_service' where r.id = v.id;
  elsif v.status = 'in_service' then
    if p_completed_on is null then
      raise exception 'completed_date_required';
    end if;
    if p_completed_on > public.room_today(p_org) then
      raise exception 'completed_date_in_future';
    end if;
    if p_completed_on < v.reported_on then
      raise exception 'completed_date_before_report';
    end if;
    v_parts := coalesce(p_parts_cents, v.parts_cents);
    v_labor := coalesce(p_labor_cents, v.labor_cents);
    if v_parts is null or v_labor is null then
      raise exception 'cost_required';
    end if;
    if v_parts < 0 or v_labor < 0 then
      raise exception 'invalid_input';
    end if;
    update public.repair_orders r
       set status = 'completed', completed_on = p_completed_on, parts_cents = v_parts, labor_cents = v_labor
     where r.id = v.id;
  else
    raise exception 'no_next_step';
  end if;
end;
$$;

-- One step back with a note (stepBack in status-machine.ts): scheduled →
-- reported, in_service → scheduled, completed → in_service (the completion
-- day is cleared, the costs stay). Refuses no_previous_step (reported,
-- cancelled), then note_required (blank), note_too_long (over 500).
create or replace function public.repair_order_step_back(p_org uuid, p_id uuid, p_expected_updated_at timestamptz, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.repair_orders;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_to text;
begin
  v := public.lock_repair_order(p_org, p_id, p_expected_updated_at);
  v_to := case v.status when 'scheduled' then 'reported' when 'in_service' then 'scheduled' when 'completed' then 'in_service' end;
  if v_to is null then
    raise exception 'no_previous_step';
  end if;
  if v_note is null then
    raise exception 'note_required';
  end if;
  if pg_catalog.length(v_note) > 500 then
    raise exception 'note_too_long';
  end if;
  perform pg_catalog.set_config('tms.repair_note', v_note, true);
  update public.repair_orders r set status = v_to, completed_on = null where r.id = v.id;
  perform pg_catalog.set_config('tms.repair_note', '', true);
end;
$$;

-- Cancel (cancel in status-machine.ts) from reported, scheduled or
-- in_service, with an optional note. Refuses cannot_cancel (completed,
-- cancelled), then note_too_long.
create or replace function public.repair_order_cancel(p_org uuid, p_id uuid, p_expected_updated_at timestamptz, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.repair_orders;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
begin
  v := public.lock_repair_order(p_org, p_id, p_expected_updated_at);
  if v.status not in ('reported', 'scheduled', 'in_service') then
    raise exception 'cannot_cancel';
  end if;
  if pg_catalog.length(v_note) > 500 then
    raise exception 'note_too_long';
  end if;
  perform pg_catalog.set_config('tms.repair_note', coalesce(v_note, ''), true);
  update public.repair_orders r
     set status = 'cancelled', cancelled_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where r.id = v.id;
  perform pg_catalog.set_config('tms.repair_note', '', true);
end;
$$;

-- ── 7. Reads for other screens ─────────────────────────────────────────────

-- The trucks and trailers of room p_org a repair order may name (not
-- archived), for the form's unit picker and the list's unit filter, by type
-- then unit number (maintenance:view there, else forbidden): a maintenance
-- user may not have the trucks or trailers right.
create or replace function public.repair_unit_options(p_org uuid)
returns table (unit_type text, id uuid, unit_number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('maintenance'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select x.unit_type, x.id, x.unit_number
      from (select 'truck'::text as unit_type, t.id, t.unit_number from public.trucks t where t.organization_id = p_org and t.archived_at is null
            union all
            select 'trailer'::text, r.id, r.unit_number from public.trailers r where r.organization_id = p_org and r.archived_at is null) x
     order by x.unit_type desc, x.unit_number, x.id
     limit 1000;
end;
$$;

-- The open repair rule (openRepairFlags in status-machine.ts: isOpenRepair,
-- openRepairOf): a repair order in service, or an urgent one not completed or
-- cancelled; the one in service first, then the latest reported, then the
-- higher number. Not callable by clients.
create or replace function public.unit_open_repair_row(p_org uuid, p_unit_type text, p_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('id', r.id, 'ro_number', r.ro_number, 'problem', r.problem, 'status', r.status, 'urgency', r.urgency)
    from public.repair_orders r
   where r.organization_id = p_org and r.archived_at is null
     and ((p_unit_type = 'truck' and r.truck_id = p_unit_id) or (p_unit_type = 'trailer' and r.trailer_id = p_unit_id))
     and (r.status = 'in_service' or (r.urgency = 'urgent' and r.status in ('reported', 'scheduled')))
   order by (r.status = 'in_service') desc, r.reported_on desc, r.ro_number desc
   limit 1;
$$;

-- The open repair of one unit of room p_org as load_list shows it
-- (truck_open_repair, trailer_open_repair): {id, ro_number, problem, status,
-- urgency}, or null. load_list calls it as its reader, so clients keep
-- execute and the gate is here:
--   * a maintenance viewer of p_org learns it for any unit of the room;
--   * a loads viewer of p_org only for a unit that a live (not archived)
--     load of the room carries: the facts reach him through the loads he
--     may read, as the card shows them, and a direct call about any other
--     unit answers null;
--   * anyone else: null.
-- 0008 declared it with an empty body; this is its body.
create or replace function public.unit_open_repair(p_org uuid, p_unit_type text, p_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_org is null or p_unit_id is null then null
           when p_org in (select public.module_org_ids('maintenance'))
                or (p_org in (select public.module_org_ids('loads'))
                    and exists (select 1 from public.loads l
                                 where l.organization_id = p_org and l.archived_at is null
                                   and ((p_unit_type = 'truck' and l.truck_id = p_unit_id)
                                        or (p_unit_type = 'trailer' and l.trailer_id = p_unit_id))))
             then public.unit_open_repair_row(p_org, p_unit_type, p_unit_id)
         end;
$$;

-- Whether a unit of room p_org has an open repair: load_form_options'
-- in_repair mark (that function checks loads:view in p_org first). A yes or
-- no per unit, never the problem, number or state; no client may call it.
-- 0008 declared it with an empty body; this is its body.
create or replace function public.unit_in_repair(p_org uuid, p_unit_type text, p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.unit_open_repair_row(p_org, p_unit_type, p_unit_id) is not null;
$$;

revoke all on function public.lock_repair_order(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.repair_order_advance(uuid, uuid, timestamptz, date, bigint, bigint) from public, anon, authenticated;
revoke all on function public.repair_order_step_back(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.repair_order_cancel(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.repair_unit_options(uuid) from public, anon, authenticated;
revoke all on function public.unit_open_repair(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.unit_open_repair_row(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.unit_in_repair(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.repair_order_advance(uuid, uuid, timestamptz, date, bigint, bigint) to authenticated;
grant execute on function public.repair_order_step_back(uuid, uuid, timestamptz, text) to authenticated;
grant execute on function public.repair_order_cancel(uuid, uuid, timestamptz, text) to authenticated;
grant execute on function public.repair_unit_options(uuid) to authenticated;
-- load_list calls it as the caller (a function in a view runs with the
-- caller's execute right); it gates itself (see above).
grant execute on function public.unit_open_repair(uuid, text, uuid) to authenticated;

-- ── 8. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose, each its own room gate (as the views of 0008 and
-- 0010): a maintenance user may not have the trucks, trailers or loads
-- right, yet sees a repair order's unit number and the names in its history.
-- Every join is on (organization_id, id); security_barrier keeps a caller's
-- filters after the gate. Columns are listed one by one.

-- The Maintenance screen, the unit cards: a repair order with its unit's
-- number, its total cost (null while neither cost is known) and the ranks
-- the tabs sort by.
create view public.repair_order_list with (security_invoker = false, security_barrier = true) as
select
  r.id,
  r.organization_id,
  r.ro_number,
  r.unit_type,
  r.truck_id,
  r.trailer_id,
  coalesce(r.truck_id, r.trailer_id) as unit_id,
  coalesce(t.unit_number, tr.unit_number) as unit_number,
  coalesce(t.archived_at, tr.archived_at) as unit_archived_at,
  r.problem,
  r.kind,
  r.urgency,
  r.reported_by,
  r.reported_on,
  r.vendor,
  r.scheduled_on,
  r.odometer_mi,
  r.parts_cents,
  r.labor_cents,
  case when r.parts_cents is null and r.labor_cents is null then null
       else coalesce(r.parts_cents, 0) + coalesce(r.labor_cents, 0) end as total_cents,
  r.vendor_invoice_number,
  r.notes,
  r.status,
  r.completed_on,
  r.cancelled_at,
  r.created_at,
  r.updated_at,
  pg_catalog.array_position(array['urgent', 'normal', 'low']::text[], r.urgency) as urgency_rank,
  pg_catalog.array_position(array['reported', 'scheduled', 'in_service', 'completed', 'cancelled']::text[], r.status) as status_rank
from public.repair_orders r
left join public.trucks t on t.organization_id = r.organization_id and t.id = r.truck_id
left join public.trailers tr on tr.organization_id = r.organization_id and tr.id = r.trailer_id
where r.archived_at is null
  and r.organization_id in (select public.module_org_ids('maintenance'));

-- A repair order's history with the actor's name: a member or former member
-- of the room by the profile's name, anyone else (a platform admin) as
-- "Platform support", as room_actor_name says it on loads.
create view public.repair_order_event_list with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.organization_id,
  e.repair_order_id,
  e.from_status,
  e.to_status,
  e.note,
  e.occurred_at,
  e.created_at,
  case
    when e.actor_id is null then null
    when exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = e.actor_id)
      then (select p.full_name from public.profiles p where p.id = e.actor_id)
    else 'Platform support'
  end as actor_name
from public.repair_order_events e
where e.organization_id in (select public.module_org_ids('maintenance'));

revoke all on table public.repair_order_list, public.repair_order_event_list from public, anon, authenticated;
grant select on table public.repair_order_list, public.repair_order_event_list to authenticated;
grant select on table public.repair_order_list, public.repair_order_event_list to service_role;

-- ── 9. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_truck uuid;
  v_trailer uuid;
  v_ro uuid;
  v_failed boolean;
begin
  -- anon: nothing; authenticated: no delete, truncate, references or trigger; no client write of the history or counters.
  foreach t in array array['public.repair_order_number_counters', 'public.repair_orders', 'public.repair_order_events',
                           'public.repair_order_list', 'public.repair_order_event_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0013: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0013: authenticated may delete, truncate, reference or trigger on %', t;
    end if;
  end loop;
  foreach t in array array['public.repair_order_events', 'public.repair_order_list', 'public.repair_order_event_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update') or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0013: authenticated may write %', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.repair_order_number_counters', 'select,insert,update,delete')
     or has_any_column_privilege('authenticated', 'public.repair_order_number_counters', 'select,insert,update') then
    raise exception '0013: authenticated has a privilege on repair_order_number_counters';
  end if;
  foreach r in array array['id', 'ro_number', 'status', 'completed_on', 'cancelled_at', 'archived_at', 'created_by', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.repair_orders', r, 'insert') or has_column_privilege('authenticated', 'public.repair_orders', r, 'update') then
      raise exception '0013: authenticated may write repair_orders.%', r;
    end if;
  end loop;
  foreach r in array array['organization_id', 'unit_type', 'truck_id', 'trailer_id'] loop
    if has_column_privilege('authenticated', 'public.repair_orders', r, 'update') then
      raise exception '0013: authenticated may move a repair order to another room or unit (%)', r;
    end if;
  end loop;
  if not (has_column_privilege('authenticated', 'public.repair_orders', 'problem', 'insert')
          and has_column_privilege('authenticated', 'public.repair_orders', 'labor_cents', 'update')) then
    raise exception '0013: a repair order column is missing for authenticated';
  end if;

  -- Functions: the client functions for authenticated only; the helpers for nobody; definer with an empty path.
  foreach t in array array['public.repair_order_advance(uuid, uuid, timestamptz, date, bigint, bigint)',
                           'public.repair_order_step_back(uuid, uuid, timestamptz, text)',
                           'public.repair_order_cancel(uuid, uuid, timestamptz, text)',
                           'public.repair_unit_options(uuid)',
                           'public.unit_open_repair(uuid, text, uuid)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0013: wrong execute grants on %', t;
    end if;
  end loop;
  foreach t in array array['public.lock_repair_order(uuid, uuid, timestamptz)', 'public.next_repair_order_number(uuid, timestamptz)',
                           'public.assign_repair_order_number()', 'public.guard_repair_order()', 'public.log_repair_order_status()',
                           'public.unit_open_repair_row(uuid, text, uuid)', 'public.unit_in_repair(uuid, text, uuid)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0013: a client may execute %', t;
    end if;
  end loop;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('next_repair_order_number', 'assign_repair_order_number', 'guard_repair_order', 'log_repair_order_status',
                         'lock_repair_order', 'repair_order_advance', 'repair_order_step_back', 'repair_order_cancel',
                         'repair_unit_options', 'unit_open_repair', 'unit_open_repair_row', 'unit_in_repair')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0013: a maintenance function is not security definer with search_path = ''''';
  end if;
  -- One signature each (a stale overload would keep old grants).
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
       and p.proname in ('repair_order_advance', 'repair_order_step_back', 'repair_order_cancel', 'unit_open_repair', 'unit_in_repair')) <> 5 then
    raise exception '0013: a maintenance function has more than one signature';
  end if;

  -- Views: owner rights with a barrier, organization_id exposed.
  foreach t in array array['public.repair_order_list', 'public.repair_order_event_list'] loop
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v'
         and 'security_barrier=true' = any (c.reloptions)
         and 'security_invoker=false' = any (c.reloptions)
    ) then
      raise exception '0013: % must be security_invoker=false and security_barrier=true', t;
    end if;
    if not exists (select 1 from pg_attribute a where a.attrelid = t::regclass and a.attname = 'organization_id' and not a.attisdropped) then
      raise exception '0013: % does not expose organization_id', t;
    end if;
  end loop;
  -- The loads screens read the open repair (0008 declared the columns).
  foreach r in array array['truck_open_repair', 'trailer_open_repair'] loop
    if not exists (select 1 from pg_attribute a where a.attrelid = 'public.load_list'::regclass and a.attname = r and not a.attisdropped) then
      raise exception '0013: load_list lacks %', r;
    end if;
  end loop;

  -- Numbers per month of the room's zone; the table's own rules; the history.
  insert into public.organizations (name, timezone) values ('0013 self-test', 'America/Chicago') returning id into v_org;
  if public.next_repair_order_number(v_org, '2030-12-01T05:59:00Z') <> 'RO-3011-0001'
     or public.next_repair_order_number(v_org, '2030-12-01T06:00:00Z') <> 'RO-3012-0001'
     or public.next_repair_order_number(v_org, '2030-11-15T12:00:00Z') <> 'RO-3011-0002' then
    raise exception '0013: next_repair_order_number does not count per month of the room''s zone';
  end if;
  update public.repair_order_number_counters set last_value = 9999 where organization_id = v_org and period = '3012';
  if public.next_repair_order_number(v_org, '2030-12-20T12:00:00Z') <> 'RO-3012-10000' then
    raise exception '0013: next_repair_order_number truncates after 9999';
  end if;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_truck;
  insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-2') returning id into v_trailer;
  insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on)
  values (v_org, 'truck', v_truck, 'Self-test', '2020-01-01') returning id into v_ro;
  if (select pg_catalog.count(*) from public.repair_order_events e where e.repair_order_id = v_ro and e.to_status = 'reported' and e.from_status is null) <> 1 then
    raise exception '0013: the report is not in the history';
  end if;
  foreach r in array array[
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, trailer_id, problem, reported_on) values ('%1$s', 'truck', '%2$s', '%3$s', 'x', '2020-01-01')$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, trailer_id, problem, reported_on, odometer_mi) values ('%1$s', 'trailer', '%3$s', 'x', '2020-01-01', 10)$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on) values ('%1$s', 'truck', '%2$s', '  ', '2020-01-01')$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, status) values ('%1$s', 'truck', '%2$s', 'x', '2020-01-01', 'scheduled')$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, status, scheduled_on, completed_on) values ('%1$s', 'truck', '%2$s', 'x', '2020-01-01', 'completed', '2020-01-02', '2020-01-03')$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, status, scheduled_on, completed_on, parts_cents, labor_cents) values ('%1$s', 'truck', '%2$s', 'x', '2020-01-05', 'completed', '2020-01-05', '2020-01-03', 0, 0)$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, status) values ('%1$s', 'truck', '%2$s', 'x', '2020-01-01', 'cancelled')$q$,
    $q$insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, parts_cents) values ('%1$s', 'truck', '%2$s', 'x', '2020-01-01', -1)$q$] loop
    begin
      v_failed := false;
      execute pg_catalog.format(r, v_org, v_truck, v_trailer);
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0013: the repair order check accepted: %', r;
    end if;
  end loop;
  -- A day after today is refused; an archived unit takes no new repair order.
  begin
    v_failed := false;
    insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on) values (v_org, 'truck', v_truck, 'x', public.room_today(v_org) + 1);
  exception when raise_exception then
    v_failed := sqlerrm = 'reported_date_invalid';
  end;
  if not v_failed then
    raise exception '0013: a reported day after today was accepted';
  end if;
  -- A planned day before the report is refused, on insert and on an edit of either day (fix wave 1115, item 4).
  begin
    v_failed := false;
    insert into public.repair_orders (organization_id, unit_type, truck_id, problem, reported_on, scheduled_on) values (v_org, 'truck', v_truck, 'x', '2020-01-05', '2020-01-04');
  exception when raise_exception then
    v_failed := sqlerrm = 'scheduled_date_before_report';
  end;
  if not v_failed then
    raise exception '0013: a planned day before the report was accepted';
  end if;
  begin
    v_failed := false;
    update public.repair_orders set scheduled_on = '2019-12-31' where id = v_ro;
  exception when raise_exception then
    v_failed := sqlerrm = 'scheduled_date_before_report';
  end;
  if not v_failed then
    raise exception '0013: an edit to a planned day before the report was accepted';
  end if;
  update public.repair_orders set scheduled_on = '2020-01-01' where id = v_ro;
  begin
    v_failed := false;
    update public.repair_orders set reported_on = '2020-01-02' where id = v_ro;
  exception when raise_exception then
    v_failed := sqlerrm = 'scheduled_date_before_report';
  end;
  if not v_failed then
    raise exception '0013: a reported day after the planned day was accepted';
  end if;
  update public.repair_orders set scheduled_on = null where id = v_ro;
  update public.trailers set archived_at = now() where id = v_trailer;
  begin
    v_failed := false;
    insert into public.repair_orders (organization_id, unit_type, trailer_id, problem, reported_on) values (v_org, 'trailer', v_trailer, 'x', '2020-01-01');
  exception when raise_exception then
    v_failed := sqlerrm = 'unit_archived';
  end;
  if not v_failed then
    raise exception '0013: a repair order of an archived unit was accepted';
  end if;
  -- A cancelled repair order is closed; the cancellation is in the history.
  update public.repair_orders set status = 'cancelled', cancelled_at = now() where id = v_ro;
  if (select e.from_status from public.repair_order_events e where e.repair_order_id = v_ro and e.to_status = 'cancelled') <> 'reported' then
    raise exception '0013: the cancellation is not in the history';
  end if;
  begin
    v_failed := false;
    update public.repair_orders set notes = 'later' where id = v_ro;
  exception when raise_exception then
    v_failed := sqlerrm = 'repair_closed';
  end;
  if not v_failed then
    raise exception '0013: a cancelled repair order was edited';
  end if;

  delete from public.repair_order_events where organization_id = v_org;
  delete from public.repair_orders where organization_id = v_org;
  delete from public.trucks where organization_id = v_org;
  delete from public.trailers where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

-- ── 10. Stats charts (Phase 6b) ────────────────────────────────────────────
-- The Weekly maintenance cost chart of /reports/stats (docs/superpowers/
-- specs/2026-11-16-phase-6b-stats-charts-design.md). Here and not in 0011
-- with the other stats functions because it reads repair_orders. Reports
-- view is enough (stats_period of 0011 checks it): the caller learns only
-- sums per week and unit type, never a repair order.

create index repair_orders_organization_id_completed_on_idx on public.repair_orders (organization_id, completed_on)
  where status = 'completed' and archived_at is null;

-- Completed, not archived repair orders of the room whose completion day
-- (a day of the room's zone already) falls in the range, by week of that day
-- (from Sunday) and unit type: how many, and parts plus labor in cents.
create or replace function public.stats_maintenance(p_org uuid, p_from date, p_to date)
returns table (week_start date, unit_type text, orders int, cost_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_first date;
  v_last date;
begin
  select b.o_first, b.o_last into v_first, v_last from public.stats_period(p_org, p_from, p_to) b;
  return query
    select (r.completed_on - extract(dow from r.completed_on)::int)::date,
           r.unit_type,
           pg_catalog.count(*)::int,
           coalesce(pg_catalog.sum(coalesce(r.parts_cents, 0) + coalesce(r.labor_cents, 0)), 0)::bigint
      from public.repair_orders r
     where r.organization_id = p_org
       and r.status = 'completed'
       and r.archived_at is null
       and r.completed_on >= v_first
       and r.completed_on <= v_last
     group by 1, 2
     order by 1, 2;
end;
$$;

revoke all on function public.stats_maintenance(uuid, date, date) from public, anon, authenticated;
grant execute on function public.stats_maintenance(uuid, date, date) to authenticated;

do $$
declare
  v_failed boolean;
begin
  if has_function_privilege('anon', 'public.stats_maintenance(uuid, date, date)', 'execute')
     or not has_function_privilege('authenticated', 'public.stats_maintenance(uuid, date, date)', 'execute') then
    raise exception '0013: wrong execute grants on stats_maintenance';
  end if;
  if not exists (select 1 from pg_proc p where p.oid = 'public.stats_maintenance(uuid, date, date)'::regprocedure
                  and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0013: stats_maintenance is not security definer with search_path = ''''';
  end if;
  begin
    v_failed := false;
    perform * from public.stats_maintenance(gen_random_uuid(), '2030-01-01', '2030-03-31');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0013: stats_maintenance answered without a caller';
  end if;
end $$;

commit;
