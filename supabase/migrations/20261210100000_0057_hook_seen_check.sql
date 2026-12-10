-- 0057: hook_trailer checks what the person saw. Two rare races of 0054 (docs/NIGHT.md, 8 December 07:48):
--   1. A person agrees to take a trailer from truck A; meanwhile someone moves it to truck B. The take-over
--      then takes it from B without asking again.
--   2. Hooking ends the truck's open hook silently; meanwhile someone hooks another trailer to that truck.
--      The person then unhooks a trailer they never saw.
-- hook_trailer gets three optional arguments: p_seen (the call carries what the dialog showed),
-- p_seen_trailer_truck (the truck the trailer was on, null = free) and p_seen_truck_trailer (the trailer
-- the truck had, null = none). With p_seen, under the function's locks, either differing from the data
-- raises hook_changed and changes nothing. Without p_seen (an app of before this release, which calls it
-- by name with the first five arguments) the function behaves exactly as 0054's.
-- The same pair already hooked still returns that hook first: the person's wish is already true.
-- Changes no data. 0054's function body is copied unchanged; every changed line is marked "-- 0057:".
-- Release order: this file first, then the app (an old app's calls still resolve to the new function).

begin;

-- A busy function makes the file fail and roll back after 10 seconds of waiting for a lock
-- (docs/deployment.md: run it again later).
set local lock_timeout = '10s';

-- 0057: the five-argument function goes; the eight-argument one answers the same named calls.
drop function public.hook_trailer(uuid, uuid, uuid, boolean, text);

create function public.hook_trailer(
  p_organization_id uuid,
  p_truck_id uuid,
  p_trailer_id uuid,
  p_take_over boolean default false,
  p_note text default null,
  p_seen boolean default false,          -- 0057
  p_seen_trailer_truck uuid default null, -- 0057
  p_seen_truck_trailer uuid default null  -- 0057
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
  v_truck_trailer uuid; -- 0057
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

  -- 3. The open hooks this call may end, locked in id order before any is read.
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

  -- 0057: what the person saw, checked under the locks: the trailer's truck and the truck's trailer.
  -- Nobody can open or end either hook while we hold the advisory locks and the rows.
  if coalesce(p_seen, false) then
    select h.trailer_id into v_truck_trailer
      from public.truck_trailer_hooks h
     where h.organization_id = p_organization_id and h.truck_id = p_truck_id and h.ended_at is null;
    if v_open_truck is distinct from p_seen_trailer_truck
       or v_truck_trailer is distinct from p_seen_truck_trailer then
      raise exception 'hook_changed';
    end if;
  end if;

  if v_open_id is not null then
    if not coalesce(p_take_over, false) then
      raise exception 'trailer_taken';
    end if;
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

revoke all on function public.hook_trailer(uuid, uuid, uuid, boolean, text, boolean, uuid, uuid) from public, anon, authenticated;
grant execute on function public.hook_trailer(uuid, uuid, uuid, boolean, text, boolean, uuid, uuid) to authenticated, service_role;

-- ── Self-checks ────────────────────────────────────────────────────────────

-- One hook_trailer, granted as 0054's, security definer with an empty search_path.
do $$
declare
  f constant text := 'public.hook_trailer(uuid, uuid, uuid, boolean, text, boolean, uuid, uuid)';
begin
  if (select count(*) from pg_catalog.pg_proc p
       where p.proname = 'hook_trailer' and p.pronamespace = 'public'::regnamespace) <> 1 then
    raise exception '0057: expected one public.hook_trailer';
  end if;
  if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute')
     or not has_function_privilege('service_role', f, 'execute') then
    raise exception '0057: wrong execute grants on %', f;
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = f::regprocedure and p.prosecdef
                    and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0057: % must be security definer with an empty search_path', f;
  end if;
end $$;

-- Behaviour, undone by rolling back its inner block (pattern 0054): a trucks editor, trucks
-- ST-1 and ST-2, trailers ST-X and ST-Y. Without the right to write auth.users and auth.sessions
-- the block is skipped with a warning.
do $$
declare
  v_org uuid;
  v_editor uuid := gen_random_uuid();
  v_t1 uuid;
  v_t2 uuid;
  v_x uuid;
  v_y uuid;
  v_h uuid;
  v_id uuid;
  v_code text;
begin
  if not (has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
          and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false)) then
    raise warning '0057: % cannot write auth.users and auth.sessions; the behaviour self-test is skipped', current_user;
    return;
  end if;
  begin
    insert into public.organizations (name) values ('0057 self-test') returning id into v_org;
    insert into auth.users (id, email, raw_user_meta_data) values
      (v_editor, '0057-editor-' || v_editor::text || '@example.invalid', '{"full_name": "Self-test Editor"}'::jsonb);
    insert into auth.sessions (id, user_id) values (v_editor, v_editor);
    insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
      (v_org, v_editor, false, '{"trucks": "edit", "trailers": "view"}'::jsonb);
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_t1;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-2') returning id into v_t2;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-X') returning id into v_x;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-Y') returning id into v_y;
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_editor, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_editor)::text, true);

    -- Seen right (X free, ST-1 empty): hooks.
    v_h := public.hook_trailer(v_org, v_t1, v_x, false, null, true, null, null);

    -- Race 1: the person saw X free, but it is on ST-1 now. Taking it to ST-2 is refused, nothing changes.
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t2, v_x, true, null, true, null, null);
    exception when others then v_code := sqlerrm;
    end;
    if v_code is distinct from 'hook_changed'
       or not exists (select 1 from public.truck_trailer_hooks h where h.id = v_h and h.ended_at is null) then
      raise exception '0057 behaviour: a take-over of a trailer that moved answered %', v_code;
    end if;

    -- Race 2: the person saw ST-1 empty, but X is on it now. Hooking Y there is refused, X stays.
    v_code := null;
    begin
      perform public.hook_trailer(v_org, v_t1, v_y, false, null, true, null, null);
    exception when others then v_code := sqlerrm;
    end;
    if v_code is distinct from 'hook_changed'
       or not exists (select 1 from public.truck_trailer_hooks h where h.id = v_h and h.ended_at is null) then
      raise exception '0057 behaviour: unhooking a trailer the person did not see answered %', v_code;
    end if;

    -- Seen right (X on ST-1): Y replaces X on ST-1.
    v_id := public.hook_trailer(v_org, v_t1, v_y, false, null, true, null, v_x);
    if not exists (select 1 from public.truck_trailer_hooks h where h.id = v_h and h.ended_at is not null)
       or not exists (select 1 from public.truck_trailer_hooks h where h.id = v_id and h.trailer_id = v_y and h.ended_at is null) then
      raise exception '0057 behaviour: the change the person saw did not happen';
    end if;

    -- Without p_seen (an old app): the 0054 behaviour, a take-over with no check.
    v_id := public.hook_trailer(v_org, v_t2, v_y, true);
    if not exists (select 1 from public.truck_trailer_hooks h where h.id = v_id and h.truck_id = v_t2 and h.ended_at is null) then
      raise exception '0057 behaviour: a call without p_seen no longer takes over';
    end if;

    -- The same pair already hooked: returns that hook, whatever the person saw.
    if public.hook_trailer(v_org, v_t2, v_y, false, null, true, null, null) is distinct from v_id then
      raise exception '0057 behaviour: hooking the same pair again is no longer a no-op';
    end if;

    raise exception '0057 behaviour: undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null;
  end;
  if exists (select 1 from public.organizations o where o.name = '0057 self-test') then
    raise exception '0057: the behaviour check left something behind';
  end if;
end $$;

commit;
