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
--   * any row of load_status_events, load_documents, load_upload_links,
--     load_number_counters (documents and links: the functions of section 10).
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
-- Fix wave D, fix round 1: the card's trailer_other_loads (load_list) and load_form_options' trailer busy list look loads up by trailer.
create index loads_organization_id_trailer_id_idx on public.loads (organization_id, trailer_id) where trailer_id is not null;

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
  -- The order the charges were entered in (Task 7 fix round 1): save_load sets it from the posted
  -- order; a direct insert without it takes the next free one (assign_load_charge_sequence).
  sequence smallint not null check (sequence >= 1),
  kind text not null check (kind in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'misc')),
  amount_cents bigint not null check (amount_cents >= 0),
  description text check (length(description) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Deferred, like load_stops_sequence_key, so an edit may renumber charges inside one transaction.
  constraint load_charges_sequence_key unique (load_id, sequence) deferrable initially deferred,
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

-- The driver's upload link of a load (Phase 4): /u/<token> opens without a
-- sign-in and only uploads. The token itself is stored nowhere: token_hash is
-- the lowercase hex SHA-256 of it, which no client role can read (column
-- grants, section 5). Rows are written only by upload_link_issue and
-- upload_link_add_document (section 10). At most one link of a load is not
-- revoked: a new one revokes the previous one. A link is usable while it is
-- neither revoked nor archived, before expires_at (issue + 14 days), with fewer
-- than 30 files, and while its load is not cancelled or archived, billing has
-- not gone past ready_to_bill and the room is not archived
-- (src/lib/documents/link-rules.ts states the same rule).
create table public.load_upload_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  uploads_count int not null default 0 check (uploads_count between 0 and 30),
  -- Upload URLs signed through the link (upload_link_start), filed or not: at most 60, twice
  -- the file limit, so a link's holder can put only a bounded number of objects into storage
  -- (Phase 4 review, ruling 1). Not readable by clients (no column grant).
  starts_count int not null default 0 check (starts_count between 0 and 60),
  created_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_upload_links_token_hash_key unique (token_hash),
  unique (organization_id, id),
  -- Target of load_documents_upload_link_fk: a document's link is a link of the same load.
  unique (organization_id, load_id, id),
  constraint load_upload_links_expiry check (expires_at > created_at),
  constraint load_upload_links_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id)
);

-- One live (unrevoked) link per load; also the card's lookup.
create unique index load_upload_links_one_live_key on public.load_upload_links (load_id) where revoked_at is null;
create index load_upload_links_load_id_idx on public.load_upload_links (load_id, created_at desc);

