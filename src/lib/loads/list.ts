// The loads list (spec 5.7, 6): tabs, search, sort and filters, shared by
// /loads, its totals footer and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import type { ListSpec } from "@/lib/masterdata/list";
import type { LoadListRow } from "@/types/database";
import { inactiveMemberLabel, LOAD_STATUSES } from "./model";
import { LOAD_TABS } from "./tabs";

/**
 * What the list and its CSV export read of load_list (fix wave D, fix round
 * 1): the columns the grid's cells and CSV, its row link and the list-side
 * ETA estimate use, and nothing more. Never the card-only columns (the
 * crew's other loads and dated papers: the view computes them per row, and
 * the security barrier makes it do so for every load the room filter
 * passes, before the page is cut) nor stop_search, which is only filtered
 * on. list-select.test.tsx records every read of a grid row against this
 * list. The card reads the whole row (queries.ts getLoadDetail).
 */
export const LOAD_LIST_COLUMNS = [
  "id",
  "organization_id",
  "load_number",
  "customer_id",
  "customer_ref",
  "customer_name",
  "status",
  "billing_status",
  "load_type",
  "dispatcher_member_id",
  "dispatcher_name",
  "driver_id",
  "driver_name",
  "co_driver_name",
  "truck_id",
  "truck_unit",
  "trailer_id",
  "trailer_unit",
  "first_pickup_at",
  "first_pickup_place_name",
  "first_pickup_city",
  "first_pickup_state",
  "first_pickup_tz",
  "last_delivery_at",
  "last_delivery_end",
  "last_delivery_place_name",
  "last_delivery_city",
  "last_delivery_state",
  "last_delivery_tz",
  // The ETA buffer cell names its stop (tooltip and CSV) and says "to pickup" for a pickup (the
  // live list's words); the same current-stop join of load_list, nothing computed per row on top.
  "current_stop_type",
  "current_stop_city",
  "current_stop_state",
  "loaded_mi",
  "loaded_mi_estimated",
  // Route miles (0044): the optional Total mi, All-mile RPM and Actual mi columns, plain columns of the row.
  "empty_mi",
  "actual_loaded_mi",
  "actual_empty_mi",
  "total_cents",
  "linehaul_cents",
  "rate_basis_cents",
  "archived_at",
  // Phase 4: the Docs column (one indexed probe per load, cheap enough for the list).
  "pod_state",
  // Group 3 (trips): the trip badge and search by trip number (0046).
  "trip_id",
  "trip_number",
  // Group 3, point 5: an FCFS pickup or delivery reads "FCFS" in its cell (0046).
  "first_pickup_fcfs",
  "last_delivery_fcfs",
] as const;

/**
 * A row of the list and its export: the selected columns only (fix round 2),
 * so a grid cell, a CSV function, the row link or the list-side estimate
 * that reads a column the list does not select does not compile. The card
 * keeps the full LoadListRow.
 */
export type LoadListGridRow = Pick<LoadListRow, (typeof LOAD_LIST_COLUMNS)[number]>;

export const LOAD_LIST: ListSpec = {
  source: "load_list",
  select: LOAD_LIST_COLUMNS.join(","),
  tabs: LOAD_TABS,
  defaultTab: "active",
  // stop_search is every stop's place name and city (fix wave D, D-3): one text per load, so paging and the count stay one row per load.
  // legacy_load_number: an imported load is found by its number in the previous system too (0031; a plain column).
  search: ["load_number", "customer_ref", "customer_name", "driver_name", "truck_unit", "trailer_unit", "stop_search", "legacy_load_number", "dispatcher_name", "trip_number"],
  searchPlaceholder: "Search loads",
  searchHint: "Search by load, customer, city, driver, dispatcher or unit, then press Enter",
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
    // Phase 6: the Reports screen's rows lead to the Delivered tab with the period's delivery days.
    delivered: { column: "delivered_at" },
    // Stats charts (Phase 6b): the Stats tab's "Loads this week" and "Loads last week" lead to the All tab of the days the loads were entered.
    entered: { column: "created_at" },
    // 0047: loads with charges waiting for the broker; the column is not read by the list.
    pending: { column: "pending_cents", positive: true },
  },
};

/**
 * The grid's filters: the room's active members as dispatchers, the customers
 * its live loads refer to, every status, pickup, delivery and entry date ranges.
 * `inactiveDispatchers` are former members a link asked for (the Reports
 * screen's row of a dispatcher deactivated since): accepted and named
 * "<name> · inactive" in the chip, never offered in the menu.
 */
export function loadFilterDefs(o: {
  members: { id: string; name: string }[];
  customers: { id: string; name: string }[];
  inactiveDispatchers?: { id: string; name: string | null }[];
}): FilterDef[] {
  const hidden = (o.inactiveDispatchers ?? []).filter((m) => !o.members.some((a) => a.id === m.id)).map((m) => ({ value: m.id, label: inactiveMemberLabel(m.name) }));
  return [
    { key: "dispatcher", label: "Dispatcher", type: "enum", options: o.members.map((m) => ({ value: m.id, label: m.name })), ...(hidden.length ? { hiddenOptions: hidden } : {}) },
    { key: "customer", label: "Customer", type: "enum", options: o.customers.map((c) => ({ value: c.id, label: c.name })) },
    { key: "status", label: "Status", type: "enum", options: LOAD_STATUSES.map((s) => ({ value: s.value, label: s.label })) },
    { key: "pickup", label: "Pickup", type: "date" },
    { key: "delivered", label: "Delivered", type: "date" },
    { key: "entered", label: "Entered", type: "date" },
    { key: "pending", label: "Pending charges", type: "enum", options: [{ value: "yes", label: "Has pending charges" }] },
  ];
}

/** At most this many former dispatchers are looked up from one URL. */
export const MAX_URL_INACTIVE_DISPATCHERS = 10;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The dispatcher ids of a URL's `f.dispatcher` (one value or several, comma
 * separated) that are not among `activeIds`: the candidates for former
 * members, to be looked up in the room before the filter accepts them. Only
 * uuids, each once, lower-cased, at most MAX_URL_INACTIVE_DISPATCHERS.
 */
export function urlInactiveDispatcherIds(raw: string | readonly string[] | undefined, activeIds: readonly string[]): string[] {
  const active = new Set(activeIds.map((id) => id.toLowerCase()));
  const out: string[] = [];
  for (const part of (raw === undefined ? [] : typeof raw === "string" ? [raw] : raw).flatMap((s) => s.split(","))) {
    const v = part.trim().toLowerCase();
    if (!UUID_RE.test(v) || active.has(v) || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MAX_URL_INACTIVE_DISPATCHERS) break;
  }
  return out;
}
