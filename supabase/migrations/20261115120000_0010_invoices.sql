-- 0010. Accounting core (Phase 5, docs/superpowers/specs/2026-11-15-phase-5-accounting-design.md):
-- invoices of loads with their lines, the room's accounting settings, and the
-- three functions that issue, pay and void an invoice. Together with the
-- billing rule of 0008 (set_load_billing_status), a load's billing status
-- reaches billed and paid only through an invoice, and leaves billed only by
-- voiding it:
--   * invoice_create: ready_to_bill → billed (one live invoice per load);
--   * invoice_mark_paid: billed → paid (the invoice's whole total, no partial payments);
--   * invoice_void: billed → ready_to_bill (the invoice stays, void, with its reason).
--
-- Rights: invoices and their lines are read with accounting:view and written
-- by no client statement: only these owner-rights functions write them, each
-- checking the room and accounting:edit itself (not_found when the load or
-- invoice is not in p_org or the caller has no accounting:view there;
-- forbidden without accounting:edit). A loads viewer reads a load's invoice
-- number, state and dates through load_invoice_summary only. The settings are
-- read with accounting:view or by a room admin, and written by a room admin
-- (admin:edit) with direct, column-granted writes.
--
-- Every function locks the load first (FOR UPDATE, lock order 1 of 0008),
-- then the invoice, and compares the load's updated_at with the caller's
-- (stale_record): the load is the version the screens hold.
--
-- Codes (P0001, the code as the message; src/lib/accounting/db-errors.ts):
-- not_found, forbidden, stale_record, not_delivered, not_ready_to_bill,
-- invoice_exists, no_charges, issue_date_invalid, invoice_not_issued,
-- paid_date_invalid, amount_mismatch, invalid_choice, invalid_input,
-- reason_required, reason_too_long, invalid_transition,
-- rate_confirmation_missing, bol_missing, pod_missing (company rules, 2026-11-16).
--
-- The snapshot (customer, route, lines, total, terms, and the room's own
-- printed lines: its name, carrier details, Remit to and footer) is built here
-- from the rows as they stand, so editing the settings later never changes an
-- invoice already issued; src/lib/accounting/snapshot.ts states the same rule and
-- scripts/qa-loads-parity.ts compares the two.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

-- One row per room at most (the settings screen creates it on the first save).
create table public.accounting_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The carrier's own lines at the top of the invoice (address, MC and DOT numbers, phone).
  carrier_details text check (length(carrier_details) <= 500),
  -- Where the customer sends payment (a factoring company's address when factored).
  remit_to text check (length(remit_to) <= 500),
  -- Printed at the bottom of every invoice (a factoring notice goes here).
  invoice_footer text check (length(invoice_footer) <= 2000),
  -- Used when a customer has no payment terms of its own.
  default_payment_terms_days int not null default 30 check (default_payment_terms_days between 0 and 180),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounting_settings_organization_key unique (organization_id)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  -- 1 for the first invoice of a load, 2, 3 … for each one issued after a void.
  sequence int not null check (sequence >= 1),
  -- INV-<load number>, with -<sequence> from the second one on (invoiceNumber in src/lib/accounting/number.ts).
  invoice_number text not null check (invoice_number ~ '^INV-\d{4}-\d{5,}(-[1-9]\d*)?$'),
  status text not null default 'issued' check (status in ('issued', 'paid', 'void')),
  issued_on date not null,
  payment_terms_days int not null check (payment_terms_days between 0 and 180),
  due_on date not null,
  -- The snapshot: what the invoice says, whatever changes on the load or customer afterwards.
  customer_id uuid not null,
  customer_name text not null check (length(customer_name) between 1 and 200),
  customer_address_line1 text check (length(customer_address_line1) <= 200),
  customer_city text check (length(customer_city) <= 100),
  customer_state text check (length(customer_state) <= 2),
  customer_zip text check (length(customer_zip) <= 10),
  customer_mc_number text check (length(customer_mc_number) <= 8),
  customer_billing_email text check (length(customer_billing_email) <= 200),
  load_number text not null,
  customer_ref text check (length(customer_ref) <= 100),
  pickup_city text check (length(pickup_city) <= 100),
  pickup_state text check (length(pickup_state) <= 2),
  pickup_on date,
  delivery_city text check (length(delivery_city) <= 100),
  delivery_state text check (length(delivery_state) <= 2),
  delivery_on date,
  total_cents bigint not null check (total_cents > 0),
  -- The room's printed lines as they stood at issue (organizations.name and
  -- accounting_settings): the printed invoice reads these, never the settings.
  carrier_name text not null check (length(btrim(carrier_name)) > 0),
  carrier_details text check (length(carrier_details) <= 500),
  remit_to text check (length(remit_to) <= 500),
  invoice_footer text check (length(invoice_footer) <= 2000),
  -- Payment: the whole total, once.
  paid_on date,
  paid_cents bigint,
  payment_method text check (payment_method in ('ach', 'check', 'wire', 'factoring', 'other')),
  payment_reference text check (length(payment_reference) <= 100),
  paid_at timestamptz,
  paid_by uuid references auth.users (id) on delete set null,
  -- Void: with its reason; the invoice is kept (no hard delete).
  voided_at timestamptz,
  void_reason text check (length(void_reason) <= 500),
  voided_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_number_key unique (organization_id, invoice_number),
  constraint invoices_load_sequence_key unique (load_id, sequence),
  -- Target of invoice_lines_invoice_fk.
  unique (organization_id, id),
  constraint invoices_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint invoices_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id),
  constraint invoices_due_after_issue check (due_on = issued_on + payment_terms_days),
  constraint invoices_paid check (
    (status = 'paid') = (paid_on is not null)
    and (paid_on is null) = (paid_cents is null)
    and (paid_on is null) = (payment_method is null)
    and (paid_on is null) = (paid_at is null)
    and (paid_cents is null or paid_cents = total_cents)
    and (paid_on is null or paid_on >= issued_on)
    and (payment_reference is null or paid_on is not null)
  ),
  constraint invoices_void check (
    (status = 'void') = (voided_at is not null)
    and (voided_at is null) = (void_reason is null)
    and (void_reason is null or length(btrim(void_reason)) > 0)
  )
);

