-- 0031. Import of load history (docs/superpowers/specs/2026-11-18-import-load-history-design.md).
--
-- A carrier moving from another TMS brings its past year of loads in through
-- Import › Loads (history). An imported load is closed history: delivered or
-- cancelled, counted by Reports and Stats on its real dates, listed under the
-- loads list's Delivered, Cancelled and All tabs, and never part of a work
-- queue. This migration adds what that needs; no earlier migration is
-- edited, and nothing here depends on 0029 (not in this branch).
--
--   1. loads.imported_at, loads.import_run_id (the upload that made it) and
--      loads.legacy_load_number (the number in the previous system, unique per
--      room among live loads); places.imported_city (the one archived place
--      per city and state that history stops point at: the file has a city,
--      not an address, and nothing is geocoded). No client may write any of
--      them: the column grants of 0007 and 0008 are lists and stay as they are.
--   2. import_runs.section takes 'loads'; a run being written is 'applying'
--      (apply_started_at), and only the apply's last step makes it 'applied'
--      with its result: undo is refused while a run is applying, and a run
--      left applying for 10 minutes (a server that died mid-apply) counts as
--      finished with failures, so undo can take it (src/lib/imports/undo.ts
--      states the same rule); import_load_history locks its run row, so an
--      undo's claim waits for a batch in flight. audit_required_rights gains the
--      pair ('load_import', 'import.applied' | 'import.undone') at loads:edit
--      (the list in force, 0022's, plus these two).
--   3. load_list gains imported_at and legacy_load_number as its last columns
--      (plain columns of the load, nothing per row), so the Needs billing tab
--      leaves history out and the card shows the mark and the old number.
--   4. History stays out of the work queues:
--        * planner_load_list: not planned (copy of 0014 plus one line);
--        * payroll: settlement_fill (0028's body), settlement_build,
--          payroll_unsettled and payroll_load_options (0015's bodies) skip it
--          (each a copy plus one line marked 0031);
--        * guard_imported_load: a client changes nothing of an imported load
--          but its notes, and adds, changes or removes no stop or charge of
--          it; nobody, the server key included (document_add,
--          upload_link_add_document run with it), adds a document or a driver
--          link to it (imported_load_locked);
--        * load_form_options (0027's body): a truck's last drop is its latest
--          load made in TMS, not imported history (whose city places have no
--          coordinates);
--        * guard_imported_place: a client neither restores nor edits a city
--          place of history (imported_place_locked), so none reaches a picker.
--          Billing therefore stays not_ready: Ready to bill and invoices never
--          see it (billed and paid come only from an invoice, 0010).
--   5. import_load_history(p_org, p_actor, p_run, p_rows) and
--      undo_load_history(p_org, p_actor, p_run): service key only (the server
--      calls them after its action's guard, src/lib/documents/import-loads.ts).
--      Each checks itself that p_actor may edit loads in p_org
--      (user_edits_module, the rule of edit_org_ids for a named user) and that
--      p_run is this room's loads upload in the right state, by that person.
--      The history path is a function of its own: advance_load, save_load and
--      the crew rules are not touched and get no bypass. The client checks of
--      0008/0027 (crew papers, unit status, busy crew, archived references,
--      status machine) fire for the role authenticated only, so they do not
--      judge history; this function's own checks are below.
--
-- Codes (P0001, the code as the message): forbidden (42501), import_run_gone,
-- invalid_input, invalid_date, date_in_future, import_date_too_old,
-- import_dates_order, import_dates_span, crew_required, import_load_duplicate,
-- invalid_choice, imported_load_locked, imported_place_locked.
--
-- Safe to apply before the app: new nullable columns and a defaulted flag,
-- new indexes, a wider check, views and functions that read the same rows as
-- before while no load is imported (imported_at is null everywhere), and
-- triggers that act only on imported loads.

begin;

-- ── 1. Columns and indexes ─────────────────────────────────────────────────

alter table public.loads
  add column imported_at timestamptz,
  add column import_run_id uuid,
  add column legacy_load_number text check (legacy_load_number = pg_catalog.btrim(legacy_load_number) and length(legacy_load_number) between 1 and 50),
  add constraint loads_imported_run check ((imported_at is null) = (import_run_id is null)),
  add constraint loads_legacy_only_imported check (legacy_load_number is null or imported_at is not null),
  add constraint loads_import_run_fk foreign key (organization_id, import_run_id)
    references public.import_runs (organization_id, id);

-- One live load per old number in a room: a second upload of the same file adds nothing.
create unique index loads_legacy_load_number_key on public.loads (organization_id, pg_catalog.lower(legacy_load_number))
  where legacy_load_number is not null and archived_at is null;
-- Undo: the loads of one upload.
create index loads_import_run_idx on public.loads (organization_id, import_run_id) where import_run_id is not null;

alter table public.places add column imported_city boolean not null default false;
-- A city place is found again by city and state.
create index places_imported_city_idx on public.places (organization_id, state, pg_catalog.lower(city)) where imported_city;

-- ── 2. The section and the audit pairs ─────────────────────────────────────

alter table public.import_runs drop constraint import_runs_section_check;
alter table public.import_runs add constraint import_runs_section_check
  check (section in ('trucks', 'trailers', 'drivers', 'customers', 'places', 'loads'));

-- A run being written: 'applying' from the claim (apply_started_at) until the apply's last step.
alter table public.import_runs add column apply_started_at timestamptz;
alter table public.import_runs drop constraint import_runs_status_check;
alter table public.import_runs add constraint import_runs_status_check
  check (status in ('uploaded', 'previewed', 'applying', 'applied', 'undone'));
alter table public.import_runs add constraint import_runs_applying check (status <> 'applying' or apply_started_at is not null);
-- History lists applying runs too (a stalled one is undone from there).
drop index public.import_runs_history_idx;
create index import_runs_history_idx on public.import_runs (organization_id, created_at desc, id)
  where status in ('applying', 'applied', 'undone');

-- The list in force (0022) plus the two load_import pairs; src/lib/audit/mapping.test.ts reads the last
-- definition across the migrations and checks it keeps every pair of every earlier one.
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
      ('load_import', 'import.applied', 'loads', 'edit'), ('load_import', 'import.undone', 'loads', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 3. load_list: the mark and the old number (copy of 0008's view, two columns appended) ──

create or replace view public.load_list with (security_invoker = false, security_barrier = true) as
select
  l.id,
  l.organization_id,
  l.load_number,
  l.customer_id,
  l.customer_ref,
  l.status,
  l.billing_status,
  l.load_type,
  l.dispatcher_member_id,
  l.sales_rep_member_id,
  l.driver_id,
  l.truck_id,
  l.trailer_id,
  l.commodity,
  l.weight_lb,
  l.loaded_mi,
  l.empty_mi,
  l.loaded_mi_estimated,
  l.empty_mi_estimated,
  l.notes,
  l.delivered_at,
  l.cancelled_at,
  l.archived_at,
  l.created_at,
  l.updated_at,
  c.name as customer_name,
  d.first_name || ' ' || d.last_name as driver_name,
  d.driver_number,
  d.status as driver_status,
  d.archived_at as driver_archived_at,
  t.unit_number as truck_unit,
  t.archived_at as truck_archived_at,
  tr.unit_number as trailer_unit,
  tr.archived_at as trailer_archived_at,
  dp.full_name as dispatcher_name,
  fp.appointment_start as first_pickup_at,
  fp.appointment_end as first_pickup_end,
  fp.place_name as first_pickup_place_name,
  fp.city as first_pickup_city,
  fp.state as first_pickup_state,
  fp.timezone as first_pickup_tz,
  ld.appointment_start as last_delivery_at,
  ld.appointment_end as last_delivery_end,
  ld.place_name as last_delivery_place_name,
  ld.city as last_delivery_city,
  ld.state as last_delivery_state,
  ld.timezone as last_delivery_tz,
  cs.id as current_stop_id,
  cs.sequence as current_stop_sequence,
  cs.stop_type as current_stop_type,
  cs.place_name as current_stop_place_name,
  cs.city as current_stop_city,
  cs.state as current_stop_state,
  cs.timezone as current_stop_tz,
  cs.lat as current_stop_lat,
  cs.lng as current_stop_lng,
  cs.appointment_start as current_stop_appointment_start,
  cs.appointment_end as current_stop_appointment_end,
  sc.stop_count,
  coalesce(ch.total_cents, 0)::bigint as total_cents,
  coalesce(ch.linehaul_cents, 0)::bigint as linehaul_cents,
  coalesce(ch.fuel_surcharge_cents, 0)::bigint as fuel_surcharge_cents,
  array_position(array[
    'booked', 'assigned', 'en_route_to_shipper', 'at_shipper', 'loaded',
    'en_route_to_receiver', 'at_receiver', 'delivered', 'cancelled'
  ]::text[], l.status) as status_rank,
  -- Appended (fix round 1): the card says when a load's unit is not active.
  t.status as truck_status,
  tr.status as trailer_status,
  -- Appended (fix wave D): the card's warnings read the crew's dated papers,
  -- the other live loads of its driver, truck and trailer, and the list's
  -- search reads the trailer and every stop's place name and city.
  d.cdl_expires_on as driver_cdl_expires_on,
  d.medical_card_expires_on as driver_medical_card_expires_on,
  t.annual_inspection_expires_on as truck_inspection_expires_on,
  t.registration_expires_on as truck_registration_expires_on,
  tr.annual_inspection_expires_on as trailer_inspection_expires_on,
  tr.registration_expires_on as trailer_registration_expires_on,
  -- Other loads of the same room, not archived, assigned or under way, that
  -- name this load's driver (truck, trailer): under-way loads first, then by
  -- number; [] when there are none or no such crew member.
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.driver_id = l.driver_id and o.id <> l.id and o.archived_at is null
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as driver_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.truck_id = l.truck_id and o.id <> l.id and o.archived_at is null
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as truck_other_loads,
  coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
             order by (o.status = 'assigned'), o.load_number)
      from public.loads o
     where o.organization_id = l.organization_id and o.trailer_id = l.trailer_id and o.id <> l.id and o.archived_at is null
       and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
  ), '[]'::jsonb) as trailer_other_loads,
  -- Every stop's place name and city, in route order, for the list's search
  -- (one text per load: a search matching two stops still finds one row).
  (select pg_catalog.string_agg(p.name || ' ' || p.city, ' / ' order by s.sequence)
     from public.load_stops s
     join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
    where s.organization_id = l.organization_id and s.load_id = l.id) as stop_search,
  -- Phase 4: the load's POD at a glance (src/lib/documents/pod.ts podState):
  -- accepted when a live POD is accepted, else pending when one awaits
  -- review, else none (no POD, or rejected ones only). One indexed probe of
  -- load_documents_pod_idx per load, so the list may select it.
  coalesce((
    select case when pg_catalog.bool_or(dd.review_status = 'accepted') then 'accepted'
                when pg_catalog.bool_or(dd.review_status = 'pending') then 'pending' end
      from public.load_documents dd
     where dd.load_id = l.id and dd.organization_id = l.organization_id and dd.kind = 'pod' and dd.archived_at is null
  ), 'none') as pod_state,
  -- ── Safety (Phase 7): the crew's Safety papers (crew_compliance above), card only (never LOAD_LIST_COLUMNS) ──
  public.crew_compliance(l.organization_id, 'driver', l.driver_id) as driver_compliance,
  public.crew_compliance(l.organization_id, 'truck', l.truck_id) as truck_compliance,
  public.crew_compliance(l.organization_id, 'trailer', l.trailer_id) as trailer_compliance,
  -- ── end Safety ──
  -- ── Maintenance (Phase 8): the open repair of the load's truck and trailer
  -- (unit_open_repair; its body is in 0013): {id, ro_number, problem, status,
  -- urgency} or null. The card reads them; the list's columns do not.
  public.unit_open_repair(l.organization_id, 'truck', l.truck_id) as truck_open_repair,
  public.unit_open_repair(l.organization_id, 'trailer', l.trailer_id) as trailer_open_repair,
  -- ── end Maintenance ──
  -- ── Load history (0031): appended; plain columns of the load, nothing computed per row ──
  l.imported_at,
  l.legacy_load_number
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
left join public.drivers d
  on d.organization_id = l.organization_id and d.id = l.driver_id
left join public.trucks t
  on t.organization_id = l.organization_id and t.id = l.truck_id
left join public.trailers tr
  on tr.organization_id = l.organization_id and tr.id = l.trailer_id
left join public.organization_members dm
  on dm.organization_id = l.organization_id and dm.id = l.dispatcher_member_id
left join public.profiles dp
  on dp.id = dm.user_id
-- First pickup by sequence.
left join lateral (
  select s.appointment_start, s.appointment_end, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence.
left join lateral (
  select s.appointment_start, s.appointment_end, p.name as place_name, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1
) ld on true
-- Current stop (10а.4): the first one not yet departed.
left join lateral (
  select s.id, s.sequence, s.stop_type, s.appointment_start, s.appointment_end,
         p.name as place_name, p.city, p.state, p.timezone, p.lat, p.lng
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.departed_at is null
   order by s.sequence
   limit 1
) cs on true
cross join lateral (
  select count(*)::int as stop_count
    from public.load_stops s
   where s.organization_id = l.organization_id and s.load_id = l.id
) sc
cross join lateral (
  select sum(x.amount_cents) as total_cents,
         sum(x.amount_cents) filter (where x.kind = 'linehaul') as linehaul_cents,
         sum(x.amount_cents) filter (where x.kind = 'fuel_surcharge') as fuel_surcharge_cents
    from public.load_charges x
   where x.organization_id = l.organization_id and x.load_id = l.id
) ch
where l.archived_at is null
  and l.organization_id in (select public.module_org_ids('loads'));

-- ── 4. Work queues leave history out ───────────────────────────────────────

-- Planner (copy of 0014's view; the marked line added).
create or replace view public.planner_load_list with (security_invoker = false, security_barrier = true) as
select
  l.id,
  l.organization_id,
  l.load_number,
  l.customer_ref,
  l.status,
  l.driver_id,
  c.name as customer_name,
  fp.city as first_pickup_city,
  fp.state as first_pickup_state,
  fp.appointment_start as first_pickup_at,
  fp.appointment_end as first_pickup_end,
  fp.timezone as first_pickup_tz,
  ld.city as last_delivery_city,
  ld.state as last_delivery_state,
  ld.appointment_start as last_delivery_at,
  ld.appointment_end as last_delivery_end,
  least(sp.s, sp.e) as trip_start,
  greatest(sp.s, sp.e) as trip_end
from public.loads l
join public.customers c
  on c.organization_id = l.organization_id and c.id = l.customer_id
-- First pickup by sequence (load_list's fp, with its arrival).
left join lateral (
  select s.appointment_start, s.appointment_end, s.arrived_at, p.city, p.state, p.timezone
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
   order by s.sequence
   limit 1
) fp on true
-- Last delivery by sequence (load_list's ld, with its departure).
left join lateral (
  select s.appointment_start, s.appointment_end, s.departed_at, p.city, p.state
    from public.load_stops s
    join public.places p on p.organization_id = s.organization_id and p.id = s.place_id
   where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
   order by s.sequence desc
   limit 1
) ld on true
cross join lateral (
  select coalesce(fp.arrived_at, fp.appointment_start) as s,
         coalesce(ld.departed_at, l.delivered_at, ld.appointment_end, ld.appointment_start) as e
) sp
where l.archived_at is null
  and l.status <> 'cancelled'
  -- 0031: imported history is not planned.
  and l.imported_at is null
  and l.organization_id in (select public.module_org_ids('dispatch'))
  and l.organization_id in (select public.module_org_ids('loads'));

-- Payroll: copies of the bodies in force, each with its line marked 0031.
-- The week's lines of a settlement (0028's body).
create or replace function public.settlement_fill(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s public.driver_settlements;
  t public.driver_pay_terms;
  r record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_seq int := 0;
  v_base bigint;
  v_amount bigint;
  v_loads int := 0;
  v_loaded numeric := 0;
  v_empty numeric := 0;
  v_lh bigint := 0;
  v_fsc bigint := 0;
  v_det bigint := 0;
  v_balance bigint;
  v_escrow bigint;
begin
  select * into s from public.driver_settlements x where x.id = p_id;
  select * into t from public.driver_pay_terms x where x.organization_id = s.organization_id and x.driver_id = s.driver_id;
  if not found then
    raise exception 'no_pay_terms';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = s.organization_id;
  v_from := (s.week_start::timestamp) at time zone v_tz;
  v_to := ((s.week_start + 7)::timestamp) at time zone v_tz;
  delete from public.driver_settlement_lines x where x.settlement_id = s.id;

  for r in
    select l.id, l.load_number, l.loaded_mi, l.empty_mi, l.delivered_at,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'linehaul'), 0)::bigint as linehaul,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'fuel_surcharge'), 0)::bigint as fsc,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'detention'), 0)::bigint as det,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
             order by st.sequence limit 1) as origin,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
             order by st.sequence desc limit 1) as dest
      from public.loads l
     where l.organization_id = s.organization_id and l.driver_id = s.driver_id
       and l.status = 'delivered' and l.archived_at is null
       -- 0031: imported history is never paid through a settlement.
       and l.imported_at is null
       and l.delivered_at >= v_from and l.delivered_at < v_to
       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.is_live)
     order by l.delivered_at, l.load_number, l.id
  loop
    v_loads := v_loads + 1;
    v_loaded := v_loaded + coalesce(r.loaded_mi, 0);
    v_empty := v_empty + coalesce(r.empty_mi, 0);
    v_lh := v_lh + r.linehaul;
    v_fsc := v_fsc + r.fsc;
    v_det := v_det + r.det;
    v_seq := v_seq + 1;
    if t.pay_method = 'per_mile' then
      v_amount := pg_catalog.round(coalesce(r.loaded_mi, 0) * t.loaded_rate_mills / 10)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.loaded_rate_mills, v_amount);
    else
      v_base := r.linehaul + case when t.percent_includes_fuel then r.fsc else 0 end;
      v_amount := pg_catalog.round(v_base * t.pay_percent / 100)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.pay_percent, v_base, v_amount);
    end if;
    if t.empty_rate_mills is not null and coalesce(r.empty_mi, 0) > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'empty_miles', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.empty_mi, t.empty_rate_mills, pg_catalog.round(r.empty_mi * t.empty_rate_mills / 10)::bigint);
    end if;
    if t.detention_share_pct > 0 and r.det > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'detention', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              t.detention_share_pct, r.det, pg_catalog.round(r.det * t.detention_share_pct / 100)::bigint);
    end if;
  end loop;

  if t.escrow_weekly_cents > 0 then
    v_balance := public.escrow_balance_of(s.organization_id, s.driver_id, s.id);
    v_escrow := case when t.escrow_target_cents is null then t.escrow_weekly_cents
                     else least(t.escrow_weekly_cents, greatest(t.escrow_target_cents - v_balance, 0)) end;
    if v_escrow > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'escrow', v_balance, -v_escrow);
    end if;
  end if;

  update public.driver_pay_items i
     set settlement_id = s.id
   where i.organization_id = s.organization_id and i.driver_id = s.driver_id
     and i.settlement_id is null and i.archived_at is null and i.item_on <= s.pay_on;
  for r in
    select i.id, i.kind, i.amount_cents, i.note, l.load_number
      from public.driver_pay_items i
      left join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
     where i.organization_id = s.organization_id and i.settlement_id = s.id
     order by i.item_on, i.created_at, i.id
  loop
    v_seq := v_seq + 1;
    insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, pay_item_id, load_number, description, amount_cents)
    values (s.organization_id, s.id, v_seq, r.kind, r.id, r.load_number, r.note,
            case when r.kind in ('advance', 'fine', 'deduction') then -r.amount_cents else r.amount_cents end);
  end loop;

  update public.driver_settlements x
     set pay_method = t.pay_method, loads_count = v_loads, loaded_mi = v_loaded, empty_mi = v_empty,
         linehaul_cents = v_lh, fuel_surcharge_cents = v_fsc, detention_cents = v_det
   where x.id = s.id;
  perform public.settlement_refresh_totals(s.id);
