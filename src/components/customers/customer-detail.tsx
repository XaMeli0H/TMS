import Link from "next/link";
import type { ReactNode } from "react";
import { ArchiveControl } from "@/components/masterdata/archive-control";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { setCustomerArchived } from "@/lib/actions/customers";
import { CUSTOMER_LIST } from "@/lib/customers/list";
import { CUSTOMER_FIELDS, CUSTOMER_STATUSES, CUSTOMERS_TABLE, paymentTermsText } from "@/lib/customers/model";
import { formatUsPhone } from "@/lib/format/us";
import { createClient } from "@/lib/supabase/server";
import type { Customer } from "@/types/database";
import { CustomerForm } from "./customer-form";

/** One customer of the active room (RLS permitting), or null: a customer of another room is not found. */
async function loadCustomer(id: string, organizationId: string): Promise<Customer | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select(CUSTOMER_LIST.select).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[customers] load failed:", error.message);
    throw new Error("customer load failed");
  }
  return (data as unknown as Customer | null) ?? null;
}

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);

/** The customer's DetailPanel for `?id=`. */
export async function renderCustomerDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const r = await loadCustomer(id, c.organizationId);
  if (!r) return null;
  const archived = r.archived_at !== null;
  const subtitle = [r.mc_number ? `MC ${r.mc_number}` : null, r.dot_number ? `DOT ${r.dot_number}` : null].filter(Boolean).join(" · ");
  const cityLine = [[r.city, r.state].filter(Boolean).join(", "), r.zip].filter(Boolean).join(" ");
  const hasAddress = Boolean(r.address_line1 || cityLine);
  return (
    <DetailPanel
      key={r.id}
      title={
        <>
          <span className="truncate">{r.name}</span>
          {archived ? <Pill tone="neutral">Archived</Pill> : null}
        </>
      }
      closeHref={c.closeHref}
      footer={
        c.canEdit ? (
          <>
            {!archived ? (
              <Link href={c.href({ edit: r.id, new: null })} scroll={false} className={buttonClass("primary")}>
                Edit
              </Link>
            ) : null}
            <ArchiveControl id={r.id} archived={archived} action={setCustomerArchived.bind(null, c.organizationId)} entity="customer" name={r.name} table={CUSTOMERS_TABLE} c={c} />
          </>
        ) : undefined
      }
    >
      {subtitle ? <p className="m-0 text-text2">{subtitle}</p> : null}
      <DetailSection title="Contact">
        <KeyValues
          rows={[
            { label: CUSTOMER_FIELDS.status.label, value: <StatusLabel value={r.status} options={CUSTOMER_STATUSES} /> },
            { label: "Contact", value: dash(r.contact_name) },
            { label: CUSTOMER_FIELDS.phone.label, value: dash(r.phone ? formatUsPhone(r.phone) : null) },
            { label: CUSTOMER_FIELDS.email.label, value: dash(r.email) },
          ]}
        />
      </DetailSection>
      <DetailSection title="Billing">
        <KeyValues
          rows={[
            { label: CUSTOMER_FIELDS.billing_email.label, value: dash(r.billing_email) },
            { label: "Terms", value: paymentTermsText(r.payment_terms_days) },
          ]}
        />
      </DetailSection>
      <DetailSection title="Address">
        {hasAddress ? (
          <p className="m-0 text-text2">
            {r.address_line1 ? (
              <>
                {r.address_line1}
                <br />
              </>
            ) : null}
            {cityLine}
          </p>
        ) : (
          <p className="m-0 text-muted">No address</p>
        )}
      </DetailSection>
      {r.notes ? (
        <DetailSection title="Notes">
          <p className="m-0 whitespace-pre-wrap break-words text-text2">{r.notes}</p>
        </DetailSection>
      ) : null}
      <AuditFeed organizationId={c.organizationId} entityType={CUSTOMERS_TABLE.entityType} entityId={r.id} tz={c.displayTz} fields={CUSTOMER_FIELDS} />
    </DetailPanel>
  );
}

/** The create/edit dialog; an edit of a customer that is gone or archived renders nothing. */
export async function renderCustomerForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  if (mode.kind === "new") return <CustomerForm row={null} closeHref={c.closeHref} />;
  const r = await loadCustomer(mode.id, c.organizationId);
  if (!r || r.archived_at !== null) return null;
  return <CustomerForm row={r} closeHref={c.closeHref} />;
}
