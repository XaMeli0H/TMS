// Customers (spec 5.6 "Компания"): brokers and shippers, their statuses and the table description.
// Pure: imported by client forms and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { EntityTable } from "@/lib/masterdata/types";
import type { Customer } from "@/types/database";

/** In tab order; the first is the default tab. "prospect" is shown as Potential (OpenRoad's word). */
export const CUSTOMER_STATUSES = [
  { value: "active", label: "Active", tone: "ok" },
  { value: "prospect", label: "Potential", tone: "blue" },
  { value: "inactive", label: "Inactive", tone: "idle" },
  { value: "do_not_use", label: "Do not use", tone: "bad" },
] as const satisfies readonly StatusOption[];

export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number]["value"];

/** 0049: the credit check and the factor's approval share these states; "unknown" is the default. */
export const CREDIT_STATUSES = [
  { value: "unknown", label: "Not checked", tone: "idle" },
  { value: "approved", label: "Approved", tone: "ok" },
  { value: "pending", label: "Pending", tone: "blue" },
  { value: "declined", label: "Declined", tone: "bad" },
] as const satisfies readonly StatusOption[];

export const CUSTOMERS_TABLE: EntityTable = {
  table: "customers",
  entityType: "customer",
  constraints: { customers_mc_number_active_key: "mc_number" },
};

/** Payment terms as printed on an invoice: 30 → "Net 30", 0 → "Due on receipt". */
export function paymentTermsText(days: number): string {
  return days === 0 ? "Due on receipt" : `Net ${days}`;
}

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history: one per column, a wrong name fails to compile. */
export const CUSTOMER_FIELDS = {
  name: { label: "Name" },
  status: { label: "Status", options: CUSTOMER_STATUSES },
  mc_number: { label: "MC number" },
  dot_number: { label: "DOT number" },
  contact_name: { label: "Contact name" },
  phone: { label: "Phone" },
  email: { label: "Email" },
  billing_email: { label: "Billing email" },
  address_line1: { label: "Address" },
  city: { label: "City" },
  state: { label: "State" },
  zip: { label: "ZIP" },
  payment_terms_days: { label: "Payment terms" },
  notes: { label: "Notes" },
  credit_status: { label: "Credit", options: CREDIT_STATUSES },
  factoring_status: { label: "Factoring approval", options: CREDIT_STATUSES },
  credit_limit_cents: { label: "Credit limit" },
  rating: { label: "Rating" },
} satisfies Record<keyof Omit<Customer, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;