end;
$$;

revoke all on function public.settlement_fill(uuid) from public, anon, authenticated;

create or replace function public.settlement_build(p_org uuid, p_week_start date)
returns table (settlement_id uuid, driver_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_id uuid;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not (p_org in (select public.edit_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 or p_week_start > public.room_today(p_org) then
    raise exception 'week_invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payroll:' || p_org::text, 0));
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  for d in
    select dr.id, t.pay_method
      from public.drivers dr
      join public.driver_pay_terms t on t.organization_id = dr.organization_id and t.driver_id = dr.id
     where dr.organization_id = p_org
       and not exists (select 1 from public.driver_settlements x
                        where x.organization_id = p_org and x.driver_id = dr.id and x.week_start = p_week_start and x.status <> 'void')
       and (exists (select 1 from public.loads l
                     where l.organization_id = p_org and l.driver_id = dr.id and l.status = 'delivered' and l.archived_at is null
                       and l.imported_at is null -- 0031
                       and l.delivered_at >= v_from and l.delivered_at < v_to
                       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.is_live))
            or exists (select 1 from public.driver_pay_items i
                        where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                          and i.archived_at is null and i.item_on <= p_week_start + 10))
     order by dr.driver_number, dr.id
  loop
    insert into public.driver_settlements (organization_id, driver_id, week_start, week_end, pay_on, pay_method, created_by)
    values (p_org, d.id, p_week_start, p_week_start + 6, p_week_start + 10, d.pay_method, public.verified_uid())
    returning id into v_id;
    perform public.settlement_fill(v_id);
    settlement_id := v_id;
    driver_id := d.id;
    return next;
  end loop;
