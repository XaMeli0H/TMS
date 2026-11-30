// Fictional demo pay (Phase 10): the pay terms of the demo drivers (both
// ways of paying: per mile and a percent of the linehaul, with and without
// empty miles, detention and escrow), a few one-off amounts, and the notes of
// the settlements the seed writes. Every figure and note is invented.
//
// D-110 (pre-hire, no loads yet) has no terms: the driver card shows "No pay
// terms". D-111 (suspended, no loads) has terms and nothing else: the e2e
// adds an amount for him and builds his settlement.
import type { PayItemKind, PayMethod } from "@/types/database";
import type { RoomKey } from "./foundation";

/** Terms as the form would type them: rates and escrow in dollars, percents as text. */
export type SeedTerms = {
  driver: string;
  method: PayMethod;
  loadedRate?: string;
  emptyRate?: string;
  percent?: string;
  includesFuel?: boolean;
  detention?: string;
  escrowWeekly?: string;
  escrowTarget?: string;
};

export type SeedItem = {
  driver: string;
  kind: PayItemKind;
  /** Days before today. */
  daysAgo: number;
  dollars: string;
  /** The item's natural key with the driver and kind: the seed never adds the same note twice. */
  note: string;
  /** A load of the driver, by the customer's reference. */
  loadRef?: string;
  /** Waiting (the default), or taken by the seeded settlement of the week its load or day falls in. */
  attach?: boolean;
};

export const DEMO_TERMS: readonly SeedTerms[] = [
  { driver: "D-101", method: "per_mile", loadedRate: "0.62", emptyRate: "0.30", detention: "50", escrowWeekly: "50", escrowTarget: "1,500" },
  { driver: "D-102", method: "per_mile", loadedRate: "0.58" },
  { driver: "D-103", method: "percent", percent: "27.5", includesFuel: true, detention: "100" },
  { driver: "D-104", method: "per_mile", loadedRate: "0.60", emptyRate: "0.25", detention: "100" },
  { driver: "D-105", method: "percent", percent: "25" },
  // A rate with a fraction of a cent (owner decision 2026-11-17: up to three decimals of a dollar).
  { driver: "D-106", method: "per_mile", loadedRate: "0.645", emptyRate: "0.32", detention: "50" },
  { driver: "D-107", method: "per_mile", loadedRate: "0.61", emptyRate: "0.30" },
  { driver: "D-108", method: "percent", percent: "72", includesFuel: true, detention: "100", escrowWeekly: "100", escrowTarget: "2,500" },
  { driver: "D-109", method: "percent", percent: "70", includesFuel: true, detention: "100", escrowWeekly: "100", escrowTarget: "2,500" },
  // Dispatchers (2026-11-30): D-101's team partner; on the team load she is paid by her own terms for all its miles.
  { driver: "D-120", method: "per_mile", loadedRate: "0.50", emptyRate: "0.25" },
  { driver: "D-111", method: "per_mile", loadedRate: "0.60", emptyRate: "0.30" },
  { driver: "D-112", method: "per_mile", loadedRate: "0.58", emptyRate: "0.25" },
];

export const DEMO_ITEMS: readonly SeedItem[] = [
  // Waiting for the next settlement.
  { driver: "D-104", kind: "advance", daysAgo: 1, dollars: "300.00", note: "Cash advance at the Toledo yard" },
  { driver: "D-104", kind: "reimbursement", daysAgo: 5, dollars: "85.00", note: "Lumper paid by the driver", loadRef: "E1135871" },
  { driver: "D-107", kind: "fine", daysAgo: 2, dollars: "50.00", note: "Late paperwork" },
  // Taken by the seeded settlements.
  { driver: "D-109", kind: "advance", daysAgo: 35, dollars: "500.00", note: "Advance for tires", attach: true },
  // D-112 holds no escrow: an escrow refund for him would be refused (QA MON-2), so his amount is a bonus.
  { driver: "D-112", kind: "bonus", daysAgo: 41, dollars: "400.00", note: "Safe driving bonus", attach: true },
];

/** The other room's own driver pays per mile; nothing of it may show in Demo Carrier. */
export const OTHER_ROOM_TERMS: readonly SeedTerms[] = [{ driver: "D-101", method: "per_mile", loadedRate: "0.55", emptyRate: "0.25" }];

export const TERMS_BY_ROOM: Record<RoomKey, readonly SeedTerms[]> = { demo: DEMO_TERMS, other: OTHER_ROOM_TERMS };
export const ITEMS_BY_ROOM: Record<RoomKey, readonly SeedItem[]> = { demo: DEMO_ITEMS, other: [] };

/** The note of the seeded void settlement (one, in Demo Carrier). */
export const VOID_NOTE = "Built with last month's rate; rebuilt after the rate review.";

/** The form's fields of seeded terms (src/lib/payroll/form.ts parsePayTerms reads them). */
export function termsFields(t: SeedTerms): Record<string, string> {
  return {
    pay_method: t.method,
    loaded_rate: t.loadedRate ?? "",
    empty_rate: t.emptyRate ?? "",
    pay_percent: t.percent ?? "",
    percent_includes_fuel: t.includesFuel ? "on" : "",
    detention_share_pct: t.detention ?? "",
    escrow_weekly: t.escrowWeekly ?? "",
    escrow_target: t.escrowTarget ?? "",
  };
}
