-- 0005. Equipment assignments (spec 5.6 "Парк"): which driver holds which
-- truck or trailer, from when to when. The current truck and trailer of a
-- driver are read from the open rows (ended_at is null), never stored twice.
--
-- Rules held by the database, so they hold under concurrent use and against
-- direct API calls, not only through the screens:
--   * at most one open row per driver and asset type, and per truck and per
--     trailer (partial unique indexes *_open_key);
--   * history is append-only for clients: no delete, no change of any column
--     except closing an open row; the guard sets the end itself from the
--     database's clock (any posted ended_at is replaced), and the start of a
--     new row too, so a client can neither back-date nor forward-date;
--   * terminating or archiving a driver, or archiving a unit, closes its open
--     rows (statement-level after-update triggers on drivers, trucks, trailers);
--   * a new open row needs an active, non-archived driver and a live unit of
--     the same room (composite foreign keys; assign_equipment and the guard).
--
-- Rights: rows are read with drivers:view (every row), trucks:view (truck
-- rows) or trailers:view (trailer rows); written with drivers:edit only. The
-- unit itself must be visible to the writer (trucks or trailers view): an
-- invisible unit is not_found, as in any other room.
--
-- Writers. Clients call assign_equipment() and release_equipment(); both are
-- SECURITY INVOKER (RLS and column grants apply to the caller) and take the
-- room explicitly: a driver, unit or assignment outside p_organization_id is
-- not_found, and the edit right is checked for that room (edit_org_ids).
-- The guard equipment_assignments_guard() is active only when current_user is
-- 'authenticated', i.e. for client statements, whether issued by the invoker
-- RPCs or directly through PostgREST. By design it does not apply to:
--   * SECURITY DEFINER functions (the release triggers below run as the owner,
--     postgres), whose statements see current_user = postgres;
--   * the service role (current_user = service_role): the seed inserts history
--     rows with explicit dates and closes them as it likes;
--   * migrations and referential actions.
-- The guard itself is SECURITY INVOKER, so current_user inside it is the role
-- of the statement that fired it.
--
-- Moments: started_at and ended_at written by this migration's code are
-- clock_timestamp() read after the locks, not now() (the transaction's start):
-- a writer that waited for a lock must not close a row with an end earlier
-- than that row's start, which another transaction wrote meanwhile (found by
-- the take-over race in qa-rls). Closing uses greatest(clock, started_at) so a
-- row seeded with a future start still closes. A row closed and the row that
-- replaces it in one assign get ends and starts microseconds apart. A direct
-- client close goes through the guard, which overwrites the posted end with
-- the same expression: every writer closes rows on the database's one clock.
--
-- Lock order (the same in every function and trigger of this migration, so no
-- deadlock can arise between them):
--   1. driver rows (assign/release: select ... for update; driver exit: the
--      UPDATE of drivers itself);
--   2. advisory transaction locks on asset ids,
--      pg_advisory_xact_lock(hashtextextended(<asset id>::text, 0)), taken in
--      ascending key order when there are several; every writer in this
--      migration's functions and triggers holds the lock of each unit whose
--      rows it changes (assign: the new unit and the unit the driver gives up;
--      take-over: the unit; release: the unit; driver exit: every unit the
--      driver holds; unit archive: every archived unit). A direct client UPDATE
--      (a hand-made close) takes no advisory lock;
--   3. assignment rows (update / insert).
-- A unit archive locks the unit's row (its own UPDATE) before step 2; nobody
-- holding an advisory lock waits for a unit row (an assignment's foreign key
-- check takes FOR KEY SHARE, which an archive's FOR NO KEY UPDATE does not
-- block), so that does not form a cycle. Row locks on assets are not used:
-- they would need the UPDATE policy of trucks/trailers, i.e. trucks:edit, which
-- the write rule (drivers:edit) does not demand.
-- What guarantees what: the one-open-row rules (the *_open_key indexes) and
-- non-overlapping periods (the *_period_excl exclusion constraints, fix round 2)
-- hold by themselves, for every role and in any order of writers. The locks
-- exist so that callers of the functions get a stable code (asset_taken,
-- driver_inactive, asset_archived, not_found) instead of a constraint error,
-- and so that no two of this migration's writers deadlock.
--
-- A direct client UPDATE of equipment_assignments takes its row locks without
-- the advisory lock (a before-update trigger runs after the row is locked), so
-- a hand-crafted multi-row close racing a multi-unit archive can be aborted by
-- the deadlock detector (40P01); the app never issues such a statement, and the
-- open-row rules hold either way.
--
-- The release triggers act on the transition only (old and new transition
-- tables): a unit whose archived_at goes from null to a value, a driver whose
-- status becomes terminated or whose archived_at goes from null to a value.
-- Such a unit is locked even when nobody holds it, so an assign racing the
-- archive sees it; an update of an already archived unit or driver takes no
-- lock and closes nothing.

