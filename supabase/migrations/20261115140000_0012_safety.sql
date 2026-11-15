-- 0012. Safety (Phase 7, docs/superpowers/specs/2026-11-15-phase-7-safety-design.md):
-- the room's dated papers beyond the ones master data already holds
-- (compliance_items), the accident log (accidents), one list of every paper
-- that expires (compliance_expirations), the accident list (accident_list),
-- and the real body of crew_compliance, which 0008 declares for the load
-- card's warnings and the load form's pickers.
--
-- Rights: both tables belong to the safety module: read with safety:view,
-- insert and update with safety:edit (the 0001 helpers). No delete: rows are
-- archived (archived_at). The two views have owner rights on purpose: a
-- safety viewer sees the names of drivers, trucks, trailers and loads without
-- the rights of those modules; each is gated on module_org_ids('safety')
-- (scripts/qa-rls.cases.mjs safetyViewsCase proves the gate). The Safety
-- forms' driver, truck and trailer pickers read safety_crew_options, an
-- owner-rights function with the same gate: id and label only.
--
-- Papers of a compliance item (src/lib/safety/model.ts lists the same kinds):
--   a driver's: mvr, drug_test, clearinghouse_query, annual_review, other;
--   a truck's or trailer's: insurance, ifta_decal, irp_cab_card, permit, other.
-- One live item per kind and owner, except `other`, which is named by its
-- title (required for `other`, absent otherwise). An item names exactly the
-- owner of its owner_type, in its own room (composite foreign keys).
--
-- Accidents: open until closed (closed_at and an optional closing note);
-- severity minor or major; preventable yes, no or undetermined (the default);
-- the damage estimate in integer cents.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

create table public.compliance_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  owner_type text not null check (owner_type in ('driver', 'truck', 'trailer')),
  driver_id uuid,
  truck_id uuid,
  trailer_id uuid,
  kind text not null,
  title text check (title = btrim(title) and length(title) between 1 and 60),
  expires_on date not null,
  note text check (length(note) <= 500),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint compliance_items_owner check (
    (owner_type = 'driver' and driver_id is not null and truck_id is null and trailer_id is null)
    or (owner_type = 'truck' and truck_id is not null and driver_id is null and trailer_id is null)
    or (owner_type = 'trailer' and trailer_id is not null and driver_id is null and truck_id is null)),
  constraint compliance_items_kind check (
    (owner_type = 'driver' and kind in ('mvr', 'drug_test', 'clearinghouse_query', 'annual_review', 'other'))
    or (owner_type in ('truck', 'trailer') and kind in ('insurance', 'ifta_decal', 'irp_cab_card', 'permit', 'other'))),
  constraint compliance_items_title check ((kind = 'other') = (title is not null)),
  constraint compliance_items_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint compliance_items_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint compliance_items_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id)
);

-- One live item per owner and kind (`other` excepted).
create unique index compliance_items_kind_active_key
  on public.compliance_items (organization_id, owner_type, coalesce(driver_id, truck_id, trailer_id), kind)
  where archived_at is null and kind <> 'other';
create index compliance_items_driver_idx on public.compliance_items (organization_id, driver_id) where driver_id is not null;
create index compliance_items_truck_idx on public.compliance_items (organization_id, truck_id) where truck_id is not null;
create index compliance_items_trailer_idx on public.compliance_items (organization_id, trailer_id) where trailer_id is not null;
create index compliance_items_expires_idx on public.compliance_items (organization_id, expires_on) where archived_at is null;

