-- 0020. A person's own time zone.
--
-- Applies on top of 0001–0016 (0001 created profiles; it is not edited). The
-- numbers 0017–0019 belong to other branches; this file does not depend on them.
--
-- profiles.timezone: the zone event times (created, changed, history, last
-- sync, ETA) are shown in for this person. Null = follow the active room's
-- zone (organizations.timezone), which every existing row starts with: no
-- backfill, nobody is asked. The allowed list is organizations.timezone's.
-- Business days (today, pay weeks, report periods, due dates) and stop times
-- never read it: they stay in the room's or the place's zone.
--
-- Written exactly like full_name and theme: the column-level update grant to
-- authenticated, under the existing "profiles update" policy (own row only,
-- verified_uid()). Select is the table grant 0001 gave (a roommate may read
-- it, as the name). No new function, policy or trigger: profiles_set_updated_at
-- already covers the column.

begin;

alter table public.profiles
  add column timezone text check (timezone is null or timezone in (
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
    'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'
  ));

grant update (timezone) on table public.profiles to authenticated;

-- Self-check: the column is nullable with no default, and only the expected
-- columns of profiles are writable by clients (release_seen comes from 0019,
-- which applies first).
do $$
begin
  if (select c.is_nullable from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'profiles' and c.column_name = 'timezone') <> 'YES'
     or (select c.column_default from information_schema.columns c
          where c.table_schema = 'public' and c.table_name = 'profiles' and c.column_name = 'timezone') is not null then
    raise exception '0020: profiles.timezone must be nullable without a default';
  end if;
  if (select pg_catalog.string_agg(p.column_name, ',' order by p.column_name)
        from information_schema.column_privileges p
       where p.table_schema = 'public' and p.table_name = 'profiles'
         and p.grantee = 'authenticated' and p.privilege_type = 'UPDATE') <> 'full_name,release_seen,theme,timezone' then
    raise exception '0020: unexpected update grants on profiles';
  end if;
end $$;

commit;
