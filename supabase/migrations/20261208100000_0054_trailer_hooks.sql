-- 0054: Trailer hooks (plan 2026-12-07 trailer hooks, Task 1). A trailer is hooked to a
-- truck (truck_trailer_hooks) instead of being given to a driver through
-- equipment_assignments. The readers (fleet_board, fleet_unattached_trailers,
-- planner_driver_list, driver_list, load_form_options) move in 0055. A function copied
-- from its latest definition marks each changed line with `-- 0054:`.
--
--   1. truck_trailer_hooks: at most one open hook per truck and per trailer (partial
--      unique indexes). Read with trucks view or trailers view; written only by the
--      functions below (clients have no insert, update or delete grant). A hook is never
--      deleted: it ends.
--   2. hook_trailer(room, truck, trailer, take_over, note) hooks the trailer; it ends the
--      truck's old hook (a change) and, with take_over, the trailer's hook on another
--      truck. unhook_trailer(room, hook) ends an open hook. Both need trucks edit plus
--      trailers view in the room; security definer.
--   3. close_assignments_on_asset_archive also ends the open hooks of an archived unit.
--   4. assign_equipment refuses a trailer: trailer_hooks_to_truck (22023).
--   5. audit_required_rights: 0053's list plus trailer_hooked and trailer_unhooked.
--   6. The data move: an open trailer assignment whose driver holds a live truck (in
--      either seat) becomes a hook (the newest start wins); every open trailer
--      assignment ends, and equipment_assignments_trailer_closed keeps it so.
--   7. Self-checks; the behaviour check undoes its own rows.
--
-- Locks: the advisory key per unit of 0005, pg_advisory_xact_lock(hashtextextended(<unit
-- id>::text, 0)), taken in ascending key order. hook_trailer takes both keys before it
-- reads anything, so a caller gets a stable code (not_found, asset_archived,
-- trailer_taken), never a raw 23505 from the open-hook indexes.
-- Moments, as in 0005: a start is clock_timestamp() read after the locks, an end is
-- greatest(clock_timestamp(), started_at). A writer that waited for a lock never ends a
-- hook before its start (now() is the transaction's start and could be earlier).

begin;

-- Busy tables make the file fail and roll back after 10 seconds of waiting for a lock,
-- instead of queueing every app query behind it (docs/deployment.md: run it again later).
set local lock_timeout = '10s';

-- ── 1. truck_trailer_hooks ─────────────────────────────────────────────────

create table public.truck_trailer_hooks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  trailer_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  note text check (note is null or (char_length(note) between 1 and 500 and note = btrim(note))),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint truck_trailer_hooks_period check (ended_at is null or ended_at >= started_at),
  constraint truck_trailer_hooks_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint truck_trailer_hooks_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id)
);

-- One open hook per truck and per trailer. src/lib/actions/trailer-hooks.ts reads the trailer key's name.
create unique index truck_trailer_hooks_truck_open_key
  on public.truck_trailer_hooks (truck_id) where ended_at is null;
create unique index truck_trailer_hooks_trailer_open_key
  on public.truck_trailer_hooks (trailer_id) where ended_at is null;
-- History of a truck or a trailer, newest first; they also serve the foreign keys.
create index truck_trailer_hooks_truck_idx on public.truck_trailer_hooks (organization_id, truck_id, started_at desc);
create index truck_trailer_hooks_trailer_idx on public.truck_trailer_hooks (organization_id, trailer_id, started_at desc);

create trigger truck_trailer_hooks_set_updated_at
  before update on public.truck_trailer_hooks
  for each row execute function public.set_updated_at();
create trigger truck_trailer_hooks_prevent_org_change
  before update on public.truck_trailer_hooks
  for each row execute function public.prevent_org_change();

alter table public.truck_trailer_hooks enable row level security;

-- Read with trucks view or trailers view in the room (as equipment_assignments, 0005).
-- No insert or update policy: clients write through hook_trailer and unhook_trailer only.
create policy "truck_trailer_hooks select" on public.truck_trailer_hooks
  for select to authenticated
  using (
    organization_id in (select public.module_org_ids('trucks'))
    or organization_id in (select public.module_org_ids('trailers'))
  );

revoke all on table public.truck_trailer_hooks from public, anon, authenticated;
grant select on table public.truck_trailer_hooks to authenticated;
grant all on table public.truck_trailer_hooks to service_role;

-- ── 2. hook_trailer / unhook_trailer ───────────────────────────────────────

