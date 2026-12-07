-- 0050: the load card shows and edits a permit's expiry (0049 added
-- load_documents.expires_on and load_document_set_expiry, but the card reads
-- load_document_list, whose column list from 0008 does not name it).
--
-- load_document_list is recreated with the same columns, rights and options,
-- and expires_on appended last (create or replace allows only new trailing
-- columns). No data changes. Apply before the app is deployed.

create or replace view public.load_document_list with (security_invoker = false, security_barrier = true) as
select
  d.id,
  d.organization_id,
  d.load_id,
  d.kind,
  d.file_path,
  d.original_name,
  d.size_bytes,
  d.mime,
  d.source,
  d.upload_link_id,
  d.review_status,
  d.review_note,
  d.reviewed_by,
  d.reviewed_at,
  d.uploaded_by,
  d.archived_at,
  d.created_at,
  d.updated_at,
  public.room_actor_name(d.organization_id, d.uploaded_by) as uploaded_by_name,
  public.room_actor_name(d.organization_id, d.reviewed_by) as reviewed_by_name,
  l.archived_at as load_archived_at,
  d.expires_on
from public.load_documents d
join public.loads l on l.organization_id = d.organization_id and l.id = d.load_id
where d.organization_id in (select public.module_org_ids('loads'));

revoke all on table public.load_document_list from public, anon, authenticated;
grant select on table public.load_document_list to authenticated, service_role;

-- Self-test: still a read-only owner-rights view with a barrier, now with expires_on.
do $$
begin
  if has_table_privilege('anon', 'public.load_document_list', 'select,insert,update,delete')
     or has_table_privilege('authenticated', 'public.load_document_list', 'insert,update,delete,truncate,references,trigger')
     or not has_table_privilege('authenticated', 'public.load_document_list', 'select')
     or not exists (
       select 1 from pg_catalog.pg_class c
        where c.oid = 'public.load_document_list'::regclass and c.relkind = 'v'
          and 'security_barrier=true' = any (c.reloptions)
          and 'security_invoker=false' = any (c.reloptions)
     )
     or not exists (
       select 1 from pg_catalog.pg_attribute a
        where a.attrelid = 'public.load_document_list'::regclass and a.attname = 'expires_on' and not a.attisdropped
     ) then
    raise exception '0050: load_document_list must stay a read-only owner-rights view with a barrier and name expires_on';
  end if;
end $$;