-- One live (issued or paid) invoice per load.
create unique index invoices_one_live_key on public.invoices (load_id) where status <> 'void';
-- The accounting tabs: a room's invoices by state, newest first.
create index invoices_organization_id_status_idx on public.invoices (organization_id, status, issued_on desc);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  invoice_id uuid not null,
  -- 1..n in the order of the load's charges.
  sequence smallint not null check (sequence >= 1),
  kind text not null check (kind in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'misc')),
  description text check (length(description) <= 200),
  amount_cents bigint not null check (amount_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoice_lines_sequence_key unique (invoice_id, sequence),
  constraint invoice_lines_invoice_fk foreign key (organization_id, invoice_id)
    references public.invoices (organization_id, id)
);

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger accounting_settings_set_updated_at
  before update on public.accounting_settings
  for each row execute function public.set_updated_at();
create trigger accounting_settings_prevent_org_change
  before update on public.accounting_settings
  for each row execute function public.prevent_org_change();

create trigger invoices_set_updated_at
  before update on public.invoices
  for each row execute function public.set_updated_at();
create trigger invoices_prevent_org_change
  before update on public.invoices
  for each row execute function public.prevent_org_change();

create trigger invoice_lines_set_updated_at
  before update on public.invoice_lines
  for each row execute function public.set_updated_at();
create trigger invoice_lines_prevent_org_change
  before update on public.invoice_lines
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and policies ─────────────────────────────────────

alter table public.accounting_settings enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_lines enable row level security;

-- Accounting viewers read the settings (the default terms); the settings screen is a room admin's.
-- The printed invoice reads the invoice's own copy of the printed lines (invoices.carrier_name … invoice_footer).
create policy "accounting_settings select" on public.accounting_settings
  for select to authenticated
  using (organization_id in (select public.module_org_ids('accounting')) or organization_id in (select public.admin_org_ids()));
create policy "accounting_settings insert" on public.accounting_settings
  for insert to authenticated
  with check (organization_id in (select public.admin_org_ids()));
create policy "accounting_settings update" on public.accounting_settings
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

create policy "invoices select" on public.invoices
  for select to authenticated
  using (organization_id in (select public.module_org_ids('accounting')));
create policy "invoice_lines select" on public.invoice_lines
  for select to authenticated
  using (organization_id in (select public.module_org_ids('accounting')));

-- ── 4. Table privileges ────────────────────────────────────────────────────

