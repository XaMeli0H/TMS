-- 0019. Release notes: the newest release a person marked as read.
--
-- The notes themselves live in code (src/lib/releases/notes.ts). The (app)
-- layout shows a "What's new" dialog with the releases newer than
-- profiles.release_seen; "Mark as read" (markReleasesRead in
-- src/lib/actions/shell.ts) stores the newest id. Null: never marked, which
-- shows only the latest release.
--
-- Protected exactly as the other personal columns of profiles (full_name,
-- theme, migration 0001): a column grant to authenticated, and the existing
-- "profiles update" policy, which lets a user update only the row whose id is
-- verified_uid() (using and with check). No new policy, no definer function:
-- nobody can set another user's value, and this grant opens no other column.
--
-- The check mirrors RELEASE_ID_RE of notes.ts: "YYYY-MM-DD.N".

begin;

alter table public.profiles add column release_seen text;

alter table public.profiles add constraint profiles_release_seen_shape
  check (release_seen is null or (length(release_seen) <= 14 and release_seen ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]{1,3}$'));

grant update (release_seen) on table public.profiles to authenticated;

-- ── Self-tests inside this transaction ─────────────────────────────────────

do $$
declare
  r text;
begin
  if not has_column_privilege('authenticated', 'public.profiles', 'release_seen', 'update') then
    raise exception '0019: authenticated cannot update release_seen';
  end if;
  -- The columns a client must never write stay closed.
  foreach r in array array['id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.profiles', r, 'update') then
      raise exception '0019: authenticated may update profiles.%', r;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.profiles', 'insert,delete')
     or has_table_privilege('anon', 'public.profiles', 'select,insert,update,delete') then
    raise exception '0019: profiles privileges widened';
  end if;
  -- The update policy is still the own-row one, the only update policy on profiles.
  if (select count(*) from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'profiles' and cmd in ('UPDATE', 'ALL')) <> 1 then
    raise exception '0019: profiles has another update policy';
  end if;
  -- The check is in place (qa-rls proves what it refuses on a real row).
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_release_seen_shape') then
    raise exception '0019: the release_seen check is missing';
  end if;
end $$;

commit;
