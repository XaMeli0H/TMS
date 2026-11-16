// The Payroll screen's URL state (Phase 10): the week (`week`, its Tuesday),
// the newest card of the week strip (`weeks`), the tab and the settlement
// card (`id`); read from the query and written back into links. Pure.
import { addDays, daysBetween, isCalendarDate } from "@/lib/accounting/dates";
import { DEFAULT_PAYROLL_TAB, isPayrollTab, TAB_STATUSES, WEEK_CARDS, type PayrollTab } from "./model";
import { defaultWeek, weekStartOf } from "./week";
import type { SettlementStatus } from "@/types/database";

export const PAYROLL_PATH = "/payroll";

export type PayrollState = {
  /** The week shown: its Tuesday. */
  week: string;
  /** The newest week of the card strip: its Tuesday. */
  weeks: string;
  tab: PayrollTab;
};

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The state of a request's query. Any day picks the week holding it; a week
 * after today's falls back to today's; none: the last week that has ended.
 * The strip's newest card is `weeks` (never after today's week); without
 * one, today's week, or the chosen week when today's strip would not show it.
 */
export function parsePayrollState(sp: Params, today: string): PayrollState {
  const current = weekStartOf(today);
  const w = first(sp.week);
  let week = isCalendarDate(w) ? weekStartOf(w) : defaultWeek(today);
  if (week > current) week = current;
  const s = first(sp.weeks);
  let weeks = isCalendarDate(s) ? weekStartOf(s) : current;
  if (weeks > current) weeks = current;
  // Without a strip of its own, the strip shows the chosen week (paging may move it away from it).
  const span = daysBetween(week, weeks) / 7;
  if (!isCalendarDate(s) && (span < 0 || span >= WEEK_CARDS)) weeks = week;
  const tab = first(sp.tab);
  return { week, weeks, tab: isPayrollTab(tab) ? tab : DEFAULT_PAYROLL_TAB };
}

/** The settlement card the URL opens (`?id=`, a uuid). */
export function parsePayrollPanel(sp: Params): { id: string | null } {
  const id = first(sp.id) ?? "";
  return { id: UUID.test(id) ? id.toLowerCase() : null };
}

function query(s: PayrollState, panel: { id?: string | null } = {}, withTab = true): string {
  const u = new URLSearchParams();
  u.set("week", s.week);
  u.set("weeks", s.weeks);
  if (withTab && s.tab !== DEFAULT_PAYROLL_TAB) u.set("tab", s.tab);
  if (panel.id) u.set("id", panel.id);
  return `?${u.toString()}`;
}

/** A link to the screen with `patch` applied and a card opened. */
export function payrollHref(s: PayrollState, patch: Partial<PayrollState> = {}, panel: { id?: string | null } = {}): string {
  return `${PAYROLL_PATH}${query({ ...s, ...patch }, panel)}`;
}

/** The strip one page older or newer (never past today's week). */
export function stripHref(s: PayrollState, direction: -1 | 1, today: string): string | null {
  const next = addDays(s.weeks, direction * 7 * WEEK_CARDS);
  const current = weekStartOf(today);
  if (direction === 1 && s.weeks >= current) return null;
  return payrollHref(s, { weeks: next > current ? current : next });
}

/** The CSV of the week's tab. */
export function payrollExportHref(s: PayrollState): string {
  return `${PAYROLL_PATH}/export${query(s)}`;
}

/** Every settlement of the week (not void) on one printable page, each on its own sheet. */
export function payrollPrintWeekHref(week: string): string {
  return `/payroll/sheets?week=${week}`;
}

/** One settlement's printable sheet. */
export const settlementSheetHref = (id: string): string => `/payroll/sheets/${id}`;

/** Whether a settlement of state `status` is listed in tab `tab`. */
export const inTab = (tab: PayrollTab, status: SettlementStatus): boolean => TAB_STATUSES[tab].includes(status);