begin;

-- btree_gist: equality on uuid and text inside a GiST exclusion constraint.
-- Supabase keeps extensions in schema "extensions" (supabase/config.toml lists
-- it in extra_search_path); this is the first extension a migration creates.
create extension if not exists btree_gist with schema extensions;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.equipment_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  asset_type text not null check (asset_type in ('truck', 'trailer')),
  truck_id uuid,
  trailer_id uuid,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  note text check (note is null or (length(note) between 1 and 500 and note = btrim(note))),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Exactly the id that matches asset_type is set.
  constraint equipment_assignments_asset_matches_type check (
    (asset_type = 'truck' and truck_id is not null and trailer_id is null)
    or (asset_type = 'trailer' and trailer_id is not null and truck_id is null)
  ),
  constraint equipment_assignments_period check (ended_at is null or ended_at >= started_at),
  constraint equipment_assignments_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint equipment_assignments_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint equipment_assignments_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id)
);

create unique index equipment_assignments_driver_open_key
  on public.equipment_assignments (driver_id, asset_type) where ended_at is null;
create unique index equipment_assignments_truck_open_key
  on public.equipment_assignments (truck_id) where ended_at is null;
create unique index equipment_assignments_trailer_open_key
  on public.equipment_assignments (trailer_id) where ended_at is null;
-- History of a driver, a truck, a trailer: newest first.
create index equipment_assignments_driver_idx on public.equipment_assignments (organization_id, driver_id, started_at desc);
create index equipment_assignments_truck_idx on public.equipment_assignments (organization_id, truck_id, started_at desc) where truck_id is not null;
create index equipment_assignments_trailer_idx on public.equipment_assignments (organization_id, trailer_id, started_at desc) where trailer_id is not null;

-- Periods never overlap: per truck, per trailer, and per driver and asset type.
-- tstzrange(started_at, ended_at) is half-open: a period ending at t and the
-- next starting at t touch without overlapping; an open row runs to infinity;
-- a zero-length period is empty and overlaps nothing. These hold for every role
-- (the service key too) and whatever order concurrent writers run in; the
-- *_open_key indexes above stay (the brief names them, the error mapping reads them).
alter table public.equipment_assignments
  add constraint equipment_assignments_truck_period_excl
    exclude using gist (truck_id with =, tstzrange(started_at, ended_at) with &&) where (truck_id is not null),
  add constraint equipment_assignments_trailer_period_excl
    exclude using gist (trailer_id with =, tstzrange(started_at, ended_at) with &&) where (trailer_id is not null),
  add constraint equipment_assignments_driver_type_period_excl
    exclude using gist (driver_id with =, asset_type with =, tstzrange(started_at, ended_at) with &&);

-- ── 2. Guard (clients only) ────────────────────────────────────────────────

create or replace function public.equipment_assignments_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_driver_archived timestamptz;
  v_asset uuid;
  v_asset_archived timestamptz;