-- Files of a load (spec 5.9, Phase 4). Written only by document_add (office),
-- upload_link_add_document (driver link), document_review and
-- document_archive (section 10); never by a client statement. The object name
-- is <organization_id>/<load_id>/<uuid>.<ext> in the load-documents bucket,
-- the extension that of the type sniffed from the file's first bytes (mime).
create table public.load_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  kind text not null check (kind in ('rate_confirmation', 'bol', 'pod', 'lumper_receipt', 'other')),
  -- Always inside the row's room and load (src/lib/documents/paths.ts builds it).
  file_path text not null check (
    file_path ~ ('^' || organization_id::text || '/' || load_id::text
                 || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$')
  ),
  original_name text not null check (length(original_name) between 1 and 255),
  -- At most 25 MB, the bucket's file_size_limit.
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  mime text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff')),
  source text not null default 'office' check (source in ('office', 'driver_link')),
  upload_link_id uuid,
  review_status text not null default 'pending' check (review_status in ('pending', 'accepted', 'rejected')),
  review_note text check (length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  -- Null for driver_link (no account); an office uploader may later be deleted (set null).
  uploaded_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_documents_file_path_key unique (file_path),
  constraint load_documents_mime_matches_path check (
    pg_catalog.split_part(file_path, '.', 2) = case mime
      when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
      when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end
  ),
  constraint load_documents_source_link check (
    (source = 'driver_link') = (upload_link_id is not null) and (source = 'office' or uploaded_by is null)
  ),
  constraint load_documents_reviewed check ((review_status = 'pending') = (reviewed_at is null)),
  constraint load_documents_rejected_reason check (
    review_status <> 'rejected' or (review_note is not null and length(btrim(review_note)) > 0)
  ),
  constraint load_documents_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint load_documents_upload_link_fk foreign key (organization_id, load_id, upload_link_id)
    references public.load_upload_links (organization_id, load_id, id)
);

create index load_documents_load_id_idx on public.load_documents (load_id);
-- The Unconfirmed uploads queue: a room's pending documents, newest first.
create index load_documents_pending_idx on public.load_documents (organization_id, created_at desc)
  where review_status = 'pending' and archived_at is null;
-- load_list.pod_state: the live POD rows of one load.
create index load_documents_pod_idx on public.load_documents (load_id, review_status)
  where kind = 'pod' and archived_at is null;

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

create trigger load_upload_links_set_updated_at
  before update on public.load_upload_links
  for each row execute function public.set_updated_at();
create trigger load_upload_links_prevent_org_change
  before update on public.load_upload_links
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
alter table public.load_upload_links enable row level security;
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

-- Read with loads:view, every column but token_hash (section 5); no client write.
create policy "load_upload_links select" on public.load_upload_links
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

-- Inert while authenticated has no grant on the table; it states who could read if one were ever added.
create policy "load_number_counters select" on public.load_number_counters
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

-- ── 5. Table privileges ────────────────────────────────────────────────────
-- Column lists keep ids, timestamps, numbers, statuses and stop times out of client hands.

revoke all on table public.loads, public.load_stops, public.load_charges, public.load_status_events,
  public.load_documents, public.load_upload_links, public.load_number_counters from public, anon, authenticated;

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
grant insert (organization_id, load_id, sequence, kind, amount_cents, description) on table public.load_charges to authenticated;
grant update (sequence, kind, amount_cents, description) on table public.load_charges to authenticated;

grant select on table public.load_status_events to authenticated;
grant select on table public.load_documents to authenticated;
-- Every column but token_hash: a client selects these by name (select=* is refused).
grant select (id, organization_id, load_id, expires_at, revoked_at, uploads_count, created_by, archived_at, created_at, updated_at)
  on table public.load_upload_links to authenticated;

grant all on table public.loads, public.load_stops, public.load_charges, public.load_status_events,
  public.load_documents, public.load_upload_links, public.load_number_counters to service_role;

-- ── Maintenance (Phase 8): a unit's open repair ────────────────────────────
-- Two helpers, declared here where load_list and load_form_options call them,
-- with empty bodies: repair_orders does not exist yet. Migration 0013
-- (maintenance) replaces both bodies with the rule; the signatures, return
-- types and grants stay as they are here.
--   * unit_open_repair: the open repair of a truck or trailer that load_list
--     shows (truck_open_repair, trailer_open_repair). load_list calls it as
--     its reader, so readers keep execute; 0013 gates it inside.
--   * unit_in_repair: whether a unit has an open repair, for
--     load_form_options' in_repair mark (that owner-rights function calls it;
--     no client may).
create or replace function public.unit_open_repair(p_org uuid, p_unit_type text, p_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select null::jsonb;
$$;

create or replace function public.unit_in_repair(p_org uuid, p_unit_type text, p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false;
$$;

revoke all on function public.unit_open_repair(uuid, text, uuid) from public, anon, authenticated;
-- load_list calls it as the caller (a function in a view runs with the caller's execute right).
grant execute on function public.unit_open_repair(uuid, text, uuid) to authenticated;
revoke all on function public.unit_in_repair(uuid, text, uuid) from public, anon, authenticated;
-- ── end Maintenance ──

-- ── 6. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose (see the header); security_barrier so no caller
-- filter is evaluated before the where clause. Columns are listed one by one:
-- nothing of a joined table is exposed beyond the named columns.

-- ── Safety (Phase 7, migration 0012) ──
-- The crew's dated papers of the Safety module (compliance_items), for the
-- load card's warnings and the pickers' marks: [{kind, title, expires_on}] of
-- the live items of one driver, truck or trailer. compliance_items comes in
-- 0012, which replaces this body with the real one (same signature, so
-- load_list and load_form_options below keep calling it); until then: none.
create or replace function public.crew_compliance(p_org uuid, p_owner_type text, p_owner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select '[]'::jsonb;
$$;
revoke all on function public.crew_compliance(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.crew_compliance(uuid, text, uuid) to authenticated, service_role;
-- ── end Safety ──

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
     where o.organization_id = l.organization_id and o.driver_id = l.driver_id and o.id <> l.id and o.archived_at is null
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
  public.unit_open_repair(l.organization_id, 'trailer', l.trailer_id) as trailer_open_repair
  -- ── end Maintenance ──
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
-- malformed name is simply no match, not an error). Read with loads:view;
-- no insert, update or delete policy (Phase 4 review, ruling 1): clients
-- cannot write, overwrite, move or remove objects. An object is created only
-- through an upload URL the server signs with the service key after its own
-- guard (src/lib/documents/storage.ts), and becomes a document only when the
-- server has read its first bytes (document_add, service role). Nothing for
-- anon. Other buckets are untouched: every policy here names this bucket.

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

-- ── 8. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
begin
  -- anon: nothing on tables, views and functions.
  foreach t in array array['public.loads', 'public.load_stops', 'public.load_charges', 'public.load_status_events',
                           'public.load_documents', 'public.load_upload_links', 'public.load_number_counters',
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
          and has_column_privilege('authenticated', 'public.load_charges', 'sequence', 'insert')
          and has_column_privilege('authenticated', 'public.load_charges', 'sequence', 'update')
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

  -- Storage: private bucket, exactly one select policy for it (no client writes).
  if not exists (select 1 from storage.buckets b where b.id = 'load-documents' and not b.public) then
    raise exception '0008: bucket load-documents missing or public';
  end if;
  if (select count(*) from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%load-documents%') <> 1
     or exists (select 1 from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%load-documents%'
         and (p.cmd <> 'SELECT' or p.roles <> '{authenticated}'::name[])) then
    raise exception '0008: storage policies of load-documents are not exactly one select for authenticated';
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

-- ══ 9. Behaviour (Task 3): what changes a load ══════════════════════════════
--
-- Writers. Clients change a load only through these functions and, where the
-- column grants of section 5 allow it, by direct PostgREST writes. Every rule
-- below holds for both routes, because it lives in a trigger or a constraint:
--   * save_load (SECURITY INVOKER): the form's create and edit; RLS, column
--     grants and the guards apply to it as to any client statement;
--   * assign_load, advance_load, step_back_load, cancel_load,
--     set_load_billing_status (SECURITY DEFINER): they write columns clients
--     never write (status, stamps, billing status) or check references a
--     loads editor cannot read; each checks the room and the right itself;
--   * load_form_options and the pickers (SECURITY DEFINER, read only).
-- Every function that addresses a load takes the room first (p_org) and acts
-- only inside it: a load of another room, or an archived one, is not_found,
-- exactly like an invisible one; the right is checked in p_org.
--
-- Guards. Invoker triggers act when current_user = 'authenticated' (a client
-- statement, direct or through save_load); the definer functions' own
-- statements run as the owner and pass them (each function applies the same
-- rule itself). Definer triggers test current_setting('role') =
-- 'authenticated', which a definer function does not change; the service role
-- (seed) and migrations pass them. Database rules for authenticated:
--   (a) reached stops are immutable, the stop-lock rule of lockedStopCount /
--       validateStopEdit (guard_load_stops, immediate);
--   (b) money is frozen while billed or paid: charges_locked for charges;
--       billing_started for any change of the load row or a stop other than
--       notes (guard_load_charges, guard_load_row, guard_load_stops);
--   (c) a cancelled load is never changed (load_cancelled, same guards and
--       every function), and at commit the load is a state the status machine
--       can produce: sequences 1..n, at most 20 stops, from assigned on a
--       route of a pickup first and a delivery last, stamps that match the
--       status and never go back in time (check_load_state, a deferred
--       constraint trigger: stops_invalid);
--   (d) sequences are rewritten only inside one call: the deferred unique key
--       refuses duplicates, check_load_state refuses gaps at commit;
--   (e) references set or changed must be live: a customer of the room,
--       neither archived nor do-not-use, and an active member as dispatcher or
--       sales rep (check_load_references: invalid_choice); a place of the room,
--       not archived (invalid_choice) and not banned (place_banned), for a new
--       or moved stop (check_load_stop_place); a driver not terminated or
--       archived (driver_inactive), whose status is active (driver_not_active)
--       and whose CDL and medical card have not expired (driver_cdl_expired,
--       driver_medical_card_expired); a truck or trailer not archived
--       (asset_archived) whose annual inspection and registration have not
--       expired (unit_inspection_expired, unit_registration_expired)
--       (sync_load_assignment); the column name is the error's DETAIL
--       (save_load turns a stop's into stops.<i>.place_id). An unchanged
--       reference is not judged: a crew put on before its paper expired, or a
--       stop saved before its place was banned, keeps the card's warning lines
--       and still advances.
--   Company rules (2026-11-16): expired means a date before today in the
--   room's zone (room_today); a missing date never blocks; no override, for
--   the owner neither. The pure rule is src/lib/loads/assign-rules.ts.
--   A direct write of a stop or charge also bumps the load's updated_at
--   (touch_load_on_child_change), so a form opened before it is stale.
--
-- Lock order (every function and trigger here):
--   1. the load row, FOR UPDATE (the functions and save_load lock it first;
--      a direct stop or charge write locks it in its guard with NOWAIT and
--      answers stale_record when a function holds it, because that write
--      already holds its own stop or charge row and must never wait for the
--      load: a function holding the load may be about to touch that row);
--   2. the driver, then the truck, then the trailer, FOR SHARE (the crew
--      checks; terminating a driver or archiving a unit takes these rows and
--      never a load, so no cycle);
--   3. stop and charge rows (updates, inserts, deletes).
-- Entered times (advance_load): finite (invalid_input otherwise), at most 5
-- minutes after the clock (time_in_future), not in a minute before the
-- reference — the stop stamps and the entry of the current status of the trip
-- (time_before_previous) — at most 60 days (1440 hours, not calendar days)
-- before the clock (time_too_old), in that order; stored clamped to [the
-- reference, now]; the same rule as the pure stepTime. A timestamptz cannot tell whether the client sent a zone
-- (a zone-less value is read in the session's zone): the action is the place
-- that refuses a zone-less string. Earlier than the load's creation or its
-- assigned event is allowed: trips are entered after the fact (booked and
-- assigned are bookkeeping, not part of the trip's chain).
-- p_expected_updated_at is compared after the lock. Times (the clock, an
-- entered time, stamps, occurred_at, recorded_at) are clock_timestamp() read
-- after the locks and truncated to milliseconds, as JavaScript compares them:
-- "not earlier than the latest stamp; equal is fine" means the same on both
-- sides, and departed_at >= arrived_at cannot fail on microseconds.
--
-- History. log_load_status_change() writes one load_status_events row per
-- changed field. Its intent comes from the transaction-local settings
-- tms.status_load, tms.status_at, tms.status_note, tms.status_stop_id, set
-- only by the definer functions right before their update and reset right
-- after; they apply only to the load named in tms.status_load, so they never
-- reach another row's event. PostgREST offers clients no way to set a custom
-- setting (no SQL, set_config is not in an exposed schema), and the trigger
-- refuses an occurred_at more than 5 minutes after recorded_at.

alter table public.load_charges
  add constraint load_charges_amount_cents_max check (amount_cents <= 1000000000);

-- ── 9.1 Crew and member references ─────────────────────────────────────────

-- Today in room p_org's time zone (the crew's papers here; invoices, payments
-- and repair orders in 0010 and 0013). Not callable by clients.
create or replace function public.room_today(p_org uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (pg_catalog.now() at time zone o.timezone)::date from public.organizations o where o.id = p_org;
$$;

-- Before insert or update of driver_id, truck_id, trailer_id on loads. For
-- client writes, a driver, truck or trailer newly put on the load (rule e) is
-- refused, in this order: driver_inactive (terminated or archived),
-- driver_not_active (pre-hire, lead, suspended), driver_cdl_expired,
-- driver_medical_card_expired; per unit asset_archived,
-- unit_inspection_expired, unit_registration_expired. A date before
-- room_today is expired; a null date is not.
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
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on into v_archived, v_first, v_second
        from public.trucks t where t.organization_id = new.organization_id and t.id = new.truck_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'truck_id';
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
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on into v_archived, v_first, v_second
        from public.trailers t where t.organization_id = new.organization_id and t.id = new.trailer_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'trailer_id';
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

-- Before insert or update of customer_id, dispatcher_member_id, sales_rep_member_id on loads.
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
  return new;
end;
$$;

-- Before insert or update of place_id on load_stops: a new or moved stop is at
-- a place of the room that is not archived (invalid_choice) and not banned
-- (place_banned; company rules, 2026-11-16). A stop saved before its place
-- was banned keeps it: the card's warning line says so.
create or replace function public.check_load_stop_place()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_banned boolean;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' or new.place_id is distinct from old.place_id then
    select p.is_banned into v_banned
      from public.places p
     where p.organization_id = new.organization_id and p.id = new.place_id and p.archived_at is null;
    if not found then
      raise exception 'invalid_choice' using detail = 'place_id';
    end if;
    if v_banned then
      raise exception 'place_banned' using detail = 'place_id';
    end if;
  end if;
  return new;
end;
$$;

-- ── 9.2 Guards for client statements (rules a–c) ──────────────────────────

-- Before update on loads (invoker: the statement's role is current_user).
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
     and (pg_catalog.to_jsonb(new) - 'notes' - 'updated_at') is distinct from (pg_catalog.to_jsonb(old) - 'notes' - 'updated_at') then
    raise exception 'billing_started';
  end if;
  return new;
end;
$$;

-- Before insert, update or delete on load_stops (invoker).
create or replace function public.guard_load_stops()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
  v_load_id uuid := case when tg_op = 'DELETE' then old.load_id else new.load_id end;
  v_found boolean;
  v_status text;
  v_billing text;
  v_archived timestamptz;
  v_n int;
  v_count int;
begin
  if current_user is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.load_id is distinct from old.load_id then
    raise exception 'stop_locked';
  end if;
  if v_org is null or not (v_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Lock order 1 without waiting: this statement already holds its stop row.
  begin
    select l.status, l.billing_status, l.archived_at into v_status, v_billing, v_archived
      from public.loads l where l.id = v_load_id and l.organization_id = v_org
       for update nowait;
    v_found := found;
  exception when lock_not_available then
    raise exception 'stale_record';
  end;
  if not v_found then
    return new; -- an insert on a load of another room: the composite foreign key answers (23503)
  end if;
  if v_archived is not null then
    raise exception 'not_found';
  end if;
  if v_status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if v_billing in ('billed', 'paid') then
    if tg_op <> 'UPDATE'
       or (pg_catalog.to_jsonb(new) - 'notes' - 'updated_at') is distinct from (pg_catalog.to_jsonb(old) - 'notes' - 'updated_at') then
      raise exception 'billing_started';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    select pg_catalog.count(*) into v_count from public.load_stops s where s.load_id = v_load_id;
    if v_count >= 20 then
      raise exception 'stops_invalid';
    end if;
  end if;
  if v_status in ('booked', 'assigned') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- lockedStopCount: every stop of a delivered load; otherwise up to and including the current stop.
  if v_status <> 'delivered' then
    select pg_catalog.min(s.sequence) into v_n from public.load_stops s where s.load_id = v_load_id and s.departed_at is null;
  end if;
  v_n := coalesce(v_n, 2147483647);
  if tg_op = 'INSERT' then
    if new.sequence <= v_n then
      raise exception 'stop_locked';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.sequence <= v_n then
      raise exception 'stop_locked';
    end if;
    return old;
  end if;
  if old.sequence <= v_n then
    if new.sequence is distinct from old.sequence or new.stop_type is distinct from old.stop_type then
      raise exception 'stop_locked';
    end if;
    if old.arrived_at is not null and new.place_id is distinct from old.place_id then
      raise exception 'stop_locked';
    end if;
  elsif new.sequence <= v_n then
    raise exception 'stop_locked';
  end if;
  return new;
end;
$$;

-- Before insert, update or delete on load_charges (invoker).
create or replace function public.guard_load_charges()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
  v_load_id uuid := case when tg_op = 'DELETE' then old.load_id else new.load_id end;
  v_found boolean;
  v_status text;
  v_billing text;
  v_archived timestamptz;
  v_count int;
begin
  if current_user is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.load_id is distinct from old.load_id then
    raise exception 'charges_locked';
  end if;
  if v_org is null or not (v_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  begin
    select l.status, l.billing_status, l.archived_at into v_status, v_billing, v_archived
      from public.loads l where l.id = v_load_id and l.organization_id = v_org
       for update nowait;
    v_found := found;
  exception when lock_not_available then
    raise exception 'stale_record';
  end;
  if not v_found then
    return new;
  end if;
  if v_archived is not null then
    raise exception 'not_found';
  end if;
  if v_status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if v_billing in ('billed', 'paid') then
    raise exception 'charges_locked';
  end if;
  if tg_op = 'INSERT' then
    select pg_catalog.count(*) into v_count from public.load_charges c where c.load_id = v_load_id;
    if v_count >= 20 then
      raise exception 'invalid_input';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Before insert on load_charges (invoker), after load_charges_guard (by name),
-- which has locked the load for a client: a charge posted without a sequence
-- takes the next free one of its load, so direct inserts keep working.
create or replace function public.assign_load_charge_sequence()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.sequence is null then
    select coalesce(pg_catalog.max(c.sequence), 0) + 1 into new.sequence
      from public.load_charges c where c.load_id = new.load_id;
  end if;
  return new;
end;
$$;

-- After insert, update or delete on load_stops and load_charges: a client's
-- change of a stop or charge is a change of the load (its updated_at).
create or replace function public.touch_load_on_child_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return null;
  end if;
  update public.loads l set updated_at = pg_catalog.now()
   where l.id = case when tg_op = 'DELETE' then old.load_id else new.load_id end;
  return null;
end;
$$;

-- Deferred to commit (constraint trigger) on loads and load_stops: the load is
-- a state the status machine can produce (rules c and d).
create or replace function public.check_load_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load_id uuid;
  v_status text;
  v_driver uuid;
  v_truck uuid;
  v_seq int[];
  v_types text[];
  v_arr timestamptz[];
  v_dep timestamptz[];
  v_n int;
  v_i int;
  v_k int;
  v_prev timestamptz;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return null;
  end if;
  if tg_table_name = 'loads' then
    v_load_id := new.id;
  elsif tg_op = 'DELETE' then
    v_load_id := old.load_id;
  else
    v_load_id := new.load_id;
  end if;
  select l.status, l.driver_id, l.truck_id into v_status, v_driver, v_truck
    from public.loads l where l.id = v_load_id;
  if not found or v_status = 'cancelled' then
    return null;
  end if;
  select coalesce(pg_catalog.array_agg(s.sequence order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.stop_type order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.arrived_at order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.departed_at order by s.sequence), '{}')
    into v_seq, v_types, v_arr, v_dep
    from public.load_stops s where s.load_id = v_load_id;
  v_n := coalesce(pg_catalog.array_length(v_seq, 1), 0);
  if v_n > 20 then
    raise exception 'stops_invalid' using detail = 'too many stops';
  end if;
  for v_k in 1 .. v_n loop
    if v_seq[v_k] <> v_k then
      raise exception 'stops_invalid' using detail = 'sequences are not 1..n';
    end if;
    -- Stamps never go back in time along the route.
    if v_arr[v_k] is not null then
      if v_prev is not null and v_arr[v_k] < v_prev then
        raise exception 'stops_invalid' using detail = 'stamps out of order';
      end if;
      v_prev := v_arr[v_k];
    end if;
    if v_dep[v_k] is not null then
      if v_prev is not null and v_dep[v_k] < v_prev then
        raise exception 'stops_invalid' using detail = 'stamps out of order';
      end if;
      v_prev := v_dep[v_k];
    end if;
    if v_i is null and v_dep[v_k] is null then
      v_i := v_k;
    end if;
  end loop;
  if v_status in ('booked', 'assigned') and v_prev is not null then
    raise exception 'stops_invalid' using detail = 'stamps before the trip';
  end if;
  if v_status = 'booked' then
    return null; -- a booked load may be incomplete
  end if;
  -- From assigned on (ACTIVE_STATUSES and delivered): a route of a pickup first and a delivery last.
  if v_n < 2 or v_types[1] <> 'pickup' or v_types[v_n] <> 'delivery' then
    raise exception 'stops_invalid' using detail = 'route';
  end if;
  if v_status = 'assigned' then
    return null;
  end if;
  -- Nothing after the current stop is stamped.
  if v_i is not null then
    for v_k in v_i + 1 .. v_n loop
      if v_arr[v_k] is not null or v_dep[v_k] is not null then
        raise exception 'stops_invalid' using detail = 'stamp after the current stop';
      end if;
    end loop;
  end if;
  if v_status = 'delivered' then
    if v_i is not null then
      raise exception 'stops_invalid' using detail = 'delivered with a stop left';
    end if;
    return null;
  end if;
  if v_i is null
     or (v_status = 'en_route_to_shipper' and not (v_types[v_i] = 'pickup' and v_arr[v_i] is null))
     or (v_status = 'en_route_to_receiver' and not (v_types[v_i] = 'delivery' and v_arr[v_i] is null))
     or (v_status in ('at_shipper', 'loaded') and not (v_types[v_i] = 'pickup' and v_arr[v_i] is not null))
     or (v_status = 'at_receiver' and not (v_types[v_i] = 'delivery' and v_arr[v_i] is not null)) then
    raise exception 'stops_invalid' using detail = 'status does not match the stops';
  end if;
  return null;
end;
$$;

-- ── 9.3 History ────────────────────────────────────────────────────────────

-- After insert on loads, and after an update that changed status or billing_status.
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
begin
  if pg_catalog.current_setting('role', true) = 'service_role' then
    return null; -- the seed writes its replayed history itself
  end if;
  v_bound := pg_catalog.current_setting('tms.status_load', true) = new.id::text;
  if v_bound then
    v_occurred := nullif(pg_catalog.current_setting('tms.status_at', true), '')::timestamptz;
    v_note := nullif(pg_catalog.current_setting('tms.status_note', true), '');
    v_stop := nullif(pg_catalog.current_setting('tms.status_stop_id', true), '')::uuid;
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
    insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, stop_id, occurred_at, recorded_at, actor_id, source, note)
    values (new.organization_id, new.id, 'status', old.status, new.status, v_stop, v_occurred, v_recorded, public.verified_uid(), 'manual', v_note);
  end if;
  if new.billing_status is distinct from old.billing_status then
    insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, stop_id, occurred_at, recorded_at, actor_id, source, note)
    values (new.organization_id, new.id, 'billing_status', old.billing_status, new.billing_status, null, v_occurred, v_recorded, public.verified_uid(), 'manual', v_note);
  end if;
  return null;
end;
$$;

revoke all on function public.room_today(uuid) from public, anon, authenticated;
revoke all on function public.sync_load_assignment() from public, anon, authenticated;
revoke all on function public.check_load_references() from public, anon, authenticated;
revoke all on function public.check_load_stop_place() from public, anon, authenticated;
revoke all on function public.guard_load_row() from public, anon, authenticated;
revoke all on function public.guard_load_stops() from public, anon, authenticated;
revoke all on function public.guard_load_charges() from public, anon, authenticated;
revoke all on function public.assign_load_charge_sequence() from public, anon, authenticated;
revoke all on function public.touch_load_on_child_change() from public, anon, authenticated;
revoke all on function public.check_load_state() from public, anon, authenticated;
revoke all on function public.log_load_status_change() from public, anon, authenticated;

-- ── 9.1b A unit or driver on a live load is not archived (fix round 1) ──────
-- Archiving a driver, truck or trailer that a non-archived load of its room
-- names while booked or under way (anything but delivered and cancelled) is
-- refused: driver_on_active_load / truck_on_active_load /
-- trailer_on_active_load, the load number (the first by number) in DETAIL.
-- Whatever the archiver's rights on loads: the function reads loads as its
-- owner, bound to the row's own room. For client writes only (role
-- authenticated), like check_load_references and sync_load_assignment: the
-- server key can still build any state, which the qa checks rely on.
--   Race-free against a crew change: the archive's UPDATE locks the unit's or
-- driver's row before this BEFORE trigger runs; a client setting the crew
-- (save_load, assign_load: sync_load_assignment) takes that row FOR SHARE. So
-- one waits for the other, and this function's query (a fresh snapshot,
-- volatile) sees a crew change that committed meanwhile, as the crew check
-- sees an archive. (assign_load takes no advisory lock; the unit-id advisory
-- locks of 0005 serialise the equipment assignments, which are not involved.)
-- Lock order: the unit's row only, then reads; nothing here waits for a load.
create or replace function public.refuse_archive_on_active_load()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated'
     or old.archived_at is not null or new.archived_at is null then
    return new;
  end if;
  select l.load_number into v_number
    from public.loads l
   where l.organization_id = new.organization_id
     and l.archived_at is null
     and l.status in ('booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
     and case tg_table_name
           when 'drivers' then l.driver_id = new.id
           when 'trucks' then l.truck_id = new.id
           else l.trailer_id = new.id
         end
   order by l.load_number
   limit 1;
  if v_number is not null then
    raise exception '%', case tg_table_name when 'drivers' then 'driver_on_active_load' when 'trucks' then 'truck_on_active_load' else 'trailer_on_active_load' end
      using detail = v_number;
  end if;
  return new;
end;
$$;

revoke all on function public.refuse_archive_on_active_load() from public, anon, authenticated;

create trigger drivers_refuse_archive_on_active_load
  before update of archived_at on public.drivers
  for each row execute function public.refuse_archive_on_active_load();
create trigger trucks_refuse_archive_on_active_load
  before update of archived_at on public.trucks
  for each row execute function public.refuse_archive_on_active_load();
create trigger trailers_refuse_archive_on_active_load
  before update of archived_at on public.trailers
  for each row execute function public.refuse_archive_on_active_load();

-- After loads_assign_load_number (by name), which refuses a caller without loads:edit first.
create trigger loads_check_references
  before insert or update of customer_id, dispatcher_member_id, sales_rep_member_id on public.loads
  for each row execute function public.check_load_references();
create trigger loads_guard_row
  before update on public.loads
  for each row execute function public.guard_load_row();
create trigger loads_sync_assignment
  before insert or update of driver_id, truck_id, trailer_id on public.loads
  for each row execute function public.sync_load_assignment();
-- Not "after update of status": a column-specific trigger does not fire when a
-- BEFORE trigger (sync_load_assignment) changes the column, so the update
-- trigger compares the values instead.
create trigger loads_log_status_insert
  after insert on public.loads
  for each row execute function public.log_load_status_change();
create trigger loads_log_status_update
  after update on public.loads
  for each row
  when (old.status is distinct from new.status or old.billing_status is distinct from new.billing_status)
  execute function public.log_load_status_change();
create constraint trigger loads_check_state
  after insert or update on public.loads
  deferrable initially deferred
  for each row execute function public.check_load_state();

create trigger load_stops_guard
  before insert or update or delete on public.load_stops
  for each row execute function public.guard_load_stops();
-- After load_stops_guard (by name), so a caller without loads:edit is refused before any place is looked up.
create trigger load_stops_place_check
  before insert or update of place_id on public.load_stops
  for each row execute function public.check_load_stop_place();
create trigger load_stops_touch_load
  after insert or update or delete on public.load_stops
  for each row execute function public.touch_load_on_child_change();
-- Named to sort before the deferred unique key's internal trigger
-- (Unique_ConstraintTrigger_…): triggers of one event fire in name order, so a
-- duplicate or a gap is answered stops_invalid, not 23505.
create constraint trigger "Check_load_stops_state"
  after insert or update or delete on public.load_stops
  deferrable initially deferred
  for each row execute function public.check_load_state();

create trigger load_charges_guard
  before insert or update or delete on public.load_charges
  for each row execute function public.guard_load_charges();
-- After load_charges_guard (by name): the guard locks the load first for a client.
create trigger load_charges_sequence
  before insert on public.load_charges
  for each row execute function public.assign_load_charge_sequence();
create trigger load_charges_touch_load
  after insert or update or delete on public.load_charges
  for each row execute function public.touch_load_on_child_change();

-- ── 9.4 Status, crew and billing functions ────────────────────────────────

-- Shared start of the definer functions: the load of room p_org (not_found
-- when invisible there, archived or of another room), the caller's right in
-- p_org (loads:edit, or for billing loads:view and accounting:edit:
-- forbidden), the row lock (order 1), then the stale check. Not callable by clients.
create or replace function public.lock_load_for_change(p_org uuid, p_load_id uuid, p_expected timestamptz, p_billing boolean)
returns public.loads
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
begin
  if public.verified_uid() is null or p_org is null or p_load_id is null
     or not (p_org in (select public.module_org_ids('loads')))
     or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null) then
    raise exception 'not_found';
  end if;
  if (not p_billing and not (p_org in (select public.edit_org_ids('loads'))))
     or (p_billing and not (p_org in (select public.edit_org_ids('accounting')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected is null or v.updated_at <> p_expected then
    raise exception 'stale_record';
  end if;
  return v;
end;
$$;

-- The crew's problem (crewProblem: driver first), locking the rows FOR SHARE (order 2). Not callable by clients.
create or replace function public.load_crew_problem(p_org uuid, p_driver uuid, p_truck uuid, p_trailer uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_archived timestamptz;
begin
  if p_driver is not null then
    select d.status, d.archived_at into v_status, v_archived from public.drivers d
     where d.organization_id = p_org and d.id = p_driver for share;
    if not found then
      return 'invalid_choice:driver_id';
    end if;
    if v_status = 'terminated' or v_archived is not null then
      return 'driver_inactive:driver_id';
    end if;
  end if;
  if p_truck is not null then
    select t.archived_at into v_archived from public.trucks t where t.organization_id = p_org and t.id = p_truck for share;
    if not found then
      return 'invalid_choice:truck_id';
    end if;
    if v_archived is not null then
      return 'asset_archived:truck_id';
    end if;
  end if;
  if p_trailer is not null then
    select t.archived_at into v_archived from public.trailers t where t.organization_id = p_org and t.id = p_trailer for share;
    if not found then
      return 'invalid_choice:trailer_id';
    end if;
    if v_archived is not null then
      return 'asset_archived:trailer_id';
    end if;
  end if;
  return null;
end;
$$;

-- The status trigger's intent for one load, and its reset.
create or replace function public.set_status_intent(p_load uuid, p_at timestamptz, p_note text, p_stop uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select pg_catalog.set_config('tms.status_load', coalesce(p_load::text, ''), true),
         pg_catalog.set_config('tms.status_at', coalesce(p_at::text, ''), true),
         pg_catalog.set_config('tms.status_note', coalesce(p_note, ''), true),
         pg_catalog.set_config('tms.status_stop_id', coalesce(p_stop::text, ''), true);
$$;

-- Sets driver, truck and trailer (each may be null). Booked ↔ assigned follows
-- (sync_load_assignment); a later status without driver or truck is refused
-- (loads_crew_required, 23514). Every given id is checked, changed or not:
-- driver_inactive / asset_archived / invalid_choice, the column in DETAIL.
-- Owner rights: the crew check reads drivers, trucks and trailers, which a
-- loads editor may not see. Raises not_found, forbidden, stale_record,
-- load_cancelled, billing_started.
create or replace function public.assign_load(
  p_org uuid,
  p_load_id uuid,
  p_expected_updated_at timestamptz,
  p_driver_id uuid,
  p_truck_id uuid,
  p_trailer_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_problem text;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, false);
  if v.status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if v.billing_status in ('billed', 'paid')
     and (p_driver_id is distinct from v.driver_id or p_truck_id is distinct from v.truck_id or p_trailer_id is distinct from v.trailer_id) then
    raise exception 'billing_started';
  end if;
  v_problem := public.load_crew_problem(p_org, p_driver_id, p_truck_id, p_trailer_id);
  if v_problem is not null then
    raise exception '%', pg_catalog.split_part(v_problem, ':', 1) using detail = pg_catalog.split_part(v_problem, ':', 2);
  end if;
  perform public.set_status_intent(v.id, null, null, null);
  update public.loads l set driver_id = p_driver_id, truck_id = p_truck_id, trailer_id = p_trailer_id where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

-- The next step (nextStep), taken at p_at (null = now): time first
-- (stepTime: time_in_future beyond now + 5 minutes; time_before_previous in a
-- minute before the reference; time_too_old), then no_next_step, then
-- crew_required, then the crew's problem (driver_inactive, asset_archived).
-- The reference (stepReference) is the latest of every stop stamp and the
-- time the load entered its current status when that is a status of the trip
-- (statusEntry: the forward event — no note; a step back always has one —
-- into the current status at the stop of its position, the one recorded
-- last). Booked and assigned are bookkeeping, never a floor: a trip can be
-- entered after the fact. time_before_previous carries the reference as its
-- DETAIL (an ISO instant in UTC). The time is stored as the reference when it
-- is before it (its own minute), as now when it is after now (the tolerance),
-- else as given; the stamp, delivered_at and the event's occurred_at take it.
-- So a load's chain of times never decreases and no time is later than its
-- recording. Returns the new status.
create or replace function public.advance_load(p_org uuid, p_load_id uuid, p_expected_updated_at timestamptz, p_at timestamptz default null)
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

  -- 5. Writes (order 3: the stop, then the load row already locked).
  perform public.set_status_intent(v.id, v_at, null, v_stop);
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
  return v_to;
end;
$$;

-- Undoes the last step (stepBack), clearing exactly what it stamped:
-- no_previous_step from booked or cancelled (before the billing check) and
-- for a state its stops contradict; billing_started once billing moved; then
-- a non-blank note (note_required). Returns the new status.
create or replace function public.step_back_load(p_org uuid, p_load_id uuid, p_expected_updated_at timestamptz, p_note text)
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
  v_to text;
  v_stop uuid;
  v_clear text;
  v_now timestamptz;
  v_problem text;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, false);
  if v.status in ('booked', 'cancelled') then
    raise exception 'no_previous_step';
  end if;
  if v.billing_status <> 'not_ready' then
    raise exception 'billing_started';
  end if;
  select coalesce(pg_catalog.array_agg(s.id order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.stop_type order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.arrived_at order by s.sequence), '{}'),
         coalesce(pg_catalog.array_agg(s.departed_at order by s.sequence), '{}')
    into v_ids, v_types, v_arr, v_dep
    from public.load_stops s where s.load_id = v.id;
  v_n := coalesce(pg_catalog.array_length(v_ids, 1), 0);
  for v_k in 1 .. v_n loop
    if v_dep[v_k] is null then
      v_i := v_k;
      exit;
    end if;
  end loop;

  if v.status = 'assigned' then
    v_to := 'booked';
  elsif not (v_n >= 2 and v_types[1] = 'pickup' and v_types[v_n] = 'delivery') then
    v_to := null;
  elsif v.status in ('en_route_to_shipper', 'en_route_to_receiver') then
    if v_i is not null and v_arr[v_i] is null
       and v_types[v_i] = (case when v.status = 'en_route_to_shipper' then 'pickup' else 'delivery' end) then
      if v_i = 1 then
        v_to := 'assigned';
      else
        v_to := case when v_types[v_i - 1] = 'pickup' then 'loaded' else 'at_receiver' end;
        v_stop := v_ids[v_i - 1];
        v_clear := 'departed_at';
      end if;
    end if;
  elsif v.status in ('at_shipper', 'at_receiver') then
    if v_i is not null and v_arr[v_i] is not null
       and v.status = (case when v_types[v_i] = 'pickup' then 'at_shipper' else 'at_receiver' end) then
      v_to := case when v_types[v_i] = 'pickup' then 'en_route_to_shipper' else 'en_route_to_receiver' end;
      v_stop := v_ids[v_i];
      v_clear := 'arrived_at';
    end if;
  elsif v.status = 'loaded' then
    if v_i is not null and v_arr[v_i] is not null and v_types[v_i] = 'pickup' then
      v_to := 'at_shipper';
      v_stop := v_ids[v_i];
    end if;
  elsif v.status = 'delivered' then
    if v_i is null and v_n > 0 then
      v_to := case when v_types[v_n] = 'pickup' then 'loaded' else 'at_receiver' end;
      v_stop := v_ids[v_n];
      v_clear := 'departed_at';
    end if;
  end if;
  if v_to is null then
    raise exception 'no_previous_step';
  end if;
  -- A delivered load returns to an active status only with crew that can haul
  -- it (fix round 2, ruling 1): the advance's crew check (lock order 2: the
  -- driver, truck and trailer FOR SHARE, so an archive racing this waits or is
  -- seen), after the machine's own refusals and before the note, as stepBack
  -- in status-machine.ts. A step back between active statuses is not judged:
  -- the load is already on the road with that crew.
  if v.status = 'delivered' then
    v_problem := public.load_crew_problem(p_org, v.driver_id, v.truck_id, v.trailer_id);
    if v_problem is not null then
      raise exception '%', pg_catalog.split_part(v_problem, ':', 1) using detail = pg_catalog.split_part(v_problem, ':', 2);
    end if;
  end if;
  if pg_catalog.btrim(coalesce(p_note, '')) = '' then
    raise exception 'note_required';
  end if;

  v_now := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  perform public.set_status_intent(v.id, v_now, pg_catalog.btrim(p_note), v_stop);
  if v_clear = 'arrived_at' then
    update public.load_stops s set arrived_at = null where s.id = v_stop;
  elsif v_clear = 'departed_at' then
    update public.load_stops s set departed_at = null where s.id = v_stop;
  end if;
  update public.loads l set status = v_to, delivered_at = null where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
  return v_to;
end;
$$;

-- Cancels a load before delivery (canCancel: not_cancellable), with a
-- non-blank note (note_required). cancelled_at is the clock after the lock.
create or replace function public.cancel_load(p_org uuid, p_load_id uuid, p_expected_updated_at timestamptz, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_now timestamptz;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, false);
  if v.status in ('delivered', 'cancelled') then
    raise exception 'not_cancellable';
  end if;
  if pg_catalog.btrim(coalesce(p_note, '')) = '' then
    raise exception 'note_required';
  end if;
  v_now := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  perform public.set_status_intent(v.id, v_now, pg_catalog.btrim(p_note), null);
  update public.loads l set status = 'cancelled', cancelled_at = v_now where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

-- Moves the billing status by hand (canChangeBilling / BILLING_TRANSITIONS),
-- refusing in this order: not_delivered; invoice_required for any move into
-- or out of billed or paid (Phase 5: those are set only by the invoice
-- functions of migration 0010 — invoice_create, invoice_mark_paid,
-- invoice_void); invalid_transition (also for an unknown value); pod_required
-- for a move to ready_to_bill without an accepted live POD (load_list's
-- pod_state), unless p_pod_override; note_required for a correction
-- backwards (missing_paperwork → not_ready, ready_to_bill → not_ready) or a
-- POD override actually used, without a non-blank note. The note goes into
-- the status event. Rights: loads view and accounting edit in p_org (spec
-- 10а.7), so whoever may move the status may also override the POD.
create or replace function public.set_load_billing_status(
  p_org uuid,
  p_load_id uuid,
  p_expected_updated_at timestamptz,
  p_to text,
  p_note text default null,
  p_pod_override boolean default false
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_allowed text[];
  v_now timestamptz;
  v_pod_missing boolean := false;
begin
  v := public.lock_load_for_change(p_org, p_load_id, p_expected_updated_at, true);
  if v.status <> 'delivered' then
    raise exception 'not_delivered';
  end if;
  if v.billing_status in ('billed', 'paid') or p_to in ('billed', 'paid') then
    raise exception 'invoice_required';
  end if;
  v_allowed := case v.billing_status
    when 'not_ready' then array['missing_paperwork', 'ready_to_bill']
    when 'missing_paperwork' then array['ready_to_bill', 'not_ready']
    when 'ready_to_bill' then array['missing_paperwork', 'not_ready']
    else array[]::text[]
  end;
  if p_to is null or not (p_to = any (v_allowed)) then
    raise exception 'invalid_transition';
  end if;
  if p_to = 'ready_to_bill' then
    v_pod_missing := not exists (
      select 1 from public.load_documents d
       where d.load_id = v.id and d.organization_id = v.organization_id
         and d.kind = 'pod' and d.archived_at is null and d.review_status = 'accepted'
    );
    if v_pod_missing and not coalesce(p_pod_override, false) then
      raise exception 'pod_required';
    end if;
  end if;
  if ((v.billing_status, p_to) in (('missing_paperwork', 'not_ready'), ('ready_to_bill', 'not_ready')) or v_pod_missing)
     and pg_catalog.btrim(coalesce(p_note, '')) = '' then
    raise exception 'note_required';
  end if;
  v_now := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  perform public.set_status_intent(v.id, v_now, nullif(pg_catalog.btrim(coalesce(p_note, '')), ''), null);
  update public.loads l set billing_status = p_to where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

-- ── 9.5 save_load ──────────────────────────────────────────────────────────

-- Creates (p_load_id null) or edits a load with its stops (in the posted
-- order, sequence = index + 1) and charges, in one transaction. SECURITY
-- INVOKER: RLS, column grants and the guards of 9.2 apply. p_load: the form's
-- columns (customer_id, customer_ref, load_type, dispatcher_member_id,
-- sales_rep_member_id, driver_id, truck_id, trailer_id, commodity, weight_lb,
-- loaded_mi, empty_mi, loaded_mi_estimated, empty_mi_estimated, notes; a
-- missing key is null); an organization_id other than p_org is refused.
-- p_stops: [{id, stop_type, place_id, appointment_start, appointment_end,
-- reference, notes}]; p_charges: [{id, kind, amount_cents, description}], in
-- the order they are shown (load_charges.sequence = position).
-- Order of refusals on edit: not_found, forbidden, stale_record,
-- load_cancelled, the stop-edit rule (validateStopEdit: stop_locked, or
-- stops_invalid for an id that is not the load's or posted twice; DETAIL is
-- the form key), charges_locked while billed or paid, then the route
-- (stops_invalid). Stops and charges missing from the payload are deleted.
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
                              driver_id, truck_id, trailer_id, commodity, weight_lb, loaded_mi, empty_mi,
                              loaded_mi_estimated, empty_mi_estimated, notes)
    values (p_org, (p_load ->> 'customer_id')::uuid, p_load ->> 'customer_ref', p_load ->> 'load_type',
            (p_load ->> 'dispatcher_member_id')::uuid, (p_load ->> 'sales_rep_member_id')::uuid,
            (p_load ->> 'driver_id')::uuid, (p_load ->> 'truck_id')::uuid, (p_load ->> 'trailer_id')::uuid,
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
      insert into public.load_stops (organization_id, load_id, sequence, stop_type, place_id, appointment_start, appointment_end, reference, notes)
      values (p_org, v_id, v_k, e ->> 'stop_type', (e ->> 'place_id')::uuid, (e ->> 'appointment_start')::timestamptz,
              (e ->> 'appointment_end')::timestamptz, e ->> 'reference', e ->> 'notes');
    else
      update public.load_stops s
         set sequence = v_k, stop_type = e ->> 'stop_type', place_id = (e ->> 'place_id')::uuid,
             appointment_start = (e ->> 'appointment_start')::timestamptz, appointment_end = (e ->> 'appointment_end')::timestamptz,
             reference = e ->> 'reference', notes = e ->> 'notes'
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

-- ── 9.6 Form options and pickers (owner rights, read only) ─────────────────

-- The small lists of the load form of room p_org (loads:view there, else
-- forbidden): drivers neither terminated nor archived with their current
-- units; trucks and trailers not archived with their holder; a truck's last
-- drop is the last delivery place of its latest non-cancelled live load other
-- than p_exclude_load_id (the load being edited: the form and saveLoad pass
-- it, so neither estimates empty miles from the load's own delivery);
-- active members by name. Every driver, truck and trailer carries its status
-- (the pickers mark and sort what is not active; a driver who is not active
-- is shown as not choosable, src/lib/loads/assign-rules.ts; nothing is
-- refused here: sync_load_assignment decides).
-- Fix wave D: each also carries `expired`, its papers past their date today
-- in the room's zone (a driver's 'cdl', 'medical_card'; a unit's
-- 'inspection', 'registration'; the dates sync_load_assignment refuses, so
-- the pickers show such an option as not choosable), and `busy`, the other loads of the room
-- (not archived, assigned or under way, never p_exclude_load_id) that name
-- it: [{id, load_number, status}], under-way loads first, then by number.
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
             order by r.unit_number, r.id)
        from public.trailers r
       where r.organization_id = p_org and r.archived_at is null), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', x.id, 'name', x.name) order by pg_catalog.lower(x.name), x.id)
        from (select m.id, coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), nullif(pg_catalog.btrim(m.title), ''), 'Unnamed member') as name
                from public.organization_members m
                left join public.profiles pr on pr.id = m.user_id
               where m.organization_id = p_org and m.is_active) x), '[]'::jsonb)
  );
end;
$$;

-- `p_q` as a literal ilike pattern: %, _ and \ escaped (escape '\').
create or replace function public.load_like_literal(p_q text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- Customers of room p_org for the load form's picker (loads:edit there, else
-- forbidden): the name contains p_q, or the MC number starts with its digits;
-- not archived, not do-not-use; 20 by name; with each one's status (the
-- picker marks a prospect or an inactive customer and lists it after the
-- active ones).
create or replace function public.search_load_customers(p_org uuid, p_q text)
returns table (id uuid, name text, mc_number text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_like text := '%' || public.load_like_literal(p_q) || '%';
  v_digits text := pg_catalog.regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.mc_number, c.status
      from public.customers c
     where c.organization_id = p_org and c.archived_at is null and c.status <> 'do_not_use'
       and (c.name ilike v_like escape '\' or (v_digits <> '' and c.mc_number like v_digits || '%'))
     order by c.name, c.id
     limit 20;
end;
$$;

-- Places of room p_org for the stop picker (loads:edit, else forbidden): the
-- name or city contains p_q, or the ZIP starts with it; not archived; banned
-- places are included (the form shows them as not choosable: a new or moved
-- stop is refused there, place_banned); 20 by name.
create or replace function public.search_load_places(p_org uuid, p_q text)
returns table (id uuid, name text, city text, state text, zip text, timezone text, lat double precision, lng double precision, is_banned boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lit text := public.load_like_literal(p_q);
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select p.id, p.name, p.city, p.state, p.zip, p.timezone, p.lat::double precision, p.lng::double precision, p.is_banned
      from public.places p
     where p.organization_id = p_org and p.archived_at is null
       and (p.name ilike '%' || v_lit || '%' escape '\' or p.city ilike '%' || v_lit || '%' escape '\' or p.zip like v_lit || '%' escape '\')
     order by p.name, p.id
     limit 20;
end;
$$;

-- The same columns for given places of room p_org (archived ones too: an
-- existing stop keeps its place), at most 100; for the save action and the
-- edit form's defaults (loads:edit, else forbidden).
create or replace function public.load_places_by_id(p_org uuid, p_ids uuid[])
returns table (id uuid, name text, city text, state text, zip text, timezone text, lat double precision, lng double precision, is_banned boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select p.id, p.name, p.city, p.state, p.zip, p.timezone, p.lat::double precision, p.lng::double precision, p.is_banned
      from public.places p
     where p.organization_id = p_org and p.id = any (coalesce(p_ids, '{}'))
     order by p.name, p.id
     limit 100;
end;
$$;

-- Customers that live loads of room p_org refer to, for the grid's filter
-- (loads:view, else forbidden); 500 by name.
create or replace function public.load_filter_customers(p_org uuid)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select c.id, c.name
      from public.customers c
     where c.organization_id = p_org
       and exists (select 1 from public.loads l where l.organization_id = p_org and l.customer_id = c.id and l.archived_at is null)
     order by c.name, c.id
     limit 500;
end;
$$;

revoke all on function public.lock_load_for_change(uuid, uuid, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.load_crew_problem(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_status_intent(uuid, timestamptz, text, uuid) from public, anon, authenticated;
revoke all on function public.load_like_literal(text) from public, anon, authenticated;
revoke all on function public.save_load(uuid, uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.advance_load(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.step_back_load(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.cancel_load(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.set_load_billing_status(uuid, uuid, timestamptz, text, text, boolean) from public, anon, authenticated;
revoke all on function public.load_form_options(uuid, uuid) from public, anon, authenticated;
revoke all on function public.search_load_customers(uuid, text) from public, anon, authenticated;
revoke all on function public.search_load_places(uuid, text) from public, anon, authenticated;
revoke all on function public.load_places_by_id(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.load_filter_customers(uuid) from public, anon, authenticated;
grant execute on function public.save_load(uuid, uuid, timestamptz, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid) to authenticated;
grant execute on function public.advance_load(uuid, uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.step_back_load(uuid, uuid, timestamptz, text) to authenticated;
grant execute on function public.cancel_load(uuid, uuid, timestamptz, text) to authenticated;
grant execute on function public.set_load_billing_status(uuid, uuid, timestamptz, text, text, boolean) to authenticated;
grant execute on function public.load_form_options(uuid, uuid) to authenticated;
grant execute on function public.search_load_customers(uuid, text) to authenticated;
grant execute on function public.search_load_places(uuid, text) to authenticated;
grant execute on function public.load_places_by_id(uuid, uuid[]) to authenticated;
grant execute on function public.load_filter_customers(uuid) to authenticated;

-- ── 9.7 load_event_list: names (ruling 4) ──────────────────────────────────
-- An actor who is or was a member of the load's room is shown by name; any
-- other actor (a platform admin acting in a room he is not a member of) as
-- "Platform support". Membership rows are never deleted by the app (they are
-- deactivated), so a former member keeps their name. The rule lives in one
-- place, public.room_actor_name (0001), which the Changes feed uses too.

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
  public.room_actor_name(e.organization_id, e.actor_id) as actor_name
from public.load_status_events e
where e.organization_id in (select public.module_org_ids('loads'));

-- ── 9.8 Self-tests of the behaviour ───────────────────────────────────────

do $$
declare
  f text;
  v_org uuid;
  v_customer uuid;
  v_l1 uuid;
  v_l2 uuid;
  v_event record;
begin
  -- The eleven client functions: authenticated only; anon never.
  foreach f in array array[
    'public.save_load(uuid, uuid, timestamptz, jsonb, jsonb, jsonb)', 'public.assign_load(uuid, uuid, timestamptz, uuid, uuid, uuid)',
    'public.advance_load(uuid, uuid, timestamptz, timestamptz)', 'public.step_back_load(uuid, uuid, timestamptz, text)',
    'public.cancel_load(uuid, uuid, timestamptz, text)', 'public.set_load_billing_status(uuid, uuid, timestamptz, text, text, boolean)',
    'public.load_form_options(uuid, uuid)', 'public.search_load_customers(uuid, text)', 'public.search_load_places(uuid, text)',
    'public.load_places_by_id(uuid, uuid[])', 'public.load_filter_customers(uuid)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0008 behaviour: wrong execute grants on %', f;
    end if;
  end loop;
  -- Trigger functions and internal helpers: no client role.
  foreach f in array array[
    'public.sync_load_assignment()', 'public.check_load_references()', 'public.check_load_stop_place()', 'public.guard_load_row()', 'public.guard_load_stops()',
    'public.guard_load_charges()', 'public.assign_load_charge_sequence()', 'public.touch_load_on_child_change()', 'public.check_load_state()', 'public.log_load_status_change()',
    'public.lock_load_for_change(uuid, uuid, timestamptz, boolean)', 'public.load_crew_problem(uuid, uuid, uuid, uuid)',
    'public.set_status_intent(uuid, timestamptz, text, uuid)', 'public.load_like_literal(text)', 'public.refuse_archive_on_active_load()',
    'public.room_today(uuid)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0008 behaviour: a client may execute %', f;
    end if;
  end loop;
  -- Every function of this section pins search_path = ''; definer exactly where designed.
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('sync_load_assignment', 'check_load_references', 'check_load_stop_place', 'guard_load_row', 'guard_load_stops', 'guard_load_charges',
                         'assign_load_charge_sequence', 'touch_load_on_child_change', 'check_load_state', 'log_load_status_change', 'lock_load_for_change',
                         'load_crew_problem', 'set_status_intent', 'load_like_literal', 'save_load', 'assign_load', 'advance_load',
                         'step_back_load', 'cancel_load', 'set_load_billing_status', 'load_form_options', 'search_load_customers',
                         'search_load_places', 'load_places_by_id', 'load_filter_customers', 'refuse_archive_on_active_load', 'room_today')
       and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0008 behaviour: a function does not pin search_path to empty';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and ((p.proname in ('guard_load_row', 'guard_load_stops', 'guard_load_charges', 'assign_load_charge_sequence', 'save_load', 'load_like_literal') and p.prosecdef)
         or (p.proname in ('sync_load_assignment', 'check_load_references', 'check_load_stop_place', 'touch_load_on_child_change', 'check_load_state',
                           'log_load_status_change', 'lock_load_for_change', 'load_crew_problem', 'set_status_intent', 'assign_load',
                           'advance_load', 'step_back_load', 'cancel_load', 'set_load_billing_status', 'load_form_options',
                           'search_load_customers', 'search_load_places', 'load_places_by_id', 'load_filter_customers',
                           'refuse_archive_on_active_load', 'room_today') and not p.prosecdef))
  ) then
    raise exception '0008 behaviour: security definer flags are not as designed';
  end if;
  if not exists (select 1 from pg_class c where c.oid = 'public.load_event_list'::regclass
                  and 'security_barrier=true' = any (c.reloptions) and 'security_invoker=false' = any (c.reloptions)) then
    raise exception '0008 behaviour: load_event_list lost its options';
  end if;

  -- The status intent applies to the load it names only, and a reset clears it.
  insert into public.organizations (name, timezone) values ('0008 behaviour self-test', 'America/Chicago') returning id into v_org;
  insert into public.customers (organization_id, name) values (v_org, 'Self-test customer') returning id into v_customer;
  insert into public.loads (organization_id, customer_id) values (v_org, v_customer) returning id into v_l1;
  insert into public.loads (organization_id, customer_id) values (v_org, v_customer) returning id into v_l2;
  perform public.set_status_intent(v_l1, '2001-01-01T00:00:00Z', 'intent of load 1', null);
  update public.loads set status = 'cancelled', cancelled_at = now() where id = v_l2;
  select * into v_event from public.load_status_events where load_id = v_l2 and to_status = 'cancelled';
  if v_event.note is not null or v_event.occurred_at < now() - interval '1 minute' then
    raise exception '0008 behaviour: the status intent of one load reached another load''s event';
  end if;
  perform public.set_status_intent(null, null, null, null);
  if pg_catalog.current_setting('tms.status_load', true) <> '' or pg_catalog.current_setting('tms.status_at', true) <> '' then
    raise exception '0008 behaviour: the status intent was not reset';
  end if;
  update public.loads set status = 'cancelled', cancelled_at = now() where id = v_l1;
  select * into v_event from public.load_status_events where load_id = v_l1 and to_status = 'cancelled';
  if v_event.note is not null or v_event.occurred_at < now() - interval '1 minute' then
    raise exception '0008 behaviour: a reset intent still applied';
  end if;
  -- Charges (Task 7 fix round 1): a charge without a sequence takes the next free one of its load.
  insert into public.load_charges (organization_id, load_id, kind, amount_cents) values (v_org, v_l1, 'linehaul', 100), (v_org, v_l1, 'misc', 200);
  insert into public.load_charges (organization_id, load_id, kind, amount_cents) values (v_org, v_l2, 'misc', 300);
  if (select pg_catalog.array_agg(c.sequence order by c.amount_cents) from public.load_charges c where c.load_id = v_l1) <> array[1, 2]::smallint[]
     or (select c.sequence from public.load_charges c where c.load_id = v_l2) <> 1 then
    raise exception '0008 behaviour: charges are not numbered per load';
  end if;
  -- One function signature only (the exclusion is a defaulted second parameter).
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'load_form_options') <> 1 then
    raise exception '0008 behaviour: load_form_options has more than one signature';
  end if;
  -- Fix wave D: load_list carries the crew's papers, the crew's other live
  -- loads and the stops' search text, one row per load however many stops.
  foreach f in array array['driver_cdl_expires_on', 'driver_medical_card_expires_on', 'truck_inspection_expires_on', 'truck_registration_expires_on',
                           'trailer_inspection_expires_on', 'trailer_registration_expires_on', 'driver_other_loads', 'truck_other_loads',
                           'trailer_other_loads', 'stop_search'] loop
    if not exists (select 1 from pg_attribute a where a.attrelid = 'public.load_list'::regclass and a.attname = f and not a.attisdropped) then
      raise exception '0008 behaviour: load_list lacks %', f;
    end if;
  end loop;
  delete from public.load_charges where organization_id = v_org;
  delete from public.load_status_events where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

-- ══ 10. Documents and the driver upload link (Phase 4) ═════════════════════
--
-- Writers. No client statement writes load_documents or load_upload_links;
-- these owner-rights functions do, each checking the room and the right itself
-- like the functions of 9.4: a load or document invisible in p_org (another
-- room, archived, no loads:view) is not_found; then the right in p_org:
--   * document_archive, upload_link_issue, upload_link_revoke: loads:edit;
--   * document_review: accounting:edit (on top of loads:view);
-- else forbidden (42501). document_add is the service key's alone (Phase 4
-- review, ruling 1): a document row is written only by server code that has
-- read the stored object's first bytes; the acting user is its argument and
-- the function checks that user's room and right as the others check the
-- caller's. The path without a session (the driver's /u/<token>) calls
-- upload_link_resolve, upload_link_start and upload_link_add_document with the
-- service key only; no client role may execute them. Unfiled objects are
-- released for removal by document_object_release and document_objects_sweep
-- (10.3b), service key only as well.
--
-- Errors are the code as the message (P0001), as in section 9; the app maps
-- them (src/lib/documents/db-errors.ts): not_found, forbidden, stale_record,
-- invalid_input, invalid_choice, load_cancelled, billing_started,
-- reason_required, review_note_too_long, document_file_missing,
-- file_too_large, link_inactive, link_full.
--
-- Lock order (Phase 4 review, ruling 3): the load row first, then a link row,
-- then a document row. upload_link_issue locks the load for update, then
-- revokes and inserts links; upload_link_add_document and upload_link_start
-- lock the link's load for share, then the link for update (its document insert then takes only a
-- key-share lock on the load it already holds). Both wait on the load before
-- either touches the link, so they cannot deadlock.

-- 10.1 Shared checks (not callable by clients).

-- The stored object behind a new document row: the path is
-- <p_org>/<p_load>/<uuid>.<ext> with the extension of p_mime, the size is
-- 1 byte .. 25 MB, the object exists in the load-documents bucket, and the
-- size and type storage recorded for it equal p_size and p_mime (ruling 1:
-- the type served is the type recorded). An object without a recorded size
-- or type is document_file_missing (ruling 4: never skipped); a recorded one
-- that differs is invalid_input. Returns null or the code to raise. The caller (the server action or route) has already read the
-- object's first bytes and decided p_mime from them (src/lib/documents/file-check.ts).
-- The object row is locked for share until the caller's transaction ends, and
-- an object marked for removal (metadata tms_released, set by
-- document_object_release under the row's update lock) is
-- document_file_missing: a removal and a filing of one object wait for each
-- other, so a document never names an object that is about to be removed
-- (Phase 4 review, ruling 2).
create or replace function public.document_object_problem(p_org uuid, p_load uuid, p_path text, p_size bigint, p_mime text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ext text;
  v_size text;
  v_type text;
  v_released boolean;
begin
  v_ext := case p_mime
    when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end;
  if v_ext is null or p_path is null or p_size is null
     or p_path !~ ('^' || p_org::text || '/' || p_load::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || v_ext || '$') then
    return 'invalid_input';
  end if;
  if p_size < 1 then
    return 'invalid_input';
  end if;
  if p_size > 26214400 then
    return 'file_too_large';
  end if;
  select o.metadata ->> 'size', o.metadata ->> 'mimetype', o.metadata ? 'tms_released' into v_size, v_type, v_released
    from storage.objects o
   where o.bucket_id = 'load-documents' and o.name = p_path
     for share;
  if not found or v_released or v_size is null or v_size !~ '^\d{1,12}$' or v_type is null then
    return 'document_file_missing';
  end if;
  if v_size::bigint <> p_size or pg_catalog.lower(pg_catalog.split_part(v_type, ';', 1)) <> p_mime then
    return 'invalid_input';
  end if;
  return null;
end;
$$;

-- 10.2 Office functions (authenticated; document_add: service role).

-- Adds an office upload to a load of p_org (not cancelled-only: an office may
-- file papers of a cancelled load) as user p_actor. Service role only (ruling
-- 1): the office action calls it after its guard and after reading the stored
-- object's first bytes (src/lib/actions/documents.ts). p_actor's rights in
-- p_org decide as module_org_ids and edit_org_ids decide for a caller: an
-- active member of the non-archived room with loads enabled and viewing it
-- (owner, admin:edit, loads view or edit; else not_found) and editing it
-- (owner, admin:edit, loads:edit; else forbidden), or a platform admin.
-- p_original_name is the browser's file name (1..255 characters after
-- trimming). Raises not_found, forbidden, invalid_choice (kind), invalid_input
-- (name, path, size, mime), file_too_large, document_file_missing, and
-- conflict when the path already names a document. Returns the new
-- document's id.
create or replace function public.document_add(
  p_org uuid,
  p_actor uuid,
  p_load_id uuid,
  p_kind text,
  p_file_path text,
  p_original_name text,
  p_size_bytes bigint,
  p_mime text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text := pg_catalog.btrim(coalesce(p_original_name, ''));
  v_level text;
  v_problem text;
  v_id uuid;
begin
  -- The actor's level on loads in p_org: 'edit', 'view' or null (no access, archived room, module off).
  select case
           when exists (select 1 from public.platform_admins pa where pa.user_id = p_actor) then 'edit'
           when m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> 'loads') = 'edit' then 'edit'
           when (m.module_access ->> 'loads') = 'view' then 'view'
         end
    into v_level
    from public.organizations o
    left join public.organization_members m on m.organization_id = o.id and m.user_id = p_actor and m.is_active
   where o.id = p_org and o.archived_at is null and 'loads' = any (o.enabled_modules)
     and (m.user_id is not null or exists (select 1 from public.platform_admins pa where pa.user_id = p_actor));
  if p_actor is null or p_org is null or p_load_id is null or v_level is null
     or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null) then
    raise exception 'not_found';
  end if;
  if v_level <> 'edit' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('rate_confirmation', 'bol', 'pod', 'lumper_receipt', 'other') then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if pg_catalog.length(v_name) not between 1 and 255 then
    raise exception 'invalid_input' using detail = 'original_name';
  end if;
  v_problem := public.document_object_problem(p_org, p_load_id, p_file_path, p_size_bytes, p_mime);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  if exists (select 1 from public.load_documents d where d.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.load_documents (organization_id, load_id, kind, file_path, original_name, size_bytes, mime, source, uploaded_by)
  values (p_org, p_load_id, p_kind, p_file_path, v_name, p_size_bytes, p_mime, 'office', p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

-- Accepts or rejects a live document of p_org (any current review status: a
-- decision may be corrected) while its load's billing is not billed or paid
-- (billing_started, ruling 2: the invoice was built on the documents as they
-- stand, and a reversed acceptance would let document_archive remove one).
-- Rights: loads:view (else not_found) and accounting:edit (else forbidden). p_decision is 'accepted' or 'rejected'
-- (invalid_input); a rejection needs a non-blank reason (reason_required);
-- the reason is at most 500 characters (review_note_too_long); an acceptance
-- stores no note. stale_record when the row changed since
-- p_expected_updated_at. Returns the review status before the change.
create or replace function public.document_review(
  p_org uuid,
  p_document_id uuid,
  p_expected_updated_at timestamptz,
  p_decision text,
  p_note text default null
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.verified_uid();
  v public.load_documents;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or p_org is null or p_document_id is null
     or not (p_org in (select public.module_org_ids('loads')))
     or not exists (select 1 from public.load_documents d where d.id = p_document_id and d.organization_id = p_org and d.archived_at is null) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.load_documents d
   where d.id = p_document_id and d.organization_id = p_org and d.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
    raise exception 'stale_record';
  end if;
  if exists (
    select 1 from public.loads l where l.id = v.load_id and l.organization_id = p_org and l.billing_status in ('billed', 'paid')
  ) then
    raise exception 'billing_started';
  end if;
  if p_decision is null or p_decision not in ('accepted', 'rejected') then
    raise exception 'invalid_input' using detail = 'decision';
  end if;
  if p_decision = 'rejected' and v_note is null then
    raise exception 'reason_required';
  end if;
  if p_decision = 'rejected' and pg_catalog.length(v_note) > 500 then
    raise exception 'review_note_too_long';
  end if;
  update public.load_documents d
     set review_status = p_decision,
         review_note = case when p_decision = 'rejected' then v_note end,
         reviewed_by = v_uid,
         reviewed_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where d.id = v.id;
  return v.review_status;
end;
$$;

-- Removes (archives) a live document of p_org: loads:edit. An accepted
-- document of a load that is billed or paid stays (billing_started): the
-- invoice was built on it. stale_record as document_review. The object stays
-- in storage (no hard delete).
create or replace function public.document_archive(p_org uuid, p_document_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.load_documents;
begin
  if public.verified_uid() is null or p_org is null or p_document_id is null
     or not (p_org in (select public.module_org_ids('loads')))
     or not exists (select 1 from public.load_documents d where d.id = p_document_id and d.organization_id = p_org and d.archived_at is null) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.load_documents d
   where d.id = p_document_id and d.organization_id = p_org and d.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
    raise exception 'stale_record';
  end if;
  if v.review_status = 'accepted' and exists (
    select 1 from public.loads l where l.id = v.load_id and l.organization_id = p_org and l.billing_status in ('billed', 'paid')
  ) then
    raise exception 'billing_started';
  end if;
  update public.load_documents d
     set archived_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where d.id = v.id;
end;
$$;

-- Issues the driver upload link of a live load of p_org: loads:edit. The
-- caller generates the token and passes only its hash (lowercase hex SHA-256:
-- invalid_input otherwise); the token never reaches the database. The load
-- must accept uploads: not cancelled (load_cancelled), billing not past
-- ready_to_bill (billing_started). Revokes the load's previous live link and
-- returns the new link's id and expiry (now + 14 days). The load row is locked
-- first, so two issues of one load queue and the second revokes the first.
create or replace function public.upload_link_issue(p_org uuid, p_load_id uuid, p_token_hash text)
returns table (link_id uuid, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := public.verified_uid();
  v public.loads;
  v_now timestamptz;
begin
  if v_uid is null or p_org is null or p_load_id is null
     or not (p_org in (select public.module_org_ids('loads')))
     or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using detail = 'token_hash';
  end if;
  select * into v from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v.status = 'cancelled' then
    raise exception 'load_cancelled';
  end if;
  if v.billing_status in ('billed', 'paid') then
    raise exception 'billing_started';
  end if;
  v_now := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  update public.load_upload_links k set revoked_at = v_now
   where k.organization_id = p_org and k.load_id = v.id and k.revoked_at is null;
  return query
    insert into public.load_upload_links as k (organization_id, load_id, token_hash, expires_at, created_by, created_at)
    values (p_org, v.id, p_token_hash, v_now + interval '14 days', v_uid, v_now)
    returning k.id, k.expires_at;
end;
$$;

-- Revokes the driver upload link p_link_id of a live load of p_org: loads:edit
-- (Phase 4, task 5: the card's Revoke). The link must be the room's and not
-- revoked yet (not_found otherwise: a second press finds nothing to revoke).
-- Any load state: a cancelled or billed load's link is already closed, and
-- revoking it changes nothing the driver sees. The load row is locked first,
-- then the link, the order upload_link_issue and upload_link_add_document keep.
-- Returns the link's load id (the audit names it).
create or replace function public.upload_link_revoke(p_org uuid, p_link_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.verified_uid();
  v_load uuid;
begin
  if v_uid is null or p_org is null or p_link_id is null
     or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'not_found';
  end if;
  select k.load_id into v_load
    from public.load_upload_links k
    join public.loads l on l.organization_id = k.organization_id and l.id = k.load_id and l.archived_at is null
   where k.id = p_link_id and k.organization_id = p_org and k.revoked_at is null and k.archived_at is null;
  if not found then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform 1 from public.loads l where l.organization_id = p_org and l.id = v_load for update;
  update public.load_upload_links k
     set revoked_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where k.id = p_link_id and k.organization_id = p_org and k.revoked_at is null;
  if not found then
    raise exception 'not_found';
  end if;
  return v_load;
end;
$$;

-- 10.3 The path without a session (service_role only).

-- The live link of a token hash with the few facts its page shows: the
-- carrier (the room's name), the load number, the first pickup's and the last
-- delivery's city and state. No row when the hash is unknown or the link is
-- not usable (revoked, archived, expired, 30 files, load cancelled or
-- archived, billing past ready_to_bill, room archived): the page answers all
-- of these with one sentence.
create or replace function public.upload_link_resolve(p_token_hash text)
returns table (
  link_id uuid,
  organization_id uuid,
  load_id uuid,
  expires_at timestamptz,
  uploads_count int,
  uploads_left int,
  carrier_name text,
  load_number text,
  pickup_city text,
  pickup_state text,
  delivery_city text,
  delivery_state text
)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.organization_id, k.load_id, k.expires_at, k.uploads_count, 30 - k.uploads_count,
         o.name, l.load_number, fp.city, fp.state, ld.city, ld.state
    from public.load_upload_links k
    join public.loads l on l.organization_id = k.organization_id and l.id = k.load_id
    join public.organizations o on o.id = k.organization_id
    left join lateral (
      select p.city, p.state
        from public.load_stops s
        join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
       order by s.sequence
       limit 1
    ) fp on true
    left join lateral (
      select p.city, p.state
        from public.load_stops s
        join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
       order by s.sequence desc
       limit 1
    ) ld on true
   where p_token_hash is not null
     and k.token_hash = p_token_hash
     and k.revoked_at is null and k.archived_at is null
     and k.expires_at > pg_catalog.now()
     and k.uploads_count < 30
     and l.archived_at is null and l.status <> 'cancelled'
     and l.billing_status in ('not_ready', 'missing_paperwork', 'ready_to_bill')
     and o.archived_at is null;
$$;

-- Files one upload of the driver link with hash p_token_hash, re-checking the
-- link under its row lock: link_inactive when it is unknown or not usable for
-- any reason but the count, link_full at 30 files; then the kind (the driver
-- picks bol, pod, lumper_receipt or other: invalid_choice), the name, and the
-- stored object as document_add does. The row has source driver_link, no
-- uploader and the link; the link's count goes up by one in the same
-- transaction, so 30 is never passed. Locks the link's load (for share)
-- before the link (for update), the order upload_link_issue keeps (ruling 3).
-- Returns the new document's id.
create or replace function public.upload_link_add_document(
  p_token_hash text,
  p_kind text,
  p_file_path text,
  p_original_name text,
  p_size_bytes bigint,
  p_mime text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  k public.load_upload_links;
  v_org uuid;
  v_load uuid;
  v_name text := pg_catalog.btrim(coalesce(p_original_name, ''));
  v_problem text;
  v_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'link_inactive';
  end if;
  -- The load first (a link never changes its load: prevent_org_change, no client writes), then the link.
  select x.organization_id, x.load_id into v_org, v_load from public.load_upload_links x where x.token_hash = p_token_hash;
  if found then
    perform 1 from public.loads l where l.organization_id = v_org and l.id = v_load for share;
  end if;
  select * into k from public.load_upload_links x where x.token_hash = p_token_hash for update;
  if not found
     or k.revoked_at is not null or k.archived_at is not null or k.expires_at <= pg_catalog.now()
     or not exists (
       select 1
         from public.loads l
         join public.organizations o on o.id = l.organization_id
        where l.organization_id = k.organization_id and l.id = k.load_id
          and l.archived_at is null and l.status <> 'cancelled'
          and l.billing_status in ('not_ready', 'missing_paperwork', 'ready_to_bill')
          and o.archived_at is null) then
    raise exception 'link_inactive';
  end if;
  if k.uploads_count >= 30 then
    raise exception 'link_full';
  end if;
  if p_kind is null or p_kind not in ('bol', 'pod', 'lumper_receipt', 'other') then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if pg_catalog.length(v_name) not between 1 and 255 then
    raise exception 'invalid_input' using detail = 'original_name';
  end if;
  v_problem := public.document_object_problem(k.organization_id, k.load_id, p_file_path, p_size_bytes, p_mime);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  if exists (select 1 from public.load_documents d where d.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.load_documents (organization_id, load_id, kind, file_path, original_name, size_bytes, mime, source, upload_link_id, uploaded_by)
  values (k.organization_id, k.load_id, p_kind, p_file_path, v_name, p_size_bytes, p_mime, 'driver_link', k.id, null)
  returning id into v_id;
  update public.load_upload_links x set uploads_count = x.uploads_count + 1 where x.id = k.id;
  return v_id;
end;
$$;

-- Counts one upload start of the driver link with hash p_token_hash before
-- the route signs an upload URL (Phase 4 review, ruling 1): under the link's
-- row lock (load for share first, as upload_link_add_document), link_inactive
-- when the link is unknown or unusable, link_full at 30 files or once 60
-- starts were counted; else the link's starts_count goes up by one. A start
-- that is never confirmed still counts, so a link's holder can put at most
-- 60 objects into storage through it.
create or replace function public.upload_link_start(p_token_hash text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  k public.load_upload_links;
  v_org uuid;
  v_load uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'link_inactive';
  end if;
  select x.organization_id, x.load_id into v_org, v_load from public.load_upload_links x where x.token_hash = p_token_hash;
  if found then
    perform 1 from public.loads l where l.organization_id = v_org and l.id = v_load for share;
  end if;
  select * into k from public.load_upload_links x where x.token_hash = p_token_hash for update;
  if not found
     or k.revoked_at is not null or k.archived_at is not null or k.expires_at <= pg_catalog.now()
     or not exists (
       select 1
         from public.loads l
         join public.organizations o on o.id = l.organization_id
        where l.organization_id = k.organization_id and l.id = k.load_id
          and l.archived_at is null and l.status <> 'cancelled'
          and l.billing_status in ('not_ready', 'missing_paperwork', 'ready_to_bill')
          and o.archived_at is null) then
    raise exception 'link_inactive';
  end if;
  if k.uploads_count >= 30 or k.starts_count >= 60 then
    raise exception 'link_full';
  end if;
  update public.load_upload_links x set starts_count = x.starts_count + 1 where x.id = k.id;
end;
$$;

-- 10.3b Removing unfiled objects (service_role only; Phase 4 review, rulings 1 and 2).
-- Direct deletes from storage.objects are refused (storage.protect_delete), so
-- the app removes objects through the Storage API; the decision is made here,
-- under the object row's update lock: an object no document names is marked
-- (metadata tms_released) and its name handed back for removal. A filing
-- (document_object_problem) locks the same row for share and treats a marked
-- object as missing, so a decision and a filing never overlap: either the
-- document stands and the object is kept, or the object is marked and can no
-- longer be filed. A marked object whose removal failed stays unfileable and
-- is handed back again by the next sweep.

-- Marks the object at p_path (inside p_org's load p_load) for removal unless a
-- document (live or archived) names it. True when the caller should remove it.
create or replace function public.document_object_release(p_org uuid, p_load uuid, p_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_load is null or p_path is null
     or p_path !~ ('^' || p_org::text || '/' || p_load::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$') then
    return false;
  end if;
  perform 1 from storage.objects o where o.bucket_id = 'load-documents' and o.name = p_path for update;
  if not found then
    return false;
  end if;
  -- A new statement after the lock: sees a filing that committed while this call waited.
  if exists (select 1 from public.load_documents d where d.file_path = p_path) then
    return false;
  end if;
  update storage.objects o
     set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
   where o.bucket_id = 'load-documents' and o.name = p_path;
  return true;
end;
$$;

-- The sweep of one load's folder, run when an upload of that load starts or
-- is confirmed (office or driver link): at most p_limit (1..100) objects under
-- <p_org>/<p_load>/ that are older than two hours (a signed upload URL's
-- term) and that no document names, oldest first, each marked as
-- document_object_release marks it. Rows another call holds are skipped.
-- Returns their names for removal.
create or replace function public.document_objects_sweep(p_org uuid, p_load uuid, p_limit int)
returns setof text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if p_org is null or p_load is null then
    return;
  end if;
  for v_name in
    select o.name
      from storage.objects o
     where o.bucket_id = 'load-documents'
       and o.name like (p_org::text || '/' || p_load::text || '/%')
       and o.created_at < pg_catalog.now() - interval '2 hours'
       and not exists (select 1 from public.load_documents d where d.file_path = o.name)
     order by o.created_at, o.name
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of o skip locked
  loop
    if not exists (select 1 from public.load_documents d where d.file_path = v_name) then
      update storage.objects o
         set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
       where o.bucket_id = 'load-documents' and o.name = v_name and not (coalesce(o.metadata, '{}'::jsonb) ? 'tms_released');
      return next v_name;
    end if;
  end loop;
end;
$$;

revoke all on function public.document_object_problem(uuid, uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.document_add(uuid, uuid, uuid, text, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.document_review(uuid, uuid, timestamptz, text, text) from public, anon;
revoke all on function public.document_archive(uuid, uuid, timestamptz) from public, anon;
revoke all on function public.upload_link_issue(uuid, uuid, text) from public, anon;
revoke all on function public.upload_link_revoke(uuid, uuid) from public, anon;
revoke all on function public.upload_link_resolve(text) from public, anon, authenticated;
revoke all on function public.upload_link_add_document(text, text, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.upload_link_start(text) from public, anon, authenticated;
revoke all on function public.document_object_release(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.document_objects_sweep(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.upload_link_start(text) to service_role;
grant execute on function public.document_object_release(uuid, uuid, text) to service_role;
grant execute on function public.document_objects_sweep(uuid, uuid, int) to service_role;
grant execute on function public.document_add(uuid, uuid, uuid, text, text, text, bigint, text) to service_role;
grant execute on function public.document_review(uuid, uuid, timestamptz, text, text) to authenticated;
grant execute on function public.document_archive(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.upload_link_issue(uuid, uuid, text) to authenticated;
grant execute on function public.upload_link_revoke(uuid, uuid) to authenticated;
grant execute on function public.upload_link_resolve(text) to service_role;
grant execute on function public.upload_link_add_document(text, text, text, text, bigint, text) to service_role;

-- 10.4 load_document_list: the documents of a load with the names of who
-- uploaded and who reviewed them (the load card's Documents section, the
-- Unconfirmed uploads queue). Owner rights like load_event_list: the names of
-- current and former members come from room_actor_name, which a loads viewer
-- may not read through profiles; gated on module_org_ids('loads'). A driver
-- link upload has no uploader (uploaded_by_name null; the source says who).
-- load_archived_at is the load's archived_at: the queue lists only documents
-- of live loads (Phase 4 review, ruling 3), filtered in the read so its pages
-- and count agree.
create view public.load_document_list with (security_invoker = false, security_barrier = true) as
select
  d.id,
  d.organization_id,
  d.load_id,
  d.kind,
  d.file_path,
  d.original_name,
  d.size_bytes,
  d.mime,
  d.source,
  d.upload_link_id,
  d.review_status,
  d.review_note,
  d.reviewed_by,
  d.reviewed_at,
  d.uploaded_by,
  d.archived_at,
  d.created_at,
  d.updated_at,
  public.room_actor_name(d.organization_id, d.uploaded_by) as uploaded_by_name,
  public.room_actor_name(d.organization_id, d.reviewed_by) as reviewed_by_name,
  l.archived_at as load_archived_at
from public.load_documents d
join public.loads l on l.organization_id = d.organization_id and l.id = d.load_id
where d.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.load_document_list from public, anon, authenticated;
grant select on table public.load_document_list to authenticated, service_role;

-- 10.5 Self-tests of section 10.

do $$
declare
  f text;
  r text;
  v_org uuid;
  v_customer uuid;
  v_load uuid;
  v_link uuid;
  v_hash text := pg_catalog.repeat('ab', 32);
  v_code text;
begin
  -- Grants: the office functions for authenticated, document_add and the link functions for service_role, the helper for nobody.
  foreach f in array array['public.document_review(uuid, uuid, timestamptz, text, text)',
                           'public.document_archive(uuid, uuid, timestamptz)', 'public.upload_link_issue(uuid, uuid, text)',
                           'public.upload_link_revoke(uuid, uuid)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0008 documents: wrong execute grants on %', f;
    end if;
  end loop;
  foreach f in array array['public.document_add(uuid, uuid, uuid, text, text, text, bigint, text)', 'public.upload_link_resolve(text)',
                           'public.upload_link_add_document(text, text, text, text, bigint, text)', 'public.upload_link_start(text)',
                           'public.document_object_release(uuid, uuid, text)', 'public.document_objects_sweep(uuid, uuid, int)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception '0008 documents: % must be service_role only', f;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.document_object_problem(uuid, uuid, text, bigint, text)', 'execute')
     or has_function_privilege('authenticated', 'public.document_object_problem(uuid, uuid, text, bigint, text)', 'execute') then
    raise exception '0008 documents: a client may execute document_object_problem';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('document_object_problem', 'document_add', 'document_review', 'document_archive', 'upload_link_issue',
                         'upload_link_revoke', 'upload_link_resolve', 'upload_link_add_document', 'upload_link_start',
                         'document_object_release', 'document_objects_sweep')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0008 documents: a function is not security definer with search_path = ''''';
  end if;

  -- Tables: no client write; the link's token_hash unreadable, its other columns readable.
  foreach f in array array['public.load_documents', 'public.load_upload_links'] loop
    if has_table_privilege('authenticated', f, 'insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('authenticated', f, 'insert,update') then
      raise exception '0008 documents: authenticated may write %', f;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.load_upload_links', 'token_hash', 'select')
     or has_table_privilege('authenticated', 'public.load_upload_links', 'select') then
    raise exception '0008 documents: authenticated may read load_upload_links.token_hash';
  end if;
  foreach r in array array['id', 'organization_id', 'load_id', 'expires_at', 'revoked_at', 'uploads_count', 'created_by', 'archived_at', 'created_at', 'updated_at'] loop
    if not has_column_privilege('authenticated', 'public.load_upload_links', r, 'select') then
      raise exception '0008 documents: authenticated cannot read load_upload_links.%', r;
    end if;
  end loop;
  if not exists (select 1 from pg_attribute a where a.attrelid = 'public.load_list'::regclass and a.attname = 'pod_state' and not a.attisdropped) then
    raise exception '0008 documents: load_list lacks pod_state';
  end if;
  -- The document list: read-only, owner rights with a barrier, organization_id exposed, nothing for anon.
  if has_table_privilege('anon', 'public.load_document_list', 'select,insert,update,delete')
     or has_table_privilege('authenticated', 'public.load_document_list', 'insert,update,delete,truncate,references,trigger')
     or not has_table_privilege('authenticated', 'public.load_document_list', 'select')
     or not exists (
       select 1 from pg_class c
        where c.oid = 'public.load_document_list'::regclass and c.relkind = 'v'
          and 'security_barrier=true' = any (c.reloptions)
          and 'security_invoker=false' = any (c.reloptions)) then
    raise exception '0008 documents: load_document_list must be a read-only owner-rights view with a barrier';
  end if;

  -- Behaviour without a session: the office functions see nothing; the link functions follow the link's rules.
  insert into public.organizations (name, timezone) values ('0008 documents self-test', 'America/Chicago') returning id into v_org;
  insert into public.customers (organization_id, name) values (v_org, 'Self-test customer') returning id into v_customer;
  insert into public.loads (organization_id, customer_id) values (v_org, v_customer) returning id into v_load;
  begin
    perform public.upload_link_issue(v_org, v_load, v_hash);
    raise exception '0008 documents: upload_link_issue ran without a session';
  exception when others then
    if sqlerrm <> 'not_found' then
      raise;
    end if;
  end;
  insert into public.load_upload_links (organization_id, load_id, token_hash, expires_at)
  values (v_org, v_load, v_hash, now() + interval '14 days') returning id into v_link;
  if (select count(*) from public.upload_link_resolve(v_hash)) <> 1
     or (select x.uploads_left from public.upload_link_resolve(v_hash) x) <> 30
     or (select count(*) from public.upload_link_resolve(pg_catalog.repeat('cd', 32))) <> 0
     or (select count(*) from public.upload_link_resolve(null)) <> 0 then
    raise exception '0008 documents: upload_link_resolve does not find exactly the live link';
  end if;
  -- A second live link of the same load is refused by the partial unique index.
  begin
    insert into public.load_upload_links (organization_id, load_id, token_hash, expires_at)
    values (v_org, v_load, pg_catalog.repeat('ef', 32), now() + interval '14 days');
    raise exception '0008 documents: two live links of one load';
  exception when unique_violation then
    null;
  end;
  -- Starts are counted on the link and refused past 60 (ruling 1).
  perform public.upload_link_start(v_hash);
  if (select k.starts_count from public.load_upload_links k where k.id = v_link) <> 1 then
    raise exception '0008 documents: upload_link_start did not count the start';
  end if;
  update public.load_upload_links set starts_count = 60 where id = v_link;
  begin
    perform public.upload_link_start(v_hash);
    v_code := 'none';
  exception when others then
    v_code := sqlerrm;
  end;
  if v_code <> 'link_full' or (select k.starts_count from public.load_upload_links k where k.id = v_link) <> 60 then
    raise exception '0008 documents: the 61st start answered %', v_code;
  end if;
  update public.load_upload_links set starts_count = 0 where id = v_link;
  -- The release and the sweep touch nothing outside the room's load folder.
  if public.document_object_release(v_org, v_load, v_org::text || '/' || v_customer::text || '/' || gen_random_uuid()::text || '.pdf')
     or public.document_object_release(v_org, v_load, v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf')
     or exists (select 1 from public.document_objects_sweep(v_org, v_load, 20)) then
    raise exception '0008 documents: document_object_release or document_objects_sweep released a missing object';
  end if;
  -- The link's refusals come before any look at the file.
  update public.load_upload_links set uploads_count = 30 where id = v_link;
  if (select count(*) from public.upload_link_resolve(v_hash)) <> 0 then
    raise exception '0008 documents: a full link resolves';
  end if;
  begin
    perform public.upload_link_add_document(v_hash, 'pod', 'x', 'pod.pdf', 10, 'application/pdf');
    v_code := 'none';
  exception when others then
    v_code := sqlerrm;
  end;
  if v_code <> 'link_full' then
    raise exception '0008 documents: a full link answered %', v_code;
  end if;
  update public.load_upload_links set uploads_count = 0, expires_at = now() + interval '1 second', created_at = now() - interval '1 day' where id = v_link;
  update public.load_upload_links set expires_at = now() - interval '1 second' where id = v_link;
  foreach r in array array['expired', 'revoked', 'cancelled', 'unknown'] loop
    if r = 'revoked' then
      update public.load_upload_links set expires_at = now() + interval '1 day', revoked_at = now() where id = v_link;
    elsif r = 'cancelled' then
      update public.load_upload_links set revoked_at = null where id = v_link;
      update public.loads set status = 'cancelled', cancelled_at = now() where id = v_load;
    end if;
    if (select count(*) from public.upload_link_resolve(case when r = 'unknown' then pg_catalog.repeat('00', 32) else v_hash end)) <> 0 then
      raise exception '0008 documents: a % link resolves', r;
    end if;
    begin
      perform public.upload_link_add_document(case when r = 'unknown' then pg_catalog.repeat('00', 32) else v_hash end,
                                              'pod', 'x', 'pod.pdf', 10, 'application/pdf');
      v_code := 'none';
    exception when others then
      v_code := sqlerrm;
    end;
    if v_code <> 'link_inactive' then
      raise exception '0008 documents: a % link answered %', r, v_code;
    end if;
    begin
      perform public.upload_link_start(case when r = 'unknown' then pg_catalog.repeat('00', 32) else v_hash end);
      v_code := 'none';
    exception when others then
      v_code := sqlerrm;
    end;
    if v_code <> 'link_inactive' then
      raise exception '0008 documents: a start on a % link answered %', r, v_code;
    end if;
  end loop;
  -- A path outside the link's load is refused before storage is read.
  if public.document_object_problem(v_org, v_load, v_org::text || '/' || v_customer::text || '/' || gen_random_uuid()::text || '.pdf', 10, 'application/pdf') <> 'invalid_input'
     or public.document_object_problem(v_org, v_load, v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.png', 10, 'application/pdf') <> 'invalid_input'
     or public.document_object_problem(v_org, v_load, v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf', 26214401, 'application/pdf') <> 'file_too_large'
     or public.document_object_problem(v_org, v_load, v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf', 10, 'application/pdf') <> 'document_file_missing' then
    raise exception '0008 documents: document_object_problem does not judge path, type, size and existence';
  end if;
  delete from public.load_upload_links where organization_id = v_org;
  delete from public.load_status_events where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
