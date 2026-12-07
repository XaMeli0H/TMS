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
import { CREDIT_STATUSES, CUSTOMER_FIELDS, CUSTOMER_STATUSES, CUSTOMERS_TABLE, paymentTermsText } from "@/lib/customers/model";
import { customerRisk } from "@/lib/customers/risk";
import { customerStatsRows } from "@/lib/customers/stats";
import { formatCents } from "@/lib/format/money";
import { formatUsPhone } from "@/lib/format/us";
import { createClient } from "@/lib/supabase/server";
import type { Customer, CustomerStatsRow } from "@/types/database";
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

/** Load count, gross, rates, days to pay and the open amount for 90 days and all time; null when the read fails (the card still opens). */
async function loadStats(id: string, organizationId: string): Promise<CustomerStatsRow[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("customer_stats", { p_org: organizationId, p_customer: id });
  if (error) {
    console.error("[customers] stats failed:", error.message);
    return null;
  }
  return (data ?? []) as CustomerStatsRow[];
}

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);

/** The customer's DetailPanel for `?id=`. */
export async function renderCustomerDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const [r, stats] = await Promise.all([loadCustomer(id, c.organizationId), loadStats(id, c.organizationId)]);
  if (!r) return null;
  const all = stats?.find((x) => x.period === "all");
  const risk = customerRisk(r, all ? all.open_cents : null);
  const lines = customerStatsRows(stats ?? []);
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
      {risk.length > 0 ? (
        <div role="note" className="flex flex-wrap gap-1.5">
          {risk.map((line) => (
            <Pill key={line} tone="bad">
              {line}
            </Pill>
          ))}
        </div>
      ) : null}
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
      <DetailSection title="Credit and rating">
        <KeyValues
          rows={[
            { label: CUSTOMER_FIELDS.credit_status.label, value: <StatusLabel value={r.credit_status} options={CREDIT_STATUSES} /> },
            { label: CUSTOMER_FIELDS.factoring_status.label, value: <StatusLabel value={r.factoring_status} options={CREDIT_STATUSES} /> },
            { label: CUSTOMER_FIELDS.credit_limit_cents.label, value: dash(r.credit_limit_cents === null ? null : formatCents(r.credit_limit_cents)) },
            { label: CUSTOMER_FIELDS.rating.label, value: dash(r.rating === null ? null : `${r.rating} of 5`) },
          ]}
        />
      </DetailSection>
      <DetailSection title="Loads">
        {lines.length > 0 ? (
          <table className="w-full border-collapse text-text">
            <thead>
              <tr>
                <th className={TH}>
                  <span className="sr-only">Figure</span>
                </th>
                <th className={`${TH} text-right`}>Last 90 days</th>
                <th className={`${TH} text-right`}>All time</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.label}>
                  <td className={`${TD} text-text2`}>{l.label}</td>
                  <td className={`${TD} text-right tabular-nums`}>{l.d90}</td>
                  <td className={`${TD} text-right tabular-nums`}>{l.all}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="m-0 text-muted">{stats === null ? "Load figures are not available right now" : "No delivered loads yet"}</p>
        )}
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