create table public.accidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  occurred_at timestamptz not null,
  driver_id uuid,
  truck_id uuid,
  trailer_id uuid,
  load_id uuid,
  city text check (city = btrim(city) and length(city) between 1 and 100),
  state text check (state is null or public.is_us_state(state)),
  description text not null check (description = btrim(description) and length(description) between 1 and 2000),
  severity text not null default 'minor' check (severity in ('minor', 'major')),
  dot_recordable boolean not null default false,
  injuries int not null default 0 check (injuries between 0 and 99),
  fatalities int not null default 0 check (fatalities between 0 and 99),
  tow_away boolean not null default false,
  citation_issued boolean not null default false,
  preventable text not null default 'undetermined' check (preventable in ('yes', 'no', 'undetermined')),
  damage_estimate_cents bigint check (damage_estimate_cents between 0 and 100000000000),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  closing_note text check (length(closing_note) <= 2000),
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint accidents_closed_at check ((status = 'closed') = (closed_at is not null)),
  constraint accidents_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint accidents_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint accidents_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id),
  constraint accidents_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id)
);

create index accidents_occurred_idx on public.accidents (organization_id, occurred_at);
create index accidents_driver_idx on public.accidents (organization_id, driver_id) where driver_id is not null;
create index accidents_truck_idx on public.accidents (organization_id, truck_id) where truck_id is not null;
create index accidents_trailer_idx on public.accidents (organization_id, trailer_id) where trailer_id is not null;
create index accidents_load_idx on public.accidents (organization_id, load_id) where load_id is not null;

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger compliance_items_set_updated_at
  before update on public.compliance_items
  for each row execute function public.set_updated_at();
create trigger compliance_items_prevent_org_change
  before update on public.compliance_items
  for each row execute function public.prevent_org_change();

create trigger accidents_set_updated_at
  before update on public.accidents
  for each row execute function public.set_updated_at();
create trigger accidents_prevent_org_change
  before update on public.accidents
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and policies ─────────────────────────────────────

alter table public.compliance_items enable row level security;
alter table public.accidents enable row level security;

create policy "compliance_items select" on public.compliance_items
  for select to authenticated
  using (organization_id in (select public.module_org_ids('safety')));
create policy "compliance_items insert" on public.compliance_items
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('safety')));
create policy "compliance_items update" on public.compliance_items
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('safety')))
  with check (organization_id in (select public.edit_org_ids('safety')));

create policy "accidents select" on public.accidents
  for select to authenticated
  using (organization_id in (select public.module_org_ids('safety')));
create policy "accidents insert" on public.accidents
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('safety')));
create policy "accidents update" on public.accidents
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('safety')))
  with check (organization_id in (select public.edit_org_ids('safety')));

-- ── 4. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id and timestamps out of client hands; an item's owner is
-- fixed once written; archived_at and the closing columns only by update.

revoke all on table public.compliance_items, public.accidents from public, anon, authenticated;

grant select on table public.compliance_items to authenticated;
grant insert (organization_id, owner_type, driver_id, truck_id, trailer_id, kind, title, expires_on, note)
  on table public.compliance_items to authenticated;
grant update (kind, title, expires_on, note, archived_at) on table public.compliance_items to authenticated;
grant all on table public.compliance_items to service_role;

grant select on table public.accidents to authenticated;
grant insert (organization_id, occurred_at, driver_id, truck_id, trailer_id, load_id, city, state, description, severity,
  dot_recordable, injuries, fatalities, tow_away, citation_issued, preventable, damage_estimate_cents, notes)
  on table public.accidents to authenticated;
grant update (occurred_at, driver_id, truck_id, trailer_id, load_id, city, state, description, severity,
  dot_recordable, injuries, fatalities, tow_away, citation_issued, preventable, damage_estimate_cents, notes,
  status, closed_at, closing_note, archived_at)
  on table public.accidents to authenticated;
grant all on table public.accidents to service_role;