end;
$$;

create or replace function public.payroll_unsettled(p_org uuid, p_week_start date)
returns table (driver_id uuid, driver_number text, driver_name text, driver_type text, has_terms boolean, loads_count int, items_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 then
    raise exception 'week_invalid';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  return query
    select x.id, x.driver_number, x.driver_name, x.driver_type, x.has_terms, x.loads_count, x.items_count
      from (
        select dr.id, dr.driver_number, pg_catalog.concat_ws(' ', dr.first_name, dr.last_name) as driver_name, dr.driver_type,
               exists (select 1 from public.driver_pay_terms t where t.organization_id = p_org and t.driver_id = dr.id) as has_terms,
               (select pg_catalog.count(*)::int from public.loads l
                 where l.organization_id = p_org and l.driver_id = dr.id and l.status = 'delivered' and l.archived_at is null
                   and l.imported_at is null -- 0031
                   and l.delivered_at >= v_from and l.delivered_at < v_to
                   and not exists (select 1 from public.driver_settlement_lines z where z.load_id = l.id and z.is_live)) as loads_count,
               (select pg_catalog.count(*)::int from public.driver_pay_items i
                 where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                   and i.archived_at is null and i.item_on <= p_week_start + 10) as items_count
          from public.drivers dr
         where dr.organization_id = p_org
           and not exists (select 1 from public.driver_settlements s
                            where s.organization_id = p_org and s.driver_id = dr.id and s.week_start = p_week_start and s.status <> 'void')
      ) x
     where x.loads_count > 0 or x.items_count > 0
     order by x.driver_number, x.id
     limit 1000;
end;
$$;

create or replace function public.payroll_load_options(p_org uuid, p_driver_id uuid)
returns table (id uuid, load_number text, status text, route text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select l.id, l.load_number, l.status,
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
                             order by st.sequence limit 1), ''), '—')
           || ' → ' ||
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
                             order by st.sequence desc limit 1), ''), '—')
      from public.loads l
     where l.organization_id = p_org and l.driver_id = p_driver_id and l.archived_at is null
       and l.imported_at is null -- 0031
       and l.status in ('delivered', 'cancelled')
     order by coalesce(l.delivered_at, l.cancelled_at) desc, l.load_number desc, l.id
     limit 50;