revoke all on table public.accounting_settings, public.invoices, public.invoice_lines from public, anon, authenticated;
grant select on table public.accounting_settings to authenticated;
grant insert (organization_id, carrier_details, remit_to, invoice_footer, default_payment_terms_days)
  on table public.accounting_settings to authenticated;
grant update (carrier_details, remit_to, invoice_footer, default_payment_terms_days)
  on table public.accounting_settings to authenticated;
-- Read only: the functions of section 5 write them.
grant select on table public.invoices, public.invoice_lines to authenticated;
grant all on table public.accounting_settings, public.invoices, public.invoice_lines to service_role;

-- ── 5. Functions ───────────────────────────────────────────────────────────

-- Shared start of the invoice functions: the load of room p_org (not_found
-- when it is not there, archived, or the caller has no accounting:view in
-- p_org), accounting:edit (forbidden), the row lock (order 1), then the stale
-- check against the load's updated_at. Not callable by clients.
create or replace function public.lock_load_for_invoice(p_org uuid, p_load_id uuid, p_expected timestamptz)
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
     or not (p_org in (select public.module_org_ids('accounting')))
     or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('accounting'))) then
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

-- public.room_today(p_org), today in the room's zone, is declared in 0008
-- (section 9.1), where the crew check first needs it (company rules, 2026-11-16).

-- The papers an invoice needs (company rules, 2026-11-16): a live (not
-- archived) rate confirmation, BOL and POD on the load, each counted by the
-- rule of pod_state (load_list, src/lib/documents/pod.ts): accepted or
-- pending; a rejected or archived file does not count. Returns the kinds
-- missing, in this order: rate_confirmation, bol, pod (empty when none is).
-- src/lib/accounting/papers.ts states the same rule. invoice_create calls it.
-- Not callable by clients.
create or replace function public.invoice_papers_missing_row(p_org uuid, p_load uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(k.kind order by k.n), '{}'::text[])
    from (values (1, 'rate_confirmation'), (2, 'bol'), (3, 'pod')) as k(n, kind)
   where not exists (
     select 1 from public.load_documents d
      where d.organization_id = p_org and d.load_id = p_load and d.kind = k.kind
        and d.archived_at is null and d.review_status in ('accepted', 'pending'));
$$;

