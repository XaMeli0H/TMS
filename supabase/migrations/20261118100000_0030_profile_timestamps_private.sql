-- 0030. A profile's created_at and updated_at are no longer readable by fellow members.
--
-- Applies on top of 0001–0028 (0001 created profiles and its grants; no
-- earlier file is edited). 0029 belongs to another branch; this file does not
-- depend on it.
--
-- Why: "profiles select" lets a member read the profile of everyone who shares
-- a room with them, and 0001 granted select on the whole table. created_at
-- tells a fellow member when the person's account was made, which can be older
-- than their membership: it reveals that an invited person already had an
-- account (in another company, or none). updated_at says when they last
-- changed their name, theme or zone. Neither is shown anywhere in the app.
--
-- How: column privileges cannot differ by row, so the table-wide select grant
-- of authenticated becomes a column list without the two timestamps. The
-- person themself and a platform administrator read them through
-- profile_timestamps(uuid), which answers nothing for anyone else. The row
-- policies are unchanged; the update grants (full_name, theme, release_seen,
-- timezone) are unchanged; profiles_set_updated_at still sets updated_at
-- (a trigger needs no column privilege). service_role keeps everything.
--
-- Release order: apply only after the app version that names its profile
-- columns is live. A client that selects `*` from profiles (or embeds
-- profiles(*)) is refused with 42501 once this is in. The app of this branch
-- names its columns everywhere (docs/deployment.md, section 1).

begin;

revoke select on table public.profiles from authenticated;
grant select (id, full_name, theme, timezone, release_seen) on table public.profiles to authenticated;

-- The two timestamps of one profile, for its own person or a platform admin.
-- No row for anyone else (a fellow member, another room, an unknown id).
create or replace function public.profile_timestamps(p_user uuid)
returns table (created_at timestamptz, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.created_at, p.updated_at
    from public.profiles p
   where p.id = p_user
     and (p.id = (select public.verified_uid()) or (select public.is_platform_admin()));
$$;

revoke all on function public.profile_timestamps(uuid) from public, anon, authenticated;
grant execute on function public.profile_timestamps(uuid) to authenticated;

-- ── Checks of this migration ───────────────────────────────────────────────

do $$
begin
  if has_table_privilege('authenticated', 'public.profiles', 'select') then
    raise exception '0030: authenticated still has the table-wide select on profiles';
  end if;
  if has_column_privilege('authenticated', 'public.profiles', 'created_at', 'select')
     or has_column_privilege('authenticated', 'public.profiles', 'updated_at', 'select') then
    raise exception '0030: the profile timestamps are still readable';
  end if;
  if (select pg_catalog.string_agg(p.column_name, ',' order by p.column_name)
        from information_schema.column_privileges p
       where p.table_schema = 'public' and p.table_name = 'profiles'
         and p.grantee = 'authenticated' and p.privilege_type = 'SELECT') <> 'full_name,id,release_seen,theme,timezone' then
    raise exception '0030: unexpected select grants on profiles';
  end if;
  if (select pg_catalog.string_agg(p.column_name, ',' order by p.column_name)
        from information_schema.column_privileges p
       where p.table_schema = 'public' and p.table_name = 'profiles'
         and p.grantee = 'authenticated' and p.privilege_type = 'UPDATE') <> 'full_name,release_seen,theme,timezone' then
    raise exception '0030: the update grants on profiles changed';
  end if;
  if exists (select 1 from information_schema.columns c
              where c.table_schema = 'public' and c.table_name = 'profiles'
                and c.column_name not in ('id', 'full_name', 'theme', 'timezone', 'release_seen', 'created_at', 'updated_at')) then
    raise exception '0030: profiles has a column this migration does not know (decide its select grant)';
  end if;
  if has_table_privilege('anon', 'public.profiles', 'select')
     or has_column_privilege('anon', 'public.profiles', 'full_name', 'select') then
    raise exception '0030: anon can read profiles';
  end if;
  if not has_function_privilege('authenticated', 'public.profile_timestamps(uuid)', 'execute')
     or has_function_privilege('anon', 'public.profile_timestamps(uuid)', 'execute') then
    raise exception '0030: wrong execute rights on profile_timestamps';
  end if;
end;
$$;

commit;
