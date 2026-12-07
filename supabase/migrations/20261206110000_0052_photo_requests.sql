-- 0052: the live map's unit card (colleague point 16).
--
--   1. telematics_connections.video_library_url: the room's Samsara video library
--      link (Settings > Telematics); the card's "Request video" opens it. Only a
--      Samsara cloud address is accepted.
--   2. truck_camera_stills.kind 'requested': a still taken because a dispatcher
--      pressed "Request new photo". telematics_camera_still_problem() is replaced
--      by a copy of 0037's that accepts it; upsert_truck_camera_stills() needs no
--      change (it stores the kind as given).
--   3. truck_photo_requests: one open request per truck. Read by dispatch; written
--      only by the server (service role) in src/lib/telematics/.
--   4. reset_telematics_sync(): 0037's body, plus the room's photo requests (they
--      belonged to the old provider, base URL or token).
--
-- Additive only: the release order of docs/deployment.md (migrations first) holds.

-- ── 1. The video library link ──────────────────────────────────────────────

alter table public.telematics_connections
  add column video_library_url text,
  add constraint telematics_connections_video_library_url_check
    check (video_library_url is null
           or (length(video_library_url) <= 500 and video_library_url ~ '^https://cloud(\.eu|\.ca)?\.samsara\.com/'));

-- The table's select grant is per column (0009), so the new column is granted by name: without it every
-- read of the settings screen's columns is refused.
grant select (video_library_url) on table public.telematics_connections to authenticated;
grant insert (video_library_url) on table public.telematics_connections to authenticated;
grant update (video_library_url) on table public.telematics_connections to authenticated;

-- ── 2. Requested stills ────────────────────────────────────────────────────

alter table public.truck_camera_stills drop constraint truck_camera_stills_kind_check;
alter table public.truck_camera_stills
  add constraint truck_camera_stills_kind_check check (kind in ('trip_start', 'trip_end', 'requested'));

-- Exactly 0037's function, with 'requested' among the kinds.
create or replace function public.telematics_camera_still_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v text;
  v_taken timestamptz;
  v_expires timestamptz;
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['truck_id', 'external_vehicle_id', 'kind', 'taken_at', 'url', 'url_expires_at']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'truck_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'truck_id', 'uuid') then
    return 'truck_id';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'external_vehicle_id') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'external_vehicle_id') not between 1 and 64 then
    return 'external_vehicle_id';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'kind') is distinct from 'string'
     or (p_row ->> 'kind') not in ('trip_start', 'trip_end', 'requested') then
    return 'kind';
  end if;
  if not public.telematics_json_instant(p_row -> 'taken_at') then
    return 'taken_at';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'url') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'url') not between 1 and 4096
     or not ((p_row ->> 'url') ~ '^https://[^[:space:]]+$' or (p_row ->> 'url') = 'sim:camera-still') then
    return 'url';
  end if;
  v := p_row #>> '{url_expires_at}';
  if pg_catalog.jsonb_typeof(p_row -> 'url_expires_at') is distinct from 'string'
     or v !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$'
     or not pg_catalog.pg_input_is_valid(v, 'timestamptz') then
    return 'url_expires_at';
  end if;
  v_expires := v::timestamptz;
  v_taken := (p_row ->> 'taken_at')::timestamptz;
  if v_expires < '2000-01-01T00:00:00Z'::timestamptz
     or v_expires > pg_catalog.now() + interval '31 days'
     or v_expires <= v_taken then
    return 'url_expires_at';
  end if;
  return null;
end;
$$;

revoke all on function public.telematics_camera_still_problem(jsonb) from public, anon, authenticated;
grant execute on function public.telematics_camera_still_problem(jsonb) to service_role;

-- ── 3. Photo requests ──────────────────────────────────────────────────────

create table public.truck_photo_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  external_vehicle_id text not null check (length(external_vehicle_id) between 1 and 64),
  -- The provider's id of the media retrieval ("sim-..." from the simulator).
  retrieval_id text not null check (length(retrieval_id) between 1 and 200),
  requested_at timestamptz not null default now(),
  requested_by uuid references auth.users (id) on delete set null,
  fulfilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint truck_photo_requests_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id) on delete cascade
);

-- One open request per truck: a second press while one waits is refused.
create unique index truck_photo_requests_open_key on public.truck_photo_requests (organization_id, truck_id)
  where fulfilled_at is null;
