import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { StatusCell } from "@/components/masterdata/status-menu";
import { CUSTOMER_LIST } from "@/lib/customers/list";
import { CREDIT_STATUSES, CUSTOMER_STATUSES, paymentTermsText } from "@/lib/customers/model";
import { formatUsPhone } from "@/lib/format/us";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import type { Customer } from "@/types/database";

/** Columns of /customers and its export; column keys that are sortable match CUSTOMER_LIST.sort. No cell depends on the room's date. */
export function customerColumns({ canEdit }: ListContext = { today: "", tz: "" }): ColumnDef<Customer>[] {
  return [
    // Phone card (docs/mobile.md): "Echo Global Logistics ● Active" / "Chicago, IL · MC 123456 · phone".
    { key: "name", header: "Name", width: 220, sortable: true, hideable: false, phone: "primary", cell: (c) => <span className="font-semibold">{c.name}</span>, csv: (c) => c.name },
    { key: "status", header: "Status", width: 130, sortable: true, phone: "primary", cell: (c) => <StatusCell entity="customers" id={c.id} updatedAt={c.updated_at} value={c.status} options={CUSTOMER_STATUSES} defaultTab={CUSTOMER_LIST.defaultTab} canEdit={canEdit} />, csv: (c) => statusText(c.status, CUSTOMER_STATUSES) },
    { key: "mc", header: "MC", width: 96, sortable: true, phone: "secondary", phoneCell: (c) => (c.mc_number ? `MC ${c.mc_number}` : null), cell: (c) => c.mc_number ?? "", csv: (c) => c.mc_number ?? "" },
    { key: "dot", header: "DOT", width: 96, cell: (c) => c.dot_number ?? "", csv: (c) => c.dot_number ?? "" },
    { key: "contact", header: "Contact", width: 150, cell: (c) => c.contact_name ?? "", csv: (c) => c.contact_name ?? "" },
    // Export as on screen: the CSV writer would prefix the stored "+1…" with an apostrophe (formula guard).
    { key: "phone", header: "Phone", width: 130, phone: "secondary", phoneCell: (c) => (c.phone ? formatUsPhone(c.phone) : null), cell: (c) => (c.phone ? formatUsPhone(c.phone) : ""), csv: (c) => (c.phone ? formatUsPhone(c.phone) : "") },
    { key: "email", header: "Email", width: 200, cell: (c) => c.email ?? "", csv: (c) => c.email ?? "" },
    { key: "city", header: "City", width: 130, sortable: true, phone: "secondary", phoneCell: (c) => [c.city, c.state].filter(Boolean).join(", ") || null, cell: (c) => c.city ?? "", csv: (c) => c.city ?? "" },
    { key: "state", header: "State", width: 64, cell: (c) => c.state ?? "", csv: (c) => c.state ?? "" },
    { key: "rating", header: "Rating", width: 80, sortable: true, cell: (c) => (c.rating === null ? "" : `${c.rating} of 5`), csv: (c) => (c.rating === null ? "" : String(c.rating)) },
    { key: "credit", header: "Credit", width: 120, sortable: true, cell: (c) => <StatusLabel value={c.credit_status} options={CREDIT_STATUSES} />, csv: (c) => statusText(c.credit_status, CREDIT_STATUSES) },
    { key: "terms", header: "Terms", width: 100, sortable: true, cell: (c) => paymentTermsText(c.payment_terms_days), csv: (c) => paymentTermsText(c.payment_terms_days) },
  ];
}