-- Hooks trailer p_trailer_id to truck p_truck_id, both of room p_organization_id, and
-- returns the open hook's id. The same pair already hooked: returns that hook, changes
-- nothing. The truck's open hook with another trailer ends (a change; that trailer is
-- free). The trailer's open hook on another truck ends with p_take_over, otherwise
-- trailer_taken. Raises (message = code): forbidden (42501), invalid_input (22023),
-- not_found (P0002), asset_archived, trailer_taken.
create or replace function public.hook_trailer(
  p_organization_id uuid,
  p_truck_id uuid,
  p_trailer_id uuid,
  p_take_over boolean default false,
  p_note text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key bigint;
  v_truck_live boolean;
  v_trailer_live boolean;
  v_open_id uuid;
  v_open_truck uuid;
  v_id uuid;
begin
  if public.verified_uid() is null
     or p_organization_id is null
     or p_organization_id not in (select public.edit_org_ids('trucks'))
     or p_organization_id not in (select public.module_org_ids('trailers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_truck_id is null or p_trailer_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- The note's own limit (the column's check), as a code rather than a raw 23514.
  if pg_catalog.char_length(pg_catalog.btrim(p_note)) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 1. Advisory locks on the truck and the trailer, in ascending key order, before any read.
  for v_key in
    select distinct k
      from pg_catalog.unnest(array[
             pg_catalog.hashtextextended(p_truck_id::text, 0),
             pg_catalog.hashtextextended(p_trailer_id::text, 0)
           ]) as k
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;

  -- 2. Both units, under the locks: null = not in this room, false = archived.
  select (select t.archived_at is null from public.trucks t
           where t.id = p_truck_id and t.organization_id = p_organization_id),
         (select r.archived_at is null from public.trailers r
           where r.id = p_trailer_id and r.organization_id = p_organization_id)
    into v_truck_live, v_trailer_live;
  if v_truck_live is null or v_trailer_live is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not v_truck_live or not v_trailer_live then
    raise exception 'asset_archived';
  end if;

  -- 3. The open hooks this call may end, locked in id order before any is read: the
  --    trailer's (a take-over) and the truck's (a change). Two calls that cross the same
  --    units (truck 1 takes trailer X from truck 2 while truck 2 takes trailer Y from
  --    truck 1) lock the same two rows in the same order, so one waits for the other
  --    instead of a deadlock (their advisory keys do not meet).
  perform 1
     from public.truck_trailer_hooks h
    where h.organization_id = p_organization_id and h.ended_at is null
      and (h.trailer_id = p_trailer_id or h.truck_id = p_truck_id)
    order by h.id
      for update;

  -- 4. The trailer's open hook. Nobody else can open one for it while we hold its lock.
  select h.id, h.truck_id into v_open_id, v_open_truck
    from public.truck_trailer_hooks h
   where h.organization_id = p_organization_id and h.trailer_id = p_trailer_id and h.ended_at is null;
  if v_open_truck = p_truck_id then
    return v_open_id;
  end if;
  if v_open_id is not null then
    if not coalesce(p_take_over, false) then
      raise exception 'trailer_taken';
    end if;
    -- Take-over: the other truck loses this trailer.
    update public.truck_trailer_hooks h
       set ended_at = greatest(pg_catalog.clock_timestamp(), h.started_at)
     where h.id = v_open_id and h.ended_at is null;
  end if;

  -- 5. Change: the truck's open hook with another trailer ends; that trailer is free.
  update public.truck_trailer_hooks h
     set ended_at = greatest(pg_catalog.clock_timestamp(), h.started_at)
   where h.organization_id = p_organization_id and h.truck_id = p_truck_id and h.ended_at is null;

  -- 6. The new hook.
  insert into public.truck_trailer_hooks (organization_id, truck_id, trailer_id, started_at, created_by, note)
  values (p_organization_id, p_truck_id, p_trailer_id, pg_catalog.clock_timestamp(), public.verified_uid(),
          nullif(pg_catalog.btrim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.hook_trailer(uuid, uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.hook_trailer(uuid, uuid, uuid, boolean, text) to authenticated, service_role;

-- Ends open hook p_hook_id of room p_organization_id now. Same right as hook_trailer.
-- Raises forbidden (42501); not_found (P0002) when the hook is not in the room or has
-- already ended (also when a concurrent change, take-over or archive ended it first).
create or replace function public.unhook_trailer(p_organization_id uuid, p_hook_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_truck uuid;
  v_trailer uuid;
  v_key bigint;
  v_count integer;
begin
  if public.verified_uid() is null
     or p_organization_id is null
     or p_organization_id not in (select public.edit_org_ids('trucks'))
     or p_organization_id not in (select public.module_org_ids('trailers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- The hook's units, for their locks (as release_equipment reads its row first).
  select h.truck_id, h.trailer_id into v_truck, v_trailer
    from public.truck_trailer_hooks h
   where h.id = p_hook_id and h.organization_id = p_organization_id and h.ended_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  for v_key in
    select distinct k
      from pg_catalog.unnest(array[
             pg_catalog.hashtextextended(v_truck::text, 0),
             pg_catalog.hashtextextended(v_trailer::text, 0)
           ]) as k
     order by k
  loop
    perform pg_catalog.pg_advisory_xact_lock(v_key);
  end loop;

  -- Read again under the locks: ended meanwhile is not_found.
  update public.truck_trailer_hooks h
     set ended_at = greatest(pg_catalog.clock_timestamp(), h.started_at)
   where h.id = p_hook_id and h.organization_id = p_organization_id and h.ended_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.unhook_trailer(uuid, uuid) from public, anon, authenticated;
grant execute on function public.unhook_trailer(uuid, uuid) to authenticated, service_role;

-- ── 3. Archive ends the unit's hooks ───────────────────────────────────────

-- Copied from 0005 (its only definition). Its triggers trucks_close_assignments_on_archive
-- and trailers_close_assignments_on_archive (0005) fire for both kinds of unit and stay as
-- they are. An archived truck or trailer is held by nobody and hooked to nothing: its open
-- hook ends under the same lock as its open assignments, and the other unit is free.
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
    update public.truck_trailer_hooks h -- 0054: the truck's open hook
       set ended_at = greatest(pg_catalog.clock_timestamp(), h.started_at) -- 0054
      from new_rows n -- 0054
      join old_rows o on o.id = n.id -- 0054
     where n.archived_at is not null and o.archived_at is null -- 0054
       and h.organization_id = n.organization_id and h.truck_id = n.id and h.ended_at is null; -- 0054
  else
    update public.equipment_assignments e
       set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
      from new_rows n
      join old_rows o on o.id = n.id
     where n.archived_at is not null and o.archived_at is null
       and e.organization_id = n.organization_id and e.trailer_id = n.id and e.ended_at is null;
    update public.truck_trailer_hooks h -- 0054: the trailer's open hook
       set ended_at = greatest(pg_catalog.clock_timestamp(), h.started_at) -- 0054
      from new_rows n -- 0054
      join old_rows o on o.id = n.id -- 0054
     where n.archived_at is not null and o.archived_at is null -- 0054
       and h.organization_id = n.organization_id and h.trailer_id = n.id and h.ended_at is null; -- 0054
  end if;
  return null;
end;
$$;

revoke all on function public.close_assignments_on_asset_archive() from public, anon, authenticated;

-- ── 4. assign_equipment refuses a trailer ──────────────────────────────────

-- Copied from 0042 (same signature, so create or replace keeps its grants; they are
-- repeated below). 0054: a trailer is hooked to a truck (hook_trailer); an old caller that
-- gives a driver a trailer fails loudly with trailer_hooks_to_truck (22023) instead of
-- writing a row nobody reads any more. Gives `p_asset_id` (a truck of room
-- p_organization_id) to the driver, in seat p_seat. Returns the open row's id.
-- Idempotent: when the driver already holds the unit in that seat, returns that row
-- unchanged. Closes the driver's open row of the same type. If another driver holds the
-- seat: with p_take_over that row is closed, otherwise asset_taken. Raises (message =
-- code): forbidden (42501), trailer_hooks_to_truck (22023), invalid_input (22023),
-- not_found, driver_inactive, asset_archived, asset_taken, seat_primary_required (a co
-- seat while the truck has no open primary seat).
create or replace function public.assign_equipment(
  p_organization_id uuid,
  p_driver_id uuid,
  p_asset_type text,
  p_asset_id uuid,
  p_take_over boolean default false,
  p_note text default null,
  p_seat text default 'primary' -- 0042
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
  v_own_seat text; -- 0042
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
  -- 0054: trailers are hooked to trucks (hook_trailer), not given to drivers.
  if p_asset_type = 'trailer' then -- 0054
    raise exception 'trailer_hooks_to_truck' using errcode = '22023'; -- 0054
  end if; -- 0054
  if p_asset_type is null or p_asset_type not in ('truck', 'trailer') or p_driver_id is null or p_asset_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- 0042: a seat is primary or co, and only a truck has a co seat.
  if p_seat is null or p_seat not in ('primary', 'co') or (p_asset_type = 'trailer' and p_seat <> 'primary') then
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

  select e.id, coalesce(e.truck_id, e.trailer_id), e.seat into v_own_id, v_own_asset, v_own_seat -- 0042: and the seat
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.driver_id = p_driver_id
     and e.asset_type = p_asset_type and e.ended_at is null;
  if v_own_asset = p_asset_id and v_own_seat = p_seat then -- 0042: the same unit in the same seat
    return v_own_id;
  end if;

  -- 0042: a co seat needs the truck's primary seat open, held by another driver.
  if p_seat = 'co' and not exists (
       select 1 from public.equipment_assignments p
        where p.organization_id = p_organization_id and p.truck_id = p_asset_id
          and p.seat = 'primary' and p.ended_at is null and p.driver_id <> p_driver_id) then
    raise exception 'seat_primary_required';
  end if;

  select e.id, e.driver_id into v_holder_id, v_holder_driver
    from public.equipment_assignments e
   where e.organization_id = p_organization_id and e.ended_at is null
     and e.asset_type = p_asset_type
     and e.seat = p_seat -- 0042: the holder of this seat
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

  insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id, trailer_id, note, seat) -- 0042: seat
  values (
    p_organization_id,
    p_driver_id,
    p_asset_type,
    case when p_asset_type = 'truck' then p_asset_id end,
    case when p_asset_type = 'trailer' then p_asset_id end,
    p_note,
    p_seat -- 0042
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text) to authenticated, service_role;

-- ── 5. Audit rights ────────────────────────────────────────────────────────
-- 0054: src/lib/actions/trailer-hooks.ts behind assertModule("trucks", "edit"): a trailer
-- hooked to or unhooked from a truck (id = the truck). The function is replaced whole; the
-- other rows are copied from 0053 unchanged.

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
      -- 0054: src/lib/actions/trailer-hooks.ts: assertModule("trucks", "edit"); id = the truck
      ('truck', 'trailer_hooked', 'trucks', 'edit'), ('truck', 'trailer_unhooked', 'trucks', 'edit'), -- 0054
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
      ('invoice', 'factor', 'accounting', 'edit'), ('invoice', 'unfactor', 'accounting', 'edit'),
      -- ── Company files and load comments (0048): src/lib/actions/company-files.ts behind assertModule of the folder's
      -- module (safety or accounting, "edit"); src/lib/actions/load-comments.ts behind assertModule("loads", "edit") ──
      ('company_file_safety', 'create', 'safety', 'edit'), ('company_file_safety', 'update', 'safety', 'edit'),
      ('company_file_safety', 'move', 'safety', 'edit'), ('company_file_safety', 'archive', 'safety', 'edit'),
      ('company_file_accounting', 'create', 'accounting', 'edit'), ('company_file_accounting', 'update', 'accounting', 'edit'),
      ('company_file_accounting', 'move', 'accounting', 'edit'), ('company_file_accounting', 'archive', 'accounting', 'edit'),
      ('company_folder_safety', 'create', 'safety', 'edit'), ('company_folder_safety', 'update', 'safety', 'edit'),
      ('company_folder_safety', 'archive', 'safety', 'edit'), ('company_folder_safety', 'reorder', 'safety', 'edit'),
      ('company_folder_accounting', 'create', 'accounting', 'edit'), ('company_folder_accounting', 'update', 'accounting', 'edit'),
      ('company_folder_accounting', 'archive', 'accounting', 'edit'), ('company_folder_accounting', 'reorder', 'accounting', 'edit'),
      ('load', 'comment_add', 'loads', 'edit'), ('load', 'comment_edit', 'loads', 'edit'),
      ('load', 'comment_remove', 'loads', 'edit'),
      -- ── Home time (0051) and photo requests (0052): behind assertModule("dispatch", "edit"); id = the period or the truck ──
      ('driver_home_time', 'driver_home_time.saved', 'dispatch', 'edit'),
      ('driver_home_time', 'driver_home_time.archived', 'dispatch', 'edit'),
      ('truck', 'truck.photo_requested', 'dispatch', 'edit'),
      -- ── Fleet tags (0053): src/lib/actions/fleet-tags.ts behind assertModule("trucks", "edit") ──
      ('truck_tag', 'create', 'trucks', 'edit'), ('truck_tag', 'update', 'trucks', 'edit'),
      ('truck_tag', 'archive', 'trucks', 'edit'), ('truck', 'tags', 'trucks', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 6. The data move ───────────────────────────────────────────────────────
-- An open trailer assignment becomes a hook on its driver's open truck (primary or co
-- seat: a team's trailer may have been given to either driver), with the assignment's
-- author and note, when both units are live. The hook starts when the trailer came to that
-- truck: the later of the assignment's start and the driver's start on the truck, so the
-- history never puts a trailer on a truck before its driver had it. Rows go latest hook
-- start first (then latest assignment start) and a row whose truck or trailer is hooked
-- already is skipped, so the trailer that came to the truck last wins: a team whose two
-- drivers each held a trailer keeps that one. (A driver holds at most one open truck row
-- and a trailer at most one open row, 0005 and 0042; the skip also guards the truck.)
-- A trailer whose driver has no truck and a pair with an archived unit are freed. Then
-- every open trailer assignment ends. The table lock (access exclusive, which the
-- constraint after this block needs anyway) holds back the old app's readers and writers
-- of equipment_assignments until this migration commits, so nothing opens between the
-- read and the close. The guard equipment_assignments_guard (0042) lets the migration
-- owner through: it acts only when current_user is 'authenticated'.
--
-- The move is a function of this session only (pg_temp, dropped after the real run), so
-- the check below runs the very same code on rows of its own room (p_org) before the real
-- run over every room (p_org null).
create function pg_temp.trailer_hooks_0054_move(p_org uuid, out moved integer, out ended integer)
language plpgsql
set search_path = ''
as $$
declare
  r record;
begin
  moved := 0;
  for r in
    select e.organization_id, p.truck_id, e.trailer_id, greatest(e.started_at, p.started_at) as hook_started_at,
           e.created_by, e.note
      from public.equipment_assignments e
      join public.equipment_assignments p
        on p.organization_id = e.organization_id and p.driver_id = e.driver_id
       and p.asset_type = 'truck' and p.ended_at is null
      join public.trucks t on t.organization_id = p.organization_id and t.id = p.truck_id and t.archived_at is null
      join public.trailers l on l.organization_id = e.organization_id and l.id = e.trailer_id and l.archived_at is null
     where e.asset_type = 'trailer' and e.ended_at is null
       and (p_org is null or e.organization_id = p_org)
     order by greatest(e.started_at, p.started_at) desc, e.started_at desc, e.id
  loop
    if not exists (select 1 from public.truck_trailer_hooks h
                    where h.ended_at is null and (h.truck_id = r.truck_id or h.trailer_id = r.trailer_id)) then
      insert into public.truck_trailer_hooks (organization_id, truck_id, trailer_id, started_at, created_by, note)
      values (r.organization_id, r.truck_id, r.trailer_id, r.hook_started_at, r.created_by, r.note);
      moved := moved + 1;
    end if;
  end loop;

  update public.equipment_assignments e
     set ended_at = greatest(pg_catalog.clock_timestamp(), e.started_at)
   where e.asset_type = 'trailer' and e.ended_at is null
     and (p_org is null or e.organization_id = p_org);
  get diagnostics ended = row_count;
end;
$$;

-- The move checked on rows of its own, undone (P0099). The lock is taken outside the undone
-- block (a rolled-back block gives its locks back) and holds to the commit. Trucks A, B, C;
-- trailers X, Y, Z1, Z2, W. Driver 1 drives A alone and holds X (with a note); drivers 2
-- and 3 drive B, the co-driver 3 was given Y a day before joining B; drivers 4 and 5 drive
-- C, 4 (primary) holds Z1, and 5 (co) holds Z2, given before Z1, but joined C last; driver
-- 6 has no truck and holds W. Expected: X on A with its start and note, Y on B from the day
-- 3 joined it, Z2 on C from the day 5 joined it (it came to C last); Z1 and W free; no open
-- trailer row; the five truck rows untouched.
do $$
declare
  v_org uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_x uuid;
  v_y uuid;
  v_z1 uuid;
  v_z2 uuid;
  v_w uuid;
  v_d uuid[] := array[]::uuid[];
  v_id uuid;
  v_start timestamptz := pg_catalog.clock_timestamp() - interval '5 days';
  v_moved integer;
  v_ended integer;
  i integer;
begin
  lock table public.equipment_assignments in access exclusive mode;
  begin
    insert into public.organizations (name) values ('0054 move check') returning id into v_org;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'MV-A') returning id into v_a;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'MV-B') returning id into v_b;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'MV-C') returning id into v_c;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'MV-X') returning id into v_x;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'MV-Y') returning id into v_y;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'MV-Z1') returning id into v_z1;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'MV-Z2') returning id into v_z2;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'MV-W') returning id into v_w;
    for i in 1..6 loop
      insert into public.drivers (organization_id, driver_number, first_name, last_name)
        values (v_org, 'MV' || i, 'Move', 'Check ' || i) returning id into v_id;
      v_d := v_d || v_id;
    end loop;
    insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id, trailer_id, seat, started_at, note) values
      (v_org, v_d[1], 'truck', v_a, null, 'primary', v_start - interval '30 days', null),
      (v_org, v_d[1], 'trailer', null, v_x, 'primary', v_start, 'Yard 4'),
      (v_org, v_d[2], 'truck', v_b, null, 'primary', v_start - interval '30 days', null),
      (v_org, v_d[3], 'truck', v_b, null, 'co', v_start + interval '1 day', null),
      (v_org, v_d[3], 'trailer', null, v_y, 'primary', v_start, null),
      (v_org, v_d[4], 'truck', v_c, null, 'primary', v_start - interval '30 days', null),
      (v_org, v_d[4], 'trailer', null, v_z1, 'primary', v_start - interval '3 days', null),
      (v_org, v_d[5], 'truck', v_c, null, 'co', v_start + interval '2 days', null),
      (v_org, v_d[5], 'trailer', null, v_z2, 'primary', v_start - interval '10 days', null),
      (v_org, v_d[6], 'trailer', null, v_w, 'primary', v_start, null);

    select m.moved, m.ended into v_moved, v_ended from pg_temp.trailer_hooks_0054_move(v_org) m;

    if v_moved is distinct from 3 or v_ended is distinct from 5
       or (select count(*) from public.truck_trailer_hooks h where h.organization_id = v_org) <> 3
       or not exists (select 1 from public.truck_trailer_hooks h
                       where h.truck_id = v_a and h.trailer_id = v_x and h.ended_at is null
                         and h.started_at = v_start and h.note = 'Yard 4')
       or not exists (select 1 from public.truck_trailer_hooks h
                       where h.truck_id = v_b and h.trailer_id = v_y and h.ended_at is null
                         and h.started_at = v_start + interval '1 day')
       or not exists (select 1 from public.truck_trailer_hooks h
                       where h.truck_id = v_c and h.trailer_id = v_z2 and h.ended_at is null
                         and h.started_at = v_start + interval '2 days')
       or exists (select 1 from public.equipment_assignments e
                   where e.organization_id = v_org and e.asset_type = 'trailer' and e.ended_at is null)
       or (select count(*) from public.equipment_assignments e
            where e.organization_id = v_org and e.asset_type = 'truck' and e.ended_at is null) <> 5 then
      raise exception '0054 move check: moved %, ended %, hooks %', v_moved, v_ended,
        (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('truck', h.truck_id, 'trailer', h.trailer_id, 'open', h.ended_at is null,
                                                                   'start', h.started_at))
           from public.truck_trailer_hooks h where h.organization_id = v_org);
    end if;

    raise exception '0054 move check: undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null; -- every row of the check is rolled back
  end;
  if exists (select 1 from public.organizations o where o.name = '0054 move check') then
    raise exception '0054: the move check left something behind';
  end if;
end $$;

-- The real move, every room, under the lock taken above. After the counts, one notice per
-- freed trailer names it and its room, so the release record says which ones to hook again.
do $$
declare
  v_moved integer;
  v_ended integer;
  v_open uuid[];
  r record;
begin
  lock table public.equipment_assignments in access exclusive mode;
  select coalesce(array_agg(e.trailer_id), '{}') into v_open
    from public.equipment_assignments e
   where e.asset_type = 'trailer' and e.ended_at is null;
  select m.moved, m.ended into v_moved, v_ended from pg_temp.trailer_hooks_0054_move(null) m;

  if exists (select 1 from public.equipment_assignments e where e.asset_type = 'trailer' and e.ended_at is null) then
    raise exception '0054: an open trailer assignment is left';
  end if;
  if exists (select 1 from public.truck_trailer_hooks h
               join public.trucks t on t.organization_id = h.organization_id and t.id = h.truck_id
               join public.trailers l on l.organization_id = h.organization_id and l.id = h.trailer_id
              where h.ended_at is null and (t.archived_at is not null or l.archived_at is not null)) then
    raise exception '0054: an open hook points at an archived unit';
  end if;

  raise notice 'trailer hooks: % moved, % freed', v_moved, v_ended - v_moved;
  for r in
    select o.name as room, l.unit_number, l.archived_at is not null as archived
      from public.trailers l
      join public.organizations o on o.id = l.organization_id
     where l.id = any (v_open)
       and not exists (select 1 from public.truck_trailer_hooks h
                        where h.organization_id = l.organization_id and h.trailer_id = l.id and h.ended_at is null)
     order by o.name, l.unit_number
  loop
    raise notice 'trailer hooks: freed trailer % in %', r.unit_number,
      r.room || case when r.archived then ' (archived)' else '' end;
  end loop;
end $$;

drop function pg_temp.trailer_hooks_0054_move(uuid);

-- No open trailer row again. An old app's assign_equipment('trailer') that was already
-- running when the lock above was taken fails here (23514) once this migration commits,
-- instead of opening a row nobody reads.
alter table public.equipment_assignments
  add constraint equipment_assignments_trailer_closed check (asset_type <> 'trailer' or ended_at is not null);

-- ── 7. Self-checks ─────────────────────────────────────────────────────────

-- Grants, definer flags, search_path and the audit rows.
do $$
declare
  f text;
begin
  if has_table_privilege('authenticated', 'public.truck_trailer_hooks', 'insert,update,delete')
     or not has_table_privilege('authenticated', 'public.truck_trailer_hooks', 'select')
     or has_table_privilege('anon', 'public.truck_trailer_hooks', 'select')
     or not exists (select 1 from pg_catalog.pg_class c where c.oid = 'public.truck_trailer_hooks'::regclass and c.relrowsecurity) then
    raise exception '0054: truck_trailer_hooks must be select-only for clients, under row level security';
  end if;
  foreach f in array array['public.hook_trailer(uuid, uuid, uuid, boolean, text)', 'public.unhook_trailer(uuid, uuid)',
                           'public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0054: wrong execute grants on %', f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.close_assignments_on_asset_archive()', 'execute')
     or has_function_privilege('anon', 'public.close_assignments_on_asset_archive()', 'execute') then
    raise exception '0054: a client may execute close_assignments_on_asset_archive()';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p
              where p.oid in ('public.hook_trailer(uuid, uuid, uuid, boolean, text)'::regprocedure,
                              'public.unhook_trailer(uuid, uuid)'::regprocedure,
                              'public.close_assignments_on_asset_archive()'::regprocedure)
                and not p.prosecdef)
     or exists (select 1 from pg_catalog.pg_proc p
                 where p.oid = 'public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text)'::regprocedure
                   and p.prosecdef)
     or exists (select 1 from pg_catalog.pg_proc p
                 where p.oid in ('public.hook_trailer(uuid, uuid, uuid, boolean, text)'::regprocedure,
                                 'public.unhook_trailer(uuid, uuid)'::regprocedure,
                                 'public.close_assignments_on_asset_archive()'::regprocedure,
                                 'public.assign_equipment(uuid, uuid, text, uuid, boolean, text, text)'::regprocedure,
                                 'public.audit_required_rights(text, text)'::regprocedure)
                   and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))) then
    raise exception '0054: security definer flags or search_path are not as designed';
  end if;
  if (select array_agg(r.module || ':' || r.level) from public.audit_required_rights('truck', 'trailer_hooked') r)
       is distinct from array['trucks:edit']
     or (select array_agg(r.module || ':' || r.level) from public.audit_required_rights('truck', 'trailer_unhooked') r)
       is distinct from array['trucks:edit']
     or not exists (select 1 from public.audit_required_rights('driver', 'equipment_assigned'))
     or not exists (select 1 from public.audit_required_rights('truck', 'tags')) then
    raise exception '0054: audit rights lost a row or mistyped a new one';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.equipment_assignments'::regclass
                    and c.conname = 'equipment_assignments_trailer_closed' and c.contype = 'c' and c.convalidated) then
    raise exception '0054: equipment_assignments_trailer_closed is missing';
  end if;