-- ── 5. The crew's papers on loads (declared in 0008) ───────────────────────
-- The live compliance items of one driver, truck or trailer of room p_org,
-- soonest first: [{kind, title, expires_on}]; [] without an owner. For a
-- loads viewer (load_list, load_form_options) or a safety viewer of p_org;
-- anyone else gets [] (no error, so a view row never fails on it).
create or replace function public.crew_compliance(p_org uuid, p_owner_type text, p_owner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', c.kind, 'title', c.title, 'expires_on', c.expires_on)
                                       order by c.expires_on, c.kind, c.id), '[]'::jsonb)
    from public.compliance_items c
   where p_owner_id is not null
     and c.organization_id = p_org
     and c.archived_at is null
     and c.owner_type = p_owner_type
     and case p_owner_type when 'driver' then c.driver_id when 'truck' then c.truck_id else c.trailer_id end = p_owner_id
     and (p_org in (select public.module_org_ids('loads')) or p_org in (select public.module_org_ids('safety')));
$$;
-- The view load_list calls it as its reader (0008), so readers keep execute; the gate is inside.
revoke all on function public.crew_compliance(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.crew_compliance(uuid, text, uuid) to authenticated, service_role;

-- ── 5b. The Safety forms' pickers ──────────────────────────────────────────
-- The drivers (not archived, not terminated), trucks and trailers (not
-- archived) of room p_org that a compliance item or an accident may name, for
-- a safety viewer of p_org who may have none of the drivers, trucks or
-- trailers rights: the type, the id, the label (a driver "First Last ·
-- number", a unit its number) and the key the pickers sort by (a driver's
-- "Last First", a unit's number). Nothing else of those tables. Anyone
-- without safety:view in p_org: forbidden (42501).
create or replace function public.safety_crew_options(p_org uuid)
returns table (owner_type text, id uuid, label text, sort_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('safety'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select 'driver'::text, d.id, d.first_name || ' ' || d.last_name || ' · ' || d.driver_number, d.last_name || ' ' || d.first_name
      from public.drivers d
     where d.organization_id = p_org and d.archived_at is null and d.status <> 'terminated'
    union all
    select 'truck'::text, t.id, t.unit_number, t.unit_number
      from public.trucks t
     where t.organization_id = p_org and t.archived_at is null
    union all
    select 'trailer'::text, r.id, r.unit_number, r.unit_number
      from public.trailers r
     where r.organization_id = p_org and r.archived_at is null;
end;
$$;
revoke all on function public.safety_crew_options(uuid) from public, anon, authenticated;
grant execute on function public.safety_crew_options(uuid) to authenticated, service_role;

-- ── 6. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose (see the header); security_barrier so no caller
-- filter is evaluated before the room gate.

-- Every dated paper of the room's live drivers (not terminated), trucks and
-- trailers: the master-data dates (CDL, medical card; annual inspection,
-- registration) and the live compliance items. A master-data paper's id is
-- derived from its owner and kind (stable, uuid-shaped); an item's is its own
-- (item_id too). The state (expired, expiring, ok) is the screen's, from
-- todayIn(room zone) (src/lib/safety/expirations.ts).
create view public.compliance_expirations with (security_invoker = false, security_barrier = true) as
select x.*
from (
  select pg_catalog.md5('driver:' || d.id::text || ':cdl')::uuid as id, d.organization_id, 'record'::text as source, null::uuid as item_id,
         'driver'::text as owner_type, d.id as owner_id, d.first_name || ' ' || d.last_name as owner_name, d.driver_number as owner_number,
         'cdl'::text as kind, null::text as title, d.cdl_expires_on as expires_on, null::text as note, null::timestamptz as updated_at
    from public.drivers d
   where d.archived_at is null and d.status <> 'terminated' and d.cdl_expires_on is not null
  union all
  select pg_catalog.md5('driver:' || d.id::text || ':medical_card')::uuid, d.organization_id, 'record', null,
         'driver', d.id, d.first_name || ' ' || d.last_name, d.driver_number,
         'medical_card', null, d.medical_card_expires_on, null, null
    from public.drivers d
   where d.archived_at is null and d.status <> 'terminated' and d.medical_card_expires_on is not null
  union all
  select pg_catalog.md5('truck:' || t.id::text || ':annual_inspection')::uuid, t.organization_id, 'record', null,
         'truck', t.id, t.unit_number, t.unit_number,
         'annual_inspection', null, t.annual_inspection_expires_on, null, null
    from public.trucks t
   where t.archived_at is null and t.annual_inspection_expires_on is not null
  union all
  select pg_catalog.md5('truck:' || t.id::text || ':registration')::uuid, t.organization_id, 'record', null,
         'truck', t.id, t.unit_number, t.unit_number,
         'registration', null, t.registration_expires_on, null, null
    from public.trucks t
   where t.archived_at is null and t.registration_expires_on is not null
  union all
  select pg_catalog.md5('trailer:' || r.id::text || ':annual_inspection')::uuid, r.organization_id, 'record', null,
         'trailer', r.id, r.unit_number, r.unit_number,
         'annual_inspection', null, r.annual_inspection_expires_on, null, null
    from public.trailers r
   where r.archived_at is null and r.annual_inspection_expires_on is not null
  union all
  select pg_catalog.md5('trailer:' || r.id::text || ':registration')::uuid, r.organization_id, 'record', null,
         'trailer', r.id, r.unit_number, r.unit_number,
         'registration', null, r.registration_expires_on, null, null
    from public.trailers r
   where r.archived_at is null and r.registration_expires_on is not null
  union all
  select c.id, c.organization_id, 'item', c.id,
         c.owner_type, coalesce(c.driver_id, c.truck_id, c.trailer_id),
         coalesce(d.first_name || ' ' || d.last_name, t.unit_number, r.unit_number),
         coalesce(d.driver_number, t.unit_number, r.unit_number),
         c.kind, c.title, c.expires_on, c.note, c.updated_at
    from public.compliance_items c
    left join public.drivers d on d.organization_id = c.organization_id and d.id = c.driver_id
    left join public.trucks t on t.organization_id = c.organization_id and t.id = c.truck_id
    left join public.trailers r on r.organization_id = c.organization_id and r.id = c.trailer_id
   where c.archived_at is null
     and case c.owner_type
           when 'driver' then d.archived_at is null and d.status <> 'terminated'
           when 'truck' then t.archived_at is null
           else r.archived_at is null
         end
) x
where x.organization_id in (select public.module_org_ids('safety'));

-- The accident log with the names of its driver, truck, trailer and load.
-- Columns one by one (not a.*), so a later `create or replace view` can append.
create view public.accident_list with (security_invoker = false, security_barrier = true) as
select
  a.id,
  a.organization_id,
  a.occurred_at,
  a.driver_id,
  a.truck_id,
  a.trailer_id,
  a.load_id,
  a.city,
  a.state,
  a.description,
  a.severity,
  a.dot_recordable,
  a.injuries,
  a.fatalities,
  a.tow_away,
  a.citation_issued,
  a.preventable,
  a.damage_estimate_cents,
  a.status,
  a.closed_at,
  a.closing_note,
  a.notes,
  a.archived_at,
  a.created_at,
  a.updated_at,
  d.first_name || ' ' || d.last_name as driver_name,
  d.driver_number,
  t.unit_number as truck_unit,
  tr.unit_number as trailer_unit,
  l.load_number
from public.accidents a
left join public.drivers d on d.organization_id = a.organization_id and d.id = a.driver_id
left join public.trucks t on t.organization_id = a.organization_id and t.id = a.truck_id
left join public.trailers tr on tr.organization_id = a.organization_id and tr.id = a.trailer_id
left join public.loads l on l.organization_id = a.organization_id and l.id = a.load_id
where a.organization_id in (select public.module_org_ids('safety'));

revoke all on table public.compliance_expirations, public.accident_list from public, anon, authenticated;
grant select on table public.compliance_expirations, public.accident_list to authenticated;
grant select on table public.compliance_expirations, public.accident_list to service_role;

-- ── 7. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_driver uuid;
  v_truck uuid;
  v_failed boolean;
begin
  foreach t in array array['public.compliance_items', 'public.accidents', 'public.compliance_expirations', 'public.accident_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0012: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0012: authenticated may delete %', t;
    end if;
  end loop;
  foreach t in array array['public.compliance_expirations', 'public.accident_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update') then
      raise exception '0012: authenticated may write the view %', t;
    end if;
  end loop;
  foreach t in array array['public.compliance_items', 'public.accidents'] loop
    foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
      if has_column_privilege('authenticated', t, r, 'update') then
        raise exception '0012: authenticated may update %.%', t, r;
      end if;
    end loop;
    foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
      if has_column_privilege('authenticated', t, r, 'insert') then
        raise exception '0012: authenticated may insert %.%', t, r;
      end if;
    end loop;
  end loop;
  foreach r in array array['owner_type', 'driver_id', 'truck_id', 'trailer_id'] loop
    if has_column_privilege('authenticated', 'public.compliance_items', r, 'update') then
      raise exception '0012: authenticated may move a compliance item to another owner (%)', r;
    end if;
  end loop;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crew_compliance') <> 1
     or not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crew_compliance'
                     and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0012: crew_compliance is not one security definer function with search_path = ''''';
  end if;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'safety_crew_options') <> 1
     or not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'safety_crew_options'
                     and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0012: safety_crew_options is not one security definer function with search_path = ''''';
  end if;
  if has_function_privilege('anon', 'public.safety_crew_options(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.safety_crew_options(uuid)', 'execute') then
    raise exception '0012: wrong execute grants on safety_crew_options';
  end if;

  -- Behaviour, rolled back below: the rules of an item and the expirations list.
  insert into public.organizations (name) values ('0012 self-test') returning id into v_org;
  insert into public.drivers (organization_id, driver_number, first_name, last_name, cdl_expires_on)
    values (v_org, 'ST-1', 'Self', 'Test', '2030-01-01') returning id into v_driver;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_truck;
  insert into public.compliance_items (organization_id, owner_type, driver_id, kind, expires_on) values (v_org, 'driver', v_driver, 'mvr', '2030-02-01');
  foreach t in array array[
    -- a second live MVR of the same driver
    format($q$insert into public.compliance_items (organization_id, owner_type, driver_id, kind, expires_on) values (%L, 'driver', %L, 'mvr', '2031-01-01')$q$, v_org, v_driver),
    -- a unit's paper on a driver
    format($q$insert into public.compliance_items (organization_id, owner_type, driver_id, kind, expires_on) values (%L, 'driver', %L, 'insurance', '2031-01-01')$q$, v_org, v_driver),
    -- the owner of another type
    format($q$insert into public.compliance_items (organization_id, owner_type, truck_id, kind, expires_on) values (%L, 'driver', %L, 'mvr', '2031-01-01')$q$, v_org, v_truck),
    -- other without a title
    format($q$insert into public.compliance_items (organization_id, owner_type, truck_id, kind, expires_on) values (%L, 'truck', %L, 'other', '2031-01-01')$q$, v_org, v_truck),
    -- closed without a time
    format($q$insert into public.accidents (organization_id, occurred_at, description, status) values (%L, now(), 'x', 'closed')$q$, v_org)] loop
    begin
      v_failed := false;
      execute t;
    exception when unique_violation or check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0012 behaviour: accepted %', t;
    end if;
  end loop;
  insert into public.compliance_items (organization_id, owner_type, truck_id, kind, title, expires_on) values (v_org, 'truck', v_truck, 'other', 'Hazmat permit', '2030-03-01');
  insert into public.compliance_items (organization_id, owner_type, truck_id, kind, title, expires_on) values (v_org, 'truck', v_truck, 'other', 'Oversize permit', '2030-04-01');
  if (select pg_catalog.count(*) from public.compliance_expirations x where x.organization_id = v_org) <> 0 then
    raise exception '0012 behaviour: compliance_expirations answered without a safety viewer';
  end if;
  delete from public.compliance_items where organization_id = v_org;
  delete from public.accidents where organization_id = v_org;
  delete from public.trucks where organization_id = v_org;
  delete from public.drivers where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
