// The loads list (spec 5.7, 6): tabs, search, sort and filters, shared by
// /loads, its totals footer and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import type { ListSpec } from "@/lib/masterdata/list";
import { LOAD_STATUSES } from "./model";
import { LOAD_TABS } from "./tabs";

export const LOAD_LIST: ListSpec = {
  source: "load_list",
  select: "*",
  tabs: LOAD_TABS,
  defaultTab: "active",
  search: ["load_number", "customer_ref", "customer_name", "driver_name", "truck_unit"],
  sort: {
    load: "load_number",
    status: "status_rank",
    customer: "customer_name",
    driver: "driver_name",
    pickup: "first_pickup_at",
    delivery: "last_delivery_at",
    rate: "total_cents",
  },
  defaultSort: { key: "pickup", dir: "desc" },
  filters: {
    dispatcher: { column: "dispatcher_member_id" },
    customer: { column: "customer_id" },
    status: { column: "status" },
    pickup: { column: "first_pickup_at" },
  },
};

/** The grid's filters: the room's active members as dispatchers, the customers its live loads refer to, every status, a pickup date range. */
export function loadFilterDefs(o: { members: { id: string; name: string }[]; customers: { id: string; name: string }[] }): FilterDef[] {
  return [
    { key: "dispatcher", label: "Dispatcher", type: "enum", options: o.members.map((m) => ({ value: m.id, label: m.name })) },
    { key: "customer", label: "Customer", type: "enum", options: o.customers.map((c) => ({ value: c.id, label: c.name })) },
    { key: "status", label: "Status", type: "enum", options: LOAD_STATUSES.map((s) => ({ value: s.value, label: s.label })) },
    { key: "pickup", label: "Pickup", type: "date" },
  ];
}
