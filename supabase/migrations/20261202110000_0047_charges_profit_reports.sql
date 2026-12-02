-- 0047: charge kinds, pending charges, TONU billing, dispatcher commission, estimated
-- profit, factored invoices, fuller reports (spec 2026-12-02, group 4: points 8, 12 and 7;
-- decision 397). No existing row changes.
--
--   1. Seven charge kinds on load_charges, invoice_lines and the QuickBooks item names.
--   2. load_pending_charges: money a broker has not agreed to. load_charges keeps meaning
--      "approved"; pending_charge_decide is the only way from one to the other.
--   3. TONU: a cancelled load with TONU charges is invoiced for those lines only.
--   4. Factored mark on an issued invoice.
--   5. dispatcher_commission_terms, load_profit (reports view and payroll view).
--   6. Reports: RPM without lumper, TONU in gross, month and year buckets, more columns.
--   7. load_list: rate_basis_cents and pending_cents appended.
--   8. audit_required_rights: 0046's list plus the new actions.
--
-- Codes (P0001, the code as the message): not_found, forbidden, invalid_choice, invalid_input,
-- charges_locked, load_cancelled, imported_load_locked, too_many, invoice_factored,
-- not_factored, commission_exists, factored_date_invalid, factor_amounts_invalid.

begin;

-- ── 1. Charge kinds ────────────────────────────────────────────────────────

alter table public.load_charges drop constraint load_charges_kind_check;
alter table public.load_charges add constraint load_charges_kind_check check (kind in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'layover', 'tonu', 'extra_stop', 'extra_mileage', 'tarping', 'driver_assist', 'permit', 'misc'));
alter table public.invoice_lines drop constraint invoice_lines_kind_check;
alter table public.invoice_lines add constraint invoice_lines_kind_check check (kind in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'layover', 'tonu', 'extra_stop', 'extra_mileage', 'tarping', 'driver_assist', 'permit', 'misc'));

