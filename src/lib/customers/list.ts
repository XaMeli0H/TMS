// The customers list: tabs, search and sort, shared by /customers and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { CUSTOMER_STATUSES } from "./model";

export const CUSTOMER_LIST: ListSpec = {
  source: "customers",
  select:
    "id, organization_id, name, status, mc_number, dot_number, contact_name, phone, email, billing_email, address_line1, city, state, zip, payment_terms_days, notes, credit_status, factoring_status, credit_limit_cents, rating, archived_at, created_at, updated_at",
  tabs: statusTabs(CUSTOMER_STATUSES),
  defaultTab: "active",
  search: ["name", "mc_number", "dot_number", "contact_name", "email", "city"],
  sort: {
    name: "name",
    status: "status",
    mc: "mc_number",
    terms: "payment_terms_days",
    city: "city",
    rating: "rating",
    credit: "credit_status",
  },
  defaultSort: { key: "name", dir: "asc" },
  filters: {},
};

/** No filters: tabs and search are the only narrowing. */
export const CUSTOMER_FILTERS: FilterDef[] = [];