create index truck_photo_requests_organization_id_idx on public.truck_photo_requests (organization_id);

create trigger truck_photo_requests_set_updated_at before update on public.truck_photo_requests
  for each row execute function public.set_updated_at();
create trigger truck_photo_requests_prevent_org_change before update on public.truck_photo_requests
  for each row execute function public.prevent_org_change();

alter table public.truck_photo_requests enable row level security;

create policy "truck_photo_requests select" on public.truck_photo_requests
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch')));

revoke all on table public.truck_photo_requests from public, anon, authenticated;
grant select on table public.truck_photo_requests to authenticated;
grant all on table public.truck_photo_requests to service_role;

-- ── 4. The connection's reset ──────────────────────────────────────────────

-- Exactly 0037's body, plus the truck_photo_requests delete.
create or replace function public.reset_telematics_sync(p_org uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.telematics_connections c
     set feed_cursor = null,
         retry_after = null,
         last_error = null,
         last_error_code = null,
         capabilities = null,
         last_attempt_at = null,
         sync_claim = null,
         sync_started_at = null,
         -- The automatic import's last check belonged to the old account: the next sweep checks the new one.
         auto_import_checked_at = null,
         auto_import_added = null,
         auto_import_error_code = null
   where c.organization_id = p_org;
  delete from public.truck_positions p where p.organization_id = p_org;
  delete from public.driver_hos h where h.organization_id = p_org;
  delete from public.trailer_positions t where t.organization_id = p_org;
  delete from public.truck_camera_stills s where s.organization_id = p_org;
  delete from public.truck_photo_requests r where r.organization_id = p_org;
$$;

revoke all on function public.reset_telematics_sync(uuid) from public, anon, authenticated;
grant execute on function public.reset_telematics_sync(uuid) to service_role;

-- ── 5. Self-test ───────────────────────────────────────────────────────────

do $$
begin
  if public.telematics_camera_still_problem(pg_catalog.jsonb_build_object(
       'truck_id', pg_catalog.gen_random_uuid(), 'external_vehicle_id', 'v-1', 'kind', 'requested',
       'taken_at', pg_catalog.to_jsonb(pg_catalog.now() - interval '1 minute') #>> '{}', 'url', 'sim:camera-still',
       'url_expires_at', pg_catalog.to_jsonb(pg_catalog.now() + interval '1 hour') #>> '{}')) is not null then
    raise exception '0052: a requested still is refused';
  end if;
  if public.telematics_camera_still_problem(pg_catalog.jsonb_build_object(
       'truck_id', pg_catalog.gen_random_uuid(), 'external_vehicle_id', 'v-1', 'kind', 'other',
       'taken_at', pg_catalog.to_jsonb(pg_catalog.now() - interval '1 minute') #>> '{}', 'url', 'sim:camera-still',
       'url_expires_at', pg_catalog.to_jsonb(pg_catalog.now() + interval '1 hour') #>> '{}')) is distinct from 'kind' then
    raise exception '0052: an unknown kind is accepted';
  end if;
  if not has_column_privilege('authenticated', 'public.telematics_connections', 'video_library_url', 'select') then
    raise exception '0052: the video library link cannot be read by a member';
  end if;
  if has_table_privilege('authenticated', 'public.truck_photo_requests', 'insert')
     or has_table_privilege('authenticated', 'public.truck_photo_requests', 'update')
     or has_table_privilege('anon', 'public.truck_photo_requests', 'select') then
    raise exception '0052: a client may write truck_photo_requests';
  end if;
end;
$$;

-- ── Audit rights (0051 and 0052): the planner's home time (src/lib/actions/home-time.ts) and a new photo
-- request (src/lib/actions/truck-photo.ts), each behind assertModule("dispatch", "edit"). The function is
-- replaced whole; the rows above the new block are copied from 0048 unchanged.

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
      ('load', 'comment_remove', 'loads', 'edit'),
      -- ── Home time (0051) and photo requests (0052): behind assertModule("dispatch", "edit"); id = the period or the truck ──
      ('driver_home_time', 'driver_home_time.saved', 'dispatch', 'edit'),
      ('driver_home_time', 'driver_home_time.archived', 'dispatch', 'edit'),
      ('truck', 'truck.photo_requested', 'dispatch', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;