end;
$$;


revoke all on function public.settlement_build(uuid, date) from public, anon, authenticated;
revoke all on function public.payroll_unsettled(uuid, date) from public, anon, authenticated;
revoke all on function public.payroll_load_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.settlement_build(uuid, date) to authenticated;
grant execute on function public.payroll_unsettled(uuid, date) to authenticated;
grant execute on function public.payroll_load_options(uuid, uuid) to authenticated;

-- Load form options (copy of 0027's body; the one line marked 0031): a truck's
-- last drop is its latest load made in TMS.
create or replace function public.load_form_options(p_org uuid, p_exclude_load_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_today := public.room_today(p_org);
  return pg_catalog.jsonb_build_object(
    'drivers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', d.id, 'name', d.first_name || ' ' || d.last_name, 'driver_number', d.driver_number, 'status', d.status,
               'truck_id', et.truck_id, 'trailer_id', er.trailer_id,
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when d.cdl_expires_on < v_today then 'cdl' end,
                            case when d.medical_card_expires_on < v_today then 'medical_card' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'driver', d.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  where o.organization_id = p_org and o.driver_id = d.id and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb))
             order by d.last_name, d.first_name, d.id)
        from public.drivers d
        left join public.equipment_assignments et
          on et.organization_id = d.organization_id and et.driver_id = d.id and et.asset_type = 'truck' and et.ended_at is null
        left join public.equipment_assignments er
          on er.organization_id = d.organization_id and er.driver_id = d.id and er.asset_type = 'trailer' and er.ended_at is null
       where d.organization_id = p_org and d.archived_at is null and d.status <> 'terminated'), '[]'::jsonb),
    'trucks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', t.id, 'unit_number', t.unit_number, 'status', t.status,
               -- Maintenance (Phase 8): an open repair (unit_in_repair, 0013); the picker marks it.
               'in_repair', public.unit_in_repair(p_org, 'truck', t.id),
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when t.annual_inspection_expires_on < v_today then 'inspection' end,
                            case when t.registration_expires_on < v_today then 'registration' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'truck', t.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  where o.organization_id = p_org and o.truck_id = t.id and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb),
               'holder_name', (select hd.first_name || ' ' || hd.last_name
                                 from public.equipment_assignments ea
                                 join public.drivers hd on hd.organization_id = ea.organization_id and hd.id = ea.driver_id
                                where ea.organization_id = t.organization_id and ea.truck_id = t.id and ea.ended_at is null),
               'last_drop', (select case when p.lat is not null then pg_catalog.jsonb_build_object('lat', p.lat, 'lng', p.lng) end
                               from public.loads l
                               join lateral (
                                 select s.place_id, s.appointment_start from public.load_stops s
                                  where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'delivery'
                                  order by s.sequence desc limit 1) ls on true
                               join public.places p on p.organization_id = l.organization_id and p.id = ls.place_id
                              where l.organization_id = t.organization_id and l.truck_id = t.id
                                and l.status <> 'cancelled' and l.archived_at is null
                                and l.imported_at is null -- 0031: history's city places have no coordinates
                                and l.id is distinct from p_exclude_load_id
                              order by ls.appointment_start desc, l.created_at desc
                              limit 1))
             -- Decision 11: the problem only where unit_open_repair (0013) tells this caller; no key otherwise.
             || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('repair_problem', public.unit_open_repair(p_org, 'truck', t.id) ->> 'problem'))
             order by t.unit_number, t.id)
        from public.trucks t
       where t.organization_id = p_org and t.archived_at is null), '[]'::jsonb),
    'trailers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', r.id, 'unit_number', r.unit_number, 'status', r.status,
               -- Maintenance (Phase 8): an open repair (unit_in_repair, 0013); the picker marks it.
               'in_repair', public.unit_in_repair(p_org, 'trailer', r.id),
               'expired', pg_catalog.to_jsonb(pg_catalog.array_remove(array[
                            case when r.annual_inspection_expires_on < v_today then 'inspection' end,
                            case when r.registration_expires_on < v_today then 'registration' end], null)),
               -- Safety (Phase 7): the Safety papers past their date today, [{kind, title}] (crew_compliance).
               'compliance_expired', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', e ->> 'kind', 'title', e -> 'title')
                                                                          order by e ->> 'expires_on', e ->> 'kind'), '[]'::jsonb)
                                        from pg_catalog.jsonb_array_elements(public.crew_compliance(p_org, 'trailer', r.id)) e
                                       where (e ->> 'expires_on')::date < v_today),
               'busy', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.id, 'load_number', o.load_number, 'status', o.status)
                                          order by (o.status = 'assigned'), o.load_number)
                                   from public.loads o
                                  where o.organization_id = p_org and o.trailer_id = r.id and o.archived_at is null
                                    and o.id is distinct from p_exclude_load_id
                                    and o.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')), '[]'::jsonb),
               'holder_name', (select hd.first_name || ' ' || hd.last_name
                                 from public.equipment_assignments ea
                                 join public.drivers hd on hd.organization_id = ea.organization_id and hd.id = ea.driver_id
                                where ea.organization_id = r.organization_id and ea.trailer_id = r.id and ea.ended_at is null))
             || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('repair_problem', public.unit_open_repair(p_org, 'trailer', r.id) ->> 'problem'))
             order by r.unit_number, r.id)
        from public.trailers r
       where r.organization_id = p_org and r.archived_at is null), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', x.id, 'name', x.name, 'loads_access', public.member_has_loads_access(p_org, x.id)) order by pg_catalog.lower(x.name), x.id)
        from (select m.id, coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), nullif(pg_catalog.btrim(m.title), ''), 'Unnamed member') as name
                from public.organization_members m
                left join public.profiles pr on pr.id = m.user_id
               where m.organization_id = p_org and m.is_active) x), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.load_form_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.load_form_options(uuid, uuid) to authenticated;

