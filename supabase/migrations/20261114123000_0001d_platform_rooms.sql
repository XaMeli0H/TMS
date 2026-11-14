-- 0001d. The platform's rooms list (spec 5.3; Task 8).
--
-- The platform area is the one place that reads across rooms on purpose. The
-- server calls this with the service key after requirePlatform()
-- (src/lib/platform/room-queries.ts); nobody else may execute it. One page of
-- rooms, filtered, in an explicit order that ends on the unique id, with each
-- room's count of active members (counted here, so no member row leaves the
-- database) and the total of the filtered list.
--
--   p_archived  false: live rooms; true: archived rooms.
--   p_q         part of the name, case-insensitive; % _ \ are taken literally.
--   p_sort      'name' | 'timezone' | 'members' | 'modules' | 'created'; anything
--               else sorts by name. Ties: name, then id.
--   p_limit     1..200; p_offset >= 0.
-- `modules` counts the switchable modules ('admin' is always on and not counted).

begin;

create or replace function public.platform_room_list(
  p_archived boolean, p_q text, p_sort text, p_desc boolean, p_limit integer, p_offset integer
)
returns table (
  id uuid, name text, timezone text, enabled_modules text[], archived_at timestamptz,
  created_at timestamptz, updated_at timestamptz, member_count bigint, module_count integer, total_count bigint
)
language sql stable security invoker set search_path = '' as $$
  with base as (
    select o.id, o.name, o.timezone, o.enabled_modules, o.archived_at, o.created_at, o.updated_at,
           (select count(*) from public.organization_members m
             where m.organization_id = o.id and m.is_active) as member_count,
           cardinality(array_remove(o.enabled_modules, 'admin')) as module_count
      from public.organizations o
     where (o.archived_at is not null) = coalesce(p_archived, false)
       and (coalesce(p_q, '') = ''
            or o.name ilike '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  )
  select b.id, b.name, b.timezone, b.enabled_modules, b.archived_at, b.created_at, b.updated_at,
         b.member_count, b.module_count, count(*) over ()
    from base b
   order by
     case when not p_desc and p_sort = 'timezone' then b.timezone end asc,
     case when p_desc and p_sort = 'timezone' then b.timezone end desc,
     case when not p_desc and p_sort = 'members' then b.member_count end asc,
     case when p_desc and p_sort = 'members' then b.member_count end desc,
     case when not p_desc and p_sort = 'modules' then b.module_count end asc,
     case when p_desc and p_sort = 'modules' then b.module_count end desc,
     case when not p_desc and p_sort = 'created' then b.created_at end asc,
     case when p_desc and p_sort = 'created' then b.created_at end desc,
     case when p_desc and p_sort = 'name' then lower(b.name) end desc,
     lower(b.name), b.id
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.platform_room_list(boolean, text, text, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.platform_room_list(boolean, text, text, boolean, integer, integer) to service_role;

commit;