begin
  -- Definer functions (current_user = their owner), the service role and migrations pass.
  if current_user is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'assignment_append_only' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    -- The author is a fact of the moment of writing, not a posted value (the start: below, under the locks).
    new.ended_at := null;
    new.created_by := public.verified_uid();
    -- A mismatched type and id: the check constraint refuses the row with 23514.
    if not ((new.asset_type = 'truck' and new.truck_id is not null and new.trailer_id is null)
            or (new.asset_type = 'trailer' and new.trailer_id is not null and new.truck_id is null)) then
      new.started_at := pg_catalog.clock_timestamp();
      return new;
    end if;
    -- A new open row needs an active driver and a live unit, also for a direct insert.
    -- Same lock order as assign_equipment (re-entrant when called from it): driver row, then the unit.
    select d.status, d.archived_at into v_status, v_driver_archived
      from public.drivers d
     where d.id = new.driver_id and d.organization_id = new.organization_id
       for update;
    if not found then
      raise exception 'not_found';
    end if;
    if v_status = 'terminated' or v_driver_archived is not null then
      raise exception 'driver_inactive';
    end if;
    v_asset := coalesce(new.truck_id, new.trailer_id);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_asset::text, 0));
    if new.asset_type = 'truck' then
      select t.archived_at into v_asset_archived from public.trucks t
       where t.id = new.truck_id and t.organization_id = new.organization_id;
    else
      select t.archived_at into v_asset_archived from public.trailers t
       where t.id = new.trailer_id and t.organization_id = new.organization_id;
    end if;
    if not found then
      raise exception 'not_found';
    end if;
    if v_asset_archived is not null then
      raise exception 'asset_archived';
    end if;
    new.started_at := pg_catalog.clock_timestamp();
    return new;
  end if;

  -- UPDATE: only closing an open row, at the database's clock. Compare with IS DISTINCT FROM: `<>` with a NULL is NULL.
  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.driver_id is distinct from old.driver_id
     or new.asset_type is distinct from old.asset_type
     or new.truck_id is distinct from old.truck_id
     or new.trailer_id is distinct from old.trailer_id
     or new.started_at is distinct from old.started_at
     or new.created_by is distinct from old.created_by
     or new.note is distinct from old.note
     or new.created_at is distinct from old.created_at then
    raise exception 'assignment_immutable' using errcode = '42501';
  end if;
  if old.ended_at is not null then
    raise exception 'already_closed';
  end if;
  if new.ended_at is null then
    return new; -- an open row stays open: nothing changes
  end if;
  -- The database, not the client, decides when a row closes: whatever end was sent (past,
  -- future, the client's own clock) is replaced by the database's clock, the same expression
  -- every other writer uses, so periods never overlap and nothing is back- or forward-dated.
  new.ended_at := greatest(pg_catalog.clock_timestamp(), old.started_at);
  return new;
end;
$$;

-- ── 3. Standard triggers ───────────────────────────────────────────────────

create trigger equipment_assignments_guard
  before insert or update or delete on public.equipment_assignments
  for each row execute function public.equipment_assignments_guard();
create trigger equipment_assignments_set_updated_at
  before update on public.equipment_assignments
  for each row execute function public.set_updated_at();
create trigger equipment_assignments_prevent_org_change
  before update on public.equipment_assignments
  for each row execute function public.prevent_org_change();

-- ── 4. Row level security and policies ─────────────────────────────────────

alter table public.equipment_assignments enable row level security;

create policy "equipment_assignments select" on public.equipment_assignments
  for select to authenticated
  using (
    organization_id in (select public.module_org_ids('drivers'))
    or (asset_type = 'truck' and organization_id in (select public.module_org_ids('trucks')))
    or (asset_type = 'trailer' and organization_id in (select public.module_org_ids('trailers')))
  );
create policy "equipment_assignments insert" on public.equipment_assignments
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('drivers')));
create policy "equipment_assignments update" on public.equipment_assignments
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('drivers')))
  with check (organization_id in (select public.edit_org_ids('drivers')));

-- ── 5. Table privileges ────────────────────────────────────────────────────
-- Inserts name the business columns only (started_at, ended_at and created_by
-- are set by the guard); the only update is ended_at; no delete.

revoke all on table public.equipment_assignments from public, anon, authenticated;
grant select on table public.equipment_assignments to authenticated;
grant insert (organization_id, driver_id, asset_type, truck_id, trailer_id, note)
  on table public.equipment_assignments to authenticated;
grant update (ended_at) on table public.equipment_assignments to authenticated;
grant all on table public.equipment_assignments to service_role;

-- ── 6. assign_equipment / release_equipment ────────────────────────────────

