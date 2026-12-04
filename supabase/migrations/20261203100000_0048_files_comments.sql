-- 0048: company files in folders, two load document kinds, load comments.
-- Design: docs/superpowers/specs/2026-12-02-files-documents-comments-design.md
--
--   1. Folder rights: company_folder_module, company_actor_level, company_folder_org_ids.
--   2. Tables company_folders, company_file_categories, company_files.
--   3. View company_file_list.
--   4. Writers.
--   5. The private bucket company-files.
--   6. Load document kinds permit and revised_rate_confirmation.
--   7. load_comments.
--   8. audit_required_rights: 0047's list plus the new actions.
--   9. Self-test.
--
-- Existing rows are not rewritten. Apply before the app is deployed: the old
-- app never writes the new kinds and does not know the new tables.

-- ── 1. Folder rights ───────────────────────────────────────────────────────

-- The module whose right opens a fixed folder; null for an unknown key.
-- src/lib/company-files/folders.ts states the same list.
create or replace function public.company_folder_module(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_key in ('company_documentation', 'accidents', 'driver_qualification', 'hours_of_service',
                   'vehicle_maintenance', 'drug_alcohol', 'ifta') then 'safety'
    when p_key in ('accounting', 'factoring') then 'accounting'
  end;
$$;

-- The level of p_actor on p_module in p_org: 'edit', 'view' or null (no
-- access, archived room, module off — for a platform admin too). Decides as
-- module_org_ids and edit_org_ids do. Not callable by clients.
create or replace function public.company_actor_level(p_org uuid, p_actor uuid, p_module text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when exists (select 1 from public.platform_admins pa where pa.user_id = p_actor) then 'edit'
           when m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> p_module) = 'edit' then 'edit'
           when (m.module_access ->> p_module) = 'view' then 'view'
         end
    from public.organizations o
    left join public.organization_members m on m.organization_id = o.id and m.user_id = p_actor and m.is_active
   where o.id = p_org and o.archived_at is null and p_actor is not null and p_module = any (o.enabled_modules);
$$;

-- The rooms where the caller may view p_module's folders. Unlike
-- module_org_ids, a module that is off has no folders for anyone.
create or replace function public.company_folder_org_ids(p_module text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.id from public.organizations o
   where p_module = any (o.enabled_modules) and o.id in (select public.module_org_ids(p_module));
$$;

-- ── 2. Tables ──────────────────────────────────────────────────────────────

-- The room's own order of the fixed folders. No row: the order of the code.
create table public.company_folders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  folder_key text not null check (public.company_folder_module(folder_key) is not null),
  position int not null check (position >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_folders_key unique (organization_id, folder_key)
);

create table public.company_file_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  folder_key text not null check (public.company_folder_module(folder_key) is not null),
  name text not null check (length(name) between 1 and 60 and name = pg_catalog.btrim(name)),
  position int not null default 0 check (position >= 0),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A file's category is of the file's room and folder.
  constraint company_file_categories_folder_key unique (organization_id, folder_key, id)
);
create unique index company_file_categories_name_key
  on public.company_file_categories (organization_id, folder_key, pg_catalog.lower(name)) where archived_at is null;

-- no client access: clients read company_file_list, which hides a linked record the reader may not see; writes go through the functions below.
create table public.company_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  folder_key text not null check (public.company_folder_module(folder_key) is not null),
  category_id uuid,
  name text not null check (length(name) between 1 and 255),
  note text check (length(note) between 1 and 500),
  document_date date,
  expires_on date,
  driver_id uuid,
  truck_id uuid,
  trailer_id uuid,
  load_id uuid,
  -- <organization_id>/<uuid>.<ext>: no folder in the name, so a move changes the row only.
  file_path text not null check (
    file_path ~ ('^' || organization_id::text
                 || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$')
  ),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  mime text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff')),
  uploaded_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_files_file_path_key unique (file_path),
  constraint company_files_one_link check (num_nonnulls(driver_id, truck_id, trailer_id, load_id) <= 1),
  constraint company_files_mime_matches_path check (
    pg_catalog.split_part(file_path, '.', 2) = case mime
      when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
      when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end
  ),
  constraint company_files_category_fk foreign key (organization_id, folder_key, category_id)
    references public.company_file_categories (organization_id, folder_key, id),
  constraint company_files_driver_fk foreign key (organization_id, driver_id) references public.drivers (organization_id, id),
  constraint company_files_truck_fk foreign key (organization_id, truck_id) references public.trucks (organization_id, id),
  constraint company_files_trailer_fk foreign key (organization_id, trailer_id) references public.trailers (organization_id, id),
  constraint company_files_load_fk foreign key (organization_id, load_id) references public.loads (organization_id, id)
);
create index company_files_folder_idx on public.company_files (organization_id, folder_key, created_at desc, id desc)
  where archived_at is null;
create index company_files_category_idx on public.company_files (category_id) where category_id is not null;
create index company_files_driver_idx on public.company_files (driver_id) where driver_id is not null;
create index company_files_truck_idx on public.company_files (truck_id) where truck_id is not null;
create index company_files_trailer_idx on public.company_files (trailer_id) where trailer_id is not null;
create index company_files_load_idx on public.company_files (load_id) where load_id is not null;

create trigger company_folders_set_updated_at before update on public.company_folders
  for each row execute function public.set_updated_at();
create trigger company_folders_prevent_org_change before update on public.company_folders
  for each row execute function public.prevent_org_change();
create trigger company_file_categories_set_updated_at before update on public.company_file_categories
  for each row execute function public.set_updated_at();
create trigger company_file_categories_prevent_org_change before update on public.company_file_categories
  for each row execute function public.prevent_org_change();
create trigger company_files_set_updated_at before update on public.company_files
  for each row execute function public.set_updated_at();
create trigger company_files_prevent_org_change before update on public.company_files
  for each row execute function public.prevent_org_change();

alter table public.company_folders enable row level security;
alter table public.company_file_categories enable row level security;
alter table public.company_files enable row level security;

create policy "company_files no client access" on public.company_files
  as restrictive for all to authenticated
  using (false) with check (false);

create policy "company_folders select" on public.company_folders
  for select to authenticated
  using (
    (public.company_folder_module(folder_key) = 'safety' and organization_id in (select public.company_folder_org_ids('safety')))
    or (public.company_folder_module(folder_key) = 'accounting' and organization_id in (select public.company_folder_org_ids('accounting')))
  );
create policy "company_file_categories select" on public.company_file_categories
  for select to authenticated
  using (
    (public.company_folder_module(folder_key) = 'safety' and organization_id in (select public.company_folder_org_ids('safety')))
    or (public.company_folder_module(folder_key) = 'accounting' and organization_id in (select public.company_folder_org_ids('accounting')))
  );

revoke all on table public.company_folders, public.company_file_categories, public.company_files from public, anon, authenticated;
grant select on table public.company_folders, public.company_file_categories to authenticated;
-- No client reads company_files itself: its link columns are hidden from
-- readers without the linked record's right, which only the view can do.
grant all on table public.company_folders, public.company_file_categories, public.company_files to service_role;

-- ── 3. company_file_list ───────────────────────────────────────────────────
-- Owner rights: the where clause is the gate (the folder's right). The link is
-- null for a reader without view of the linked record's module. The uploader
-- is named by room_file_list's rule (0035).

create view public.company_file_list with (security_invoker = false, security_barrier = true) as
select
  f.id,
  f.organization_id,
  f.folder_key,
  f.category_id,
  c.name as category_name,
  f.name,
  f.note,
  f.document_date,
  f.expires_on,
  k.link_type,
  k.link_id,
  k.link_label,
  f.file_path,
  f.size_bytes,
  f.mime,
  f.uploaded_by,
  case
    when f.uploaded_by is null then null
    when exists (select 1 from public.organization_members m where m.organization_id = f.organization_id and m.user_id = f.uploaded_by)
      then (select p.full_name from public.profiles p where p.id = f.uploaded_by)
    else 'Platform support'
  end as uploaded_by_name,
  f.archived_at,
  f.created_at,
  f.updated_at
from public.company_files f
left join public.company_file_categories c on c.id = f.category_id
left join lateral (
  select 'driver'::text as link_type, d.id as link_id, d.first_name || ' ' || d.last_name as link_label
    from public.drivers d
   where d.organization_id = f.organization_id and d.id = f.driver_id and f.organization_id in (select public.module_org_ids('drivers'))
  union all
  select 'truck', t.id, t.unit_number
    from public.trucks t
   where t.organization_id = f.organization_id and t.id = f.truck_id and f.organization_id in (select public.module_org_ids('trucks'))
  union all
  select 'trailer', t.id, t.unit_number
    from public.trailers t
   where t.organization_id = f.organization_id and t.id = f.trailer_id and f.organization_id in (select public.module_org_ids('trailers'))
  union all
  select 'load', l.id, l.load_number
    from public.loads l
   where l.organization_id = f.organization_id and l.id = f.load_id and f.organization_id in (select public.module_org_ids('loads'))
) k on true
where (public.company_folder_module(f.folder_key) = 'safety' and f.organization_id in (select public.company_folder_org_ids('safety')))
   or (public.company_folder_module(f.folder_key) = 'accounting' and f.organization_id in (select public.company_folder_org_ids('accounting')));

revoke all on table public.company_file_list from public, anon, authenticated;
grant select on table public.company_file_list to authenticated, service_role;

-- ── 4. Writers ─────────────────────────────────────────────────────────────
-- Errors are the code as the message (P0001; forbidden: 42501), as in 0035.

-- Raises not_found (no view of the folder's module, unknown folder) or
-- forbidden (view only). Not callable by clients.
create or replace function public.company_folder_require_edit(p_org uuid, p_actor uuid, p_folder text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_level text := public.company_actor_level(p_org, p_actor, public.company_folder_module(p_folder));
begin
  if v_level is null then
    raise exception 'not_found';
  end if;
  if v_level <> 'edit' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

-- Locks the live category p_category of p_org's folder for share, so that
-- archiving it waits for a file being put in it; invalid_choice when it is
-- not one. Null is no category.
create or replace function public.company_category_lock(p_org uuid, p_folder text, p_category uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_category is null then
    return;
  end if;
  perform 1 from public.company_file_categories c
    where c.organization_id = p_org and c.folder_key = p_folder and c.id = p_category and c.archived_at is null for share;
  if not found then
    raise exception 'invalid_choice' using detail = 'category_id';
  end if;
end;
$$;

-- The linked record: live in p_org, its module viewable by p_actor; else
-- invalid_choice. A null type is no link.
create or replace function public.company_link_check(p_org uuid, p_actor uuid, p_type text, p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_module text := case p_type when 'driver' then 'drivers' when 'truck' then 'trucks' when 'trailer' then 'trailers' when 'load' then 'loads' end;
  v_ok boolean := false;
begin
  if p_type is null and p_id is null then
    return;
  end if;
  if v_module is not null and p_id is not null and public.company_actor_level(p_org, p_actor, v_module) is not null then
    if p_type = 'driver' then
      perform 1 from public.drivers x where x.organization_id = p_org and x.id = p_id and x.archived_at is null for share;
    elsif p_type = 'truck' then
      perform 1 from public.trucks x where x.organization_id = p_org and x.id = p_id and x.archived_at is null for share;
    elsif p_type = 'trailer' then
      perform 1 from public.trailers x where x.organization_id = p_org and x.id = p_id and x.archived_at is null for share;
    else
      perform 1 from public.loads x where x.organization_id = p_org and x.id = p_id and x.archived_at is null for share;
    end if;
    v_ok := found;
  end if;
  if not v_ok then
    raise exception 'invalid_choice' using detail = 'link';
  end if;
end;
$$;

-- Files an uploaded object of p_org as p_actor. Service role only, after the
-- action's guard and its own read of the stored bytes. Raises not_found,
-- forbidden, invalid_choice, invalid_input, file_too_large,
-- document_file_missing, conflict. Returns the new file's id.
create or replace function public.company_file_add(
  p_org uuid,
  p_actor uuid,
  p_folder text,
  p_category uuid,
  p_name text,
  p_note text,
  p_document_date date,
  p_expires_on date,
  p_link_type text,
  p_link_id uuid,
  p_file_path text,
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
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_ext text := case p_mime
    when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/heic' then 'heic' when 'image/tiff' then 'tif' end;
  v_size text;
  v_type text;
  v_released boolean;
  v_id uuid;
begin
  perform public.company_folder_require_edit(p_org, p_actor, p_folder);
  perform public.company_category_lock(p_org, p_folder, p_category);
  perform public.company_link_check(p_org, p_actor, p_link_type, p_link_id);
  if pg_catalog.length(v_name) not between 1 and 255 or pg_catalog.length(v_note) > 500 then
    raise exception 'invalid_input';
  end if;
  if v_ext is null or p_file_path is null or p_size_bytes is null or p_size_bytes < 1
     or p_file_path !~ ('^' || p_org::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || v_ext || '$') then
    raise exception 'invalid_input';
  end if;
  if p_size_bytes > 26214400 then
    raise exception 'file_too_large';
  end if;
  -- The object row is locked so a removal of an unfiled object and this filing wait for each other.
  select o.metadata ->> 'size', o.metadata ->> 'mimetype', o.metadata ? 'tms_released' into v_size, v_type, v_released
    from storage.objects o
   where o.bucket_id = 'company-files' and o.name = p_file_path
     for share;
  if not found or v_released or v_size is null or v_size !~ '^\d{1,12}$' or v_type is null then
    raise exception 'document_file_missing';
  end if;
  if v_size::bigint <> p_size_bytes or pg_catalog.lower(pg_catalog.split_part(v_type, ';', 1)) <> p_mime then
    raise exception 'invalid_input';
  end if;
  if exists (select 1 from public.company_files f where f.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.company_files (organization_id, folder_key, category_id, name, note, document_date, expires_on,
                                    driver_id, truck_id, trailer_id, load_id, file_path, size_bytes, mime, uploaded_by)
  values (p_org, p_folder, p_category, v_name, v_note, p_document_date, p_expires_on,
          case when p_link_type = 'driver' then p_link_id end, case when p_link_type = 'truck' then p_link_id end,
          case when p_link_type = 'trailer' then p_link_id end, case when p_link_type = 'load' then p_link_id end,
          p_file_path, p_size_bytes, p_mime, p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

-- Locks a live file of p_org for the caller: not_found without view of its
-- folder, forbidden without edit, stale_record when it changed.
create or replace function public.company_file_lock(p_org uuid, p_file uuid, p_expected timestamptz)
returns public.company_files
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_files;
begin
  select * into v from public.company_files f
   where f.id = p_file and f.organization_id = p_org and f.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.company_folder_require_edit(p_org, public.verified_uid(), v.folder_key);
  if p_expected is null or v.updated_at <> p_expected then
    raise exception 'stale_record';
  end if;
  return v;
end;
$$;

-- Changes a file's own fields. A link the caller may not see stays when no new
-- one is given; an unchanged link is not checked again (its record may be
-- archived by now).
create or replace function public.company_file_update(
  p_org uuid,
  p_file uuid,
  p_expected_updated_at timestamptz,
  p_name text,
  p_note text,
  p_document_date date,
  p_expires_on date,
  p_link_type text,
  p_link_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_files;
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_type text;
  v_link uuid;
  v_module text;
begin
  v := public.company_file_lock(p_org, p_file, p_expected_updated_at);
  if pg_catalog.length(v_name) not between 1 and 255 or pg_catalog.length(v_note) > 500 then
    raise exception 'invalid_input';
  end if;
  v_type := case when v.driver_id is not null then 'driver' when v.truck_id is not null then 'truck'
                 when v.trailer_id is not null then 'trailer' when v.load_id is not null then 'load' end;
  v_link := coalesce(v.driver_id, v.truck_id, v.trailer_id, v.load_id);
  v_module := case v_type when 'driver' then 'drivers' when 'truck' then 'trucks' when 'trailer' then 'trailers' when 'load' then 'loads' end;
  if v_type is not null and not (p_org in (select public.module_org_ids(v_module))) then
    -- A link the caller cannot see is neither cleared nor replaced.
    if p_link_type is not null or p_link_id is not null then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    p_link_type := v_type;
    p_link_id := v_link;
  elsif p_link_type is null and p_link_id is null then
    null;
  elsif p_link_type is distinct from v_type or p_link_id is distinct from v_link then
    perform public.company_link_check(p_org, public.verified_uid(), p_link_type, p_link_id);
  end if;
  update public.company_files f
     set name = v_name, note = v_note, document_date = p_document_date, expires_on = p_expires_on,
         driver_id = case when p_link_type = 'driver' then p_link_id end,
         truck_id = case when p_link_type = 'truck' then p_link_id end,
         trailer_id = case when p_link_type = 'trailer' then p_link_id end,
         load_id = case when p_link_type = 'load' then p_link_id end
   where f.id = v.id;
end;
$$;

-- Moves a file to a folder (and category) the caller may also edit. A move
-- between safety and accounting needs p_confirm (confirm_required). Returns
-- the folder it left.
create or replace function public.company_file_move(
  p_org uuid,
  p_file uuid,
  p_expected_updated_at timestamptz,
  p_folder text,
  p_category uuid,
  p_confirm boolean
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_files;
begin
  v := public.company_file_lock(p_org, p_file, p_expected_updated_at);
  perform public.company_folder_require_edit(p_org, public.verified_uid(), p_folder);
  perform public.company_category_lock(p_org, p_folder, p_category);
  if public.company_folder_module(p_folder) <> public.company_folder_module(v.folder_key) and p_confirm is distinct from true then
    raise exception 'confirm_required';
  end if;
  update public.company_files f set folder_key = p_folder, category_id = p_category where f.id = v.id;
  return v.folder_key;
end;
$$;

-- Removes (archives) a file; the stored object stays.
create or replace function public.company_file_archive(p_org uuid, p_file uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_files;
begin
  v := public.company_file_lock(p_org, p_file, p_expected_updated_at);
  update public.company_files f
     set archived_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where f.id = v.id;
end;
$$;

-- Adds (p_category null) or renames a category. name_taken: another live
-- category of the folder has the name, case ignored. Returns its id.
create or replace function public.company_category_save(
  p_org uuid,
  p_folder text,
  p_category uuid,
  p_expected_updated_at timestamptz,
  p_name text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_file_categories;
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform public.company_folder_require_edit(p_org, public.verified_uid(), p_folder);
  if pg_catalog.length(v_name) not between 1 and 60 then
    raise exception 'invalid_input' using detail = 'name';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('company_folders:' || p_org::text, 0));
  if p_category is not null then
    select * into v from public.company_file_categories c
     where c.organization_id = p_org and c.folder_key = p_folder and c.id = p_category and c.archived_at is null for update;
    if not found then
      raise exception 'not_found';
    end if;
    if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
      raise exception 'stale_record';
    end if;
  end if;
  if exists (select 1 from public.company_file_categories c
              where c.organization_id = p_org and c.folder_key = p_folder and c.archived_at is null
                and pg_catalog.lower(c.name) = pg_catalog.lower(v_name) and c.id is distinct from p_category) then
    raise exception 'name_taken';
  end if;
  if p_category is null then
    insert into public.company_file_categories (organization_id, folder_key, name, position)
    values (p_org, p_folder, v_name,
            (select coalesce(pg_catalog.max(c.position) + 1, 0) from public.company_file_categories c
              where c.organization_id = p_org and c.folder_key = p_folder))
    returning id into v_id;
    return v_id;
  end if;
  update public.company_file_categories c set name = v_name where c.id = p_category;
  return p_category;
end;
$$;

-- Archives a category with no live file in it (category_not_empty).
create or replace function public.company_category_archive(p_org uuid, p_category uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.company_file_categories;
begin
  select * into v from public.company_file_categories c
   where c.id = p_category and c.organization_id = p_org and c.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.company_folder_require_edit(p_org, public.verified_uid(), v.folder_key);
  if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
    raise exception 'stale_record';
  end if;
  if exists (select 1 from public.company_files f where f.category_id = v.id and f.archived_at is null) then
    raise exception 'category_not_empty';
  end if;
  update public.company_file_categories c
     set archived_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())
   where c.id = v.id;
end;
$$;

-- Moves a folder one place up or down among the folders of its own module.
-- The first move writes the whole group's rows. False at an end.
create or replace function public.company_folder_move(p_org uuid, p_folder text, p_direction text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_module text := public.company_folder_module(p_folder);
  v_keys text[];
  v_at int;
  v_to int;
begin
  perform public.company_folder_require_edit(p_org, public.verified_uid(), p_folder);
  if p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'invalid_input';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('company_folders:' || p_org::text, 0));
  select pg_catalog.array_agg(k.key order by coalesce(f.position, k.n::int - 1), k.n)
    into v_keys
    from pg_catalog.unnest(case v_module
           when 'safety' then array['company_documentation', 'accidents', 'driver_qualification', 'hours_of_service',
                                    'vehicle_maintenance', 'drug_alcohol', 'ifta']
           else array['accounting', 'factoring'] end) with ordinality as k(key, n)
    left join public.company_folders f on f.organization_id = p_org and f.folder_key = k.key;
  v_at := pg_catalog.array_position(v_keys, p_folder);
  v_to := v_at + case p_direction when 'up' then -1 else 1 end;
  if v_to < 1 or v_to > pg_catalog.cardinality(v_keys) then
    return false;
  end if;
  v_keys[v_at] := v_keys[v_to];
  v_keys[v_to] := p_folder;
  insert into public.company_folders (organization_id, folder_key, position)
  select p_org, k.key, k.n::int - 1 from pg_catalog.unnest(v_keys) with ordinality as k(key, n)
  on conflict on constraint company_folders_key do update set position = excluded.position;
  return true;
end;
$$;

-- Moves a live category one place up or down in its folder. False at an end.
create or replace function public.company_category_move(p_org uuid, p_category uuid, p_direction text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_folder text;
  v_ids uuid[];
  v_at int;
  v_to int;
begin
  select c.folder_key into v_folder from public.company_file_categories c
   where c.id = p_category and c.organization_id = p_org and c.archived_at is null;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.company_folder_require_edit(p_org, public.verified_uid(), v_folder);
  if p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'invalid_input';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('company_folders:' || p_org::text, 0));
  select pg_catalog.array_agg(c.id order by c.position, c.created_at, c.id) into v_ids
    from public.company_file_categories c
   where c.organization_id = p_org and c.folder_key = v_folder and c.archived_at is null;
  v_at := pg_catalog.array_position(v_ids, p_category);
  if v_at is null then
    raise exception 'not_found';
  end if;
  v_to := v_at + case p_direction when 'up' then -1 else 1 end;
  if v_to < 1 or v_to > pg_catalog.cardinality(v_ids) then
    return false;
  end if;
  v_ids[v_at] := v_ids[v_to];
  v_ids[v_to] := p_category;
  update public.company_file_categories c set position = k.n::int - 1
    from pg_catalog.unnest(v_ids) with ordinality as k(id, n)
   where c.id = k.id and c.position <> k.n::int - 1;
  return true;
end;
$$;

-- The bytes of p_org's company files, removed ones included (their objects
-- stay), for a reader of any folder; null for anyone else.
create or replace function public.company_files_usage(p_org uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_org in (select public.company_folder_org_ids('safety')) or p_org in (select public.company_folder_org_ids('accounting'))
             then (select coalesce(pg_catalog.sum(f.size_bytes), 0)::bigint from public.company_files f where f.organization_id = p_org)
         end;
$$;

-- Unfiled objects, as room_file_object_release and room_file_objects_sweep (0035).
create or replace function public.company_file_object_release(p_org uuid, p_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_path is null
     or p_path !~ ('^' || p_org::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic|tif)$') then
    return false;
  end if;
  perform 1 from storage.objects o where o.bucket_id = 'company-files' and o.name = p_path for update;
  if not found then
    return false;
  end if;
  if exists (select 1 from public.company_files f where f.file_path = p_path) then
    return false;
  end if;
  update storage.objects o
     set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
   where o.bucket_id = 'company-files' and o.name = p_path;
  return true;
end;
$$;

create or replace function public.company_file_objects_sweep(p_org uuid, p_limit int)
returns setof text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if p_org is null then
    return;
  end if;
  for v_name in
    select o.name
      from storage.objects o
     where o.bucket_id = 'company-files'
       and o.name like (p_org::text || '/%')
       and o.created_at < pg_catalog.now() - interval '2 hours'
       and not exists (select 1 from public.company_files f where f.file_path = o.name)
     order by o.created_at, o.name
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of o skip locked
  loop
    if not exists (select 1 from public.company_files f where f.file_path = v_name) then
      update storage.objects o
         set metadata = coalesce(o.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object('tms_released', pg_catalog.now())
       where o.bucket_id = 'company-files' and o.name = v_name and not (coalesce(o.metadata, '{}'::jsonb) ? 'tms_released');
      return next v_name;
    end if;
  end loop;
end;
$$;

-- ── 5. Storage: the private bucket company-files ──────────────────────────
-- An object is read by whoever may read its live file row now, so a move takes
-- effect at once and a removed file is closed. No write policy.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-files', 'company-files', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/tiff']::text[])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "company-files select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'company-files'
    and exists (select 1 from public.company_file_list f where f.file_path = objects.name and f.archived_at is null)
  );

-- ── 6. Load document kinds ────────────────────────────────────────────────

alter table public.load_documents drop constraint load_documents_kind_check;
alter table public.load_documents add constraint load_documents_kind_check
  check (kind in ('rate_confirmation', 'revised_rate_confirmation', 'bol', 'pod', 'lumper_receipt', 'permit', 'other'));

create or replace function public.document_add(
  p_org uuid,
  p_actor uuid,
  p_load_id uuid,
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
  v_level text;
  v_problem text;
  v_id uuid;
begin
  -- The actor's level on loads in p_org: 'edit', 'view' or null (no access, archived room, module off).
  select case
           when exists (select 1 from public.platform_admins pa where pa.user_id = p_actor) then 'edit'
           when m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> 'loads') = 'edit' then 'edit'
           when (m.module_access ->> 'loads') = 'view' then 'view'
         end
    into v_level
    from public.organizations o
    left join public.organization_members m on m.organization_id = o.id and m.user_id = p_actor and m.is_active
   where o.id = p_org and o.archived_at is null and 'loads' = any (o.enabled_modules)
     and (m.user_id is not null or exists (select 1 from public.platform_admins pa where pa.user_id = p_actor));
  if p_actor is null or p_org is null or p_load_id is null or v_level is null
     or not exists (select 1 from public.loads l where l.id = p_load_id and l.organization_id = p_org and l.archived_at is null) then
    raise exception 'not_found';
  end if;
  if v_level <> 'edit' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('rate_confirmation', 'revised_rate_confirmation', 'bol', 'pod', 'lumper_receipt', 'permit', 'other') then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if pg_catalog.length(v_name) not between 1 and 255 then
    raise exception 'invalid_input' using detail = 'original_name';
  end if;
  v_problem := public.document_object_problem(p_org, p_load_id, p_file_path, p_size_bytes, p_mime);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  if exists (select 1 from public.load_documents d where d.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.load_documents (organization_id, load_id, kind, file_path, original_name, size_bytes, mime, source, uploaded_by)
  values (p_org, p_load_id, p_kind, p_file_path, v_name, p_size_bytes, p_mime, 'office', p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

-- The driver's link takes a permit, never a rate confirmation of either kind.
create or replace function public.upload_link_add_document(
  p_token_hash text,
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
  k public.load_upload_links;
  v_org uuid;
  v_load uuid;
  v_name text := pg_catalog.btrim(coalesce(p_original_name, ''));
  v_problem text;
  v_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'link_inactive';
  end if;
  -- The load first (a link never changes its load: prevent_org_change, no client writes), then the link.
  select x.organization_id, x.load_id into v_org, v_load from public.load_upload_links x where x.token_hash = p_token_hash;
  if found then
    perform 1 from public.loads l where l.organization_id = v_org and l.id = v_load for share;
  end if;
  select * into k from public.load_upload_links x where x.token_hash = p_token_hash for update;
  if not found
     or k.revoked_at is not null or k.archived_at is not null or k.expires_at <= pg_catalog.now()
     or not exists (
       select 1
         from public.loads l
         join public.organizations o on o.id = l.organization_id
        where l.organization_id = k.organization_id and l.id = k.load_id
          and l.archived_at is null and l.status <> 'cancelled'
          and l.billing_status in ('not_ready', 'missing_paperwork', 'ready_to_bill')
          and o.archived_at is null) then
    raise exception 'link_inactive';
  end if;
  if k.uploads_count >= 30 then
    raise exception 'link_full';
  end if;
  if p_kind is null or p_kind not in ('bol', 'pod', 'lumper_receipt', 'permit', 'other') then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  if pg_catalog.length(v_name) not between 1 and 255 then
    raise exception 'invalid_input' using detail = 'original_name';
  end if;
  v_problem := public.document_object_problem(k.organization_id, k.load_id, p_file_path, p_size_bytes, p_mime);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  if exists (select 1 from public.load_documents d where d.file_path = p_file_path) then
    raise exception 'conflict';
  end if;
  insert into public.load_documents (organization_id, load_id, kind, file_path, original_name, size_bytes, mime, source, upload_link_id, uploaded_by)
  values (k.organization_id, k.load_id, p_kind, p_file_path, v_name, p_size_bytes, p_mime, 'driver_link', k.id, null)
  returning id into v_id;
  update public.load_upload_links x set uploads_count = x.uploads_count + 1 where x.id = k.id;
  return v_id;
end;
$$;

-- A revised rate confirmation counts as the rate confirmation
-- (src/lib/accounting/papers.ts states the same rule).
create or replace function public.invoice_papers_missing_row(p_org uuid, p_load uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(k.kind order by k.n), '{}'::text[])
    from (values (1, 'rate_confirmation'), (2, 'bol'), (3, 'pod')) as k(n, kind)
   where not exists (
     select 1 from public.load_documents d
      where d.organization_id = p_org and d.load_id = p_load 
        and (d.kind = k.kind or (k.kind = 'rate_confirmation' and d.kind = 'revised_rate_confirmation'))
        and d.archived_at is null and d.review_status in ('accepted', 'pending'));
$$;

revoke all on function public.document_add(uuid, uuid, uuid, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.document_add(uuid, uuid, uuid, text, text, text, bigint, text) to service_role;
revoke all on function public.upload_link_add_document(text, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.upload_link_add_document(text, text, text, text, bigint, text) to service_role;
revoke all on function public.invoice_papers_missing_row(uuid, uuid) from public, anon, authenticated;

-- ── 7. Load comments ──────────────────────────────────────────────────────

-- no client access: clients read load_comment_list, which hides a removed comment's text; writes go through the functions below.
create table public.load_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  load_id uuid not null,
  body text not null check (length(body) between 1 and 2000),
  author_id uuid references auth.users (id) on delete set null,
  edited_at timestamptz,
  -- A removed comment keeps its place; the view hides its text.
  archived_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint load_comments_load_fk foreign key (organization_id, load_id) references public.loads (organization_id, id)
);
create index load_comments_load_idx on public.load_comments (load_id, created_at, id);

create trigger load_comments_set_updated_at before update on public.load_comments
  for each row execute function public.set_updated_at();
create trigger load_comments_prevent_org_change before update on public.load_comments
  for each row execute function public.prevent_org_change();
alter table public.load_comments enable row level security;

create policy "load_comments no client access" on public.load_comments
  as restrictive for all to authenticated
  using (false) with check (false);
-- No client reads the table: the view hides a removed comment's text.
revoke all on table public.load_comments from public, anon, authenticated;
grant all on table public.load_comments to service_role;

create view public.load_comment_list with (security_invoker = false, security_barrier = true) as
select
  c.id,
  c.organization_id,
  c.load_id,
  case when c.archived_at is null then c.body end as body,
  c.author_id,
  case
    when c.author_id is null then null
    when exists (select 1 from public.organization_members m where m.organization_id = c.organization_id and m.user_id = c.author_id)
      then (select p.full_name from public.profiles p where p.id = c.author_id)
    else 'Platform support'
  end as author_name,
  c.edited_at,
  c.archived_at,
  c.created_at,
  c.updated_at
from public.load_comments c
where c.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.load_comment_list from public, anon, authenticated;
grant select on table public.load_comment_list to authenticated, service_role;

-- The caller's load for writing a comment: not_found, forbidden, load_archived.
create or replace function public.load_comment_load(p_org uuid, p_load uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_archived timestamptz;
begin
  if public.verified_uid() is null or p_org is null or p_load is null or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'not_found';
  end if;
  select l.archived_at into v_archived from public.loads l where l.organization_id = p_org and l.id = p_load for share;
  if not found then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_archived is not null then
    raise exception 'load_archived';
  end if;
end;
$$;

create or replace function public.load_comment_add(p_org uuid, p_load uuid, p_body text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_body text := pg_catalog.btrim(coalesce(p_body, ''), E' \t\r\n');
  v_id uuid;
begin
  perform public.load_comment_load(p_org, p_load);
  if pg_catalog.length(v_body) not between 1 and 2000 then
    raise exception 'invalid_input' using detail = 'body';
  end if;
  insert into public.load_comments (organization_id, load_id, body, author_id)
  values (p_org, p_load, v_body, public.verified_uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The author, for 15 minutes (comment_locked after; forbidden for anyone
-- else). Returns the load.
create or replace function public.load_comment_edit(p_org uuid, p_comment uuid, p_expected_updated_at timestamptz, p_body text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.load_comments;
  v_body text := pg_catalog.btrim(coalesce(p_body, ''), E' \t\r\n');
begin
  select * into v from public.load_comments c where c.id = p_comment and c.organization_id = p_org and c.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.load_comment_load(p_org, v.load_id);
  if v.author_id is distinct from public.verified_uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if pg_catalog.now() > v.created_at + interval '15 minutes' then
    raise exception 'comment_locked';
  end if;
  if p_expected_updated_at is null or v.updated_at <> p_expected_updated_at then
    raise exception 'stale_record';
  end if;
  if pg_catalog.length(v_body) not between 1 and 2000 then
    raise exception 'invalid_input' using detail = 'body';
  end if;
  if v_body <> v.body then
    update public.load_comments c set body = v_body, edited_at = pg_catalog.now() where c.id = v.id;
  end if;
  return v.load_id;
end;
$$;

-- The author for 15 minutes, an owner or admin always. Returns the load.
create or replace function public.load_comment_remove(p_org uuid, p_comment uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.load_comments;
begin
  select * into v from public.load_comments c where c.id = p_comment and c.organization_id = p_org and c.archived_at is null for update;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.load_comment_load(p_org, v.load_id);
  if not (p_org in (select public.admin_org_ids())) then
    if v.author_id is distinct from public.verified_uid() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if pg_catalog.now() > v.created_at + interval '15 minutes' then
      raise exception 'comment_locked';
    end if;
  end if;
  update public.load_comments c
     set archived_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), removed_by = public.verified_uid()
   where c.id = v.id;
  return v.load_id;
end;
$$;

-- ── 8. audit_required_rights: 0047's list plus the new actions ─────────────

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
      ('load', 'comment_remove', 'loads', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── Execute rights ────────────────────────────────────────────────────────

revoke all on function public.company_folder_module(text) from public, anon;
grant execute on function public.company_folder_module(text) to authenticated, service_role;
revoke all on function public.company_folder_org_ids(text) from public, anon;
grant execute on function public.company_folder_org_ids(text) to authenticated, service_role;
revoke all on function public.company_actor_level(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.company_folder_require_edit(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.company_category_lock(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.company_link_check(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.company_file_lock(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.load_comment_load(uuid, uuid) from public, anon, authenticated;
revoke all on function public.company_file_add(uuid, uuid, text, uuid, text, text, date, date, text, uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.company_file_object_release(uuid, text) from public, anon, authenticated;
revoke all on function public.company_file_objects_sweep(uuid, int) from public, anon, authenticated;
grant execute on function public.company_file_add(uuid, uuid, text, uuid, text, text, date, date, text, uuid, text, bigint, text) to service_role;
grant execute on function public.company_file_object_release(uuid, text) to service_role;
grant execute on function public.company_file_objects_sweep(uuid, int) to service_role;

revoke all on function public.company_file_update(uuid, uuid, timestamptz, text, text, date, date, text, uuid) from public, anon;
grant execute on function public.company_file_update(uuid, uuid, timestamptz, text, text, date, date, text, uuid) to authenticated, service_role;
revoke all on function public.company_file_move(uuid, uuid, timestamptz, text, uuid, boolean) from public, anon;
grant execute on function public.company_file_move(uuid, uuid, timestamptz, text, uuid, boolean) to authenticated, service_role;
revoke all on function public.company_file_archive(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.company_file_archive(uuid, uuid, timestamptz) to authenticated, service_role;
revoke all on function public.company_category_save(uuid, text, uuid, timestamptz, text) from public, anon;
grant execute on function public.company_category_save(uuid, text, uuid, timestamptz, text) to authenticated, service_role;
revoke all on function public.company_category_archive(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.company_category_archive(uuid, uuid, timestamptz) to authenticated, service_role;
revoke all on function public.company_folder_move(uuid, text, text) from public, anon;
grant execute on function public.company_folder_move(uuid, text, text) to authenticated, service_role;
revoke all on function public.company_category_move(uuid, uuid, text) from public, anon;
grant execute on function public.company_category_move(uuid, uuid, text) to authenticated, service_role;
revoke all on function public.company_files_usage(uuid) from public, anon;
grant execute on function public.company_files_usage(uuid) to authenticated, service_role;
revoke all on function public.load_comment_add(uuid, uuid, text) from public, anon;
grant execute on function public.load_comment_add(uuid, uuid, text) to authenticated, service_role;
revoke all on function public.load_comment_edit(uuid, uuid, timestamptz, text) from public, anon;
grant execute on function public.load_comment_edit(uuid, uuid, timestamptz, text) to authenticated, service_role;
revoke all on function public.load_comment_remove(uuid, uuid) from public, anon;
grant execute on function public.load_comment_remove(uuid, uuid) to authenticated, service_role;

-- ── 9. Self-test ──────────────────────────────────────────────────────────
-- Rights only; behaviour is proven by scripts/qa-rls.cases.mjs.

do $$
declare
  t text;
begin
  foreach t in array array['public.company_folders', 'public.company_file_categories', 'public.company_files', 'public.load_comments'] loop
    if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then
      raise exception '0048: RLS is off on %', t;
    end if;
    if has_table_privilege('anon', t, 'select,insert,update,delete')
       or has_table_privilege('authenticated', t, 'insert,update,delete') then
      raise exception '0048: a client may write (or anon read) %', t;
    end if;
  end loop;
  foreach t in array array['public.company_files', 'public.load_comments'] loop
    if has_table_privilege('authenticated', t, 'select') then
      raise exception '0048: clients read % past its view', t;
    end if;
  end loop;
  foreach t in array array['public.company_file_add(uuid, uuid, text, uuid, text, text, date, date, text, uuid, text, bigint, text)',
                           'public.company_file_lock(uuid, uuid, timestamptz)', 'public.company_actor_level(uuid, uuid, text)',
                           'public.company_file_objects_sweep(uuid, int)', 'public.load_comment_load(uuid, uuid)'] loop
    if has_function_privilege('authenticated', t, 'execute') or has_function_privilege('anon', t, 'execute') then
      raise exception '0048: a client may call %', t;
    end if;
  end loop;
  if not has_function_privilege('authenticated', 'public.company_file_archive(uuid, uuid, timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.load_comment_add(uuid, uuid, text)', 'execute') then
    raise exception '0048: a writer has wrong execute rights';
  end if;
  if (select b.public from storage.buckets b where b.id = 'company-files') is distinct from false then
    raise exception '0048: the bucket must be private';
  end if;
end $$;
