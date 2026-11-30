-- 0035. Files of a truck, a trailer, an accident and the company (feedback
-- item 8; owner decisions 145 and 146;
-- docs/superpowers/specs/2026-11-29-accident-statuses-and-files-design.md,
-- "Как устроено: файлы"): upload, open and remove, the way the office files a
-- load's documents (0008 section 10).
--
-- room_files: one row per filed object. Its owner is exactly one truck,
-- trailer or accident of the room (that column filled, a composite foreign
-- key keeps it in the room), or the company, which is the room itself (all
-- three empty). Each owner type takes its own kinds
-- (src/lib/documents/room-file-kinds.ts lists the same). The object lives in
-- the private bucket room-files as
-- <organization_id>/<owner_type>/<owner id>/<uuid>.<ext>, all lower case,
-- the company's owner id being the room id
-- (src/lib/documents/room-file-paths.ts builds it); the extension is that of
-- the type sniffed from the file's first bytes (mime); 1 byte .. 25 MB. No
-- hard delete: Remove archives the row and the object stays.
--
-- Rights. A truck's files are read with trucks view, a trailer's with
-- trailers view, an accident's with safety view, the company's by any active
-- member of the room (decision 145); the bucket's objects are read by the same
-- four rules through their first two folders (room, owner type). Files are
-- added and removed with edit of that module, the company's with admin edit;
-- the Safety right gives no truck or trailer files (decision 146). A closed
-- accident still takes and gives up files; an archived truck, trailer or
-- accident does neither (not_found) until it is restored.
--
-- Writers. No client writes the table or the bucket: select only, and no
-- insert, update or delete policy. room_file_add is the service key's alone
-- (the server files an object after its own guard and after reading the
-- stored bytes, as document_add); room_file_archive is the signed-in user's.
-- Both check the room, the owner and the right themselves and raise the codes
-- of 0008 (src/lib/documents/db-errors.ts): not_found, forbidden (42501),
-- invalid_choice, invalid_input, file_too_large, document_file_missing,
-- conflict, stale_record. room_file_object_problem, room_file_object_release
-- and room_file_objects_sweep are 0008's document_object_problem,
-- document_object_release and document_objects_sweep for this bucket and path
-- form, under the same object row locks.
--
-- room_file_list: every column of room_files with the uploader's name, for
-- every reader of the file (a current or former member of the file's room by
-- name, a platform admin as "Platform support"). It has owner rights on
-- purpose, as 0013's repair_order_event_list, so its where clause is its own
-- gate: the four rules of the table's policy, with security_barrier.
--
-- audit_required_rights: 0034's list plus file_added and file_removed of a
-- truck, a trailer and an accident (the owner's module, edit) and of the
-- organization (the company's files: admin edit). Each event is recorded on
-- the owner (entity id: the unit, the accident or the room). The self-test
-- compares the whole list before and after.

begin;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.room_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  owner_type text not null check (owner_type in ('truck', 'trailer', 'accident', 'company')),
  truck_id uuid,
  trailer_id uuid,
  accident_id uuid,
  kind text not null,
  -- <organization_id>/<owner_type>/<owner id>/<uuid>.<ext> (room_files_path).
  file_path text not null,
  original_name text not null check (length(original_name) between 1 and 255),
  -- At most 25 MB, the bucket's file_size_limit.
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  mime text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff')),
  -- The member (or platform admin) who filed it; null once that account is deleted.
  uploaded_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint room_files_file_path_key unique (file_path),
  -- Exactly the owner's own column; none for the company (the room itself).
  constraint room_files_owner check (
    (owner_type = 'truck' and truck_id is not null and trailer_id is null and accident_id is null)
    or (owner_type = 'trailer' and trailer_id is not null and truck_id is null and accident_id is null)
    or (owner_type = 'accident' and accident_id is not null and truck_id is null and trailer_id is null)
    or (owner_type = 'company' and truck_id is null and trailer_id is null and accident_id is null)
  ),
  constraint room_files_kind check (
    (owner_type in ('truck', 'trailer')
      and kind in ('registration', 'insurance', 'inspection', 'title', 'lease', 'photo', 'other'))
    or (owner_type = 'accident'
      and kind in ('police_report', 'insurance_claim', 'photo', 'repair_estimate', 'driver_statement', 'citation', 'other'))
    or (owner_type = 'company'
      and kind in ('insurance_certificate', 'operating_authority', 'w9', 'ifta_license', 'other'))
  ),
  -- Inside the row's room and owner folder; the pattern is built from uuids and
  -- fixed words only. An unknown owner type or a missing owner column leaves it
  -- null (passed here), and room_files_owner refuses that row.
  constraint room_files_path check (
    file_path ~ ('^' || organization_id::text
                 || case owner_type
                      when 'truck' then '/truck/' || truck_id::text
                      when 'trailer' then '/trailer/' || trailer_id::text
                      when 'accident' then '/accident/' || accident_id::text
                      when 'company' then '/company/' || organization_id::text
                    end
                 || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$')
  ),
  constraint room_files_mime_matches_path check (
    pg_catalog.split_part(file_path, '.', 2) = case mime
      when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
      when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end
  ),
  constraint room_files_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint room_files_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id),
  constraint room_files_accident_fk foreign key (organization_id, accident_id)
    references public.accidents (organization_id, id)
);

-- The Files section of a card: its owner's live files, newest first. The read
-- (src/lib/documents/room-file-queries.ts) filters on the owner's own column
-- (truck_id = …), which an index on coalesce(truck_id, trailer_id,
-- accident_id) cannot serve, so each owner type has its own partial index.
create index room_files_truck_idx on public.room_files (organization_id, truck_id, created_at desc, id desc)
  where truck_id is not null and archived_at is null;
create index room_files_trailer_idx on public.room_files (organization_id, trailer_id, created_at desc, id desc)
  where trailer_id is not null and archived_at is null;
create index room_files_accident_idx on public.room_files (organization_id, accident_id, created_at desc, id desc)
  where accident_id is not null and archived_at is null;
create index room_files_company_idx on public.room_files (organization_id, created_at desc, id desc)
  where owner_type = 'company' and archived_at is null;

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger room_files_set_updated_at
  before update on public.room_files
  for each row execute function public.set_updated_at();
create trigger room_files_prevent_org_change
  before update on public.room_files
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and the policy ──────────────────────────────────

alter table public.room_files enable row level security;

create policy "room_files select" on public.room_files
  for select to authenticated
  using (
    (owner_type = 'truck' and organization_id in (select public.module_org_ids('trucks')))
    or (owner_type = 'trailer' and organization_id in (select public.module_org_ids('trailers')))
    or (owner_type = 'accident' and organization_id in (select public.module_org_ids('safety')))
    or (owner_type = 'company' and organization_id in (select public.member_org_ids()))
  );

-- ── 4. Table privileges ────────────────────────────────────────────────────
-- Read only: rows are written by room_file_add and room_file_archive (section 6).

revoke all on table public.room_files from public, anon, authenticated;
grant select on table public.room_files to authenticated;
grant all on table public.room_files to service_role;

-- ── 5. room_file_list: the files with who uploaded them ───────────────────
-- Owner rights on purpose (as 0013's repair_order_event_list): a file's
-- reader sees who uploaded it without the loads or admin right
-- room_actor_name asks of its readers. The name follows room_actor_name's
-- rule (0001) within the file's own room: a current or former member of that
-- room by profile name (memberships are deactivated, never deleted), anyone
-- else (a platform admin) as "Platform support", null without an uploader
-- (the account is gone). The where clause is therefore the view's own gate:
-- exactly the four rules of "room_files select" (section 3), so the view
-- answers a caller no row the table's policy would not; security_barrier keeps
-- a caller's filters from running before it. scripts/qa-rls.cases.mjs
-- roomFilesCase and the self-test (9.2: the view against the table read as
-- authenticated, caller by caller) prove the gate. Columns are listed one by
-- one, so a later create or replace can append.

create view public.room_file_list with (security_invoker = false, security_barrier = true) as
select
  f.id,
  f.organization_id,
  f.owner_type,
  f.truck_id,
  f.trailer_id,
  f.accident_id,
  f.kind,
  f.file_path,
  f.original_name,
  f.size_bytes,
  f.mime,
  f.uploaded_by,
  f.archived_at,
  f.created_at,
  f.updated_at,
  case
    when f.uploaded_by is null then null
    when exists (select 1 from public.organization_members m where m.organization_id = f.organization_id and m.user_id = f.uploaded_by)
      then (select p.full_name from public.profiles p where p.id = f.uploaded_by)
    else 'Platform support'
  end as uploaded_by_name
from public.room_files f
where (f.owner_type = 'truck' and f.organization_id in (select public.module_org_ids('trucks')))
   or (f.owner_type = 'trailer' and f.organization_id in (select public.module_org_ids('trailers')))
   or (f.owner_type = 'accident' and f.organization_id in (select public.module_org_ids('safety')))
   or (f.owner_type = 'company' and f.organization_id in (select public.member_org_ids()));

revoke all on table public.room_file_list from public, anon, authenticated;
grant select on table public.room_file_list to authenticated, service_role;

-- ── 6. Writers ─────────────────────────────────────────────────────────────
-- Errors are the code as the message (P0001; forbidden: 42501), as in 0008
-- section 10. Lock order: the owner row (for share), then a stored object row
-- or the file row; the truck, trailer or accident is locked for share so that
-- archiving it waits for a filing or a removal of its files, and the owner
-- check holds until the call's row is written.

-- The stored object behind a new file row, as document_object_problem judges
-- a load's: the owner type is one of the four, the company's owner id is the
-- room; the path is <p_org>/<p_owner_type>/<p_owner_id>/<uuid>.<ext> with the
-- extension of p_mime; the size is 1 byte .. 25 MB; the object exists in the
-- room-files bucket, is not marked for removal (tms_released, set by
-- room_file_object_release under the row's update lock) and storage recorded
-- exactly p_size and p_mime for it. Returns null or the code to raise. The
-- object row is locked for share until the caller's transaction ends, so a
-- removal and a filing of one object wait for each other.
create or replace function public.room_file_object_problem(
  p_org uuid,
  p_owner_type text,
  p_owner_id uuid,
  p_path text,
  p_size bigint,
  p_mime text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ext text;
  v_size text;
  v_type text;
  v_released boolean;
begin
  v_ext := case p_mime
    when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end;
  -- The owner type first: only one of the four fixed words goes into the pattern below.
  if v_ext is null or p_org is null or p_owner_id is null or p_path is null or p_size is null
     or p_owner_type is null or p_owner_type not in ('truck', 'trailer', 'accident', 'company') then
    return 'invalid_input';
  end if;
  if (p_owner_type = 'company' and p_owner_id <> p_org)
     or p_path !~ ('^' || p_org::text || '/' || p_owner_type || '/' || p_owner_id::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || v_ext || '$') then
    return 'invalid_input';
  end if;
  if p_size < 1 then
    return 'invalid_input';
  end if;
  if p_size > 26214400 then
    return 'file_too_large';
  end if;
  select o.metadata ->> 'size', o.metadata ->> 'mimetype', o.metadata ? 'tms_released' into v_size, v_type, v_released
    from storage.objects o
   where o.bucket_id = 'room-files' and o.name = p_path
     for share;
  if not found or v_released or v_size is null or v_size !~ '^\d{1,12}$' or v_type is null then
    return 'document_file_missing';
  end if;
  if v_size::bigint <> p_size or pg_catalog.lower(pg_catalog.split_part(v_type, ';', 1)) <> p_mime then
    return 'invalid_input';
  end if;
  return null;
end;
$$;

-- Files an object of room p_org for its owner (p_owner_type truck, trailer,
-- accident or company; for the company p_owner_id is p_org) as user p_actor.
-- Service role only: the server action calls it after its guard and after
-- reading the stored object's first bytes (src/lib/actions/room-files.ts).
-- p_actor's level on the owner's module (trucks, trailers, safety; admin for
-- the company) decides as document_add decides on loads: an active member of
-- the non-archived room with the module enabled ('admin' always is), viewing
-- it (owner, admin:edit, the module's view or edit; for the company any active
-- member) and editing it (owner, admin:edit, the module's edit; for the
-- company owner or admin:edit), or a platform admin. The owner must be live in
-- the room: a closed accident is, an archived truck, trailer or accident is
-- not (not_found). p_original_name is the browser's file name (1..255
-- characters after trimming). Raises not_found (no view, another room, no
-- such or an archived owner, an unknown owner type), forbidden, invalid_choice
-- (a kind of another owner type), invalid_input (name, path, size, mime),
-- file_too_large, document_file_missing, and conflict when the path already
-- names a file. Returns the new file's id.
create or replace function public.room_file_add(
  p_org uuid,
  p_actor uuid,
  p_owner_type text,
  p_owner_id uuid,
  p_kind text,
  p_file_path text,
  p_original_name text,
  p_size_bytes bigint,
  p_mime text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text := pg_catalog.btrim(coalesce(p_original_name, ''));
  v_module text := case p_owner_type
    when 'truck' then 'trucks' when 'trailer' then 'trailers' when 'accident' then 'safety' when 'company' then 'admin' end;
  v_level text;
  v_problem text;
  v_id uuid;
begin
  -- The actor's level on the module in p_org: 'edit', 'view' or null (no access, archived room, module off).
  select case
           when exists (select 1 from public.platform_admins pa where pa.user_id = p_actor) then 'edit'
           when m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> v_module) = 'edit' then 'edit'
           -- Every active member reads the company's files (decision 145).
           when v_module = 'admin' or (m.module_access ->> v_module) = 'view' then 'view'
         end
    into v_level
    from public.organizations o
    left join public.organization_members m on m.organization_id = o.id and m.user_id = p_actor and m.is_active
   where o.id = p_org and o.archived_at is null
     and (v_module = 'admin' or v_module = any (o.enabled_modules))
     and (m.user_id is not null or exists (select 1 from public.platform_admins pa where pa.user_id = p_actor));
  if p_actor is null or p_org is null or p_owner_id is null or v_module is null or v_level is null then
    raise exception 'not_found';
  end if;
  -- The owner, live in p_org; the company is the room itself (live: the query above).
  if p_owner_type = 'truck' then
    perform 1 from public.trucks t
     where t.organization_id = p_org and t.id = p_owner_id and t.archived_at is null for share;
  elsif p_owner_type = 'trailer' then
    perform 1 from public.trailers t
     where t.organization_id = p_org and t.id = p_owner_id and t.archived_at is null for share;
  elsif p_owner_type = 'accident' then
    perform 1 from public.accidents a
     where a.organization_id = p_org and a.id = p_owner_id and a.archived_at is null for share;
  else
    perform 1 where p_owner_id = p_org;
  end if;
  if not found then
    raise exception 'not_found';
  end if;
  if v_level <> 'edit' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- The kinds of room_files_kind.
  if p_kind is null or not (
       (p_owner_type in ('truck', 'trailer')
         and p_kind in ('registration', 'insurance', 'inspection', 'title', 'lease', 'photo', 'other'))
       or (p_owner_type = 'accident'
         and p_kind in ('police_report', 'insurance_claim', 'photo', 'repair_estimate', 'driver_statement', 'citation', 'other'))
       or (p_owner_type = 'company'
         and p_kind in ('insurance_certificate', 'operating_authority', 'w9', 'ifta_license', 'other'))) then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if pg_catalog.length(v_name) not between 1 and 255 then
    raise exception 'invalid_input' using detail = 'original_name';
  end if;
  v_problem := public.room_file_object_problem(p_org, p_owner_type, p_owner_id, p_file_path, p_size_bytes, p_mime);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  if exists (select 1 from public.room_files f where f.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.room_files (organization_id, owner_type, truck_id, trailer_id, accident_id, kind, file_path,
                                 original_name, size_bytes, mime, uploaded_by)
  values (p_org, p_owner_type,
          case when p_owner_type = 'truck' then p_owner_id end,
          case when p_owner_type = 'trailer' then p_owner_id end,
          case when p_owner_type = 'accident' then p_owner_id end,
          p_kind, p_file_path, v_name, p_size_bytes, p_mime, p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

-- Removes (archives) a live file of p_org as the caller. In this order: a
-- file not live in p_org, or whose owner's module the caller may not view
-- (the company's: not a member), is not_found; without edit of that module
-- (the company's: admin edit) forbidden; an archived owner (truck, trailer,
-- accident; a closed accident is live) not_found; stale_record when the row
-- changed since p_expected_updated_at. The object stays in storage (no hard
-- delete).
create or replace function public.room_file_archive(p_org uuid, p_file_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.room_files;
  v_module text;
begin
  if public.verified_uid() is null or p_org is null or p_file_id is null then
    raise exception 'not_found';
  end if;
  select * into v from public.room_files f
   where f.id = p_file_id and f.organization_id = p_org and f.archived_at is null;
  if not found then
    raise exception 'not_found';
  end if;
  v_module := case v.owner_type
    when 'truck' then 'trucks' when 'trailer' then 'trailers' when 'accident' then 'safety' when 'company' then 'admin' end;
  if v.owner_type = 'company' then
    if not (p_org in (select public.member_org_ids())) then
      raise exception 'not_found';
    end if;
  elsif not (p_org in (select public.module_org_ids(v_module))) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids(v_module))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- The owner, live (the company: the room, live by member_org_ids above).
  if v.owner_type = 'truck' then
    perform 1 from public.trucks t
     where t.organization_id = p_org and t.id = v.truck_id and t.archived_at is null for share;
  elsif v.owner_type = 'trailer' then
    perform 1 from public.trailers t
     where t.organization_id = p_org and t.id = v.trailer_id and t.archived_at is null for share;
  elsif v.owner_type = 'accident' then
    perform 1 from public.accidents a
     where a.organization_id = p_org and a.id = v.accident_id and a.archived_at is null for share;
  else
    perform 1;
  end if;
  if not found then
    raise exception 'not_found';
  end if;
  select * into v from public.room_files f
   where f.id = p_file_id and f.organization_id = p_org and f.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
    raise exception 'stale_record';
  end if;
  update public.room_files f
     set archived_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where f.id = v.id;
end;
$$;

-- Removing unfiled objects (service role only), as 0008 section 10.3b does for
-- a load's: direct deletes from storage.objects are refused
-- (storage.protect_delete), so the app removes objects through the Storage
-- API; the decision is made here, under the object row's update lock.

-- Marks the object at p_path (inside the folder of p_org's owner) for removal
-- unless a file row (live or archived) names it. True when the caller should
-- remove it.
create or replace function public.room_file_object_release(p_org uuid, p_owner_type text, p_owner_id uuid, p_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_owner_id is null or p_path is null
     or p_owner_type is null or p_owner_type not in ('truck', 'trailer', 'accident', 'company') then
    return false;
  end if;
  if (p_owner_type = 'company' and p_owner_id <> p_org)
     or p_path !~ ('^' || p_org::text || '/' || p_owner_type || '/' || p_owner_id::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$') then
    return false;
  end if;
  perform 1 from storage.objects o where o.bucket_id = 'room-files' and o.name = p_path for update;
  if not found then
    return false;
  end if;
  -- A new statement after the lock: sees a filing that committed while this call waited.
  if exists (select 1 from public.room_files f where f.file_path = p_path) then
    return false;
  end if;
  update storage.objects o
     set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
   where o.bucket_id = 'room-files' and o.name = p_path;
  return true;
end;
$$;

-- The sweep of one owner's folder, run when an upload for that owner starts
-- or is confirmed: at most p_limit (1..100) objects under
-- <p_org>/<p_owner_type>/<p_owner_id>/ older than two hours (a signed upload
-- URL's term) that no file row names, oldest first, each marked as
-- room_file_object_release marks it. Rows another call holds are skipped; an
-- object marked before whose removal failed is handed back again. Returns
-- their names for removal.
create or replace function public.room_file_objects_sweep(p_org uuid, p_owner_type text, p_owner_id uuid, p_limit int)
returns setof text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if p_org is null or p_owner_id is null
     or p_owner_type is null or p_owner_type not in ('truck', 'trailer', 'accident', 'company')
     or (p_owner_type = 'company' and p_owner_id <> p_org) then
    return;
  end if;
  -- The prefix holds uuids, slashes and one of the four owner words: no LIKE wildcard.
  for v_name in
    select o.name
      from storage.objects o
     where o.bucket_id = 'room-files'
       and o.name like (p_org::text || '/' || p_owner_type || '/' || p_owner_id::text || '/%')
       and o.created_at < pg_catalog.now() - interval '2 hours'
       and not exists (select 1 from public.room_files f where f.file_path = o.name)
     order by o.created_at, o.name
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of o skip locked
  loop
    if not exists (select 1 from public.room_files f where f.file_path = v_name) then
      update storage.objects o
         set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
       where o.bucket_id = 'room-files' and o.name = v_name and not (coalesce(o.metadata, '{}'::jsonb) ? 'tms_released');
      return next v_name;
    end if;
  end loop;
end;
$$;

revoke all on function public.room_file_object_problem(uuid, text, uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.room_file_add(uuid, uuid, text, uuid, text, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.room_file_archive(uuid, uuid, timestamptz) from public, anon;
revoke all on function public.room_file_object_release(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.room_file_objects_sweep(uuid, text, uuid, int) from public, anon, authenticated;
grant execute on function public.room_file_add(uuid, uuid, text, uuid, text, text, text, bigint, text) to service_role;
grant execute on function public.room_file_archive(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.room_file_object_release(uuid, text, uuid, text) to service_role;
grant execute on function public.room_file_objects_sweep(uuid, text, uuid, int) to service_role;

-- ── 7. Storage: the private bucket room-files ─────────────────────────────
-- Object names are <organization_id>/<owner_type>/<owner id>/<file>. The first
-- folder is the room, compared as text with the caller's room ids (never cast
-- to uuid, so a malformed name is simply no match, not an error); the second
-- names the owner type, whose rule of section 3 applies. No insert, update or
-- delete policy: clients cannot write, overwrite, move or remove objects. An
-- object is created only through an upload URL the server signs with the
-- service key after its own guard, and becomes a file only when the server
-- has read its first bytes (room_file_add). Nothing for anon. Other buckets
-- are untouched: the policy names this bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-files', 'room-files', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff']::text[])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "room-files select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'room-files'
    and (
      ((storage.foldername(name))[2] = 'truck'
        and (storage.foldername(name))[1] in (select r::text from public.module_org_ids('trucks') r))
      or ((storage.foldername(name))[2] = 'trailer'
        and (storage.foldername(name))[1] in (select r::text from public.module_org_ids('trailers') r))
      or ((storage.foldername(name))[2] = 'accident'
        and (storage.foldername(name))[1] in (select r::text from public.module_org_ids('safety') r))
      or ((storage.foldername(name))[2] = 'company'
        and (storage.foldername(name))[1] in (select r::text from public.member_org_ids() r))
    )
  );

-- ── 8. audit_required_rights (0034's list plus the file rows) ─────────────

-- The list in force before this migration, kept for the self-test of section 9
-- (a setting of this transaction only), which compares it with the new one.
do $$
begin
  perform pg_catalog.set_config('tms.audit_rights_before_0035', coalesce((
    select pg_catalog.string_agg(x.pair, ';' order by x.pair)
      from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
              from pg_catalog.regexp_matches(
                     (select p.prosrc from pg_catalog.pg_proc p
                       where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                     '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x), ''), true);
end $$;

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
      ('organization', 'file_added', 'admin', 'edit'), ('organization', 'file_removed', 'admin', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 9. Self-tests inside this transaction ──────────────────────────────────
-- Comparisons use IS DISTINCT FROM, so a missing (null) value fails them;
-- refusals are matched by SQLSTATE and message.

-- 9.1 Rights, shapes and the audit list (nothing is written).
do $$
declare
  t text;
  v_before text[] := pg_catalog.string_to_array(nullif(pg_catalog.current_setting('tms.audit_rights_before_0035', true), ''), ';');
  v_after text[];
  v_added text[];
  v_want text[];
begin
  -- The table and the view: clients read, never write; anon nothing.
  foreach t in array array['public.room_files', 'public.room_file_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0035: anon has a privilege on %', t;
    end if;
    if not has_table_privilege('authenticated', t, 'select')
       or has_table_privilege('authenticated', t, 'insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0035: authenticated must read % and write nothing', t;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.room_files', 'select,insert,update,delete') then
    raise exception '0035: service_role cannot keep room_files (seed, qa sweep)';
  end if;
  if not exists (select 1 from pg_class c where c.oid = 'public.room_files'::regclass and c.relrowsecurity) then
    raise exception '0035: RLS is off on room_files';
  end if;
  if (select pg_catalog.count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'room_files') <> 1
     or not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'room_files'
                     and p.cmd = 'SELECT' and p.roles = '{authenticated}'::name[]) then
    raise exception '0035: room_files must have exactly one policy, a select for authenticated';
  end if;
  if (select pg_catalog.count(*) from pg_trigger g where g.tgrelid = 'public.room_files'::regclass and not g.tgisinternal
        and g.tgname in ('room_files_set_updated_at', 'room_files_prevent_org_change')) <> 2 then
    raise exception '0035: a trigger of room_files is missing';
  end if;
  -- The view has owner rights with a barrier (its where clause is the gate, proven in 9.2).
  if not exists (select 1 from pg_class c where c.oid = 'public.room_file_list'::regclass and c.relkind = 'v'
                  and 'security_barrier=true' = any (coalesce(c.reloptions, array[]::text[]))
                  and 'security_invoker=false' = any (coalesce(c.reloptions, array[]::text[]))) then
    raise exception '0035: room_file_list must be an owner-rights view with a barrier';
  end if;
  if (select pg_catalog.array_agg(c.column_name::text order by c.ordinal_position)
        from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'room_file_list')
     is distinct from
     (select pg_catalog.array_agg(c.column_name::text order by c.ordinal_position)
        from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'room_files')
       || array['uploaded_by_name'] then
    raise exception '0035: room_file_list is not every column of room_files and then uploaded_by_name';
  end if;

  -- Functions: the add, the release and the sweep for the service key only; the archive for signed-in users;
  -- the object check for nobody but its callers; all five owner-rights with an empty search_path.
  foreach t in array array['public.room_file_add(uuid, uuid, text, uuid, text, text, text, bigint, text)',
                           'public.room_file_object_release(uuid, text, uuid, text)',
                           'public.room_file_objects_sweep(uuid, text, uuid, integer)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute')
       or not has_function_privilege('service_role', t, 'execute') then
      raise exception '0035: % must be service_role only', t;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.room_file_archive(uuid, uuid, timestamptz)', 'execute')
     or not has_function_privilege('authenticated', 'public.room_file_archive(uuid, uuid, timestamptz)', 'execute') then
    raise exception '0035: wrong execute grants on room_file_archive';
  end if;
  if has_function_privilege('anon', 'public.room_file_object_problem(uuid, text, uuid, text, bigint, text)', 'execute')
     or has_function_privilege('authenticated', 'public.room_file_object_problem(uuid, text, uuid, text, bigint, text)', 'execute') then
    raise exception '0035: a client may execute room_file_object_problem';
  end if;
  if (select pg_catalog.count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('room_file_object_problem', 'room_file_add', 'room_file_archive',
                           'room_file_object_release', 'room_file_objects_sweep')
         and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) <> 5
     or (select pg_catalog.count(*) from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.proname like 'room\_file\_%') <> 5 then
    raise exception '0035: the file functions are not exactly five security definer functions with search_path = ''''';
  end if;

  -- Storage: a private bucket with its limit and types; exactly one policy names it, a select for
  -- authenticated; and no policy on storage.objects leaves out the bucket (it would open this one too).
  if not exists (select 1 from storage.buckets b
                  where b.id = 'room-files' and not b.public and b.file_size_limit = 26214400
                    and b.allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff']::text[]) then
    raise exception '0035: bucket room-files missing, public, or without its size limit and types';
  end if;
  if (select pg_catalog.count(*) from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%room-files%') <> 1
     or exists (select 1 from pg_policies p
       where p.schemaname = 'storage' and p.tablename = 'objects'
         and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%room-files%'
         and (p.cmd <> 'SELECT' or p.roles <> '{authenticated}'::name[])) then
    raise exception '0035: storage policies of room-files are not exactly one select for authenticated';
  end if;
  if exists (select 1 from pg_policies p
              where p.schemaname = 'storage' and p.tablename = 'objects'
                and (coalesce(p.qual, '') || coalesce(p.with_check, '')) not like '%bucket_id%') then
    raise exception '0035: a storage policy names no bucket, so it would open room-files too';
  end if;

  -- audit_required_rights before and after: every row of the list in force before this migration is still
  -- there, and the only new rows are the file rows (plus 0034's accident status row where the list in force
  -- predates 0034, as in a database 0034 has not reached).
  select pg_catalog.array_agg(x.pair order by x.pair) into v_after
    from (select m[1] || ',' || m[2] || ',' || m[3] || ',' || m[4] as pair
            from pg_catalog.regexp_matches(
                   (select p.prosrc from pg_catalog.pg_proc p
                     where p.oid = 'public.audit_required_rights(text, text)'::pg_catalog.regprocedure),
                   '\(''([a-z_.]+)'',\s*''([a-z_.*]+)'',\s*''([a-z_]+)'',\s*''(view|edit)''\)', 'g') m) x;
  if coalesce(pg_catalog.cardinality(v_before), 0) < 100 then
    raise exception '0035: the audit list in force before this migration was not read (% rows)', pg_catalog.cardinality(v_before);
  end if;
  if exists (select 1 from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after))) then
    raise exception '0035: audit_required_rights lost rows: %',
      (select pg_catalog.string_agg(b.pair, '; ') from pg_catalog.unnest(v_before) b (pair) where not (b.pair = any (v_after)));
  end if;
  select pg_catalog.array_agg(a.pair order by a.pair) into v_added
    from pg_catalog.unnest(v_after) a (pair) where not (a.pair = any (v_before));
  select pg_catalog.array_agg(w.pair order by w.pair) into v_want
    from pg_catalog.unnest(array[
      'truck,file_added,trucks,edit', 'truck,file_removed,trucks,edit',
      'trailer,file_added,trailers,edit', 'trailer,file_removed,trailers,edit',
      'accident,file_added,safety,edit', 'accident,file_removed,safety,edit',
      'organization,file_added,admin,edit', 'organization,file_removed,admin,edit',
      'accident,status,safety,edit']) w (pair)
   where not (w.pair = any (v_before));
  if v_added is distinct from v_want then
    raise exception '0035: audit_required_rights added % instead of %', v_added, v_want;
  end if;
  -- The function answers them: each file pair its module and edit; old pairs of four modules as in 0034.
  foreach t in array array['truck:file_added:trucks', 'truck:file_removed:trucks',
                           'trailer:file_added:trailers', 'trailer:file_removed:trailers',
                           'accident:file_added:safety', 'accident:file_removed:safety',
                           'organization:file_added:admin', 'organization:file_removed:admin'] loop
    if (select pg_catalog.array_agg(r.module || ':' || r.level)
          from public.audit_required_rights(pg_catalog.split_part(t, ':', 1), pg_catalog.split_part(t, ':', 2)) r)
         is distinct from array[pg_catalog.split_part(t, ':', 3) || ':edit'] then
      raise exception '0035: wrong rights for (%)', t;
    end if;
  end loop;
  if (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('load_document', 'create') r)
       is distinct from array['loads:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('fleet_option', 'create') r)
       is distinct from array['admin:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('invoice', 'create') r)
       is distinct from array['accounting:edit']
     or (select pg_catalog.array_agg(r.module || ':' || r.level) from public.audit_required_rights('accident', 'status') r)
       is distinct from array['safety:edit'] then
    raise exception '0035: an older audit_required_rights pair changed';
  end if;
end $$;

-- 9.2 Behaviour. Everything it writes (rooms, throwaway accounts and their
-- sessions, units, accidents, stored objects, file rows) is undone by rolling
-- back its inner block at the end: storage refuses direct deletes from
-- storage.objects (storage.protect_delete), and a rollback needs no exception
-- to that rule. room_file_archive needs a session: each throwaway account has
-- one with the account's own id, and request.jwt.claims is set for this
-- transaction only, as 0009's self-test signs in. Without the right to write
-- auth.users, auth.sessions and storage.objects past their RLS the block is
-- skipped with a warning (qa:rls covers the same ground); where Storage
-- refuses a direct insert into storage.objects all the same (hosted Storage
-- may: a privilege or a trigger of its own), a probe before the first stored
-- object skips, with a warning, the checks that need stored objects, after
-- the table's own checks have run.
do $$
declare
  v_org uuid;
  v_other uuid;
  v_owner uuid := pg_catalog.gen_random_uuid();
  v_viewer uuid := pg_catalog.gen_random_uuid();
  v_member uuid := pg_catalog.gen_random_uuid();
  v_safety uuid := pg_catalog.gen_random_uuid();
  v_outsider uuid := pg_catalog.gen_random_uuid();
  v_support uuid := pg_catalog.gen_random_uuid();
  v_truck uuid;
  v_parked uuid;
  v_foreign uuid;
  v_trailer uuid;
  v_old_trailer uuid;
  v_open uuid;
  v_closed uuid;
  v_gone uuid;
  v_truck_file uuid;
  v_trailer_file uuid;
  v_accident_file uuid;
  v_company_file uuid;
  v_control_file uuid;
  v_open_file uuid;
  v_support_file uuid;
  v_other_file uuid;
  v_id uuid;
  v_row public.room_files;
  v_case record;
  v_code text;
  v_stmt text;
  v_failed boolean;
  v_path text;
  v_png text;
  v_truck_pdf text;
  v_wrong_company text;
  v_old1 text;
  v_old2 text;
  v_fresh text;
  v_filed_old text;
  v_elsewhere text;
  v_names text[];
  v_foreign_names text[];
  v_released boolean[];
  v_want_ids uuid[];
  v_view_ids uuid[];
  v_table_ids uuid[];
  v_count bigint;
  v_name text;
  -- The role this block runs as (the migration's), restored after each read as authenticated.
  v_role name := current_user;
  v_can_set boolean;
  v_now timestamptz := pg_catalog.now();
  v_pdf jsonb := pg_catalog.jsonb_build_object('size', 2048, 'mimetype', 'application/pdf');
  -- The storage probe (before the first stored object): the error's context and schema, and the refusal it read.
  v_probe_context text;
  v_probe_schema text;
  v_storage_refusal text;
begin
  if not (has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
          and has_table_privilege('storage.objects', 'insert')
          and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false)) then
    raise warning '0035: % cannot write auth.users, auth.sessions and storage.objects past their RLS; the behaviour self-test is skipped', current_user;
    return;
  end if;

  begin
    -- A room with an owner, a trucks viewer, a member without modules, a Safety editor; another room
    -- with its owner; a platform admin who is not in the first room. Units and accidents live, archived and closed.
    insert into public.organizations (name) values ('0035 self-test') returning id into v_org;
    insert into public.organizations (name) values ('0035 self-test other') returning id into v_other;
    insert into auth.users (id, email, raw_user_meta_data) values
      (v_owner, '0035-owner-' || v_owner::text || '@example.invalid', '{"full_name": "Self-test Owner"}'::jsonb),
      (v_viewer, '0035-viewer-' || v_viewer::text || '@example.invalid', '{"full_name": "Self-test Viewer"}'::jsonb),
      (v_member, '0035-member-' || v_member::text || '@example.invalid', '{"full_name": "Self-test Member"}'::jsonb),
      (v_safety, '0035-safety-' || v_safety::text || '@example.invalid', '{"full_name": "Self-test Safety"}'::jsonb),
      (v_outsider, '0035-outsider-' || v_outsider::text || '@example.invalid', '{"full_name": "Self-test Outsider"}'::jsonb),
      (v_support, '0035-support-' || v_support::text || '@example.invalid', '{"full_name": "Self-test Support"}'::jsonb);
    insert into auth.sessions (id, user_id) values
      (v_owner, v_owner), (v_viewer, v_viewer), (v_member, v_member), (v_safety, v_safety), (v_outsider, v_outsider),
      (v_support, v_support);
    insert into public.platform_admins (user_id) values (v_support);
    insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
      (v_org, v_owner, true, '{}'::jsonb),
      (v_org, v_viewer, false, '{"trucks": "view"}'::jsonb),
      (v_org, v_member, false, '{}'::jsonb),
      (v_org, v_safety, false, '{"safety": "edit"}'::jsonb),
      (v_other, v_outsider, true, '{}'::jsonb),
      -- The platform admin is a member of the other room only: his file in this room is "Platform support".
      (v_other, v_support, false, '{}'::jsonb);
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_truck;
    insert into public.trucks (organization_id, unit_number, archived_at) values (v_org, 'ST-2', v_now) returning id into v_parked;
    insert into public.trucks (organization_id, unit_number) values (v_other, 'ST-3') returning id into v_foreign;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-4') returning id into v_trailer;
    insert into public.trailers (organization_id, unit_number, archived_at) values (v_org, 'ST-5', v_now) returning id into v_old_trailer;
    insert into public.accidents (organization_id, occurred_at, description)
      values (v_org, v_now - interval '3 days', 'Self-test open case') returning id into v_open;
    insert into public.accidents (organization_id, occurred_at, description, status, closed_at, closing_note)
      values (v_org, v_now - interval '9 days', 'Self-test closed case', 'closed', v_now, 'Claim paid.') returning id into v_closed;
    insert into public.accidents (organization_id, occurred_at, description, archived_at)
      values (v_org, v_now - interval '20 days', 'Self-test archived case', v_now) returning id into v_gone;

    -- The table's own checks (23514): kinds and owner columns per owner type, the path and its extension, the sizes.
    v_path := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text;
    foreach v_stmt in array array[
      -- a police report on a truck
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'police_report', %L, 'x.pdf', 10, 'application/pdf')$q$, v_org, v_truck, v_path || '.pdf'),
      -- a truck's file that names an accident too
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, accident_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, %L, 'registration', %L, 'x.pdf', 10, 'application/pdf')$q$, v_org, v_truck, v_open, v_path || '.pdf'),
      -- the company's file in a folder that is not the room's own
      format($q$insert into public.room_files (organization_id, owner_type, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'company', 'w9', %L, 'x.pdf', 10, 'application/pdf')$q$,
             v_org, v_org::text || '/company/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf'),
      -- a path in another room's folder
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, 'x.pdf', 10, 'application/pdf')$q$,
             v_org, v_truck, v_other::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf'),
      -- an extension that is not the type's, and an upper-case path
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, 'x.pdf', 10, 'application/pdf')$q$, v_org, v_truck, v_path || '.png'),
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, 'x.pdf', 10, 'application/pdf')$q$, v_org, v_truck, pg_catalog.upper(v_path) || '.pdf'),
      -- an empty file, one over 25 MB, an empty name
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, 'x.pdf', 0, 'application/pdf')$q$, v_org, v_truck, v_path || '.pdf'),
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, 'x.pdf', 26214401, 'application/pdf')$q$, v_org, v_truck, v_path || '.pdf'),
      format($q$insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
                values (%L, 'truck', %L, 'registration', %L, '', 10, 'application/pdf')$q$, v_org, v_truck, v_path || '.pdf')] loop
      v_failed := false;
      begin
        execute v_stmt;
      exception when check_violation then
        v_failed := true;
      end;
      if not v_failed then
        raise exception '0035 behaviour: room_files accepted %', v_stmt;
      end if;
    end loop;
    -- The same row, well formed, is taken (so the refusals above are the checks' own) ...
    insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
    values (v_org, 'truck', v_truck, 'registration', v_path || '.pdf', 'x.pdf', 10, 'application/pdf')
    returning id into v_control_file;
    -- ... and a truck of another room is not (the composite foreign key).
    begin
      v_failed := false;
      insert into public.room_files (organization_id, owner_type, truck_id, kind, file_path, original_name, size_bytes, mime)
      values (v_org, 'truck', v_foreign, 'registration',
              v_org::text || '/truck/' || v_foreign::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf', 'x.pdf', 10, 'application/pdf');
    exception when foreign_key_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0035 behaviour: a file of another room''s truck was taken';
    end if;

    -- The storage probe: the first object this test stores (unfiled and fresh, so no release or sweep
    -- below takes it). Every check from here on needs stored objects. Hosted Storage may refuse a direct
    -- insert into storage.objects by a privilege or by a trigger of its own; then those checks are skipped
    -- with a warning (the handler at the end of this block), as when the role cannot write storage at
    -- all, and the migration goes on. It is Storage's refusal only when the insert itself or a function
    -- of schema storage raised it: every function the error's context names is this block
    -- (inline_code_block) or storage.<name> (a function on the search path, as ours in public are, is
    -- named without its schema), and no constraint outside storage is named. Anything else, our own
    -- objects first, fails the migration.
    v_path := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    begin
      insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
    exception when insufficient_privilege or undefined_table or undefined_function or feature_not_supported or check_violation then
      get stacked diagnostics v_code = returned_sqlstate, v_name = message_text,
                              v_probe_context = pg_exception_context, v_probe_schema = schema_name;
      if coalesce(nullif(v_probe_schema, ''), 'storage') <> 'storage'
         or exists (select 1 from pg_catalog.regexp_matches(coalesce(v_probe_context, ''), 'function "?([^"( ]+)', 'g') f (m)
                     where f.m[1] <> 'inline_code_block' and f.m[1] !~ '^storage\.') then
        raise;
      end if;
      v_storage_refusal := v_code || ' ' || v_name;
      raise exception '0035 self-test: storage refused';
    end;

    -- room_file_add: the room's owner files one object of each owner; a closed accident takes files.
    for v_case in select * from (values
        ('truck', v_truck, 'registration'), ('trailer', v_trailer, 'inspection'),
        ('accident', v_closed, 'police_report'), ('company', v_org, 'w9')) c (owner_type, owner_id, kind) loop
      v_path := v_org::text || '/' || v_case.owner_type || '/' || v_case.owner_id::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
      insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
      v_id := public.room_file_add(v_org, v_owner, v_case.owner_type, v_case.owner_id, v_case.kind, v_path, '  Scan 1.pdf  ', 2048, 'application/pdf');
      select * into v_row from public.room_files f where f.id = v_id;
      if v_row.organization_id is distinct from v_org or v_row.owner_type is distinct from v_case.owner_type
         or v_row.truck_id is distinct from (case when v_case.owner_type = 'truck' then v_case.owner_id end)
         or v_row.trailer_id is distinct from (case when v_case.owner_type = 'trailer' then v_case.owner_id end)
         or v_row.accident_id is distinct from (case when v_case.owner_type = 'accident' then v_case.owner_id end)
         or v_row.kind is distinct from v_case.kind or v_row.file_path is distinct from v_path
         or v_row.original_name is distinct from 'Scan 1.pdf' or v_row.size_bytes is distinct from 2048::bigint
         or v_row.mime is distinct from 'application/pdf' or v_row.uploaded_by is distinct from v_owner
         or v_row.archived_at is not null then
        raise exception '0035 behaviour: the % file was not filed as given: %', v_case.owner_type, pg_catalog.row_to_json(v_row);
      end if;
      case v_case.owner_type
        when 'truck' then v_truck_file := v_id;
        when 'trailer' then v_trailer_file := v_id;
        when 'accident' then v_accident_file := v_id;
        else v_company_file := v_id;
      end case;
    end loop;
    -- A Safety editor files on an open accident; a JPEG photo is stored as .jpg.
    v_path := v_org::text || '/accident/' || v_open::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
    v_open_file := public.room_file_add(v_org, v_safety, 'accident', v_open, 'driver_statement', v_path, 'statement.pdf', 2048, 'application/pdf');
    if (select f.uploaded_by from public.room_files f where f.id = v_open_file) is distinct from v_safety then
      raise exception '0035 behaviour: a Safety editor''s file of an open accident was not filed';
    end if;
    -- A platform admin (in no room) files a company paper; the other room's owner files one of his truck.
    v_path := v_org::text || '/company/' || v_org::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
    v_support_file := public.room_file_add(v_org, v_support, 'company', v_org, 'insurance_certificate', v_path, 'coi.pdf', 2048, 'application/pdf');
    v_path := v_other::text || '/truck/' || v_foreign::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
    v_other_file := public.room_file_add(v_other, v_outsider, 'truck', v_foreign, 'registration', v_path, 'cab card.pdf', 2048, 'application/pdf');
    if (select pg_catalog.count(*) from public.room_files f
         where (f.id = v_support_file and f.uploaded_by = v_support and f.organization_id = v_org)
            or (f.id = v_other_file and f.uploaded_by = v_outsider and f.organization_id = v_other)) <> 2 then
      raise exception '0035 behaviour: a platform admin''s or another room''s file was not filed';
    end if;
    v_path := v_org::text || '/trailer/' || v_trailer::text || '/' || pg_catalog.gen_random_uuid()::text || '.jpg';
    insert into storage.objects (bucket_id, name, metadata)
      values ('room-files', v_path, pg_catalog.jsonb_build_object('size', 4096, 'mimetype', 'image/jpeg'));
    v_id := public.room_file_add(v_org, v_owner, 'trailer', v_trailer, 'photo', v_path, 'IMG_0001.JPG', 4096, 'image/jpeg');
    if (select f.mime from public.room_files f where f.id = v_id) is distinct from 'image/jpeg' then
      raise exception '0035 behaviour: a JPEG photo was not filed';
    end if;

    -- room_file_add's refusals, each with its code. v_png: a truck object storage recorded as PNG at a .pdf
    -- path; v_truck_pdf: a sound PDF of the truck's folder, so given for the trailer it is refused only
    -- because the folder is not the trailer's.
    v_png := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata)
      values ('room-files', v_png, pg_catalog.jsonb_build_object('size', 2048, 'mimetype', 'image/png'));
    v_truck_pdf := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_truck_pdf, v_pdf);
    for v_case in select * from (values
        ('an archived truck', v_owner, v_org, 'truck', v_parked, 'registration', null::text, 'scan.pdf', 10::bigint, 'P0001 not_found'),
        ('an archived trailer', v_owner, v_org, 'trailer', v_old_trailer, 'registration', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('an archived accident', v_owner, v_org, 'accident', v_gone, 'police_report', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('a trucks viewer', v_viewer, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, '42501 forbidden'),
        ('a member without admin edit, for the company', v_member, v_org, 'company', v_org, 'w9', null, 'scan.pdf', 10, '42501 forbidden'),
        ('a Safety editor, for a truck (decision 146)', v_safety, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('another room''s owner', v_outsider, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('a truck of another room', v_outsider, v_other, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('the company under another id', v_owner, v_org, 'company', v_truck, 'w9', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('an owner type that is not one', v_owner, v_org, 'driver', v_truck, 'other', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('no actor', null::uuid, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, 'P0001 not_found'),
        ('a police report on a truck', v_owner, v_org, 'truck', v_truck, 'police_report', null, 'scan.pdf', 10, 'P0001 invalid_choice'),
        ('a blank name', v_owner, v_org, 'truck', v_truck, 'registration', null, '   ', 10, 'P0001 invalid_input'),
        ('no stored object', v_owner, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 10, 'P0001 document_file_missing'),
        ('a file over 25 MB', v_owner, v_org, 'truck', v_truck, 'registration', null, 'scan.pdf', 26214401, 'P0001 file_too_large'),
        ('the truck''s path given for the trailer', v_owner, v_org, 'trailer', v_trailer, 'registration', v_truck_pdf, 'scan.pdf', 2048, 'P0001 invalid_input'),
        ('a type storage recorded otherwise', v_owner, v_org, 'truck', v_truck, 'registration', v_png, 'scan.pdf', 2048, 'P0001 invalid_input'),
        ('a path already filed', v_owner, v_org, 'truck', v_truck, 'registration',
          (select f.file_path from public.room_files f where f.id = v_truck_file), 'scan.pdf', 2048, 'P0001 conflict')
      ) c (label, actor, room, owner_type, owner_id, kind, path, name, size, want) loop
      v_code := null;
      begin
        perform public.room_file_add(v_case.room, v_case.actor, v_case.owner_type, v_case.owner_id, v_case.kind,
          coalesce(v_case.path, v_case.room::text || '/' || v_case.owner_type || '/' || v_case.owner_id::text || '/'
                                || pg_catalog.gen_random_uuid()::text || '.pdf'),
          v_case.name, v_case.size, 'application/pdf');
      exception when others then
        v_code := sqlstate || ' ' || sqlerrm;
      end;
      if v_code is distinct from v_case.want then
        raise exception '0035 behaviour: room_file_add for % gave %', v_case.label, coalesce(v_code, 'success');
      end if;
    end loop;

    -- room_file_object_problem: the owner, the folder and the extension are judged before storage is read.
    if public.room_file_object_problem(v_org, 'truck', v_truck,
         v_other::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf', 10, 'application/pdf') is distinct from 'invalid_input'
       or public.room_file_object_problem(v_org, 'company', v_truck,
         v_org::text || '/company/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf', 10, 'application/pdf') is distinct from 'invalid_input'
       or public.room_file_object_problem(v_org, '.*', v_truck,
         v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf', 10, 'application/pdf') is distinct from 'invalid_input'
       or public.room_file_object_problem(v_org, 'truck', v_truck,
         v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.png', 10, 'application/pdf') is distinct from 'invalid_input'
       or public.room_file_object_problem(v_org, 'company', v_org,
         (select f.file_path from public.room_files f where f.id = v_company_file), 2048, 'application/pdf') is not null then
      raise exception '0035 behaviour: room_file_object_problem does not judge the owner, the folder, the extension and the object';
    end if;

    -- The release: a filed object stays; an unfiled one is marked and can no longer be filed; nothing outside
    -- the owner's folder, nor a missing object, is released. (Each call is a statement of its own: a query
    -- does not see what a function it calls has written, so the checks of the marks come after.)
    v_path := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata) values ('room-files', v_path, v_pdf);
    -- A company folder named by a truck's id instead of the room's: an unfiled object older than two hours
    -- there is neither released nor swept for "the company" under that id.
    v_wrong_company := v_org::text || '/company/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata, created_at)
      values ('room-files', v_wrong_company, v_pdf, v_now - interval '3 hours');
    v_released := array[
      public.room_file_object_release(v_org, 'truck', v_truck, (select f.file_path from public.room_files f where f.id = v_truck_file)),
      public.room_file_object_release(v_org, 'trailer', v_trailer, v_path),
      public.room_file_object_release(v_other, 'truck', v_truck, v_path),
      public.room_file_object_release(v_org, 'company', v_truck, v_wrong_company),
      public.room_file_object_release(v_org, 'truck', v_truck,
        v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf')];
    if v_released is distinct from array[false, false, false, false, false]
       or exists (select 1 from storage.objects o where o.bucket_id = 'room-files' and coalesce(o.metadata, '{}'::jsonb) ? 'tms_released') then
      raise exception '0035 behaviour: room_file_object_release released a filed, a foreign or a missing object (%)', v_released;
    end if;
    v_released := array[public.room_file_object_release(v_org, 'truck', v_truck, v_path)];
    if v_released is distinct from array[true]
       or not exists (select 1 from storage.objects o
                       where o.bucket_id = 'room-files' and o.name = v_path and coalesce(o.metadata, '{}'::jsonb) ? 'tms_released') then
      raise exception '0035 behaviour: room_file_object_release did not mark an unfiled object';
    end if;
    begin
      v_code := null;
      perform public.room_file_add(v_org, v_owner, 'truck', v_truck, 'registration', v_path, 'scan.pdf', 2048, 'application/pdf');
    exception when others then
      v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 document_file_missing' then
      raise exception '0035 behaviour: a released object was filed (%)', coalesce(v_code, 'success');
    end if;

    -- The sweep: only the owner's unfiled objects older than two hours, at most the batch, each marked;
    -- a marked one whose removal failed comes back; nothing for another room or a wrong company id.
    v_old1 := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    v_old2 := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    v_fresh := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    v_filed_old := v_org::text || '/truck/' || v_truck::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    v_elsewhere := v_org::text || '/trailer/' || v_trailer::text || '/' || pg_catalog.gen_random_uuid()::text || '.pdf';
    insert into storage.objects (bucket_id, name, metadata, created_at) values
      ('room-files', v_old1, v_pdf, v_now - interval '3 hours'),
      ('room-files', v_old2, v_pdf, v_now - interval '3 hours'),
      ('room-files', v_fresh, v_pdf, v_now - interval '1 hour'),
      ('room-files', v_filed_old, v_pdf, v_now - interval '3 hours'),
      ('room-files', v_elsewhere, v_pdf, v_now - interval '3 hours');
    perform public.room_file_add(v_org, v_owner, 'truck', v_truck, 'title', v_filed_old, 'title.pdf', 2048, 'application/pdf');
    v_names := array(select public.room_file_objects_sweep(v_org, 'truck', v_truck, 1));
    if pg_catalog.cardinality(v_names) is distinct from 1 then
      raise exception '0035 behaviour: a sweep of 1 handed back %', v_names;
    end if;
    v_names := v_names || array(select public.room_file_objects_sweep(v_org, 'truck', v_truck, 20));
    v_foreign_names := array(select public.room_file_objects_sweep(v_other, 'truck', v_truck, 20))
                       || array(select public.room_file_objects_sweep(v_org, 'company', v_truck, 20));
    -- Three names in all: the second sweep hands back the object the first one marked, and the other one.
    if pg_catalog.cardinality(v_names) is distinct from 3
       or (select pg_catalog.array_agg(distinct n order by n) from pg_catalog.unnest(v_names) n)
         is distinct from (select pg_catalog.array_agg(n order by n) from pg_catalog.unnest(array[v_old1, v_old2]) n)
       or pg_catalog.cardinality(v_foreign_names) <> 0
       or exists (select 1 from storage.objects o where o.bucket_id = 'room-files' and o.name in (v_fresh, v_filed_old, v_elsewhere)
                   and coalesce(o.metadata, '{}'::jsonb) ? 'tms_released')
       or (select pg_catalog.count(*) from storage.objects o where o.bucket_id = 'room-files' and o.name in (v_old1, v_old2)
            and coalesce(o.metadata, '{}'::jsonb) ? 'tms_released') <> 2 then
      raise exception '0035 behaviour: room_file_objects_sweep handed back % and %', v_names, v_foreign_names;
    end if;
    -- A swept object can no longer be filed.
    begin
      v_code := null;
      perform public.room_file_add(v_org, v_owner, 'truck', v_truck, 'registration', v_old1, 'scan.pdf', 2048, 'application/pdf');
    exception when others then
      v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 document_file_missing' then
      raise exception '0035 behaviour: a swept object was filed (%)', coalesce(v_code, 'success');
    end if;

    -- room_file_archive, as each user in turn: rights, the owner, the stamp; a closed accident gives up files.
    for v_case in select * from (values
        ('no session', null::uuid, v_trailer_file, v_now, 'P0001 not_found'),
        ('a trucks viewer, a truck file', v_viewer, v_truck_file, v_now, '42501 forbidden'),
        ('a member without admin edit, the company file', v_viewer, v_company_file, v_now, '42501 forbidden'),
        ('a Safety editor, a truck file (decision 146)', v_safety, v_truck_file, v_now, 'P0001 not_found'),
        ('a member without modules, a trailer file', v_member, v_trailer_file, v_now, 'P0001 not_found'),
        ('another room''s owner', v_outsider, v_trailer_file, v_now, 'P0001 not_found'),
        ('a stale stamp', v_owner, v_trailer_file, v_now - interval '1 second', 'P0001 stale_record'),
        ('no stamp', v_owner, v_trailer_file, null::timestamptz, 'P0001 stale_record'),
        ('the trailer file', v_owner, v_trailer_file, v_now, null::text),
        ('the trailer file again', v_owner, v_trailer_file, v_now, 'P0001 not_found'),
        ('a closed accident''s file, by a Safety editor', v_safety, v_accident_file, v_now, null),
        ('the company file, by the owner', v_owner, v_company_file, v_now, null)
      ) c (label, uid, file_id, stamp, want) loop
      perform pg_catalog.set_config('request.jwt.claims',
        case when v_case.uid is null then ''
             else pg_catalog.json_build_object('sub', v_case.uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_case.uid)::text end,
        true);
      if public.verified_uid() is distinct from v_case.uid then
        raise exception '0035 behaviour: could not sign in for %', v_case.label;
      end if;
      v_code := null;
      begin
        perform public.room_file_archive(v_org, v_case.file_id, v_case.stamp);
      exception when others then
        v_code := sqlstate || ' ' || sqlerrm;
      end;
      if v_code is distinct from v_case.want then
        raise exception '0035 behaviour: room_file_archive for % gave %', v_case.label, coalesce(v_code, 'success');
      end if;
    end loop;
    if (select pg_catalog.count(*) from public.room_files f
         where f.id in (v_trailer_file, v_accident_file, v_company_file) and f.archived_at is not null) <> 3
       or (select f.archived_at from public.room_files f where f.id = v_truck_file) is not null then
      raise exception '0035 behaviour: room_file_archive archived the wrong files';
    end if;
    -- An archived truck gives up no file until it is restored (as the room's owner).
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_owner)::text, true);
    update public.trucks set archived_at = v_now where id = v_truck;
    v_code := null;
    begin
      perform public.room_file_archive(v_org, v_truck_file, v_now);
    exception when others then
      v_code := sqlstate || ' ' || sqlerrm;
    end;
    if v_code is distinct from 'P0001 not_found' then
      raise exception '0035 behaviour: a file of an archived truck was removed (%)', coalesce(v_code, 'success');
    end if;
    -- room_file_list has owner rights, so its where clause is the only gate. Caller by caller, read as
    -- authenticated with the caller's session, it answers exactly the rows the table's policy answers, and
    -- those are the rows the four rules name (owner type by module, the company by membership, rooms by
    -- membership; a platform admin every room): no more and no fewer through the owner-rights path.
    -- SET ROLE is decided by the session user: by the SET option of its membership from Postgres 16 on, by
    -- membership alone before (a branch is planned only when it runs, so an older server never reads 'SET').
    if pg_catalog.current_setting('server_version_num')::int >= 160000 then
      v_can_set := pg_has_role(session_user, 'authenticated', 'SET');
    else
      v_can_set := pg_has_role(session_user, 'authenticated', 'MEMBER');
    end if;
    if not v_can_set then
      raise warning '0035: % cannot set role authenticated; room_file_list is not compared with the table''s policy here (qa:rls does)', session_user;
    else
      for v_case in select * from (values
          ('the room''s owner', v_owner, array[v_org], array['truck', 'trailer', 'accident', 'company']),
          ('a trucks viewer', v_viewer, array[v_org], array['truck', 'company']),
          ('a member without modules', v_member, array[v_org], array['company']),
          ('a Safety editor', v_safety, array[v_org], array['accident', 'company']),
          ('another room''s owner', v_outsider, array[v_other], array['truck', 'trailer', 'accident', 'company']),
          ('a platform admin', v_support, array[v_org, v_other], array['truck', 'trailer', 'accident', 'company']),
          ('no session', null::uuid, array[]::uuid[], array[]::text[])
        ) c (label, uid, orgs, types) loop
        v_want_ids := array(select f.id from public.room_files f
                             where f.organization_id = any (v_case.orgs) and f.owner_type = any (v_case.types) order by f.id);
        perform pg_catalog.set_config('request.jwt.claims',
          case when v_case.uid is null then ''
               else pg_catalog.json_build_object('sub', v_case.uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_case.uid)::text end,
          true);
        set local role authenticated;
        v_view_ids := array(select l.id from public.room_file_list l order by l.id);
        v_table_ids := array(select f.id from public.room_files f order by f.id);
        execute pg_catalog.format('set local role %I', v_role);
        if v_view_ids is distinct from v_table_ids or v_view_ids is distinct from v_want_ids then
          raise exception '0035 behaviour: for %, room_file_list answered %, the table % and the rules %',
            v_case.label, v_view_ids, v_table_ids, v_want_ids;
        end if;
      end loop;
      -- The uploader's name for each reader: a member's, a former member's (memberships are deactivated,
      -- never deleted), "Platform support" for a platform admin, none without an uploader.
      update public.organization_members set is_active = false where organization_id = v_org and user_id = v_safety;
      for v_case in select * from (values
          (v_viewer, v_truck_file, 'Self-test Owner'), (v_viewer, v_support_file, 'Platform support'),
          (v_viewer, v_control_file, null::text),
          (v_member, v_company_file, 'Self-test Owner'), (v_member, v_support_file, 'Platform support'),
          (v_owner, v_open_file, 'Self-test Safety'), (v_outsider, v_other_file, 'Self-test Outsider')
        ) c (uid, file_id, want) loop
        perform pg_catalog.set_config('request.jwt.claims',
          pg_catalog.json_build_object('sub', v_case.uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_case.uid)::text, true);
        set local role authenticated;
        select pg_catalog.count(*), pg_catalog.max(l.uploaded_by_name) into v_count, v_name
          from public.room_file_list l where l.id = v_case.file_id;
        execute pg_catalog.format('set local role %I', v_role);
        if v_count is distinct from 1::bigint or v_name is distinct from v_case.want then
          raise exception '0035 behaviour: room_file_list named the uploader of % as % (% rows) instead of %',
            v_case.file_id, v_name, v_count, v_case.want;
        end if;
      end loop;
      if current_user is distinct from v_role then
        raise exception '0035 behaviour: the reads as authenticated left the role % instead of %', current_user, v_role;
      end if;
    end if;
    perform pg_catalog.set_config('request.jwt.claims', '', true);

    raise exception '0035 self-test: undo';
  exception when raise_exception then
    if sqlerrm = '0035 self-test: storage refused' then
      raise warning '0035: storage.objects refused a direct insert (%); the behaviour checks that need stored objects are skipped (qa:rls covers them)', v_storage_refusal;
    elsif sqlerrm is distinct from '0035 self-test: undo' then
      raise;
    end if;
  end;

  -- Nothing is left behind: no room, account, session, platform admin, object, file row, claims or role.
  if current_user is distinct from v_role then
    raise exception '0035: the behaviour self-test left the role % instead of %', current_user, v_role;
  end if;
  if exists (select 1 from public.organizations o where o.id in (v_org, v_other))
     or exists (select 1 from auth.users u where u.id in (v_owner, v_viewer, v_member, v_safety, v_outsider, v_support))
     or exists (select 1 from auth.sessions s where s.user_id in (v_owner, v_viewer, v_member, v_safety, v_outsider, v_support))
     or exists (select 1 from public.platform_admins a where a.user_id = v_support)
     or exists (select 1 from storage.objects o where o.bucket_id = 'room-files')
     or exists (select 1 from public.room_files)
     or coalesce(pg_catalog.current_setting('request.jwt.claims', true), '') <> '' then
    raise exception '0035: the behaviour self-test left something behind';
  end if;
end $$;

commit;
