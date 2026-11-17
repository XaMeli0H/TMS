// Tabs of the loads list (spec 5.7, 10а.7). "Needs billing" is delivered
// loads whose billing has not reached billed.
import type { TabRule } from "@/lib/masterdata/list";
import { ACTIVE_STATUSES } from "./model";

export type LoadTabKey = "active" | "booked" | "delivered" | "needs_billing" | "all" | "cancelled";

export const LOAD_TABS: Record<LoadTabKey, TabRule> = {
  active: { label: "Active", archived: false, in: { status: [...ACTIVE_STATUSES] } },
  booked: { label: "Booked", archived: false, eq: { status: "booked" } },
  delivered: { label: "Delivered", archived: false, eq: { status: "delivered" } },
  // Imported history (0031) is never billed in TMS: it stays out of this queue.
  needs_billing: { label: "Needs billing", archived: false, eq: { status: "delivered" }, in: { billing_status: ["not_ready", "missing_paperwork", "ready_to_bill"] }, isNull: ["imported_at"] },
  all: { label: "All", archived: false },
  cancelled: { label: "Cancelled", archived: false, eq: { status: "cancelled" } },
};

/**
 * The tabs of a room: without "Needs billing" while the room's Accounting
 * module is switched off — nobody there can bill (A1-2).
 */
export function loadTabs(accountingOff: boolean): Record<string, TabRule> {
  if (!accountingOff) return LOAD_TABS;
  const { needs_billing: _, ...rest } = LOAD_TABS;
  void _;
  return rest;
}

/** A list spec (LOAD_LIST) with the tabs the room is offered (loadTabs): the page and its CSV export read the same set (A1 fix round 1, ruling 3). */
export function withRoomTabs<T extends { tabs: Record<string, TabRule> }>(spec: T, accountingOff: boolean): T {
  return { ...spec, tabs: loadTabs(accountingOff) };
}
