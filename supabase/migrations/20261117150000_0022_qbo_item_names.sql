-- 0022. QuickBooks Online invoice file (accounting, 2026-11-17): the room's
-- QuickBooks product/service name for each kind of invoice line, and the
-- mark of an invoice that went into a downloaded QuickBooks file.
--
--   * accounting_settings.qbo_item_names: {"<line kind>": "<QuickBooks item name>"}
--     for the kinds of invoice_lines.kind; a kind left out uses its default
--     name (QBO_DEFAULT_ITEM_NAMES in src/lib/accounting/qbo.ts). Written by a
--     room admin (admin:edit) like the room's other accounting settings.
--   * invoices.qbo_exported_at: when the invoice last went into a QuickBooks
--     file downloaded by someone with accounting:edit; null before. Written
--     only by invoice_mark_qbo_exported (invoices have no client writes).
--     The trigger set_updated_at sets updated_at to the same now(), so an
--     invoice whose updated_at is later than qbo_exported_at changed after the
--     export (src/lib/accounting/qbo.ts, qboExportState).
--   * invoice_list gains qbo_exported_at (the last column; the rest unchanged).
--   * audit_required_rights gains ('invoice', 'qbo_exported', 'accounting', 'edit')
--     (src/lib/actions/accounting.ts, markInvoicesInQboFile); the list is
--     otherwise the one in force before it: 0018's (the list of 0001 plus the
--     ten import pairs). Production applied 0018 already, so a list without
--     the import pairs would refuse every import's audit event.
--
-- Codes (P0001, the code as the message): not_found, forbidden, invalid_input.

begin;

-- ── 1. Columns ─────────────────────────────────────────────────────────────

alter table public.accounting_settings
  add column qbo_item_names jsonb not null default '{}'::jsonb;

-- Only the line kinds of invoice_lines.kind, each a name of 1..100 characters
-- that is not blank (QuickBooks limits a product/service name to 100).
alter table public.accounting_settings
  add constraint accounting_settings_qbo_item_names_check check (
    jsonb_typeof(qbo_item_names) = 'object'
    and (qbo_item_names - array['linehaul', 'fuel_surcharge', 'detention', 'lumper', 'storage', 'misc']::text[]) = '{}'::jsonb
    and not jsonb_path_exists(qbo_item_names, '$.* ? (@.type() != "string")')
    and length(btrim(coalesce(qbo_item_names ->> 'linehaul', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'fuel_surcharge', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'detention', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'lumper', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'storage', 'x'))) between 1 and 100
    and length(btrim(coalesce(qbo_item_names ->> 'misc', 'x'))) between 1 and 100
  );

grant insert (qbo_item_names) on table public.accounting_settings to authenticated;
grant update (qbo_item_names) on table public.accounting_settings to authenticated;

alter table public.invoices
  add column qbo_exported_at timestamptz;

-- The Billed tab's "Not exported yet" filter.
create index invoices_qbo_not_exported_idx on public.invoices (organization_id, status, issued_on desc) where qbo_exported_at is null;

-- ── 2. The mark ────────────────────────────────────────────────────────────