-- Gives `p_asset_id` (a truck or a trailer of room p_organization_id) to the
-- driver. Returns the open row's id. Idempotent: when the driver already holds
-- the unit, returns that row unchanged. Closes the driver's open row of the
-- same type. If another driver holds the unit: with p_take_over that row is
-- closed, otherwise asset_taken. Raises (message = code): forbidden (42501),
-- invalid_input (22023), not_found, driver_inactive, asset_archived, asset_taken.
create or replace function public.assign_equipment(
  p_organization_id uuid,
  p_driver_id uuid,
  p_asset_type text,
  p_asset_id uuid,
  p_take_over boolean default false,
  p_note text default null
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_driver_archived timestamptz;
  v_asset_archived timestamptz;
  v_own_id uuid;
  v_own_asset uuid;
  v_holder_id uuid;
  v_holder_driver uuid;
  v_key bigint;
  v_id uuid;
begin
  if public.verified_uid() is null
     or p_organization_id is null
     or p_organization_id not in (select public.edit_org_ids('drivers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_asset_type is null or p_asset_type not in ('truck', 'trailer') or p_driver_id is null or p_asset_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 1. The driver row.
  select d.status, d.archived_at into v_status, v_driver_archived
    from public.drivers d
   where d.id = p_driver_id and d.organization_id = p_organization_id
     for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_status = 'terminated' or v_driver_archived is not null then
    raise exception 'driver_inactive';
  end if;

  -- The unit must exist in this room and be visible to the caller (RLS).
  if p_asset_type = 'truck' then
    perform 1 from public.trucks t where t.id = p_asset_id and t.organization_id = p_organization_id;
  else
    perform 1 from public.trailers t where t.id = p_asset_id and t.organization_id = p_organization_id;
  end if;
  if not found then
    raise exception 'not_found';
  end if;

  -- The unit the driver gives up. While we hold the driver row, the driver's
  -- open row of this type can be closed by others (take-over, archive) but not
  -- replaced: a new one needs this lock.
  select coalesce(e.truck_id, e.trailer_id) into v_own_asset
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.driver_id = p_driver_id
     and e.asset_type = p_asset_type and e.ended_at is null;

  -- 2. Advisory locks: the new unit and the given-up one, in ascending key order.
  for v_key in
    select distinct k
      from pg_catalog.unnest(array[
             pg_catalog.hashtextextended(p_asset_id::text, 0),
             pg_catalog.hashtextextended(v_own_asset::text, 0)
           ]) as k
     where k is not null
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;

  -- Under the locks, read again (each statement sees what committed before it).
  if p_asset_type = 'truck' then
    select t.archived_at into v_asset_archived from public.trucks t where t.id = p_asset_id and t.organization_id = p_organization_id;
  else
    select t.archived_at into v_asset_archived from public.trailers t where t.id = p_asset_id and t.organization_id = p_organization_id;
  end if;
  if not found then
    raise exception 'not_found';
  end if;
  if v_asset_archived is not null then
    raise exception 'asset_archived';
  end if;

  select e.id, coalesce(e.truck_id, e.trailer_id) into v_own_id, v_own_asset
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.driver_id = p_driver_id
     and e.asset_type = p_asset_type and e.ended_at is null;
  if v_own_asset = p_asset_id then
    return v_own_id;
  end if;

  select e.id, e.driver_id into v_holder_id, v_holder_driver
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.ended_at is null
     and e.asset_type = p_asset_type
     and (case when p_asset_type = 'truck' then e.truck_id else e.trailer_id end) = p_asset_id;
  if v_holder_id is not null then
    if not coalesce(p_take_over, false) then
      raise exception 'asset_taken';
    end if;
    -- 3. Rows.
    update public.equipment_assignments e set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
     where e.id = v_holder_id and e.ended_at is null;
  end if;

  if v_own_id is not null then
    update public.equipment_assignments e set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
     where e.id = v_own_id and e.ended_at is null;
  end if;

  insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id, trailer_id, note)
  values (
    p_organization_id,
    p_driver_id,
    p_asset_type,
    case when p_asset_type = 'truck' then p_asset_id end,
    case when p_asset_type = 'trailer' then p_asset_id end,
    p_note
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Closes an open assignment of room p_organization_id now. Raises forbidden
-- (42501) without drivers:edit in that room; not_found when the row is not in
-- the room, not visible, or already closed (also when a concurrent release,
-- take-over, termination or archive closed it first).
create or replace function public.release_equipment(p_organization_id uuid, p_assignment_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_driver uuid;
  v_asset uuid;
  v_count integer;
begin
  if public.verified_uid() is null
     or p_organization_id is null
     or p_organization_id not in (select public.edit_org_ids('drivers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select e.driver_id, coalesce(e.truck_id, e.trailer_id) into v_driver, v_asset
    from public.equipment_assignments e
   where e.id = p_assignment_id and e.organization_id = p_organization_id and e.ended_at is null;
  if not found then
    raise exception 'not_found';
  end if;

  -- 1. driver row, 2. the unit's advisory lock, 3. the row.
  perform 1 from public.drivers d where d.id = v_driver and d.organization_id = p_organization_id for update;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_asset::text, 0));
  update public.equipment_assignments e set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
   where e.id = p_assignment_id and e.organization_id = p_organization_id and e.ended_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'not_found';
  end if;
end;
$$;

revoke all on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.release_equipment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text) to authenticated, service_role;
grant execute on function public.release_equipment(uuid, uuid) to authenticated, service_role;

-- ── 7. Labels for the history ─────────────────────────────────────────────
-- The driver's name and the unit number of assignment rows of room
-- p_organization_id that the caller can see (same predicate as the select
-- policy). The driver's name is given with the row (a trucks viewer sees who
-- holds the truck, without drivers:view); the unit number only with view on
-- that unit's module (as driver_list: a drivers-only viewer sees "—").
create or replace function public.equipment_assignment_labels(p_organization_id uuid, p_assignment_ids uuid[])
returns table (assignment_id uuid, driver_name text, unit_number text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id,
         d.first_name || ' ' || d.last_name,
         case
           when e.asset_type = 'truck' and p_organization_id in (select public.module_org_ids('trucks')) then tk.unit_number
           when e.asset_type = 'trailer' and p_organization_id in (select public.module_org_ids('trailers')) then tl.unit_number
         end
    from public.equipment_assignments e
    join public.drivers d on d.organization_id = e.organization_id and d.id = e.driver_id
    left join public.trucks tk on tk.organization_id = e.organization_id and tk.id = e.truck_id
    left join public.trailers tl on tl.organization_id = e.organization_id and tl.id = e.trailer_id
   where e.organization_id = p_organization_id
     and e.id = any (p_assignment_ids)
     and pg_catalog.cardinality(p_assignment_ids) <= 500
     and (
       p_organization_id in (select public.module_org_ids('drivers'))
       or (e.asset_type = 'truck' and p_organization_id in (select public.module_org_ids('trucks')))
       or (e.asset_type = 'trailer' and p_organization_id in (select public.module_org_ids('trailers')))
     );
$$;

revoke all on function public.equipment_assignment_labels(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.equipment_assignment_labels(uuid, uuid[]) to authenticated, service_role;

-- ── 8. Automatic release ───────────────────────────────────────────────────
-- Statement-level, so the advisory locks of several units are taken in one
-- ascending order (a row-level trigger would take them in scan order).

-- A driver who leaves (status becomes terminated, or archived_at goes from
-- null to a value) holds nothing. Only drivers that make that transition in
-- this statement are touched: an update of an already terminated or archived
-- driver locks and closes nothing.
create or replace function public.close_assignments_on_driver_exit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key bigint;
begin
  -- 1. The driver rows are locked by the UPDATE that fired this. 2. The units they hold.
  for v_key in
    select distinct pg_catalog.hashtextextended(coalesce(e.truck_id, e.trailer_id)::text, 0) as k
      from new_rows n
      join old_rows o on o.id = n.id
      join public.equipment_assignments e on e.organization_id = n.organization_id and e.driver_id = n.id
     where ((n.status = 'terminated' and o.status is distinct from 'terminated')
            or (n.archived_at is not null and o.archived_at is null))
       and e.ended_at is null
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;
  -- 3. The rows (read again under the locks).
  update public.equipment_assignments e
     set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
    from new_rows n
    join old_rows o on o.id = n.id
   where e.organization_id = n.organization_id and e.driver_id = n.id and e.ended_at is null
     and ((n.status = 'terminated' and o.status is distinct from 'terminated')
          or (n.archived_at is not null and o.archived_at is null));
  return null;
end;
$$;

-- An archived unit is held by nobody. Every unit archived by this statement
-- (archived_at from null to a value) is locked, held or not: an assign waiting
-- for that lock then sees the archive. A unit that was already archived is not
-- locked and nothing of it is closed.
create or replace function public.close_assignments_on_asset_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key bigint;
begin
  for v_key in
    select distinct pg_catalog.hashtextextended(n.id::text, 0) as k
      from new_rows n
      join old_rows o on o.id = n.id
     where n.archived_at is not null and o.archived_at is null
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;
  if tg_table_name = 'trucks' then
    update public.equipment_assignments e
       set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
      from new_rows n
      join old_rows o on o.id = n.id
     where n.archived_at is not null and o.archived_at is null
       and e.organization_id = n.organization_id and e.truck_id = n.id and e.ended_at is null;
  else
    update public.equipment_assignments e
       set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
      from new_rows n
      join old_rows o on o.id = n.id
     where n.archived_at is not null and o.archived_at is null
       and e.organization_id = n.organization_id and e.trailer_id = n.id and e.ended_at is null;
  end if;
  return null;
end;
$$;

revoke all on function public.equipment_assignments_guard() from public, anon, authenticated;
revoke all on function public.close_assignments_on_driver_exit() from public, anon, authenticated;
revoke all on function public.close_assignments_on_asset_archive() from public, anon, authenticated;

-- Transition tables cannot be combined with a column list (`update of`), so
-- these fire on every update statement and compare the old and new rows.
create trigger drivers_close_assignments_on_exit
  after update on public.drivers
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.close_assignments_on_driver_exit();
create trigger trucks_close_assignments_on_archive
  after update on public.trucks
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.close_assignments_on_asset_archive();
create trigger trailers_close_assignments_on_archive
  after update on public.trailers
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.close_assignments_on_asset_archive();

-- ── 9. driver_list: the current truck and trailer ──────────────────────────
-- Columns appended at the end. The unit columns come from the joined unit, so
-- a viewer without trucks (trailers) view gets all three null: the driver row
-- is kept (left joins), the cells read "—". At most one open row per driver
-- and type (equipment_assignments_driver_open_key), so no row is repeated.

create or replace view public.driver_list with (security_invoker = true) as
select
  d.id,
  d.organization_id,
  d.driver_number,
  d.first_name,
  d.last_name,
  d.status,
  d.driver_type,
  d.phone,
  d.email,
  d.team_id,
  d.fleet_manager_member_id,
  d.user_id,
  d.cdl_number,
  d.cdl_state,
  d.cdl_expires_on,
  d.medical_card_expires_on,
  d.hired_on,
  d.terminated_on,
  d.home_city,
  d.home_state,
  d.external_driver_id,
  d.notes,
  d.archived_at,
  d.created_at,
  d.updated_at,
  t.name as team_name,
  fp.full_name as fleet_manager_name,
  tk.id as truck_id,
  tk.unit_number as truck_unit,
  case when tk.id is not null then eat.started_at end as truck_since,
  tl.id as trailer_id,
  tl.unit_number as trailer_unit,
  case when tl.id is not null then eal.started_at end as trailer_since
from public.drivers d
left join public.teams t
  on t.organization_id = d.organization_id and t.id = d.team_id
left join public.organization_members fm
  on fm.organization_id = d.organization_id and fm.id = d.fleet_manager_member_id
left join public.profiles fp
  on fp.id = fm.user_id
left join public.equipment_assignments eat
  on eat.organization_id = d.organization_id and eat.driver_id = d.id and eat.asset_type = 'truck' and eat.ended_at is null
left join public.trucks tk
  on tk.organization_id = eat.organization_id and tk.id = eat.truck_id
left join public.equipment_assignments eal
  on eal.organization_id = d.organization_id and eal.driver_id = d.id and eal.asset_type = 'trailer' and eal.ended_at is null
left join public.trailers tl
  on tl.organization_id = eal.organization_id and tl.id = eal.trailer_id;

-- ── 10. Self-tests inside this transaction ─────────────────────────────────

do $$
declare
  r text;
  f text;
begin
  if has_table_privilege('anon', 'public.equipment_assignments', 'select,insert,update,delete,truncate,references,trigger') then
    raise exception '0005: anon has a privilege on equipment_assignments';
  end if;
  if has_table_privilege('authenticated', 'public.equipment_assignments', 'delete,truncate,references,trigger') then
    raise exception '0005: authenticated may delete equipment_assignments';
  end if;
  foreach r in array array['id', 'organization_id', 'driver_id', 'asset_type', 'truck_id', 'trailer_id', 'started_at',
                           'created_by', 'note', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.equipment_assignments', r, 'update') then
      raise exception '0005: authenticated may update equipment_assignments.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'started_at', 'ended_at', 'created_by', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.equipment_assignments', r, 'insert') then
      raise exception '0005: authenticated may insert equipment_assignments.%', r;
    end if;
  end loop;
  if not exists (
    select 1 from pg_class c
     where c.oid = 'public.driver_list'::regclass and c.relkind = 'v' and 'security_invoker=true' = any (c.reloptions)
  ) or has_table_privilege('authenticated', 'public.driver_list', 'insert,update,delete')
    or has_table_privilege('anon', 'public.driver_list', 'select') then
    raise exception '0005: driver_list lost security_invoker or its grants';
  end if;
  foreach f in array array['public.assign_equipment(uuid, uuid, text, uuid, boolean, text)', 'public.release_equipment(uuid, uuid)',
                           'public.equipment_assignment_labels(uuid, uuid[])'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0005: wrong execute grants on %', f;
    end if;
  end loop;
  foreach f in array array['public.equipment_assignments_guard()', 'public.close_assignments_on_driver_exit()',
                           'public.close_assignments_on_asset_archive()'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception '0005: a client may execute %', f;
    end if;
  end loop;
  -- Security definer exactly where intended, and every function of this migration pins search_path = ''.
  if exists (
    select 1 from pg_proc p
     where p.oid in ('public.assign_equipment(uuid, uuid, text, uuid, boolean, text)'::regprocedure,
                     'public.release_equipment(uuid, uuid)'::regprocedure,
                     'public.equipment_assignments_guard()'::regprocedure)
       and p.prosecdef
  ) or exists (
    select 1 from pg_proc p
     where p.oid in ('public.equipment_assignment_labels(uuid, uuid[])'::regprocedure,
                     'public.close_assignments_on_driver_exit()'::regprocedure,
                     'public.close_assignments_on_asset_archive()'::regprocedure)
       and not p.prosecdef
  ) then
    raise exception '0005: security definer flags are not as designed';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.oid in ('public.assign_equipment(uuid, uuid, text, uuid, boolean, text)'::regprocedure,
                     'public.release_equipment(uuid, uuid)'::regprocedure,
                     'public.equipment_assignments_guard()'::regprocedure,
                     'public.equipment_assignment_labels(uuid, uuid[])'::regprocedure,
                     'public.close_assignments_on_driver_exit()'::regprocedure,
                     'public.close_assignments_on_asset_archive()'::regprocedure)
       and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0005: a function does not pin search_path to empty';
  end if;
end $$;

-- Transition-only release (fix rounds 1 and 2), on throwaway rows rolled back
-- at the end: an update of an already archived truck or trailer, or of an
-- already terminated or archived driver, takes no advisory lock on those units
-- and closes nothing; each transition (truck archive, trailer archive, driver
-- termination, driver archive) closes the row, and an archive locks its unit.
-- Locks are counted per unit key, so only this check's own locks count. Runs as
-- the migration owner (the guard does not apply), inside a subtransaction that
-- is undone by raising P0099.
do $$
declare
  v_org uuid;
  v_truck_old uuid;
  v_trailer_old uuid;
  v_term uuid;
  v_arch uuid;
  v_unit uuid;
  v_driver uuid;
  v_row uuid;
  v_rows uuid[] := array[]::uuid[];
begin
  begin
    insert into public.organizations (name) values ('0005 self-test') returning id into v_org;

    -- Already archived units and already inactive drivers, each holding an open row only the owner could leave.
    insert into public.trucks (organization_id, unit_number, archived_at) values (v_org, 'ST-T1', now()) returning id into v_truck_old;
    insert into public.trailers (organization_id, unit_number, archived_at) values (v_org, 'ST-R1', now()) returning id into v_trailer_old;
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status, terminated_on)
      values (v_org, 'ST-D1', 'Self', 'Test', 'terminated', '2026-01-01') returning id into v_term;
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status, archived_at)
      values (v_org, 'ST-D2', 'Self', 'Test', 'active', now()) returning id into v_arch;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id) values (v_org, v_term, 'truck', v_truck_old) returning id into v_row;
    v_rows := v_rows || v_row;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, trailer_id) values (v_org, v_arch, 'trailer', v_trailer_old) returning id into v_row;
    v_rows := v_rows || v_row;

    update public.trucks set notes = 'self-test' where id = v_truck_old;
    update public.trailers set notes = 'self-test' where id = v_trailer_old;
    update public.drivers set notes = 'self-test' where id in (v_term, v_arch);
    if exists (
      select 1 from pg_catalog.pg_locks l
       where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid() and l.objsubid = 1
         and ((l.classid::bigint << 32) | l.objid::bigint) in (
               pg_catalog.hashtextextended(v_truck_old::text, 0), pg_catalog.hashtextextended(v_trailer_old::text, 0))
    ) then
      raise exception '0005: an update of an already archived unit or inactive driver took the unit''s advisory lock';
    end if;
    if exists (select 1 from public.equipment_assignments where id = any (v_rows) and ended_at is not null) then
      raise exception '0005: an update of an already archived unit or inactive driver closed a row';
    end if;

    -- Transitions. One active driver per check.
    -- a. truck archive
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status) values (v_org, 'ST-D3', 'Self', 'Test', 'active') returning id into v_driver;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-T2') returning id into v_unit;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id) values (v_org, v_driver, 'truck', v_unit) returning id into v_row;
    update public.trucks set archived_at = now() where id = v_unit;
    if not exists (select 1 from pg_catalog.pg_locks l where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid() and l.objsubid = 1
                    and ((l.classid::bigint << 32) | l.objid::bigint) = pg_catalog.hashtextextended(v_unit::text, 0))
       or (select ended_at from public.equipment_assignments where id = v_row) is null then
      raise exception '0005: archiving a truck did not lock it or did not close its row';
    end if;
    -- b. trailer archive
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-R2') returning id into v_unit;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, trailer_id) values (v_org, v_driver, 'trailer', v_unit) returning id into v_row;
    update public.trailers set archived_at = now() where id = v_unit;
    if not exists (select 1 from pg_catalog.pg_locks l where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid() and l.objsubid = 1
                    and ((l.classid::bigint << 32) | l.objid::bigint) = pg_catalog.hashtextextended(v_unit::text, 0))
       or (select ended_at from public.equipment_assignments where id = v_row) is null then
      raise exception '0005: archiving a trailer did not lock it or did not close its row';
    end if;
    -- c. driver termination
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status) values (v_org, 'ST-D4', 'Self', 'Test', 'active') returning id into v_driver;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-T3') returning id into v_unit;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id) values (v_org, v_driver, 'truck', v_unit) returning id into v_row;
    update public.drivers set status = 'terminated', terminated_on = '2026-01-02' where id = v_driver;
    if (select ended_at from public.equipment_assignments where id = v_row) is null then
      raise exception '0005: terminating a driver did not close the row';
    end if;
    -- d. driver archive (archived_at from null to a value)
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status) values (v_org, 'ST-D5', 'Self', 'Test', 'active') returning id into v_driver;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-R3') returning id into v_unit;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, trailer_id) values (v_org, v_driver, 'trailer', v_unit) returning id into v_row;
    update public.drivers set archived_at = now() where id = v_driver;
    if (select ended_at from public.equipment_assignments where id = v_row) is null then
      raise exception '0005: archiving a driver did not close the row';
    end if;

    raise exception '0005_probe_ok' using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then
      null; -- the probe's rows are rolled back
  end;
end $$;

commit;