end $$;

-- Behaviour, undone by rolling back its inner block (pattern 0043; the undo raises P0099
-- as in 0005): a room with a trucks editor (trucks edit, trailers view), a trucks viewer
-- (trucks view only) and a drivers editor; trucks ST-1 and ST-2, trailers ST-X and ST-Y.
-- Signing in sets request.jwt.claims for this transaction only; the archives run signed
-- out, as the migration owner. Without the right to write auth.users and auth.sessions
-- the block is skipped with a warning.
do $$
declare
  v_org uuid;
  v_editor uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_dispatcher uuid := gen_random_uuid();
  v_t1 uuid;
  v_t2 uuid;
  v_x uuid;
  v_y uuid;
  v_h1 uuid;
  v_h2 uuid;
  v_h3 uuid;
  v_h4 uuid;
  v_id uuid;
  v_code text;
  v_as_editor text;
begin
  if not (has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
          and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false)) then
    raise warning '0054: % cannot write auth.users and auth.sessions; the behaviour self-test is skipped', current_user;
    return;
  end if;
  v_as_editor := pg_catalog.json_build_object('sub', v_editor, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_editor)::text;
  begin
    insert into public.organizations (name) values ('0054 self-test') returning id into v_org;
    insert into auth.users (id, email, raw_user_meta_data) values
      (v_editor, '0054-editor-' || v_editor::text || '@example.invalid', '{"full_name": "Self-test Editor"}'::jsonb),
      (v_viewer, '0054-viewer-' || v_viewer::text || '@example.invalid', '{"full_name": "Self-test Viewer"}'::jsonb),
      (v_dispatcher, '0054-dispatcher-' || v_dispatcher::text || '@example.invalid', '{"full_name": "Self-test Dispatcher"}'::jsonb);
    insert into auth.sessions (id, user_id) values (v_editor, v_editor), (v_viewer, v_viewer), (v_dispatcher, v_dispatcher);
    insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
      (v_org, v_editor, false, '{"trucks": "edit", "trailers": "view"}'::jsonb),
      (v_org, v_viewer, false, '{"trucks": "view"}'::jsonb),
      (v_org, v_dispatcher, false, '{"drivers": "edit"}'::jsonb);
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_t1;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-2') returning id into v_t2;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-X') returning id into v_x;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-Y') returning id into v_y;

    -- The viewer (trucks view only) is refused.
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_viewer, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_viewer)::text, true);
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t1, v_x);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from '42501 forbidden' then
      raise exception '0054 behaviour: the viewer''s hook answered %', v_code;
    end if;

    -- Hook. The same pair again returns the same hook and changes nothing.
    perform pg_catalog.set_config('request.jwt.claims', v_as_editor, true);
    v_h1 := public.hook_trailer(v_org, v_t1, v_x, false, '  Yard swap  ');
    if not exists (select 1 from public.truck_trailer_hooks h
                    where h.id = v_h1 and h.organization_id = v_org and h.truck_id = v_t1 and h.trailer_id = v_x
                      and h.ended_at is null and h.created_by = v_editor and h.note = 'Yard swap') then
      raise exception '0054 behaviour: the hook is wrong: %',
        (select pg_catalog.to_jsonb(h) from public.truck_trailer_hooks h where h.id = v_h1);
    end if;
    v_id := public.hook_trailer(v_org, v_t1, v_x);
    if v_id is distinct from v_h1
       or (select count(*) from public.truck_trailer_hooks h where h.organization_id = v_org) <> 1 then
      raise exception '0054 behaviour: hooking the same pair again answered %', v_id;
    end if;

    -- A unit outside the room is not_found.
    v_code := null;
    begin
      perform public.hook_trailer(v_org, gen_random_uuid(), v_x);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0002 not_found' then
      raise exception '0054 behaviour: hooking to an unknown truck answered %', v_code;
    end if;

    -- A note over 500 characters after trimming is invalid_input, not the column's raw 23514.
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t2, v_y, false, ' ' || pg_catalog.repeat('n', 501) || ' ');
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from '22023 invalid_input' then
      raise exception '0054 behaviour: a long note answered %', v_code;
    end if;

    -- Change: ST-Y onto ST-1 ends the hook of ST-X.
    v_h2 := public.hook_trailer(v_org, v_t1, v_y);
    if (select h.ended_at from public.truck_trailer_hooks h where h.id = v_h1) is null
       or not exists (select 1 from public.truck_trailer_hooks h
                       where h.id = v_h2 and h.truck_id = v_t1 and h.trailer_id = v_y and h.ended_at is null) then
      raise exception '0054 behaviour: the change did not end the old hook or open the new one';
    end if;

    -- Take-over: ST-Y onto ST-2 is refused, then allowed with p_take_over; ST-1 is left bare.
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t2, v_y);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 trailer_taken' then
      raise exception '0054 behaviour: hooking a taken trailer answered %', v_code;
    end if;
    v_h3 := public.hook_trailer(v_org, v_t2, v_y, true);
    if (select h.ended_at from public.truck_trailer_hooks h where h.id = v_h2) is null
       or exists (select 1 from public.truck_trailer_hooks h
                   where h.organization_id = v_org and h.truck_id = v_t1 and h.ended_at is null)
       or not exists (select 1 from public.truck_trailer_hooks h
                       where h.id = v_h3 and h.truck_id = v_t2 and h.trailer_id = v_y and h.ended_at is null) then
      raise exception '0054 behaviour: the take-over did not move the trailer';
    end if;

    -- Unhook; unhooking again is not_found.
    perform public.unhook_trailer(v_org, v_h3);
    if (select h.ended_at from public.truck_trailer_hooks h where h.id = v_h3) is null then
      raise exception '0054 behaviour: unhook did not end the hook';
    end if;
    v_code := null;
    begin
      perform public.unhook_trailer(v_org, v_h3);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0002 not_found' then
      raise exception '0054 behaviour: unhooking an ended hook answered %', v_code;
    end if;

    -- Archiving the trailer ends its open hook; an archived trailer is not hooked again.
    v_h4 := public.hook_trailer(v_org, v_t2, v_x);
    perform pg_catalog.set_config('request.jwt.claims', '', true);
    update public.trailers set archived_at = now() where id = v_x;
    if (select h.ended_at from public.truck_trailer_hooks h where h.id = v_h4) is null then
      raise exception '0054 behaviour: archiving the trailer did not end its hook';
    end if;
    perform pg_catalog.set_config('request.jwt.claims', v_as_editor, true);
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t2, v_x);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 asset_archived' then
      raise exception '0054 behaviour: hooking an archived trailer answered %', v_code;
    end if;

    -- Archiving the truck ends its open hook too.
    v_id := public.hook_trailer(v_org, v_t1, v_y);
    perform pg_catalog.set_config('request.jwt.claims', '', true);
    update public.trucks set archived_at = now() where id = v_t1;
    if (select h.ended_at from public.truck_trailer_hooks h where h.id = v_id) is null then
      raise exception '0054 behaviour: archiving the truck did not end its hook';
    end if;

    -- assign_equipment refuses a trailer, right after its right check (a drivers editor).
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_dispatcher, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_dispatcher)::text, true);
    v_code := null;
    begin
      perform public.assign_equipment(v_org, gen_random_uuid(), 'trailer', v_y);
    exception when others then v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from '22023 trailer_hooks_to_truck' then
      raise exception '0054 behaviour: assigning a trailer answered %', v_code;
    end if;

    perform pg_catalog.set_config('request.jwt.claims', '', true);
    raise exception '0054 self-test: undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null; -- every row of the self-test is rolled back
  end;
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.organizations o where o.name = '0054 self-test')
     or exists (select 1 from auth.users u where u.id in (v_editor, v_viewer, v_dispatcher)) then
    raise exception '0054: the behaviour self-test left something behind';
  end if;
end $$;

commit;