-- An imported load is read-only for clients: only its notes change, and its
-- stops and charges are not added, changed or removed (the server key, the
-- import and its undo, is not judged there). No document or driver link is
-- added to it by anyone: office uploads and driver links file documents with
-- the server key (document_add, upload_link_add_document), so that rule judges
-- every role. Owner rights: a child row's load is read whatever the caller's grants.
create or replace function public.guard_imported_load()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load uuid;
begin
  if tg_table_name in ('load_documents', 'load_upload_links') then
    if exists (select 1 from public.loads l where l.id = new.load_id and l.imported_at is not null) then
      raise exception 'imported_load_locked';
    end if;
    return new;
  end if;
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_table_name = 'loads' then
    if old.imported_at is not null
       and (pg_catalog.to_jsonb(new) - 'notes' - 'updated_at') is distinct from (pg_catalog.to_jsonb(old) - 'notes' - 'updated_at') then
      raise exception 'imported_load_locked';
    end if;
    return new;
  end if;
  v_load := case when tg_op = 'DELETE' then old.load_id else new.load_id end;
  if exists (select 1 from public.loads l where l.id = v_load and l.imported_at is not null)
     or (tg_op = 'UPDATE' and exists (select 1 from public.loads l where l.id = old.load_id and l.imported_at is not null)) then
    raise exception 'imported_load_locked';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.guard_imported_load() from public, anon, authenticated;

create trigger loads_guard_imported
  before update on public.loads
  for each row execute function public.guard_imported_load();
create trigger load_stops_guard_imported
  before insert or update or delete on public.load_stops
  for each row execute function public.guard_imported_load();
create trigger load_charges_guard_imported
  before insert or update or delete on public.load_charges
  for each row execute function public.guard_imported_load();
create trigger load_documents_guard_imported
  before insert on public.load_documents
  for each row execute function public.guard_imported_load();
create trigger load_upload_links_guard_imported
  before insert on public.load_upload_links
  for each row execute function public.guard_imported_load();

-- A city place of history (imported_city) stays as the import made it for
-- clients: archived, out of every picker. Restoring or editing it is
-- imported_place_locked; the server key is not judged.
create or replace function public.guard_imported_place()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('role', true) = 'authenticated' and old.imported_city then
    raise exception 'imported_place_locked';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_imported_place() from public, anon, authenticated;

create trigger places_guard_imported
  before update on public.places
  for each row execute function public.guard_imported_place();

-- ── 5. The history path ────────────────────────────────────────────────────

-- Whether user p_user may edit module p_module in room p_org: the rule of
-- edit_org_ids (an active member who owns the room, administers it or has the
-- module at edit; a platform administrator), for a named user, with the module
-- switched on in a room that is not archived. For the service-key functions
-- below, which have no caller of their own. Not callable by clients.
create or replace function public.user_edits_module(p_user uuid, p_org uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and p_org is not null and p_module is not null and exists (
    select 1 from public.organizations o
     where o.id = p_org and o.archived_at is null
       and (p_module = 'admin' or p_module = any (o.enabled_modules))
       and (exists (select 1 from public.organization_members m
                     where m.organization_id = o.id and m.user_id = p_user and m.is_active
                       and (m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> p_module) = 'edit'))
            or exists (select 1 from public.platform_admins a where a.user_id = p_user)));
$$;

revoke all on function public.user_edits_module(uuid, uuid, text) from public, anon, authenticated;

-- The archived place of room p_org for a city and state (created on first
-- use, then found again): history stops point at it. Its name and address are
-- "City, ST"; its zone is the state's (the server passes it, the table checks
-- it); no coordinates. Concurrent imports of one room queue on the city.
create or replace function public.import_city_place(p_org uuid, p_city text, p_state text, p_tz text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_city text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_city, '')), '\s+', ' ', 'g');
  v_state text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_state, '')));
  v_id uuid;