-- The same, as accounting_ready_list shows it (documents_missing). The view
-- calls it as its reader (a function in a view runs with the caller's
-- execute right, like unit_open_repair in load_list), so clients keep execute
-- and the gate is here: an accounting viewer of p_org learns which papers a
-- load of p_org lacks (kinds only, never a file); anyone else, and a load of
-- another room, gets null.
create or replace function public.invoice_papers_missing(p_org uuid, p_load uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_org is not null and p_load is not null
                and p_org in (select public.module_org_ids('accounting'))
                and exists (select 1 from public.loads l where l.organization_id = p_org and l.id = p_load)
             then public.invoice_papers_missing_row(p_org, p_load)
         end;
$$;

-- Issues the invoice of a delivered load in ready_to_bill and moves the load
-- to billed (the status event's note names the invoice). Refuses, after the
-- shared start: not_delivered, not_ready_to_bill, invoice_exists (a live
-- invoice already), issue_date_invalid (p_issued_on after today or before
-- the delivery day, both in the room's zone; null = today), no_charges (no
-- charge, or a total of zero), then the first paper missing
-- (invoice_papers_missing): rate_confirmation_missing, bol_missing,
-- pod_missing (company rules, 2026-11-16; no override). The snapshot: the customer as it stands; the
-- city, state and day (in the place's zone, the arrival or else the
-- appointment) of the first pickup and the last delivery; one line per
-- charge in the charges' order; the customer's payment terms, else the room's
-- default, else 30 days; due = issue + terms; the room's name, carrier
-- details, Remit to and footer as they stand (read here, never from the
-- caller, so the printed lines cannot be skipped or forged). The number is INV-<load number>,
-- with -2, -3 … for an invoice issued after a void. Returns its id.
create or replace function public.invoice_create(p_org uuid, p_load_id uuid, p_expected_updated_at timestamptz, p_issued_on date default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  c public.customers;
  st public.accounting_settings;
  v_tz text;
  v_room_name text;
  v_today date;
  v_issued date;
  v_total bigint;
  v_count int;
  v_terms int;
  v_seq int;
  v_number text;
  v_id uuid;
  v_p record;
  v_d record;
  v_missing text[];
begin
  v := public.lock_load_for_invoice(p_org, p_load_id, p_expected_updated_at);
  if v.status <> 'delivered' then
    raise exception 'not_delivered';
  end if;
  if v.billing_status <> 'ready_to_bill' then
    raise exception 'not_ready_to_bill';
  end if;
  if exists (select 1 from public.invoices i where i.load_id = v.id and i.status <> 'void') then
    raise exception 'invoice_exists';
  end if;
  select o.timezone, o.name into v_tz, v_room_name from public.organizations o where o.id = p_org;
  v_today := public.room_today(p_org);
  v_issued := coalesce(p_issued_on, v_today);
  if v_issued > v_today or v_issued < (v.delivered_at at time zone v_tz)::date then
    raise exception 'issue_date_invalid';
  end if;
  select coalesce(pg_catalog.sum(x.amount_cents), 0), pg_catalog.count(*) into v_total, v_count
    from public.load_charges x where x.organization_id = p_org and x.load_id = v.id;
  if v_count = 0 or v_total <= 0 then
    raise exception 'no_charges';
  end if;
  v_missing := public.invoice_papers_missing_row(p_org, v.id);
  if pg_catalog.cardinality(v_missing) > 0 then
    raise exception '%', v_missing[1] || '_missing';
  end if;

  select * into c from public.customers cu where cu.organization_id = p_org and cu.id = v.customer_id;
  -- No settings row: every field of st stays null.
  select * into st from public.accounting_settings s where s.organization_id = p_org;
  v_terms := coalesce(c.payment_terms_days, st.default_payment_terms_days, 30);
  select coalesce(pg_catalog.max(i.sequence), 0) + 1 into v_seq from public.invoices i where i.load_id = v.id;
  v_number := 'INV-' || v.load_number || case when v_seq > 1 then '-' || v_seq::text else '' end;
  select p.city, p.state, (coalesce(s.arrived_at, s.appointment_start) at time zone p.timezone)::date as on_date into v_p
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = p_org and s.load_id = v.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1;
  select p.city, p.state, (coalesce(s.arrived_at, s.appointment_start) at time zone p.timezone)::date as on_date into v_d
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = p_org and s.load_id = v.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1;

  insert into public.invoices (
    organization_id, load_id, sequence, invoice_number, status, issued_on, payment_terms_days, due_on,
    customer_id, customer_name, customer_address_line1, customer_city, customer_state, customer_zip, customer_mc_number,
    customer_billing_email, load_number, customer_ref, pickup_city, pickup_state, pickup_on, delivery_city, delivery_state,
    delivery_on, total_cents, carrier_name, carrier_details, remit_to, invoice_footer, created_by)
  values (
    p_org, v.id, v_seq, v_number, 'issued', v_issued, v_terms, v_issued + v_terms,
    c.id, c.name, c.address_line1, c.city, c.state, c.zip, c.mc_number,
    c.billing_email, v.load_number, v.customer_ref, v_p.city, v_p.state, v_p.on_date, v_d.city, v_d.state,
    v_d.on_date, v_total, v_room_name, st.carrier_details, st.remit_to, st.invoice_footer, public.verified_uid())
  returning id into v_id;
  insert into public.invoice_lines (organization_id, invoice_id, sequence, kind, description, amount_cents)
  select p_org, v_id, (pg_catalog.row_number() over (order by x.sequence, x.id))::smallint, x.kind, x.description, x.amount_cents
    from public.load_charges x
   where x.organization_id = p_org and x.load_id = v.id;

  perform public.set_status_intent(v.id, pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), 'Invoice ' || v_number, null);
  update public.loads l set billing_status = 'billed' where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
  return v_id;
end;
$$;

-- The invoice p_invoice_id of room p_org for the payment and void functions:
-- not_found when it is not there or the caller has no accounting:view in
-- p_org. Returns its load. Not callable by clients.
create or replace function public.invoice_load_of(p_org uuid, p_invoice_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_load uuid;
begin
  if public.verified_uid() is null or p_org is null or p_invoice_id is null
     or not (p_org in (select public.module_org_ids('accounting'))) then
    raise exception 'not_found';
  end if;
  select i.load_id into v_load from public.invoices i where i.id = p_invoice_id and i.organization_id = p_org;
  if v_load is null then
    raise exception 'not_found';
  end if;
  return v_load;
end;
$$;

-- Records the payment of an issued invoice and moves its load to paid.
-- p_expected_updated_at is the LOAD's. Refuses, after the shared start:
-- invoice_not_issued (paid or void), invalid_transition (the load is not
-- billed), paid_date_invalid (null, after today in the room's zone, or before
-- the invoice date), amount_mismatch (anything but the whole total),
-- invalid_choice (method; DETAIL payment_method), invalid_input (a reference
-- over 100 characters; DETAIL payment_reference).
create or replace function public.invoice_mark_paid(
  p_org uuid,
  p_invoice_id uuid,
  p_expected_updated_at timestamptz,
  p_paid_on date,
  p_amount_cents bigint,
  p_method text,
  p_reference text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  inv public.invoices;
  v_ref text := nullif(pg_catalog.btrim(coalesce(p_reference, '')), '');
begin
  v := public.lock_load_for_invoice(p_org, public.invoice_load_of(p_org, p_invoice_id), p_expected_updated_at);
  select * into inv from public.invoices i where i.id = p_invoice_id and i.organization_id = p_org for update;
  if inv.status <> 'issued' then
    raise exception 'invoice_not_issued';
  end if;
  if v.billing_status <> 'billed' then
    raise exception 'invalid_transition';
  end if;
  if p_paid_on is null or p_paid_on > public.room_today(p_org) or p_paid_on < inv.issued_on then
    raise exception 'paid_date_invalid';
  end if;
  if p_amount_cents is null or p_amount_cents <> inv.total_cents then
    raise exception 'amount_mismatch';
  end if;
  if p_method is null or p_method not in ('ach', 'check', 'wire', 'factoring', 'other') then
    raise exception 'invalid_choice' using detail = 'payment_method';
  end if;
  if pg_catalog.length(v_ref) > 100 then
    raise exception 'invalid_input' using detail = 'payment_reference';
  end if;
  update public.invoices i
     set status = 'paid', paid_on = p_paid_on, paid_cents = p_amount_cents, payment_method = p_method,
         payment_reference = v_ref, paid_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()),
         paid_by = public.verified_uid()
   where i.id = inv.id;
  perform public.set_status_intent(v.id, pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), 'Invoice ' || inv.invoice_number || ' paid', null);
  update public.loads l set billing_status = 'paid' where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

-- Voids an issued invoice with a reason and returns its load to
-- ready_to_bill (the status event's note: the invoice and the reason). A paid
-- invoice is not voided. p_expected_updated_at is the LOAD's. Refuses, after
-- the shared start: invoice_not_issued, invalid_transition (the load is not
-- billed), reason_required (blank), reason_too_long (over 500 characters).
create or replace function public.invoice_void(p_org uuid, p_invoice_id uuid, p_expected_updated_at timestamptz, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  inv public.invoices;
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  v := public.lock_load_for_invoice(p_org, public.invoice_load_of(p_org, p_invoice_id), p_expected_updated_at);
  select * into inv from public.invoices i where i.id = p_invoice_id and i.organization_id = p_org for update;
  if inv.status <> 'issued' then
    raise exception 'invoice_not_issued';
  end if;
  if v.billing_status <> 'billed' then
    raise exception 'invalid_transition';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if pg_catalog.length(v_reason) > 500 then
    raise exception 'reason_too_long';
  end if;
  update public.invoices i
     set status = 'void', voided_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()),
         void_reason = v_reason, voided_by = public.verified_uid()
   where i.id = inv.id;
  perform public.set_status_intent(v.id, pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()),
                                   'Invoice ' || inv.invoice_number || ' voided: ' || v_reason, null);
  update public.loads l set billing_status = 'ready_to_bill' where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

revoke all on function public.lock_load_for_invoice(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.invoice_papers_missing_row(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invoice_papers_missing(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invoice_load_of(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invoice_create(uuid, uuid, timestamptz, date) from public, anon, authenticated;
revoke all on function public.invoice_mark_paid(uuid, uuid, timestamptz, date, bigint, text, text) from public, anon, authenticated;
revoke all on function public.invoice_void(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.invoice_create(uuid, uuid, timestamptz, date) to authenticated;
grant execute on function public.invoice_mark_paid(uuid, uuid, timestamptz, date, bigint, text, text) to authenticated;
grant execute on function public.invoice_void(uuid, uuid, timestamptz, text) to authenticated;
-- accounting_ready_list calls it as its reader; it gates itself (see above).
grant execute on function public.invoice_papers_missing(uuid, uuid) to authenticated;

-- ── 6. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose, each its own room gate (as the load views of
-- 0008): every join is on (organization_id, id), so a joined row is of the
-- gated row's own room, and security_barrier keeps a caller's filters after
-- the gate. Columns are listed one by one.

-- The Accounting screen's invoices: every column of an invoice and the
-- version and billing status of its load (the functions compare the load's
-- updated_at), for accounting viewers who may not have loads:view.
create view public.invoice_list with (security_invoker = false, security_barrier = true) as
select
  i.id,
  i.organization_id,
  i.load_id,
  i.sequence,
  i.invoice_number,
  i.status,
  i.issued_on,
  i.payment_terms_days,
  i.due_on,
  i.customer_id,
  i.customer_name,
  i.customer_address_line1,
  i.customer_city,
  i.customer_state,
  i.customer_zip,
  i.customer_mc_number,
  i.customer_billing_email,
  i.load_number,
  i.customer_ref,
  i.pickup_city,
  i.pickup_state,
  i.pickup_on,
  i.delivery_city,
  i.delivery_state,
  i.delivery_on,
  i.total_cents,
  i.carrier_name,
  i.carrier_details,
  i.remit_to,
  i.invoice_footer,
  i.paid_on,
  i.paid_cents,
  i.payment_method,
  i.payment_reference,
  i.paid_at,
  i.voided_at,
  i.void_reason,
  i.created_at,
  i.updated_at,
  l.updated_at as load_updated_at,
  l.billing_status as load_billing_status
from public.invoices i
join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
where i.organization_id in (select public.module_org_ids('accounting'));

-- The Ready to bill tab: live delivered loads in ready_to_bill, with what an
-- invoice of each would say at a glance (customer, its terms, route, total,
-- POD, and the papers it still lacks), for accounting viewers who may not have
-- loads:view.
create view public.accounting_ready_list with (security_invoker = false, security_barrier = true) as
select
  l.id,
  l.organization_id,
  l.load_number,
  l.customer_id,
  c.name as customer_name,
  c.payment_terms_days as customer_payment_terms_days,
  l.customer_ref,
  l.billing_status,
  l.delivered_at,
  l.updated_at,
  coalesce((
    select pg_catalog.sum(x.amount_cents) from public.load_charges x
     where x.organization_id = l.organization_id and x.load_id = l.id
  ), 0)::bigint as total_cents,
  -- load_list.pod_state's rule (src/lib/documents/pod.ts).
  coalesce((
    select case when pg_catalog.bool_or(dd.review_status = 'accepted') then 'accepted'
                when pg_catalog.bool_or(dd.review_status = 'pending') then 'pending' end
      from public.load_documents dd
     where dd.load_id = l.id and dd.organization_id = l.organization_id and dd.kind = 'pod' and dd.archived_at is null
  ), 'none') as pod_state,
  -- Invoices of the load voided before (a reissue gets the suffix -<count + 1>).
  (select pg_catalog.count(*) from public.invoices i where i.organization_id = l.organization_id and i.load_id = l.id)::int as voided_count,
  fp.city as first_pickup_city,
  fp.state as first_pickup_state,
  ld.city as last_delivery_city,
  ld.state as last_delivery_state,
  -- Company rules (2026-11-16): the papers invoice_create still needs, by its own rule.
  public.invoice_papers_missing(l.organization_id, l.id) as documents_missing
from public.loads l
join public.customers c on c.organization_id = l.organization_id and c.id = l.customer_id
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
where l.archived_at is null
  and l.status = 'delivered'
  and l.billing_status = 'ready_to_bill'
  and l.organization_id in (select public.module_org_ids('accounting'));

-- The load card's Billing block: a load's invoices by number, state and
-- dates, for any loads viewer (the money and the customer's snapshot stay
-- with accounting).
create view public.load_invoice_summary with (security_invoker = false, security_barrier = true) as
select
  i.id,
  i.organization_id,
  i.load_id,
  i.sequence,
  i.invoice_number,
  i.status,
  i.issued_on,
  i.due_on,
  i.paid_on,
  i.created_at
from public.invoices i
where i.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.invoice_list, public.accounting_ready_list, public.load_invoice_summary from public, anon, authenticated;
grant select on table public.invoice_list, public.accounting_ready_list, public.load_invoice_summary to authenticated;
grant select on table public.invoice_list, public.accounting_ready_list, public.load_invoice_summary to service_role;

-- ── 7. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_customer uuid;
  v_load uuid;
  v_inv uuid;
  v_failed boolean;
begin
  -- anon: nothing; authenticated: no truncate, references or trigger; no client write of invoices.
  foreach t in array array['public.accounting_settings', 'public.invoices', 'public.invoice_lines',
                           'public.invoice_list', 'public.accounting_ready_list', 'public.load_invoice_summary'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0010: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0010: authenticated may delete, truncate, reference or trigger on %', t;
    end if;
  end loop;
  foreach t in array array['public.invoices', 'public.invoice_lines', 'public.invoice_list', 'public.accounting_ready_list', 'public.load_invoice_summary'] loop
    if has_table_privilege('authenticated', t, 'insert,update') or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0010: authenticated may write %', t;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.accounting_settings', r, 'insert') or has_column_privilege('authenticated', 'public.accounting_settings', r, 'update') then
      raise exception '0010: authenticated may write accounting_settings.%', r;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.accounting_settings', 'organization_id', 'update') then
    raise exception '0010: authenticated may move accounting settings to another room';
  end if;
  if not (has_column_privilege('authenticated', 'public.accounting_settings', 'remit_to', 'insert')
          and has_column_privilege('authenticated', 'public.accounting_settings', 'default_payment_terms_days', 'update')) then
    raise exception '0010: a settings column is missing for authenticated';
  end if;

  -- Functions: the three client functions for authenticated only; the helpers for nobody; definer with an empty path.
  foreach t in array array['public.invoice_create(uuid, uuid, timestamptz, date)',
                           'public.invoice_mark_paid(uuid, uuid, timestamptz, date, bigint, text, text)',
                           'public.invoice_void(uuid, uuid, timestamptz, text)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0010: wrong execute grants on %', t;
    end if;
  end loop;
  foreach t in array array['public.lock_load_for_invoice(uuid, uuid, timestamptz)', 'public.room_today(uuid)', 'public.invoice_load_of(uuid, uuid)',
                           'public.invoice_papers_missing_row(uuid, uuid)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0010: a client may execute %', t;
    end if;
  end loop;
  -- The view's helper: authenticated may call it (it gates itself), anon never.
  if has_function_privilege('anon', 'public.invoice_papers_missing(uuid, uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.invoice_papers_missing(uuid, uuid)', 'execute') then
    raise exception '0010: wrong execute grants on invoice_papers_missing';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('lock_load_for_invoice', 'room_today', 'invoice_load_of', 'invoice_create', 'invoice_mark_paid', 'invoice_void',
                         'invoice_papers_missing', 'invoice_papers_missing_row')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0010: an invoice function is not security definer with search_path = ''''';
  end if;
  -- One signature each (a stale overload would keep old grants).
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
       and p.proname in ('invoice_create', 'invoice_mark_paid', 'invoice_void', 'set_load_billing_status')) <> 4 then
    raise exception '0010: an invoice or billing function has more than one signature';
  end if;

  -- Views: owner rights with a barrier, organization_id exposed.
  foreach t in array array['public.invoice_list', 'public.accounting_ready_list', 'public.load_invoice_summary'] loop
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v'
         and 'security_barrier=true' = any (c.reloptions)
         and 'security_invoker=false' = any (c.reloptions)
    ) then
      raise exception '0010: % must be security_invoker=false and security_barrier=true', t;
    end if;
    if not exists (select 1 from pg_attribute a where a.attrelid = t::regclass and a.attname = 'organization_id' and not a.attisdropped) then
      raise exception '0010: % does not expose organization_id', t;
    end if;
  end loop;

  -- The table's own rules: one live invoice per load, the number's shape, payment and void consistency.
  insert into public.organizations (name, timezone) values ('0010 self-test', 'America/Chicago') returning id into v_org;
  insert into public.customers (organization_id, name) values (v_org, 'Self-test customer') returning id into v_customer;
  insert into public.loads (organization_id, customer_id) values (v_org, v_customer) returning id into v_load;
  insert into public.invoices (organization_id, load_id, sequence, invoice_number, issued_on, payment_terms_days, due_on,
                               customer_id, customer_name, load_number, total_cents, carrier_name)
  values (v_org, v_load, 1, 'INV-3011-00001', '2030-11-01', 30, '2030-12-01', v_customer, 'Self-test customer', '3011-00001', 100, '0010 self-test')
  returning id into v_inv;
  begin
    v_failed := false;
    insert into public.invoices (organization_id, load_id, sequence, invoice_number, issued_on, payment_terms_days, due_on,
                                 customer_id, customer_name, load_number, total_cents, carrier_name)
    values (v_org, v_load, 2, 'INV-3011-00001-2', '2030-11-01', 30, '2030-12-01', v_customer, 'Self-test customer', '3011-00001', 100, '0010 self-test');
  exception when unique_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0010: a second live invoice of one load was accepted';
  end if;
  foreach r in array array[
    $q$update public.invoices set status = 'paid' where id = '%s'$q$,
    $q$update public.invoices set status = 'paid', paid_on = '2030-11-02', paid_cents = 99, payment_method = 'ach', paid_at = now() where id = '%s'$q$,
    $q$update public.invoices set status = 'void', voided_at = now(), void_reason = '  ' where id = '%s'$q$,
    $q$update public.invoices set due_on = '2030-12-02' where id = '%s'$q$,
    $q$update public.invoices set invoice_number = 'INV-3011-00001-0' where id = '%s'$q$,
    $q$update public.invoices set total_cents = 0 where id = '%s'$q$] loop
    begin
      v_failed := false;
      execute pg_catalog.format(r, v_inv);
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0010: the invoice check accepted: %', r;
    end if;
  end loop;
  update public.invoices set status = 'paid', paid_on = '2030-11-02', paid_cents = 100, payment_method = 'ach', paid_at = now() where id = v_inv;
  -- After a void, a second invoice of the load is accepted.
  update public.invoices set status = 'void', paid_on = null, paid_cents = null, payment_method = null, paid_at = null,
                             voided_at = now(), void_reason = 'Self-test' where id = v_inv;
  insert into public.invoices (organization_id, load_id, sequence, invoice_number, issued_on, payment_terms_days, due_on,
                               customer_id, customer_name, load_number, total_cents, carrier_name)
  values (v_org, v_load, 2, 'INV-3011-00001-2', '2030-11-01', 30, '2030-12-01', v_customer, 'Self-test customer', '3011-00001', 100, '0010 self-test');

  -- The papers an invoice needs (company rules): all three missing at first; a
  -- rejected or archived file does not count, a pending or accepted one does.
  if public.invoice_papers_missing_row(v_org, v_load) <> array['rate_confirmation', 'bol', 'pod'] then
    raise exception '0010: invoice_papers_missing_row does not name all three papers of a load without files';
  end if;
  -- The gated helper answers nobody without accounting view (the migration has no user).
  if public.invoice_papers_missing(v_org, v_load) is not null then
    raise exception '0010: invoice_papers_missing answered a caller without accounting view';
  end if;
  insert into public.load_documents (organization_id, load_id, kind, file_path, original_name, size_bytes, mime, review_status, review_note, reviewed_at)
  values (v_org, v_load, 'bol', v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf', 'bol.pdf', 10, 'application/pdf', 'rejected', 'Self-test', now()),
         (v_org, v_load, 'pod', v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf', 'pod.pdf', 10, 'application/pdf', 'accepted', null, now()),
         (v_org, v_load, 'rate_confirmation', v_org::text || '/' || v_load::text || '/' || gen_random_uuid()::text || '.pdf', 'rc.pdf', 10, 'application/pdf', 'pending', null, null);
  update public.load_documents set archived_at = now() where organization_id = v_org and kind = 'pod';
  if public.invoice_papers_missing_row(v_org, v_load) <> array['bol', 'pod'] then
    raise exception '0010: invoice_papers_missing_row counts a rejected or archived paper, or misses a pending one';
  end if;

  delete from public.load_documents where organization_id = v_org;
  delete from public.invoice_lines where organization_id = v_org;
  delete from public.invoices where organization_id = v_org;
  delete from public.load_status_events where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
