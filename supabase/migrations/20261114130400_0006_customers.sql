-- 0006. Customers (spec 5.6 "Компания"): the brokers and shippers the carrier
-- hauls for.
--
-- Rights: read with customers:view, insert and update with customers:edit (the
-- 0001 helpers). No delete: a customer is archived (archived_at) and restored.
-- MC numbers are stored as digits only and are unique per room among
-- non-archived customers, leading zeros ignored ("0451230" = "451230"), so restoring a customer whose MC number was reused
-- fails with 23505 on customers_mc_number_active_key. Loads (Phase 2) point at
-- a customer through (organization_id, customer_id), hence unique (organization_id, id).

begin;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (name = btrim(name) and length(name) between 1 and 200),
  status text not null default 'active' check (status in ('active', 'prospect', 'inactive', 'do_not_use')),
  -- FMCSA docket and USDOT numbers, digits only (the app strips "MC-" / "USDOT").
  mc_number text check (mc_number ~ '^\d{1,8}$'),
  dot_number text check (dot_number ~ '^\d{1,8}$'),
  contact_name text check (length(contact_name) <= 100),
  phone text check (phone ~ '^\+1[2-9]\d{2}[2-9]\d{6}$'),
  email text check (length(email) <= 200 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  billing_email text check (length(billing_email) <= 200 and billing_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  address_line1 text check (length(address_line1) <= 200),
  city text check (length(city) <= 100),
  state text check (state is null or public.is_us_state(state)),
  zip text check (zip ~ '^\d{5}(-\d{4})?$'),
  payment_terms_days int not null default 30 check (payment_terms_days between 0 and 180),
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of composite foreign keys (organization_id, customer_id) from later tables (loads).
  unique (organization_id, id)
);

-- A docket number is a number: "0451230" and "451230" are the same MC, so the
-- key ignores leading zeros while the stored form stays as entered.
create unique index customers_mc_number_active_key
  on public.customers (organization_id, ltrim(mc_number, '0')) where archived_at is null and mc_number is not null;
-- The list's default order (name) within a room.
create index customers_organization_id_name_idx on public.customers (organization_id, name);

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger customers_set_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();
create trigger customers_prevent_org_change
  before update on public.customers
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and policies ─────────────────────────────────────

alter table public.customers enable row level security;

create policy "customers select" on public.customers
  for select to authenticated
  using (organization_id in (select public.module_org_ids('customers')));
create policy "customers insert" on public.customers
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('customers')));
create policy "customers update" on public.customers
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('customers')))
  with check (organization_id in (select public.edit_org_ids('customers')));

-- ── 4. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id and timestamps out of client hands; archived_at only by update.

revoke all on table public.customers from public, anon, authenticated;
grant select on table public.customers to authenticated;
grant insert (organization_id, name, status, mc_number, dot_number, contact_name, phone, email,
  billing_email, address_line1, city, state, zip, payment_terms_days, notes) on table public.customers to authenticated;
grant update (name, status, mc_number, dot_number, contact_name, phone, email,
  billing_email, address_line1, city, state, zip, payment_terms_days, notes, archived_at) on table public.customers to authenticated;
grant all on table public.customers to service_role;

-- ── 5. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  r text;
begin
  if has_table_privilege('anon', 'public.customers', 'select,insert,update,delete,truncate,references,trigger') then
    raise exception '0006: anon has a privilege on customers';
  end if;
  if has_table_privilege('authenticated', 'public.customers', 'delete,truncate,references,trigger') then
    raise exception '0006: authenticated may delete customers';
  end if;
  foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.customers', r, 'update') then
      raise exception '0006: authenticated may update customers.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
    if has_column_privilege('authenticated', 'public.customers', r, 'insert') then
      raise exception '0006: authenticated may insert customers.%', r;
    end if;
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.customers'::regclass and contype = 'u'
      and conkey = array[
        (select attnum from pg_attribute where attrelid = 'public.customers'::regclass and attname = 'organization_id'),
        (select attnum from pg_attribute where attrelid = 'public.customers'::regclass and attname = 'id')
      ]::int2[]
  ) then
    raise exception '0006: customers needs unique (organization_id, id) for composite references';
  end if;
end $$;

commit;
