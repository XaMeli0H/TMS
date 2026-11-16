// The Maintenance screen's URL state (Phase 8): the tab, the quick search,
// the filters (unit, kind, urgency) and the page, read from the query and
// written back into links; and what the screen derives from a row (days in
// work, the tab's totals). Pure.
import { sanitizeSearch } from "@/lib/grid/search";
import { daysBetween } from "@/lib/accounting/dates";
import type { RepairKind, RepairStatus, RepairUrgency } from "@/types/database";
import { parseUnitKey } from "./form";
import { DEFAULT_MAINTENANCE_TAB, isMaintenanceTab, isRepairKind, isRepairUrgency, type MaintenanceTab } from "./model";

export const MAINTENANCE_PATH = "/maintenance";
/** The search box's limit; a longer query is cut. */
export const MAX_MAINTENANCE_SEARCH = 100;

export type MaintenanceState = {
  tab: MaintenanceTab;
  q: string;
  page: number;
  /** "truck:<id>" or "trailer:<id>", or "" for every unit. */
  unit: string;
  kind: RepairKind | "";
  urgency: RepairUrgency | "";
};

/** The panel the URL opens over the list: a repair order's card, the new form (with a unit chosen), the edit form. */
export type MaintenancePanel = { id: string | null; new: boolean; for: string; edit: string | null };

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The list state of a request's query: unknown values fall back to their default. */
export function parseMaintenanceState(sp: Params): MaintenanceState {
  const tab = first(sp.tab);
  // A query with nothing to search (only `*`, say) is no search: the box is cleared too (QA MON-5).
  const typed = (first(sp.q) ?? "").trim().slice(0, MAX_MAINTENANCE_SEARCH);
  const q = sanitizeSearch(typed) === "" ? "" : typed;
  const page = first(sp.page) ?? "";
  const unit = first(sp.unit) ?? "";
  const kind = first(sp.kind);
  const urgency = first(sp.urgency);
  return {
    tab: isMaintenanceTab(tab) ? tab : DEFAULT_MAINTENANCE_TAB,
    q,
    page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
    unit: parseUnitKey(unit) ? unit.toLowerCase() : "",
    kind: isRepairKind(kind) ? kind : "",
    urgency: isRepairUrgency(urgency) ? urgency : "",
  };
}

/** The panel of a request's query (ids must be uuids). */
export function parseMaintenancePanel(sp: Params): MaintenancePanel {
  const id = first(sp.id) ?? "";
  const edit = first(sp.edit) ?? "";
  const unit = first(sp.for) ?? "";
  return { id: UUID.test(id) ? id.toLowerCase() : null, new: first(sp.new) === "1", for: parseUnitKey(unit) ? unit.toLowerCase() : "", edit: UUID.test(edit) ? edit.toLowerCase() : null };
}

function query(s: MaintenanceState, withPage: boolean, panel: Partial<MaintenancePanel> = {}): string {
  const u = new URLSearchParams();
  if (s.tab !== DEFAULT_MAINTENANCE_TAB) u.set("tab", s.tab);
  if (s.q !== "") u.set("q", s.q);
  if (s.unit !== "") u.set("unit", s.unit);
  if (s.kind !== "") u.set("kind", s.kind);
  if (s.urgency !== "") u.set("urgency", s.urgency);
  if (withPage && s.page > 1) u.set("page", String(s.page));
  if (panel.id) u.set("id", panel.id);
  if (panel.new) u.set("new", "1");
  if (panel.for) u.set("for", panel.for);
  if (panel.edit) u.set("edit", panel.edit);
  const text = u.toString();
  return text === "" ? "" : `?${text}`;
}

/** A link to the screen with `patch` applied (a change of tab, search or filter goes back to page 1), and a panel opened. */
export function maintenanceHref(s: MaintenanceState, patch: Partial<MaintenanceState> = {}, panel: Partial<MaintenancePanel> = {}): string {
  const reset = patch.tab !== undefined || patch.q !== undefined || patch.unit !== undefined || patch.kind !== undefined || patch.urgency !== undefined;
  const next = { ...s, ...(reset ? { page: 1 } : {}), ...patch };
  return `${MAINTENANCE_PATH}${query(next, true, panel)}`;
}

/** The CSV of the tab with its search and filters (every page). */
export function maintenanceExportHref(s: MaintenanceState): string {
  return `${MAINTENANCE_PATH}/export${query(s, false)}`;
}

/** The new repair order form for a unit, from its card ("Report a problem"). */
export function reportProblemHref(unit: string): string {
  return `${MAINTENANCE_PATH}?new=1&for=${encodeURIComponent(unit)}`;
}

/**
 * Days in work: from the reported day to the completion day (completed), to
 * `today` (open); null for a cancelled one. Never negative.
 */
export function daysInWork(r: { status: RepairStatus; reported_on: string; completed_on: string | null }, today: string): number | null {
  if (r.status === "cancelled") return null;
  const end = r.status === "completed" ? r.completed_on : today;
  if (end === null) return null;
  return Math.max(0, daysBetween(r.reported_on, end));
}

export type MaintenanceTotals = { count: number; total_cents: number };

/** How many repair orders and their total cost (parts + labor; an unknown cost counts as zero). */
export function maintenanceTotals(rows: readonly { total_cents: number | null }[]): MaintenanceTotals {
  let total = 0;
  for (const r of rows) total += r.total_cents ?? 0;
  return { count: rows.length, total_cents: total };
}
