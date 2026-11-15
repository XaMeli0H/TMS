// The Expirations list of /safety (Phase 7): every dated paper of the room's
// drivers, trucks and trailers (the view compliance_expirations), its state
// against today, and the list's tabs, filters and sort as a grid schema.
// `today` is always todayIn(room zone) ("YYYY-MM-DD"). Pure.
import type { FilterDef, GridSchema } from "@/lib/grid/types";
import { filterSchemas } from "@/lib/grid/url-state";
import { daysUntil, EXPIRY_WARN_DAYS } from "@/lib/masterdata/expiry";
import { EXPIRATION_KINDS, KIND_LABELS, OWNER_TYPES } from "./model";

/** A paper is good through its date: expired from the day after; expiring from today to EXPIRY_WARN_DAYS (30) days ahead. */
export const EXPIRING_DAYS = EXPIRY_WARN_DAYS;

export type ExpirationState = "expired" | "expiring" | "ok";

/** The state of a paper that ends on `expiresOn`, seen on `today`. */
export function expirationState(expiresOn: string, today: string): ExpirationState {
  const days = daysUntil(expiresOn, today);
  if (days < 0) return "expired";
  return days <= EXPIRING_DAYS ? "expiring" : "ok";
}

/** "Expired", "Expires today", "Expires tomorrow", "Expires in 12 days", "OK". */
export function expirationStateText(expiresOn: string, today: string): string {
  const state = expirationState(expiresOn, today);
  if (state === "expired") return "Expired";
  if (state === "ok") return "OK";
  const days = daysUntil(expiresOn, today);
  return days === 0 ? "Expires today" : days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
}

/** The pill tone of a state: bad, warn, or none for OK. */
export function expirationTone(state: ExpirationState): "bad" | "warn" | null {
  return state === "expired" ? "bad" : state === "expiring" ? "warn" : null;
}

/** "YYYY-MM-DD" plus `n` calendar days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${String(t.getUTCFullYear()).padStart(4, "0")}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** The list's tabs: what needs attention (expired and expiring, the default), each state, everything. */
export const EXPIRATION_TABS = [
  { key: "due", label: "Needs attention" },
  { key: "expired", label: "Expired" },
  { key: "expiring", label: "Expiring" },
  { key: "ok", label: "OK" },
  { key: "all", label: "All" },
] as const;

export type ExpirationTab = (typeof EXPIRATION_TABS)[number]["key"];
export const DEFAULT_EXPIRATION_TAB: ExpirationTab = "due";

export const isExpirationTab = (v: unknown): v is ExpirationTab => EXPIRATION_TABS.some((t) => t.key === v);

/** A tab as a range of expiry dates, both ends inclusive (absent: open). */
export type DateRange = { from?: string; to?: string };

/** The expiry dates a tab holds on `today`: the states are consecutive ranges of days, so each tab is one range. */
export function tabRange(tab: ExpirationTab, today: string): DateRange {
  const lastExpiring = addDays(today, EXPIRING_DAYS);
  switch (tab) {
    case "due":
      return { to: lastExpiring };
    case "expired":
      return { to: addDays(today, -1) };
    case "expiring":
      return { from: today, to: lastExpiring };
    case "ok":
      return { from: addDays(lastExpiring, 1) };
    case "all":
      return {};
  }
}

/** Sort key (= grid column key) → view column. */
export const EXPIRATION_SORT = { owner: "owner_name", kind: "kind", expires: "expires_on" } as const;

/** What the search box looks in: the owner's name and number, an `other` paper's name, the note. */
export const EXPIRATION_SEARCH = ["owner_name", "owner_number", "title", "note"] as const;

/** The filters: whose paper, and which kind. */
export const EXPIRATION_FILTERS: FilterDef[] = [
  { key: "owner", label: "Type", type: "enum", options: OWNER_TYPES.map((o) => ({ value: o.value, label: o.label })) },
  { key: "kind", label: "Paper", type: "enum", options: EXPIRATION_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })) },
];

/** The filter key → view column. */
export const EXPIRATION_FILTER_COLUMNS = { owner: "owner_type", kind: "kind" } as const;

/** The grid schema of /safety and its export: the soonest date first by default. */
export const EXPIRATIONS_SCHEMA: GridSchema = {
  tabs: EXPIRATION_TABS.map((t) => t.key),
  defaultTab: DEFAULT_EXPIRATION_TAB,
  sortable: Object.keys(EXPIRATION_SORT),
  filters: filterSchemas(EXPIRATION_FILTERS),
  defaultSort: { key: "expires", dir: "asc" },
  searchPlaceholder: "Search papers",
  searchHint: "Search by name, unit or note, then press Enter",
};