-- Marks the invoices p_ids of room p_org as put into a QuickBooks file now:
-- not_found when the caller has no accounting:view in p_org, forbidden
-- without accounting:edit, invalid_input for no ids or more than 100 (one
-- QuickBooks file holds at most 100 invoices). An id of another room, or of a
-- void invoice, is skipped. Returns the invoices marked.
create or replace function public.invoice_mark_qbo_exported(p_org uuid, p_ids uuid[])
returns table (invoice_id uuid, number text, exported_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if public.verified_uid() is null or p_org is null
     or not (p_org in (select public.module_org_ids('accounting'))) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_ids is null or pg_catalog.cardinality(p_ids) not between 1 and 100 then
    raise exception 'invalid_input';
  end if;
  return query
    update public.invoices i
       set qbo_exported_at = pg_catalog.now()
     where i.organization_id = p_org
       and i.id = any (p_ids)
       and i.status <> 'void'
    returning i.id, i.invoice_number, i.qbo_exported_at;
end;
$$;

revoke all on function public.invoice_mark_qbo_exported(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.invoice_mark_qbo_exported(uuid, uuid[]) to authenticated;

-- ── 3. invoice_list with the mark ──────────────────────────────────────────
-- As in 0010 (owner rights, its own room gate, security_barrier), with
-- qbo_exported_at appended; create or replace keeps its grants.

create or replace view public.invoice_list with (security_invoker = false, security_barrier = true) as
select
  i.id,
  i.organization_id,
  i.load_id,
  i.sequence,
  i.invoice_number,
  i.status,
  i.issued_on,
  i.payment_terms_days,
  i.due_on,
  i.customer_id,
  i.customer_name,
  i.customer_address_line1,
  i.customer_city,
  i.customer_state,
  i.customer_zip,
  i.customer_mc_number,
  i.customer_billing_email,
  i.load_number,
  i.customer_ref,
  i.pickup_city,
  i.pickup_state,
  i.pickup_on,
  i.delivery_city,
  i.delivery_state,
  i.delivery_on,
  i.total_cents,
  i.carrier_name,
  i.carrier_details,
  i.remit_to,
  i.invoice_footer,
  i.paid_on,
  i.paid_cents,
  i.payment_method,
  i.payment_reference,
  i.paid_at,
  i.voided_at,
  i.void_reason,
  i.created_at,
  i.updated_at,
  l.updated_at as load_updated_at,
  l.billing_status as load_billing_status,
  i.qbo_exported_at
from public.invoices i
join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
where i.organization_id in (select public.module_org_ids('accounting'));

-- ── 4. The audit pair ──────────────────────────────────────────────────────
-- The list of 0018 (0001's rows plus the import pairs) with one pair added.
-- src/lib/audit/mapping.test.ts reads the last definition of the function
-- across the migrations and checks it keeps every pair of every earlier one.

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
      ('invoice', 'qbo_exported', 'accounting', 'edit')
    ) as m (entity_type, action, module, level)
   where m.entity_type = p_entity_type and m.action = p_action;
$$;

revoke all on function public.audit_required_rights(text, text) from public, anon, authenticated;

-- ── 5. Checks ──────────────────────────────────────────────────────────────

do $$
begin
  if has_column_privilege('authenticated', 'public.invoices', 'qbo_exported_at', 'insert')
     or has_column_privilege('authenticated', 'public.invoices', 'qbo_exported_at', 'update') then
    raise exception '0022: authenticated may write invoices.qbo_exported_at';
  end if;
  if not (has_column_privilege('authenticated', 'public.accounting_settings', 'qbo_item_names', 'insert')
          and has_column_privilege('authenticated', 'public.accounting_settings', 'qbo_item_names', 'update')) then
    raise exception '0022: accounting_settings.qbo_item_names is not writable by authenticated';
  end if;
  if has_function_privilege('anon', 'public.invoice_mark_qbo_exported(uuid, uuid[])', 'execute')
     or not has_function_privilege('authenticated', 'public.invoice_mark_qbo_exported(uuid, uuid[])', 'execute') then
    raise exception '0022: wrong execute grants on invoice_mark_qbo_exported';
  end if;
  if not exists (select 1 from public.audit_required_rights('invoice', 'qbo_exported')) then
    raise exception '0022: the audit pair invoice qbo_exported is missing';
  end if;
  if (select count(*) from public.audit_required_rights('invoice', 'create')) <> 1 then
    raise exception '0022: the audit list of 0001 was not kept';
  end if;
  if (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('truck_import', 'import.applied') x) is distinct from array['trucks:edit']
     or (select pg_catalog.array_agg(x.module || ':' || x.level) from public.audit_required_rights('place_import', 'import.undone') x) is distinct from array['places:edit'] then
    raise exception '0022: the import pairs of 0018 were not kept';
  end if;
  if has_function_privilege('authenticated', 'public.audit_required_rights(text, text)', 'execute') then
    raise exception '0022: clients may execute audit_required_rights';
  end if;
end;
$$;

commit;