begin
  if length(v_city) not between 1 and 100 or not public.is_us_state(v_state) then
    raise exception 'invalid_input';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('import_city:' || p_org::text || ':' || v_state || ':' || pg_catalog.lower(v_city), 0));
  select p.id into v_id
    from public.places p
   where p.organization_id = p_org and p.imported_city and p.state = v_state and pg_catalog.lower(p.city) = pg_catalog.lower(v_city)
   order by p.created_at, p.id
   limit 1;
  if v_id is null then
    insert into public.places (organization_id, name, address_line1, city, state, timezone, notes, imported_city, archived_at)
    values (p_org, v_city || ', ' || v_state, v_city || ', ' || v_state, v_city, v_state, p_tz,
            'A city of imported load history, without an address.', true, pg_catalog.now())
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.import_city_place(uuid, text, text, text) from public, anon, authenticated;

-- Writes rows of an applied loads upload as closed history. p_rows is a JSON
-- array (at most 1000 per call; the server sends 200) of objects:
--   row, legacy, customer_id, customer_ref, status ('delivered' | 'cancelled'),
--   driver_id, truck_id, trailer_id, pickup_at, delivery_at (instants),
--   pickup_city, pickup_state, pickup_tz, delivery_city, delivery_state,
--   delivery_tz, linehaul_cents, fuel_surcharge_cents, other_cents,
--   loaded_mi, empty_mi.
-- Returns one object per row: {row, load_id, load_number} or {row, error}.
-- Each row is its own subtransaction: a refused row is a result, the others
-- are written. What a row checks here, whatever the server checked before:
-- the old number (1–50 characters, not a live load of the room yet: the
-- unique index), the status, pickup not after delivery and at most 31 days
-- before it (the room's days, as the file check), delivery not after today and pickup not before five years ago
-- (the room's days), the crew of a delivered load, every reference a record
-- of this room (the composite foreign keys), money and miles within the
-- tables' checks, the city and state.
-- What it writes: the load (created_at = the pickup, so its number is of the
-- pickup's month in the room's zone; billing not_ready), two stops at city
-- places (a delivered load's stops arrived and departed at the file's times,
-- no window), the charges above zero (linehaul, fuel surcharge, misc
-- "Other charges") and one status event at the delivery (or cancel) time.
create or replace function public.import_load_history(p_org uuid, p_actor uuid, p_run uuid, p_rows jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_run public.import_runs;
  v_tz text;
  v_today date;
  r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_status text;
  v_legacy text;
  v_pickup timestamptz;
  v_delivery timestamptz;
  v_driver uuid;
  v_truck uuid;
  v_load uuid;
  v_number text;
  v_pick_place uuid;
  v_drop_place uuid;
  v_seq int;
  v_cents bigint;
  v_kind text;
begin
  if not public.user_edits_module(p_actor, p_org, 'loads') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- The run stays locked until this batch commits: an undo's claim (an update of the row) waits for it,
  -- and a batch that comes after the claim finds the run no longer applying.
  select * into v_run from public.import_runs x where x.organization_id = p_org and x.id = p_run for update;
  if not found or v_run.section is distinct from 'loads' or v_run.status <> 'applying' or v_run.created_by is distinct from p_actor then
    raise exception 'import_run_gone';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) > 1000 then
    raise exception 'invalid_input';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_today := (pg_catalog.now() at time zone v_tz)::date;

  for r in select e from pg_catalog.jsonb_array_elements(p_rows) e loop
    begin
      if pg_catalog.jsonb_typeof(r) <> 'object' or pg_catalog.jsonb_typeof(r -> 'row') <> 'number' then
        raise exception 'invalid_input';
      end if;
      v_status := coalesce(r ->> 'status', 'delivered');
      if v_status not in ('delivered', 'cancelled') then
        raise exception 'invalid_input';
      end if;
      v_legacy := pg_catalog.btrim(coalesce(r ->> 'legacy', ''));
      if length(v_legacy) not between 1 and 50 then
        raise exception 'invalid_input';
      end if;
      begin
        v_pickup := (r ->> 'pickup_at')::timestamptz;
        v_delivery := (r ->> 'delivery_at')::timestamptz;
      exception when others then
        raise exception 'invalid_date';
      end;
      if v_pickup is null or v_delivery is null then
        raise exception 'invalid_date';
      end if;
      if v_delivery < v_pickup then
        raise exception 'import_dates_order';
      end if;
      if (v_delivery at time zone v_tz)::date - (v_pickup at time zone v_tz)::date > 31 then
        raise exception 'import_dates_span';
      end if;
      if (v_delivery at time zone v_tz)::date > v_today then
        raise exception 'date_in_future';
      end if;
      if (v_pickup at time zone v_tz)::date < (v_today - interval '5 years')::date then
        raise exception 'import_date_too_old';
      end if;
      -- Money and miles are JSON numbers or null, finite and within range (the tables' checks hold the rest).
      foreach v_kind in array array['linehaul_cents', 'fuel_surcharge_cents', 'other_cents', 'loaded_mi', 'empty_mi'] loop
        if pg_catalog.jsonb_typeof(r -> v_kind) not in ('number', 'null') then
          raise exception 'invalid_input';
        end if;
        if (r ->> v_kind) is not null and ((r ->> v_kind)::numeric in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
                                           or (r ->> v_kind)::numeric < 0) then
          raise exception 'invalid_input';
        end if;
      end loop;
      v_driver := nullif(r ->> 'driver_id', '')::uuid;
      v_truck := nullif(r ->> 'truck_id', '')::uuid;
      if v_status = 'delivered' and (v_driver is null or v_truck is null) then
        raise exception 'crew_required';
      end if;

      v_pick_place := public.import_city_place(p_org, r ->> 'pickup_city', r ->> 'pickup_state', r ->> 'pickup_tz');
      v_drop_place := public.import_city_place(p_org, r ->> 'delivery_city', r ->> 'delivery_state', r ->> 'delivery_tz');

      insert into public.loads (organization_id, customer_id, customer_ref, status, driver_id, truck_id, trailer_id,
                                loaded_mi, empty_mi, delivered_at, cancelled_at, created_at,
                                imported_at, import_run_id, legacy_load_number)
      values (p_org, (r ->> 'customer_id')::uuid, nullif(pg_catalog.btrim(coalesce(r ->> 'customer_ref', '')), ''), v_status,
              v_driver, v_truck, nullif(r ->> 'trailer_id', '')::uuid,
              (r ->> 'loaded_mi')::numeric, (r ->> 'empty_mi')::numeric,
              case when v_status = 'delivered' then v_delivery end,
              case when v_status = 'cancelled' then v_pickup end,
              v_pickup, pg_catalog.now(), p_run, v_legacy)
      returning id, load_number into v_load, v_number;

      insert into public.load_stops (organization_id, load_id, sequence, stop_type, place_id, appointment_start, arrived_at, departed_at)
      values (p_org, v_load, 1, 'pickup', v_pick_place, v_pickup,
              case when v_status = 'delivered' then v_pickup end, case when v_status = 'delivered' then v_pickup end),
             (p_org, v_load, 2, 'delivery', v_drop_place, v_delivery,
              case when v_status = 'delivered' then v_delivery end, case when v_status = 'delivered' then v_delivery end);

      v_seq := 0;
      foreach v_kind in array array['linehaul', 'fuel_surcharge', 'misc'] loop
        v_cents := (r ->> case v_kind when 'linehaul' then 'linehaul_cents' when 'fuel_surcharge' then 'fuel_surcharge_cents' else 'other_cents' end)::bigint;
        if v_cents is not null and v_cents < 0 then
          raise exception 'invalid_input';
        end if;
        if coalesce(v_cents, 0) > 0 then
          v_seq := v_seq + 1;
          insert into public.load_charges (organization_id, load_id, sequence, kind, amount_cents, description)
          values (p_org, v_load, v_seq, v_kind, v_cents, case when v_kind = 'misc' then 'Other charges' end);
        end if;
      end loop;

      insert into public.load_status_events (organization_id, load_id, field, from_status, to_status, occurred_at, actor_id, source, note)
      values (p_org, v_load, 'status', null, v_status, case when v_status = 'delivered' then v_delivery else v_pickup end,
              p_actor, 'manual', 'Imported from previous system');

      v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', r -> 'row', 'load_id', v_load, 'load_number', v_number));
    exception
      when unique_violation then
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', r -> 'row', 'error', 'import_load_duplicate'));
      when foreign_key_violation then
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', r -> 'row', 'error', 'invalid_choice'));
      when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', r -> 'row', 'error', 'invalid_input'));
      when raise_exception then
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', r -> 'row', 'error', sqlerrm));
    end;
  end loop;
  return v_out;
end;
$$;

revoke all on function public.import_load_history(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.import_load_history(uuid, uuid, uuid, jsonb) to service_role;

-- Undoes a loads upload that its person has just claimed for undo (status
-- undone, undone_by p_actor): archives every live load of the run, except a
-- load something depends on now (an invoice, a settlement line, a live pay
-- item, expense or accident, a document or a driver link: in_use) or one
-- changed after the import (its updated_at is no longer its imported_at:
-- changed_since). Returns {archived, in_use: [names], changed_since: [names]},
-- a name being "<load number> (<old number>)". City places stay archived.
create or replace function public.undo_load_history(p_org uuid, p_actor uuid, p_run uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_run public.import_runs;
  v_archived int;
  v_in_use jsonb;
  v_changed jsonb;
begin
  if not public.user_edits_module(p_actor, p_org, 'loads') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_run from public.import_runs x where x.organization_id = p_org and x.id = p_run;
  if not found or v_run.section is distinct from 'loads' or v_run.status <> 'undone' or v_run.undone_by is distinct from p_actor then
    raise exception 'import_run_gone';
  end if;

  with c as (
    select l.id, l.load_number || ' (' || l.legacy_load_number || ')' as name,
           case
             when exists (select 1 from public.invoices i where i.organization_id = p_org and i.load_id = l.id)
               or exists (select 1 from public.driver_settlement_lines x where x.organization_id = p_org and x.load_id = l.id)
               or exists (select 1 from public.driver_pay_items x where x.organization_id = p_org and x.load_id = l.id and x.archived_at is null)
               or exists (select 1 from public.unit_expenses x where x.organization_id = p_org and x.load_id = l.id and x.archived_at is null)
               or exists (select 1 from public.accidents x where x.organization_id = p_org and x.load_id = l.id and x.archived_at is null)
               or exists (select 1 from public.load_documents x where x.organization_id = p_org and x.load_id = l.id)
               or exists (select 1 from public.load_upload_links x where x.organization_id = p_org and x.load_id = l.id) then 'in_use'
             when l.updated_at is distinct from l.imported_at then 'changed_since'
             else 'archive'
           end as state
      from public.loads l
     where l.organization_id = p_org and l.import_run_id = p_run and l.archived_at is null
  ), a as (
    update public.loads l set archived_at = pg_catalog.now()
      from c
     where c.state = 'archive' and l.id = c.id and l.organization_id = p_org and l.archived_at is null
    returning l.id
  )
  select (select pg_catalog.count(*)::int from a),
         (select coalesce(pg_catalog.jsonb_agg(c.name order by c.name), '[]'::jsonb) from c where c.state = 'in_use'),
         (select coalesce(pg_catalog.jsonb_agg(c.name order by c.name), '[]'::jsonb) from c where c.state = 'changed_since')
    into v_archived, v_in_use, v_changed;
  return pg_catalog.jsonb_build_object('archived', v_archived, 'in_use', v_in_use, 'changed_since', v_changed);
end;
$$;

revoke all on function public.undo_load_history(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_load_history(uuid, uuid, uuid) to service_role;

-- ── 6. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  v_org uuid;
  v_other uuid;
  v_user uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_cust uuid;
  v_driver uuid;
  v_truck uuid;
  v_res jsonb;
  v_load uuid;
  v_today date;
  v_failed boolean;
  f text;
begin
  -- Rights: the service key only; the client roles execute none of the history functions.
  foreach f in array array['public.import_load_history(uuid, uuid, uuid, jsonb)', 'public.undo_load_history(uuid, uuid, uuid)',
                           'public.user_edits_module(uuid, uuid, text)', 'public.import_city_place(uuid, text, text, text)',
                           'public.guard_imported_load()'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception '0031: a client role may execute %', f;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.import_load_history(uuid, uuid, uuid, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.undo_load_history(uuid, uuid, uuid)', 'execute') then
    raise exception '0031: the service key cannot run the history functions';
  end if;
  if has_column_privilege('authenticated', 'public.loads', 'imported_at', 'insert,update')
     or has_column_privilege('authenticated', 'public.loads', 'import_run_id', 'insert,update')
     or has_column_privilege('authenticated', 'public.loads', 'legacy_load_number', 'insert,update')
     or has_column_privilege('authenticated', 'public.places', 'imported_city', 'insert,update') then
    raise exception '0031: a client may write a history column';
  end if;
  if (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('load_import', 'import.applied') x) <> array['loads:edit']
     or (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('load_import', 'import.undone') x) <> array['loads:edit']
     or not exists (select 1 from public.audit_required_rights('invoice', 'qbo_exported'))
     or not exists (select 1 from public.audit_required_rights('place_import', 'import.undone')) then
    raise exception '0031: audit_required_rights answers wrongly';
  end if;

  -- A room with a customer, a driver whose CDL expired and an archived truck: history takes them.
  insert into public.organizations (name, timezone) values ('0031 self-test', 'America/Chicago') returning id into v_org;
  insert into public.organizations (name, timezone) values ('0031 self-test other', 'America/Chicago') returning id into v_other;
  insert into auth.users (id, email) values (v_user, '0031-' || v_user || '@example.test'), (v_stranger, '0031-' || v_stranger || '@example.test');
  insert into public.organization_members (organization_id, user_id, module_access) values (v_org, v_user, '{"loads": "edit"}'::jsonb);
  insert into public.organization_members (organization_id, user_id, module_access) values (v_other, v_stranger, '{"loads": "edit"}'::jsonb);
  insert into public.customers (organization_id, name) values (v_org, '0031 Customer') returning id into v_cust;
  insert into public.drivers (organization_id, driver_number, first_name, last_name, status, terminated_on, cdl_expires_on)
  values (v_org, 'T-0031', 'Test', 'Driver', 'terminated', '2021-01-01', '2020-01-01') returning id into v_driver;
  insert into public.trucks (organization_id, unit_number, archived_at) values (v_org, 'T0031', pg_catalog.now()) returning id into v_truck;
  insert into public.import_runs (id, organization_id, section, status, apply_started_at, file_name, file_path, file_kind, file_size_bytes, created_by)
  values (v_run, v_org, 'loads', 'applying', pg_catalog.now(), 'h.csv', v_org::text || '/' || v_run::text || '/h.csv', 'csv', 10, v_user);
  v_today := (pg_catalog.now() at time zone 'America/Chicago')::date;

  set local role service_role;
  -- Another room's member is refused.
  begin
    v_failed := false;
    perform public.import_load_history(v_org, v_stranger, v_run, '[]'::jsonb);
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0031: a member of another room imported history';
  end if;
  v_res := public.import_load_history(v_org, v_user, v_run, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('row', 2, 'legacy', 'OLD-1', 'customer_id', v_cust, 'status', 'delivered', 'driver_id', v_driver, 'truck_id', v_truck,
      'pickup_at', ((v_today - 10)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'delivery_at', ((v_today - 8)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'pickup_city', 'Joliet', 'pickup_state', 'IL', 'pickup_tz', 'America/Chicago',
      'delivery_city', 'Denver', 'delivery_state', 'CO', 'delivery_tz', 'America/Denver',
      'linehaul_cents', 250000, 'fuel_surcharge_cents', 30000, 'other_cents', 0, 'loaded_mi', 1003.5, 'empty_mi', 40),
    pg_catalog.jsonb_build_object('row', 3, 'legacy', 'old-1', 'customer_id', v_cust, 'status', 'delivered', 'driver_id', v_driver, 'truck_id', v_truck,
      'pickup_at', ((v_today - 10)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'delivery_at', ((v_today - 8)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'pickup_city', 'Joliet', 'pickup_state', 'IL', 'pickup_tz', 'America/Chicago',
      'delivery_city', 'Denver', 'delivery_state', 'CO', 'delivery_tz', 'America/Denver'),
    pg_catalog.jsonb_build_object('row', 4, 'legacy', 'OLD-2', 'customer_id', v_cust, 'status', 'delivered', 'driver_id', v_driver, 'truck_id', v_truck,
      'pickup_at', ((v_today + 1)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'delivery_at', ((v_today + 2)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'pickup_city', 'Joliet', 'pickup_state', 'IL', 'pickup_tz', 'America/Chicago',
      'delivery_city', 'Denver', 'delivery_state', 'CO', 'delivery_tz', 'America/Denver'),
    pg_catalog.jsonb_build_object('row', 5, 'legacy', 'OLD-3', 'customer_id', v_cust, 'status', 'cancelled',
      'pickup_at', ((v_today - 3)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'delivery_at', ((v_today - 2)::timestamp + interval '12 hours') at time zone 'America/Chicago',
      'pickup_city', 'joliet', 'pickup_state', 'IL', 'pickup_tz', 'America/Chicago',
      'delivery_city', 'Gary', 'delivery_state', 'IN', 'delivery_tz', 'America/Chicago')));
  reset role;

  if v_res -> 0 ->> 'load_id' is null or v_res -> 1 ->> 'error' <> 'import_load_duplicate'
     or v_res -> 2 ->> 'error' <> 'date_in_future' or v_res -> 3 ->> 'load_id' is null then
    raise exception '0031: import_load_history answered %', v_res;
  end if;
  v_load := (v_res -> 0 ->> 'load_id')::uuid;
  if not exists (select 1 from public.loads l
                  where l.id = v_load and l.status = 'delivered' and l.billing_status = 'not_ready' and l.imported_at is not null
                    and l.load_number like pg_catalog.to_char((v_today - 10)::date, 'YYMM') || '-%'
                    and l.delivered_at = ((v_today - 8)::timestamp + interval '12 hours') at time zone 'America/Chicago')
     or (select pg_catalog.count(*) from public.load_stops s where s.load_id = v_load and s.departed_at is not null) <> 2
     or (select pg_catalog.sum(c.amount_cents) from public.load_charges c where c.load_id = v_load) <> 280000
     or (select pg_catalog.count(*) from public.load_status_events e where e.load_id = v_load) <> 1
     or (select pg_catalog.count(*) from public.places p where p.organization_id = v_org and p.imported_city and p.archived_at is not null) <> 3 then
    raise exception '0031: the imported load is not as written';
  end if;
  -- The guard against client writes is proven by qa:rls with real sign-ins.
  -- No driver link (nor document) is added to imported history, whoever writes it.
  begin
    v_failed := false;
    insert into public.load_upload_links (organization_id, load_id, token_hash, expires_at)
    values (v_org, v_load, pg_catalog.repeat('a', 64), pg_catalog.now() + interval '1 day');
  exception when raise_exception then
    v_failed := sqlerrm = 'imported_load_locked';
  end;
  if not v_failed then
    raise exception '0031: a driver link was added to an imported load';
  end if;
  -- A change after the import (the notes) keeps the load out of undo.
  update public.loads set notes = 'Kept', imported_at = imported_at - interval '1 second' where id = v_load; -- one transaction: an earlier import time stands for a later edit

  -- Undo: the load whose notes changed stays (changed since), the cancelled one is archived.
  update public.import_runs set status = 'undone', applied_at = pg_catalog.now(), undone_at = pg_catalog.now(), undone_by = v_user where id = v_run;
  set local role service_role;
  v_res := public.undo_load_history(v_org, v_user, v_run);
  reset role;
  if (v_res ->> 'archived')::int <> 1 or pg_catalog.jsonb_array_length(v_res -> 'changed_since') <> 1 or pg_catalog.jsonb_array_length(v_res -> 'in_use') <> 0 then
    raise exception '0031: undo_load_history answered %', v_res;
  end if;

  delete from public.load_status_events where organization_id = v_org;
  delete from public.load_charges where organization_id = v_org;
  delete from public.load_stops where organization_id = v_org;
  delete from public.loads where organization_id = v_org;
  delete from public.load_number_counters where organization_id = v_org;
  delete from public.places where organization_id = v_org;
  delete from public.import_runs where organization_id = v_org;
  delete from public.trucks where organization_id = v_org;
  delete from public.drivers where organization_id = v_org;
  delete from public.customers where organization_id = v_org;
  delete from public.organizations where id in (v_org, v_other);
  delete from auth.users where id in (v_user, v_stranger);
end $$;

commit;