alter table public.accounting_settings drop constraint accounting_settings_qbo_item_names_check;
alter table public.accounting_settings
  add constraint accounting_settings_qbo_item_names_check check (
    jsonb_typeof(qbo_item_names) = 'object'
    and (qbo_item_names - array['linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'layover', 'tonu', 'extra_stop', 'extra_mileage', 'tarping', 'driver_assist', 'permit', 'misc']::text[]) = '{}'::jsonb
    and not jsonb_path_exists(qbo_item_names, '$.* ? (@.type() != "string")')
    and length(btrim(coalesce(qbo_item_names ->> 'linehaul', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'fuel_surcharge', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'detention', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'lumper', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'storage', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'layover', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'tonu', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'extra_stop', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'extra_mileage', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'tarping', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'driver_assist', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'permit', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'misc', 'x'))) between 1 and 100
  );

-- ── 2. Pending charges ─────────────────────────────────────────────────────

create table public.load_pending_charges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  -- Linehaul and fuel surcharge are the agreed rate: never pending.
  kind text not null check (kind in ('detention', 'lumper', 'storage', 'layover', 'tonu', 'extra_stop', 'extra_mileage',
                                     'tarping', 'driver_assist', 'permit', 'misc')),
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  description text check (length(description) <= 200),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_pending_charges_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint load_pending_charges_decided check ((status = 'pending') = (decided_at is null))
);

create index load_pending_charges_load_idx on public.load_pending_charges (organization_id, load_id, created_at);

create trigger load_pending_charges_set_updated_at
  before update on public.load_pending_charges
  for each row execute function public.set_updated_at();
create trigger load_pending_charges_prevent_org_change
  before update on public.load_pending_charges
  for each row execute function public.prevent_org_change();

alter table public.load_pending_charges enable row level security;
create policy "load_pending_charges select" on public.load_pending_charges
  for select to authenticated
  using (organization_id in (select public.module_org_ids('loads')));

revoke all on table public.load_pending_charges from public, anon, authenticated;
grant select on table public.load_pending_charges to authenticated;
grant all on table public.load_pending_charges to service_role;

-- The load of the pending charge functions, locked: not_found (not of p_org, archived, or the
-- caller has no loads view), forbidden (no loads edit), imported_load_locked. Not for clients.
create function public.lock_load_for_pending(p_org uuid, p_load_id uuid)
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
     or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.loads l
   where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v.imported_at is not null then
    raise exception 'imported_load_locked';
  end if;
  return v;
end;
$$;

-- Adds a pending charge; a cancelled load takes TONU only (load_cancelled).
create function public.pending_charge_add(p_org uuid, p_load_id uuid, p_kind text, p_amount_cents bigint, p_description text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  v_desc text := nullif(pg_catalog.btrim(coalesce(p_description, '')), '');
  v_id uuid;
begin
  v := public.lock_load_for_pending(p_org, p_load_id);
  if p_kind is null or p_kind not in ('detention', 'lumper', 'storage', 'layover', 'tonu', 'extra_stop', 'extra_mileage',
                                      'tarping', 'driver_assist', 'permit', 'misc') then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if p_amount_cents is null or p_amount_cents not between 1 and 100000000 then
    raise exception 'invalid_input' using detail = 'amount';
  end if;
  if pg_catalog.length(v_desc) > 200 then
    raise exception 'invalid_input' using detail = 'description';
  end if;
  if v.status = 'cancelled' and p_kind <> 'tonu' then
    raise exception 'load_cancelled';
  end if;
  if (select pg_catalog.count(*) from public.load_pending_charges x where x.organization_id = p_org and x.load_id = v.id) >= 50 then
    raise exception 'too_many';
  end if;
  insert into public.load_pending_charges (organization_id, load_id, kind, amount_cents, description, created_by)
  values (p_org, v.id, p_kind, p_amount_cents, v_desc, public.verified_uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Approves (the row joins load_charges, in the same transaction) or rejects a pending charge.
-- Returns approved or rejected, or unchanged when it was decided before. Refuses an approval
-- once the load is billed (charges_locked), on a cancelled load unless TONU (load_cancelled),
-- and past the load's 20 charges (too_many).
create function public.pending_charge_decide(p_org uuid, p_id uuid, p_approve boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loads;
  c public.load_pending_charges;
  v_load uuid;
  v_count int;
  v_seq int;
begin
  if p_approve is null then
    raise exception 'invalid_choice';
  end if;
  if public.verified_uid() is null or p_org is null or p_id is null
     or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'not_found';
  end if;
  select x.load_id into v_load from public.load_pending_charges x where x.id = p_id and x.organization_id = p_org;
  if not found then
    raise exception 'not_found';
  end if;
  v := public.lock_load_for_pending(p_org, v_load);
  -- Read again under the load's lock: the second of two callers sees the first one's decision.
  select * into c from public.load_pending_charges x where x.id = p_id and x.organization_id = p_org for update;
  if c.status <> 'pending' then
    return 'unchanged';
  end if;
  if p_approve then
    if v.billing_status in ('billed', 'paid') then
      raise exception 'charges_locked';
    end if;
    if v.status = 'cancelled' and c.kind <> 'tonu' then
      raise exception 'load_cancelled';
    end if;
    select pg_catalog.count(*), coalesce(pg_catalog.max(x.sequence), 0) into v_count, v_seq
      from public.load_charges x where x.organization_id = p_org and x.load_id = v.id;
    if v_count >= 20 then
      raise exception 'too_many';
    end if;
    insert into public.load_charges (organization_id, load_id, sequence, kind, description, amount_cents)
    values (p_org, v.id, (v_seq + 1)::smallint, c.kind, c.description, c.amount_cents);
  end if;
  update public.load_pending_charges x
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = pg_catalog.now(), decided_by = public.verified_uid()
   where x.id = c.id;
  return case when p_approve then 'approved' else 'rejected' end;
end;
$$;

revoke all on function public.lock_load_for_pending(uuid, uuid) from public, anon, authenticated;
revoke all on function public.pending_charge_add(uuid, uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.pending_charge_decide(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.pending_charge_add(uuid, uuid, text, bigint, text) to authenticated;
grant execute on function public.pending_charge_decide(uuid, uuid, boolean) to authenticated;

-- ── 3. Factored mark (columns) ─────────────────────────────────────────────

alter table public.accounting_settings
  add column factor_name text check (length(btrim(factor_name)) between 1 and 100),
  add column factor_fee_percent numeric(5, 2) check (factor_fee_percent between 0 and 100);
grant insert (factor_name, factor_fee_percent) on table public.accounting_settings to authenticated;
grant update (factor_name, factor_fee_percent) on table public.accounting_settings to authenticated;

alter table public.invoices
  add column factored_on date,
  add column factor_name text check (length(btrim(factor_name)) between 1 and 100),
  add column factor_fee_cents bigint check (factor_fee_cents >= 0),
  add column factor_advance_cents bigint check (factor_advance_cents >= 0),
  add constraint invoices_factored check (
    (factored_on is null) = (factor_name is null)
    and (factored_on is null) = (factor_fee_cents is null)
    and (factored_on is null) = (factor_advance_cents is null)
    and (factored_on is null or (status <> 'void' and factored_on >= issued_on
                                 and factor_fee_cents + factor_advance_cents <= total_cents))
  );

-- The mark is not a change of the invoice itself: updated_at must stay, or the QuickBooks
-- export would call the invoice changed (qboExportState in src/lib/accounting/qbo.ts).
drop trigger invoices_set_updated_at on public.invoices;
create trigger invoices_set_updated_at
  before update on public.invoices
  for each row
  when ((to_jsonb(old) - array['factored_on', 'factor_name', 'factor_fee_cents', 'factor_advance_cents']::text[])
        is distinct from (to_jsonb(new) - array['factored_on', 'factor_name', 'factor_fee_cents', 'factor_advance_cents']::text[])
        or old.factored_on is not distinct from new.factored_on)
  execute function public.set_updated_at();

-- Marks an issued invoice factored. p_expected_updated_at is the LOAD's. Refuses, after the
-- shared start: invoice_not_issued, invoice_factored (already), factored_date_invalid (after
-- today or before the invoice date), invalid_input (the name, blank or over 100 characters),
-- factor_amounts_invalid (a negative amount, or fee and advance above the total).
create function public.invoice_factor(p_org uuid, p_invoice_id uuid, p_expected_updated_at timestamptz, p_on date, p_name text,
                                      p_fee_cents bigint, p_advance_cents bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  inv public.invoices;
  v_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
begin
  perform public.lock_load_for_invoice(p_org, public.invoice_load_of(p_org, p_invoice_id), p_expected_updated_at);
  select * into inv from public.invoices i where i.id = p_invoice_id and i.organization_id = p_org for update;
  if inv.status <> 'issued' then
    raise exception 'invoice_not_issued';
  end if;
  if inv.factored_on is not null then
    raise exception 'invoice_factored';
  end if;
  if p_on is null or p_on > public.room_today(p_org) or p_on < inv.issued_on then
    raise exception 'factored_date_invalid';
  end if;
  if v_name is null or pg_catalog.length(v_name) > 100 then
    raise exception 'invalid_input' using detail = 'factor_name';
  end if;
  if p_fee_cents is null or p_advance_cents is null or p_fee_cents < 0 or p_advance_cents < 0
     or p_fee_cents > inv.total_cents or p_advance_cents > inv.total_cents - p_fee_cents then
    raise exception 'factor_amounts_invalid';
  end if;
  update public.invoices i
     set factored_on = p_on, factor_name = v_name, factor_fee_cents = p_fee_cents, factor_advance_cents = p_advance_cents
   where i.id = inv.id;
end;
$$;

-- Takes the mark off an issued invoice; the reason goes to the audit log with the action.
-- Refuses: invoice_not_issued, not_factored, reason_required, reason_too_long.
create function public.invoice_unfactor(p_org uuid, p_invoice_id uuid, p_expected_updated_at timestamptz, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  inv public.invoices;
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  perform public.lock_load_for_invoice(p_org, public.invoice_load_of(p_org, p_invoice_id), p_expected_updated_at);
  select * into inv from public.invoices i where i.id = p_invoice_id and i.organization_id = p_org for update;
  if inv.status <> 'issued' then
    raise exception 'invoice_not_issued';
  end if;
  if inv.factored_on is null then
    raise exception 'not_factored';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if pg_catalog.length(v_reason) > 500 then
    raise exception 'reason_too_long';
  end if;
  update public.invoices i
     set factored_on = null, factor_name = null, factor_fee_cents = null, factor_advance_cents = null
   where i.id = inv.id;
end;
$$;

revoke all on function public.invoice_factor(uuid, uuid, timestamptz, date, text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.invoice_unfactor(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.invoice_factor(uuid, uuid, timestamptz, date, text, bigint, bigint) to authenticated;
grant execute on function public.invoice_unfactor(uuid, uuid, timestamptz, text) to authenticated;

-- ── 4. TONU billing ────────────────────────────────────────────────────────

-- A cancelled load is billed and paid for its TONU; ready_to_bill stays for delivered loads.
alter table public.loads drop constraint loads_billing_after_delivery;
alter table public.loads add constraint loads_billing_after_delivery check (
  billing_status = 'not_ready' or status = 'delivered'
  or (status = 'cancelled' and billing_status in ('billed', 'paid')));

-- 0010's invoice_create with the TONU invoice of a cancelled load.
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
  v_tonu boolean;
begin
  v := public.lock_load_for_invoice(p_org, p_load_id, p_expected_updated_at);
  -- 0047: a cancelled load is invoiced for its TONU lines only.
  v_tonu := v.status = 'cancelled' and v.imported_at is null;
  if v.status <> 'delivered' and not v_tonu then
    raise exception 'not_delivered';
  end if;
  if v.billing_status <> (case when v_tonu then 'not_ready' else 'ready_to_bill' end) then
    raise exception 'not_ready_to_bill';
  end if;
  if exists (select 1 from public.invoices i where i.load_id = v.id and i.status <> 'void') then
    raise exception 'invoice_exists';
  end if;
  select o.timezone, o.name into v_tz, v_room_name from public.organizations o where o.id = p_org;
  v_today := public.room_today(p_org);
  v_issued := coalesce(p_issued_on, v_today);
  if v_issued > v_today or v_issued < ((case when v_tonu then v.cancelled_at else v.delivered_at end) at time zone v_tz)::date then
    raise exception 'issue_date_invalid';
  end if;
  select coalesce(pg_catalog.sum(x.amount_cents), 0), pg_catalog.count(*) into v_total, v_count
    from public.load_charges x
   where x.organization_id = p_org and x.load_id = v.id and (not v_tonu or x.kind = 'tonu');
  if v_count = 0 or v_total <= 0 then
    raise exception 'no_charges';
  end if;
  v_missing := public.invoice_papers_missing_row(p_org, v.id);
  if v_tonu then -- nothing was delivered: the rate confirmation alone
    v_missing := pg_catalog.array_remove(pg_catalog.array_remove(v_missing, 'bol'), 'pod');
  end if;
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
   where x.organization_id = p_org and x.load_id = v.id and (not v_tonu or x.kind = 'tonu');

  perform public.set_status_intent(v.id, pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), 'Invoice ' || v_number, null);
  update public.loads l set billing_status = 'billed' where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
  return v_id;
end;
$$;

-- 0010's invoice_void: refused while factored; a cancelled load returns to not_ready.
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
  if inv.factored_on is not null then -- 0047: the factor was paid for it; the mark comes off first
    raise exception 'invoice_factored';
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
  update public.loads l set billing_status = case when l.status = 'cancelled' then 'not_ready' else 'ready_to_bill' end where l.id = v.id;
  perform public.set_status_intent(null, null, null, null);
end;
$$;

create or replace view public.accounting_ready_list with (security_invoker = false, security_barrier = true) as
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
       and (l.status <> 'cancelled' or x.kind = 'tonu')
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
  -- 0047: a cancelled load (TONU) needs the rate confirmation only.
  case when l.status = 'cancelled'
       then pg_catalog.array_remove(pg_catalog.array_remove(public.invoice_papers_missing(l.organization_id, l.id), 'bol'), 'pod')
       else public.invoice_papers_missing(l.organization_id, l.id) end as documents_missing,
  -- 0047: appended.
  l.status,
  l.cancelled_at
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
  and ((l.status = 'delivered' and l.billing_status = 'ready_to_bill')
       -- 0047: a cancelled load with TONU charges and no live invoice.
       or (l.status = 'cancelled' and l.billing_status = 'not_ready' and l.imported_at is null
           and exists (select 1 from public.load_charges x
                        where x.organization_id = l.organization_id and x.load_id = l.id and x.kind = 'tonu' and x.amount_cents > 0)))
  and l.organization_id in (select public.module_org_ids('accounting'));

create or replace view public.invoice_list with (security_invoker = false, security_barrier = true) as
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
  l.billing_status as load_billing_status,
  i.qbo_exported_at,
  -- 0047: appended.
  i.factored_on,
  i.factor_name,
  i.factor_fee_cents,
  i.factor_advance_cents
from public.invoices i
join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
where i.organization_id in (select public.module_org_ids('accounting'));

-- ── 5. Commission terms ────────────────────────────────────────────────────

create table public.dispatcher_commission_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  member_id uuid not null,
  percent numeric(5, 2) not null check (percent between 0 and 100),
  valid_from date not null check (valid_from between date '2000-01-01' and date '2100-12-31'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dispatcher_commission_terms_member_fk foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id),
  constraint dispatcher_commission_terms_day_key unique (organization_id, member_id, valid_from)
);

create trigger dispatcher_commission_terms_set_updated_at
  before update on public.dispatcher_commission_terms
  for each row execute function public.set_updated_at();
create trigger dispatcher_commission_terms_prevent_org_change
  before update on public.dispatcher_commission_terms
  for each row execute function public.prevent_org_change();

alter table public.dispatcher_commission_terms enable row level security;
create policy "dispatcher_commission_terms select" on public.dispatcher_commission_terms
  for select to authenticated
  using (organization_id in (select public.admin_org_ids())
         or (organization_id in (select public.module_org_ids('reports'))
             and organization_id in (select public.module_org_ids('payroll'))));

revoke all on table public.dispatcher_commission_terms from public, anon, authenticated;
grant select on table public.dispatcher_commission_terms to authenticated;
grant all on table public.dispatcher_commission_terms to service_role;

-- A new percent from a day; rows are never edited. Room admins. Refuses: forbidden, not_found
-- (the member), invalid_input (percent, valid_from), commission_exists (that day has a row).
create function public.commission_terms_add(p_org uuid, p_member_id uuid, p_percent numeric, p_valid_from date)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_member_id is null or not exists (
    select 1 from public.organization_members m where m.organization_id = p_org and m.id = p_member_id) then
    raise exception 'not_found';
  end if;
  if p_percent is null or p_percent < 0 or p_percent > 100 or p_percent <> pg_catalog.round(p_percent, 2) then
    raise exception 'invalid_input' using detail = 'percent';
  end if;
  if p_valid_from is null or p_valid_from < date '2000-01-01' or p_valid_from > date '2100-12-31' then
    raise exception 'invalid_input' using detail = 'valid_from';
  end if;
  insert into public.dispatcher_commission_terms (organization_id, member_id, percent, valid_from, created_by)
  values (p_org, p_member_id, p_percent, p_valid_from, public.verified_uid())
  on conflict on constraint dispatcher_commission_terms_day_key do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'commission_exists';
  end if;
  return v_id;
end;
$$;

-- The commission of a load: the percent of its dispatcher valid on the delivery day (the
-- cancellation day of a cancelled load, TONU only; today when not delivered) of its approved
-- charges, to the cent. Null without a dispatcher or terms, and for imported history. Not for clients.
create function public.load_commission_cents(p_org uuid, p_load_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.round(
           coalesce((select pg_catalog.sum(x.amount_cents) from public.load_charges x
                      where x.organization_id = p_org and x.load_id = l.id and (l.status <> 'cancelled' or x.kind = 'tonu')), 0)
           * t.percent / 100)::bigint
    from public.loads l
    join public.organizations o on o.id = l.organization_id
    cross join lateral (
      select ct.percent from public.dispatcher_commission_terms ct
       where ct.organization_id = p_org and ct.member_id = l.dispatcher_member_id
         and ct.valid_from <= (coalesce(case when l.status = 'cancelled' then l.cancelled_at else l.delivered_at end, pg_catalog.now())
                               at time zone o.timezone)::date
       order by ct.valid_from desc
       limit 1
    ) t
   where l.organization_id = p_org and l.id = p_load_id and l.imported_at is null;
$$;

revoke all on function public.commission_terms_add(uuid, uuid, numeric, date) from public, anon, authenticated;
revoke all on function public.load_commission_cents(uuid, uuid) from public, anon, authenticated;
grant execute on function public.commission_terms_add(uuid, uuid, numeric, date) to authenticated;

-- ── 6. Estimated profit ────────────────────────────────────────────────────

-- What one driver earns on a delivered or running load: the live settlement lines (settled),
-- else the pay terms by the formulas of settlement_fill (0042). amount null: no terms. Not for
-- clients.
create function public.load_driver_pay(p_org uuid, p_load_id uuid, p_driver_id uuid, out o_amount bigint, out o_settled boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t public.driver_pay_terms;
  l public.loads;
  v_lh bigint;
  v_fsc bigint;
  v_det bigint;
begin
  select pg_catalog.sum(x.amount_cents)::bigint into o_amount
    from public.driver_settlement_lines x
   where x.organization_id = p_org and x.load_id = p_load_id and x.driver_id = p_driver_id and x.is_live
     and x.kind in ('load_pay', 'empty_miles', 'detention');
  o_settled := o_amount is not null;
  if o_settled then
    return;
  end if;
  select * into t from public.driver_pay_terms x where x.organization_id = p_org and x.driver_id = p_driver_id;
  if not found then
    return;
  end if;
  select * into l from public.loads x where x.organization_id = p_org and x.id = p_load_id;
  select coalesce(pg_catalog.sum(c.amount_cents) filter (where c.kind = 'linehaul'), 0),
         coalesce(pg_catalog.sum(c.amount_cents) filter (where c.kind = 'fuel_surcharge'), 0),
         coalesce(pg_catalog.sum(c.amount_cents) filter (where c.kind = 'detention'), 0)
    into v_lh, v_fsc, v_det
    from public.load_charges c where c.organization_id = p_org and c.load_id = p_load_id;
  if t.pay_method = 'per_mile' then
    o_amount := pg_catalog.round(coalesce(l.loaded_mi, 0) * t.loaded_rate_mills / 10)::bigint;
  else
    o_amount := pg_catalog.round((v_lh + case when t.percent_includes_fuel then v_fsc else 0 end) * t.pay_percent / 100)::bigint;
  end if;
  if t.empty_rate_mills is not null and coalesce(l.empty_mi, 0) > 0 then
    o_amount := o_amount + pg_catalog.round(l.empty_mi * t.empty_rate_mills / 10)::bigint;
  end if;
  if t.detention_share_pct > 0 and v_det > 0 then
    o_amount := o_amount + pg_catalog.round(v_det * t.detention_share_pct / 100)::bigint;
  end if;
end;
$$;

-- The cost and miles of 28 days ending on p_day: of one truck, or of the whole room when
-- p_truck_id is null (live truck expenses; delivered, not archived loads). Not for clients.
create function public.truck_cost_window(p_org uuid, p_truck_id uuid, p_day date, out o_cents bigint, out o_miles numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select coalesce(pg_catalog.sum(e.amount_cents), 0) from public.unit_expenses e
      where e.organization_id = p_org and e.archived_at is null and e.truck_id is not null
        and (p_truck_id is null or e.truck_id = p_truck_id)
        and e.occurred_on > p_day - 28 and e.occurred_on <= p_day)::bigint,
    (select coalesce(pg_catalog.sum(coalesce(l.loaded_mi, 0) + coalesce(l.empty_mi, 0)), 0)
       from public.organizations o
       join public.loads l on l.organization_id = o.id
      where o.id = p_org and l.status = 'delivered' and l.archived_at is null and l.truck_id is not null
        and (p_truck_id is null or l.truck_id = p_truck_id)
        and l.delivered_at >= ((p_day - 27)::timestamp at time zone o.timezone)
        and l.delivered_at < ((p_day + 1)::timestamp at time zone o.timezone));
$$;

-- One row per load of p_load_ids (of p_org, not archived):
--   profit = approved charges - lumper - driver pay - commission - truck costs.
-- A cancelled load: TONU less commission, no pay and no costs. missing names the first thing
-- the figure lacks (truck: no truck or no driver; miles; pay_terms; expenses); profit_cents is
-- null then. Not for clients: the rights are checked by its callers.
create function public.load_profit_rows(p_org uuid, p_load_ids uuid[])
returns table (
  load_id uuid,
  dispatcher_member_id uuid,
  revenue_cents bigint,
  lumper_cents bigint,
  driver_pay_cents bigint,
  driver_pay_settled boolean,
  commission_cents bigint,
  truck_cost_cents bigint,
  cost_source text,
  profit_cents bigint,
  missing text
)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select l.id, l.truck_id, l.driver_id, l.co_driver_id, l.dispatcher_member_id,
           l.status = 'cancelled' as is_cancelled,
           coalesce(l.loaded_mi, 0) + coalesce(l.empty_mi, 0) as miles,
           l.loaded_mi,
           (coalesce(l.delivered_at, pg_catalog.now()) at time zone o.timezone)::date as day,
           coalesce(ch.total, 0)::bigint as total,
           coalesce(ch.lumper, 0)::bigint as lumper,
           coalesce(ch.tonu, 0)::bigint as tonu
      from public.loads l
      join public.organizations o on o.id = l.organization_id
      left join lateral (
        select pg_catalog.sum(x.amount_cents) as total,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'lumper') as lumper,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'tonu') as tonu
          from public.load_charges x where x.organization_id = p_org and x.load_id = l.id
      ) ch on true
     where l.organization_id = p_org and l.id = any (p_load_ids) and l.archived_at is null
  ), own as materialized (
    select k.truck_id, k.day, c.o_cents, c.o_miles
      from (select distinct b.truck_id, b.day from base b where b.truck_id is not null and not b.is_cancelled) k
      cross join lateral public.truck_cost_window(p_org, k.truck_id, k.day) c
  ), fleet as materialized (
    select k.day, c.o_cents, c.o_miles
      from (select distinct w.day from own w where w.o_miles < 500) k
      cross join lateral public.truck_cost_window(p_org, null, k.day) c
  ), calc as (
    select b.*,
           case when b.is_cancelled then 0 else d1.o_amount end as pay1,
           case when b.is_cancelled or b.co_driver_id is null then 0 else d2.o_amount end as pay2,
           coalesce(d1.o_settled, false) and (b.co_driver_id is null or coalesce(d2.o_settled, false)) as settled,
           coalesce(public.load_commission_cents(p_org, b.id), 0) as commission,
           case when b.is_cancelled or w.truck_id is null then 'none'
                when w.o_miles >= 500 then case when w.o_cents > 0 then 'truck' else 'none' end
                when f.o_miles >= 500 and f.o_cents > 0 then 'fleet'
                else 'none' end as source,
           w.o_cents as own_cents, w.o_miles as own_miles, f.o_cents as fleet_cents, f.o_miles as fleet_miles
      from base b
      left join own w on w.truck_id = b.truck_id and w.day = b.day and not b.is_cancelled
      left join fleet f on f.day = w.day and w.o_miles < 500
      left join lateral public.load_driver_pay(p_org, b.id, b.driver_id) d1 on b.driver_id is not null and not b.is_cancelled
      left join lateral public.load_driver_pay(p_org, b.id, b.co_driver_id) d2 on b.co_driver_id is not null and not b.is_cancelled
  ), priced as (
    select c.*,
           case when c.is_cancelled then 0
                when c.source = 'truck' then pg_catalog.round(c.own_cents::numeric / c.own_miles * c.miles)
                when c.source = 'fleet' then pg_catalog.round(c.fleet_cents::numeric / c.fleet_miles * c.miles)
           end::bigint as cost,
           case when c.is_cancelled then null
                when c.truck_id is null or c.driver_id is null then 'truck'
                when c.loaded_mi is null or c.miles <= 0 then 'miles'
                when c.pay1 is null or c.pay2 is null then 'pay_terms'
                when c.source = 'none' then 'expenses'
           end as missing
      from calc c
  )
  select p.id, p.dispatcher_member_id,
         case when p.is_cancelled then p.tonu else p.total end,
         case when p.is_cancelled then 0 else p.lumper end,
         (p.pay1 + p.pay2)::bigint,
         p.settled,
         p.commission,
         p.cost,
         p.source,
         case when p.missing is null
              then case when p.is_cancelled then p.tonu - p.commission
                        else p.total - p.lumper - p.pay1 - p.pay2 - p.commission - p.cost end
         end::bigint,
         p.missing
    from priced p;
$$;

-- The estimated profit of up to 200 loads. It reveals pay, so it needs reports view and payroll
-- view (forbidden); more than 200 ids: too_many. Ids of another room give no row.
create function public.load_profit(p_org uuid, p_load_ids uuid[])
returns table (
  load_id uuid,
  revenue_cents bigint,
  lumper_cents bigint,
  driver_pay_cents bigint,
  driver_pay_settled boolean,
  commission_cents bigint,
  truck_cost_cents bigint,
  cost_source text,
  profit_cents bigint,
  missing text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if public.verified_uid() is null or p_org is null
     or not (p_org in (select public.module_org_ids('reports')))
     or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if pg_catalog.cardinality(p_load_ids) > 200 then
    raise exception 'too_many';
  end if;
  return query
    select r.load_id, r.revenue_cents, r.lumper_cents, r.driver_pay_cents, r.driver_pay_settled, r.commission_cents,
           r.truck_cost_cents, r.cost_source, r.profit_cents, r.missing
      from public.load_profit_rows(p_org, coalesce(p_load_ids, '{}'::uuid[])) r;
end;
$$;

revoke all on function public.load_driver_pay(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.truck_cost_window(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.load_profit_rows(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.load_profit(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.load_profit(uuid, uuid[]) to authenticated;

-- ── 7. Reports ─────────────────────────────────────────────────────────────

-- 0011's report_loads with basis_cents: the charges RPM divides (all but lumper).
drop function public.report_loads(uuid, date, date);
create function public.report_loads(p_org uuid, p_from date, p_to date)
returns table (
  load_id uuid,
  delivered_on date,
  customer_id uuid,
  driver_id uuid,
  truck_id uuid,
  dispatcher_member_id uuid,
  total_cents bigint,
  linehaul_cents bigint,
  loaded_tenths bigint,
  empty_tenths bigint,
  on_time boolean,
  basis_cents bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id,
    (l.delivered_at at time zone o.timezone)::date,
    l.customer_id,
    l.driver_id,
    l.truck_id,
    l.dispatcher_member_id,
    coalesce(ch.total_cents, 0)::bigint,
    coalesce(ch.linehaul_cents, 0)::bigint,
    (l.loaded_mi * 10)::bigint,
    (l.empty_mi * 10)::bigint,
    case when ld.arrived_at is null or ld.appointment_end is null then null else ld.arrived_at <= ld.appointment_end end,
    coalesce(ch.basis_cents, 0)::bigint
  from public.report_period(p_org, p_from, p_to) b
  join public.organizations o on o.id = p_org
  join public.loads l
    on l.organization_id = p_org
   and l.status = 'delivered'
   and l.archived_at is null
   and l.delivered_at >= b.o_from
   and l.delivered_at < b.o_to
  left join lateral (
    select pg_catalog.sum(x.amount_cents) as total_cents,
           pg_catalog.sum(x.amount_cents) filter (where x.kind = 'linehaul') as linehaul_cents,
           pg_catalog.sum(x.amount_cents) filter (where x.kind <> 'lumper') as basis_cents
      from public.load_charges x
     where x.organization_id = p_org and x.load_id = l.id
  ) ch on true
  left join lateral (
    select s.arrived_at, s.appointment_end
      from public.load_stops s
     where s.organization_id = p_org and s.load_id = l.id and s.stop_type = 'delivery'
     order by s.sequence desc
     limit 1
  ) ld on true;
$$;

-- The TONU of the period's cancelled loads, by cancellation day: gross without a load and
-- without miles. Not for clients.
create function public.report_tonu(p_org uuid, p_from date, p_to date)
returns table (load_id uuid, cancelled_on date, customer_id uuid, driver_id uuid, truck_id uuid, dispatcher_member_id uuid, tonu_cents bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, (l.cancelled_at at time zone o.timezone)::date, l.customer_id, l.driver_id, l.truck_id, l.dispatcher_member_id, ch.cents
    from public.report_period(p_org, p_from, p_to) b
    join public.organizations o on o.id = p_org
    join public.loads l
      on l.organization_id = p_org
     and l.status = 'cancelled'
     and l.archived_at is null
     and l.imported_at is null
     and l.cancelled_at >= b.o_from
     and l.cancelled_at < b.o_to
    cross join lateral (
      select coalesce(pg_catalog.sum(x.amount_cents), 0)::bigint as cents from public.load_charges x
       where x.organization_id = p_org and x.load_id = l.id and x.kind = 'tonu'
    ) ch
   where ch.cents > 0;
$$;

-- 0028's report_summary: revenue includes tonu_cents; miles_revenue_cents is the RPM basis;
-- the cancelled figure leaves TONU out; trucks that delivered in the period.
drop function public.report_summary(uuid, date, date);
create function public.report_summary(p_org uuid, p_from date, p_to date)
returns table (
  loads int,
  revenue_cents bigint,
  linehaul_cents bigint,
  loaded_tenths bigint,
  miles_loads int,
  miles_revenue_cents bigint,
  empty_tenths bigint,
  empty_base_loaded_tenths bigint,
  empty_known int,
  on_time int,
  on_time_known int,
  cancelled_loads int,
  cancelled_cents bigint,
  tonu_cents bigint,
  trucks int
)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (
    select * from public.report_loads(p_org, p_from, p_to)
  ), c as (
    select l.id, (select pg_catalog.sum(x.amount_cents) from public.load_charges x where x.organization_id = p_org and x.load_id = l.id
                         and (x.kind <> 'tonu' or l.imported_at is not null)) as cents
      from public.report_period(p_org, p_from, p_to) b
      join public.loads l
        on l.organization_id = p_org
       and l.status = 'cancelled'
       and l.archived_at is null
       and l.cancelled_at >= b.o_from
       and l.cancelled_at < b.o_to
  ), t as (
    select coalesce(pg_catalog.sum(x.tonu_cents), 0) as cents from public.report_tonu(p_org, p_from, p_to) x
  )
  select
    (select pg_catalog.count(*) from r)::int,
    ((select coalesce(pg_catalog.sum(r.total_cents), 0) from r) + (select t.cents from t))::bigint,
    (select coalesce(pg_catalog.sum(r.linehaul_cents), 0) from r)::bigint,
    (select coalesce(pg_catalog.sum(r.loaded_tenths), 0) from r)::bigint,
    (select pg_catalog.count(*) from r where r.loaded_tenths > 0)::int,
    (select coalesce(pg_catalog.sum(r.basis_cents), 0) from r where r.loaded_tenths > 0)::bigint,
    (select coalesce(pg_catalog.sum(r.empty_tenths), 0) from r)::bigint,
    (select coalesce(pg_catalog.sum(r.loaded_tenths), 0) from r)::bigint,
    (select pg_catalog.count(*) from r where r.empty_tenths is not null)::int,
    (select pg_catalog.count(*) from r where r.on_time)::int,
    (select pg_catalog.count(*) from r where r.on_time is not null)::int,
    (select pg_catalog.count(*) from c where c.cents > 0)::int,
    (select coalesce(pg_catalog.sum(c.cents), 0) from c where c.cents > 0)::bigint,
    (select t.cents from t)::bigint,
    (select pg_catalog.count(distinct r.truck_id) from r)::int;
$$;

-- 0011's report_breakdown: TONU in revenue, RPM on the basis, empty miles, pending charges.
drop function public.report_breakdown(uuid, date, date, text);
create function public.report_breakdown(p_org uuid, p_from date, p_to date, p_by text)
returns table (
  key uuid,
  name text,
  inactive boolean,
  loads int,
  revenue_cents bigint,
  loaded_tenths bigint,
  miles_revenue_cents bigint,
  on_time int,
  on_time_known int,
  empty_tenths bigint,
  empty_known int,
  pending_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- The right first: a caller without it learns nothing, not even the choices.
  perform public.report_period(p_org, p_from, p_to);
  if p_by is null or p_by not in ('customer', 'driver', 'dispatcher', 'truck') then
    raise exception 'invalid_choice' using detail = 'by';
  end if;
  return query
    with u as (
      select x.load_id, x.customer_id, x.driver_id, x.truck_id, x.dispatcher_member_id, true as is_load, x.total_cents, x.basis_cents,
             x.loaded_tenths, x.empty_tenths, x.on_time
        from public.report_loads(p_org, p_from, p_to) x
      union all
      -- 0047: TONU of cancelled loads, gross only.
      select x.load_id, x.customer_id, x.driver_id, x.truck_id, x.dispatcher_member_id, false, x.tonu_cents, 0, null, null, null
        from public.report_tonu(p_org, p_from, p_to) x
      union all
      -- 0047: cancelled loads of the period with a TONU still pending.
      select l.id, l.customer_id, l.driver_id, l.truck_id, l.dispatcher_member_id, false, 0, 0, null, null, null
        from public.report_period(p_org, p_from, p_to) b
        join public.loads l
          on l.organization_id = p_org and l.status = 'cancelled' and l.archived_at is null
         and l.cancelled_at >= b.o_from and l.cancelled_at < b.o_to
       where exists (select 1 from public.load_pending_charges pc
                      where pc.organization_id = p_org and pc.load_id = l.id and pc.status = 'pending' and pc.kind = 'tonu')
         and not exists (select 1 from public.load_charges x
                          where x.organization_id = p_org and x.load_id = l.id and x.kind = 'tonu' and x.amount_cents > 0)
    ), r as (
      select x.*,
             case p_by when 'customer' then x.customer_id when 'driver' then x.driver_id
                       when 'dispatcher' then x.dispatcher_member_id else x.truck_id end as k,
             (select pg_catalog.sum(pc.amount_cents) from public.load_pending_charges pc
               where pc.organization_id = p_org and pc.load_id = x.load_id and pc.status = 'pending'
                 and (x.is_load or pc.kind = 'tonu')) as pending
        from u x
    ), g as (
      select r.k,
             (pg_catalog.count(*) filter (where r.is_load))::int as loads,
             coalesce(pg_catalog.sum(r.total_cents), 0)::bigint as revenue_cents,
             coalesce(pg_catalog.sum(r.loaded_tenths), 0)::bigint as loaded_tenths,
             coalesce(pg_catalog.sum(r.basis_cents) filter (where r.loaded_tenths > 0), 0)::bigint as miles_revenue_cents,
             (pg_catalog.count(*) filter (where r.on_time))::int as on_time,
             (pg_catalog.count(*) filter (where r.on_time is not null))::int as on_time_known,
             coalesce(pg_catalog.sum(r.empty_tenths), 0)::bigint as empty_tenths,
             (pg_catalog.count(*) filter (where r.is_load and r.empty_tenths is not null))::int as empty_known,
             coalesce(pg_catalog.sum(r.pending), 0)::bigint as pending_cents
        from r
       group by r.k
    )
    select g.k,
           case p_by
             when 'customer' then (select c.name from public.customers c where c.organization_id = p_org and c.id = g.k)
             when 'driver' then (select d.first_name || ' ' || d.last_name from public.drivers d where d.organization_id = p_org and d.id = g.k)
             when 'dispatcher' then (select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), nullif(pg_catalog.btrim(m.title), ''))
                                       from public.organization_members m
                                       left join public.profiles p on p.id = m.user_id
                                      where m.organization_id = p_org and m.id = g.k)
             else (select t.unit_number from public.trucks t where t.organization_id = p_org and t.id = g.k)
           end,
           (p_by = 'dispatcher' and g.k is not null
            and exists (select 1 from public.organization_members m where m.organization_id = p_org and m.id = g.k and not m.is_active)),
           g.loads, g.revenue_cents, g.loaded_tenths, g.miles_revenue_cents, g.on_time, g.on_time_known,
           g.empty_tenths, g.empty_known, g.pending_cents
      from g
     order by g.revenue_cents desc, g.k nulls last;
end;
$$;

-- 0011's report_trend with months and years, and TONU in revenue.
create or replace function public.report_trend(p_org uuid, p_from date, p_to date, p_bucket text)
returns table (bucket_start date, loads int, revenue_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.report_period(p_org, p_from, p_to);
  if p_bucket is null or p_bucket not in ('day', 'week', 'month', 'year') then
    raise exception 'invalid_choice' using detail = 'bucket';
  end if;
  return query
    select b.d, (pg_catalog.count(*) filter (where b.is_load))::int, coalesce(pg_catalog.sum(b.total_cents), 0)::bigint
      from (
        select case when p_bucket = 'day' then r.delivered_on else pg_catalog.date_trunc(p_bucket, r.delivered_on::timestamp)::date end as d,
               r.total_cents, r.is_load
          from (
            select x.delivered_on, x.total_cents, true as is_load from public.report_loads(p_org, p_from, p_to) x
            union all
            select x.cancelled_on, x.tonu_cents, false from public.report_tonu(p_org, p_from, p_to) x
          ) r
      ) b
     group by b.d
     order by b.d;
end;
$$;

-- 0011's stats_moved: the seven new kinds count in misc (Other charges).
create or replace function public.stats_moved(p_org uuid, p_from date, p_to date, p_by text)
returns table (
  day date,
  loads int,
  linehaul_cents bigint,
  fuel_surcharge_cents bigint,
  detention_cents bigint,
  lumper_cents bigint,
  storage_cents bigint,
  misc_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from timestamptz;
  v_to timestamptz;
  v_tz text;
begin
  select b.o_from, b.o_to into v_from, v_to from public.stats_period(p_org, p_from, p_to) b;
  if p_by is null or p_by not in ('delivered', 'picked_up') then
    raise exception 'invalid_choice' using detail = 'by';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  return query
    with m as (
      select l.id, l.delivered_at as ts
        from public.loads l
       where p_by = 'delivered'
         and l.organization_id = p_org
         and l.status = 'delivered'
         and l.archived_at is null
         and l.delivered_at >= v_from
         and l.delivered_at < v_to
      union all
      select l.id, s.departed_at
        from public.load_stops s
        join public.loads l on l.organization_id = p_org and l.id = s.load_id
       where p_by = 'picked_up'
         and s.organization_id = p_org
         and s.stop_type = 'pickup'
         and s.departed_at >= v_from
         and s.departed_at < v_to
         and l.status <> 'cancelled'
         and l.archived_at is null
         and s.sequence = (select pg_catalog.min(s2.sequence) from public.load_stops s2
                            where s2.organization_id = p_org and s2.load_id = s.load_id and s2.stop_type = 'pickup')
    )
    select (m.ts at time zone v_tz)::date,
           pg_catalog.count(*)::int,
           coalesce(pg_catalog.sum(ch.lh), 0)::bigint,
           coalesce(pg_catalog.sum(ch.fsc), 0)::bigint,
           coalesce(pg_catalog.sum(ch.det), 0)::bigint,
           coalesce(pg_catalog.sum(ch.lum), 0)::bigint,
           coalesce(pg_catalog.sum(ch.sto), 0)::bigint,
           coalesce(pg_catalog.sum(ch.misc), 0)::bigint
      from m
      left join lateral (
        select pg_catalog.sum(x.amount_cents) filter (where x.kind = 'linehaul') as lh,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'fuel_surcharge') as fsc,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'detention') as det,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'lumper') as lum,
               pg_catalog.sum(x.amount_cents) filter (where x.kind = 'storage') as sto,
               pg_catalog.sum(x.amount_cents) filter (where x.kind not in ('linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage')) as misc
          from public.load_charges x
         where x.organization_id = p_org and x.load_id = m.id
      ) ch on true
     group by 1
     order by 1;
end;
$$;

-- 0011's stats_weekly: per loaded mile on the RPM basis.
create or replace function public.stats_weekly(p_org uuid, p_from date, p_to date)
returns table (
  week_start date,
  load_type text,
  loads int,
  revenue_cents bigint,
  linehaul_cents bigint,
  loaded_tenths bigint,
  empty_tenths bigint,
  miles_revenue_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.stats_period(p_org, p_from, p_to);
  return query
    select (r.delivered_on - extract(dow from r.delivered_on)::int)::date,
           l.load_type,
           pg_catalog.count(*)::int,
           coalesce(pg_catalog.sum(r.total_cents), 0)::bigint,
           coalesce(pg_catalog.sum(r.linehaul_cents), 0)::bigint,
           coalesce(pg_catalog.sum(r.loaded_tenths), 0)::bigint,
           coalesce(pg_catalog.sum(r.empty_tenths), 0)::bigint,
           coalesce(pg_catalog.sum(r.basis_cents) filter (where r.loaded_tenths > 0), 0)::bigint
      from public.report_loads(p_org, p_from, p_to) r
      join public.loads l on l.organization_id = p_org and l.id = r.load_id
     group by 1, 2
     order by 1, 2;
end;
$$;

-- Commission and estimated profit of the period by dispatcher (null: none set): the delivered
-- loads and the TONU loads, never imported history (its card has no profit either: nothing is known of its costs).
-- profit_cents adds up the known ones; profit_unknown counts the rest.
create function public.report_dispatcher_money(p_org uuid, p_from date, p_to date)
returns table (member_id uuid, commission_cents bigint, profit_cents bigint, profit_unknown int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  perform public.report_period(p_org, p_from, p_to);
  if not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(u.id), '{}'::uuid[]) into v_ids
    from (select x.load_id as id
            from public.report_loads(p_org, p_from, p_to) x
            join public.loads l on l.organization_id = p_org and l.id = x.load_id and l.imported_at is null
          union all
          select x.load_id from public.report_tonu(p_org, p_from, p_to) x) u;
  return query
    select r.dispatcher_member_id,
           coalesce(pg_catalog.sum(r.commission_cents), 0)::bigint,
           pg_catalog.sum(r.profit_cents)::bigint,
           (pg_catalog.count(*) filter (where r.profit_cents is null))::int
      from public.load_profit_rows(p_org, v_ids) r
     group by r.dispatcher_member_id;
end;
$$;

revoke all on function public.report_loads(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_tonu(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_summary(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_breakdown(uuid, date, date, text) from public, anon, authenticated;
revoke all on function public.report_dispatcher_money(uuid, date, date) from public, anon, authenticated;
grant execute on function public.report_summary(uuid, date, date) to authenticated;
grant execute on function public.report_breakdown(uuid, date, date, text) to authenticated;
grant execute on function public.report_dispatcher_money(uuid, date, date) to authenticated;

-- ── 8. load_list: rate_basis_cents and pending_cents appended ──────────────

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
  tp.trip_number,
  -- 0047: appended; what RPM divides (all charges but lumper) and the charges not approved yet.
  coalesce(ch.rate_basis_cents, 0)::bigint as rate_basis_cents,
  coalesce(pc.pending_cents, 0)::bigint as pending_cents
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
         sum(x.amount_cents) filter (where x.kind = 'fuel_surcharge') as fuel_surcharge_cents,
         sum(x.amount_cents) filter (where x.kind <> 'lumper') as rate_basis_cents
    from public.load_charges x
   where x.organization_id = l.organization_id and x.load_id = l.id
) ch
cross join lateral (
  select sum(x.amount_cents) as pending_cents
    from public.load_pending_charges x
   where x.organization_id = l.organization_id and x.load_id = l.id and x.status = 'pending'
) pc
where l.archived_at is null
  and l.organization_id in (select public.module_org_ids('loads'));

-- ── 9. audit_required_rights: 0046's list plus the new actions ─────────────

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
      ('trip', 'actual_miles', 'loads', 'edit'),
      -- ── Charges and factoring (0047): src/lib/actions/pending-charges.ts behind assertModule("loads", "edit"),
      -- id = the load; src/lib/actions/accounting.ts behind assertModule("accounting", "edit") ──
      ('load', 'pending_add', 'loads', 'edit'), ('load', 'pending_approve', 'loads', 'edit'),
      ('load', 'pending_reject', 'loads', 'edit'),
      ('invoice', 'factor', 'accounting', 'edit'), ('invoice', 'unfactor', 'accounting', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- The replaced functions keep their rights; stated again so each definition stands on its own.
revoke all on function public.invoice_create(uuid, uuid, timestamptz, date) from public, anon, authenticated;
grant execute on function public.invoice_create(uuid, uuid, timestamptz, date) to authenticated;
revoke all on function public.invoice_void(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.invoice_void(uuid, uuid, timestamptz, text) to authenticated;
revoke all on function public.report_trend(uuid, date, date, text) from public, anon, authenticated;
grant execute on function public.report_trend(uuid, date, date, text) to authenticated;
revoke all on function public.stats_moved(uuid, date, date, text) from public, anon, authenticated;
grant execute on function public.stats_moved(uuid, date, date, text) to authenticated;
revoke all on function public.stats_weekly(uuid, date, date) from public, anon, authenticated;
grant execute on function public.stats_weekly(uuid, date, date) to authenticated;

-- ── 10. Self-tests inside this transaction ─────────────────────────────────

do $$
declare
  t text;
  v_failed boolean;
begin
  foreach t in array array['public.load_pending_charges', 'public.dispatcher_commission_terms'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', t, 'insert,update,delete,truncate,references,trigger') then
      raise exception '0047: a client privilege on %', t;
    end if;
  end loop;
  foreach t in array array[
    'public.pending_charge_add(uuid, uuid, text, bigint, text)', 'public.pending_charge_decide(uuid, uuid, boolean)',
    'public.invoice_factor(uuid, uuid, timestamptz, date, text, bigint, bigint)', 'public.invoice_unfactor(uuid, uuid, timestamptz, text)',
    'public.invoice_create(uuid, uuid, timestamptz, date)', 'public.invoice_void(uuid, uuid, timestamptz, text)',
    'public.commission_terms_add(uuid, uuid, numeric, date)', 'public.load_profit(uuid, uuid[])',
    'public.report_summary(uuid, date, date)', 'public.report_breakdown(uuid, date, date, text)',
    'public.report_trend(uuid, date, date, text)', 'public.report_dispatcher_money(uuid, date, date)',
    'public.stats_moved(uuid, date, date, text)', 'public.stats_weekly(uuid, date, date)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0047: wrong execute grants on %', t;
    end if;
  end loop;
  foreach t in array array[
    'public.lock_load_for_pending(uuid, uuid)', 'public.load_commission_cents(uuid, uuid)', 'public.load_driver_pay(uuid, uuid, uuid)',
    'public.truck_cost_window(uuid, uuid, date)', 'public.load_profit_rows(uuid, uuid[])', 'public.report_loads(uuid, date, date)',
    'public.report_tonu(uuid, date, date)', 'public.audit_required_rights(text, text)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0047: a client may execute %', t;
    end if;
  end loop;
  -- One signature each, security definer with an empty search_path.
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))
        and p.proname in ('lock_load_for_pending', 'pending_charge_add', 'pending_charge_decide', 'invoice_factor', 'invoice_unfactor',
                          'invoice_create', 'invoice_void', 'commission_terms_add', 'load_commission_cents', 'load_driver_pay',
                          'truck_cost_window', 'load_profit_rows', 'load_profit', 'report_loads', 'report_tonu', 'report_summary',
                          'report_breakdown', 'report_trend', 'report_dispatcher_money', 'stats_moved', 'stats_weekly')) <> 21
     or (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('lock_load_for_pending', 'pending_charge_add', 'pending_charge_decide', 'invoice_factor', 'invoice_unfactor',
                          'invoice_create', 'invoice_void', 'commission_terms_add', 'load_commission_cents', 'load_driver_pay',
                          'truck_cost_window', 'load_profit_rows', 'load_profit', 'report_loads', 'report_tonu', 'report_summary',
                          'report_breakdown', 'report_trend', 'report_dispatcher_money', 'stats_moved', 'stats_weekly')) <> 21 then
    raise exception '0047: a function has more than one signature or is not security definer';
  end if;
  -- Without a signed-in caller the money functions refuse.
  foreach t in array array[
    $q$select * from public.load_profit(gen_random_uuid(), '{}'::uuid[])$q$,
    $q$select * from public.report_dispatcher_money(gen_random_uuid(), '2030-01-01', '2030-01-31')$q$,
    $q$select public.commission_terms_add(gen_random_uuid(), gen_random_uuid(), 1, '2030-01-01')$q$] loop
    begin
      v_failed := false;
      execute t;
    exception when insufficient_privilege then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0047: answered without a caller: %', t;
    end if;
  end loop;
end $$;

commit;
