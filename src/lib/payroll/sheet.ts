// How a settlement reads on its card and its printed sheet (Phase 10): the
// lines in three groups and each line's formula in words. Pure.
import { formatDate } from "@/lib/format/datetime";
import { formatCents, formatRateMills } from "@/lib/format/money";
import type { SettlementLine, SettlementLineKind } from "@/types/database";
import { isLoadLineKind, lineKindLabel } from "./model";

export type LineGroups<L> = { loads: L[]; escrow: L[]; items: L[] };

/** A line as the card and the sheet read it: a one-off line carries its amount's day (`item_on`, from driver_pay_items). */
export type ShownLine = SettlementLine & { item_on?: string | null };

/**
 * The line's second row: a load's route and delivery day ("Peoria, IL →
 * Omaha, NE · Nov 12, 2026"), a one-off amount's day ("Nov 12, 2026", QA
 * MON-3); "" when there is none.
 */
export function lineDetail(l: Pick<ShownLine, "route" | "delivered_on" | "item_on">): string {
  if (l.route) return [l.route, l.delivered_on ? formatDate(l.delivered_on) : null].filter(Boolean).join(" · ");
  return l.item_on ? formatDate(l.item_on) : "";
}

/** The loads' lines (load pay, empty miles, detention), the escrow contribution, the one-off lines; each in its order. */
export function groupLines<L extends { kind: SettlementLineKind }>(lines: readonly L[]): LineGroups<L> {
  const out: LineGroups<L> = { loads: [], escrow: [], items: [] };
  for (const l of lines) {
    if (isLoadLineKind(l.kind)) out.loads.push(l);
    else if (l.kind === "escrow") out.escrow.push(l);
    else out.items.push(l);
  }
  return out;
}

const MILES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
/** "1,412.3": the miles as entered, one decimal kept. */
const miles = (n: number) => MILES.format(n);
/** "$0.62" for 620 mills, "$0.625" for 625 (a rate per mile, as stored). */
const rate = (mills: number) => formatRateMills(mills);
/** "27.5%". */
const pct = (p: number) => `${Number(p.toFixed(2))}%`;

/**
 * The formula of a line in words: "412.3 mi × $0.62/mi", "27.5% of
 * $2,600.00", "50% of $225.00 detention", "Balance before $1,200.00"; the
 * item's note for a one-off line; "" when there is nothing to say.
 */
export function lineFormula(l: Pick<SettlementLine, "kind" | "quantity" | "rate_mills" | "pay_percent" | "base_cents" | "description">): string {
  switch (l.kind) {
    case "load_pay":
      if (l.rate_mills !== null) return `${l.quantity === null ? "No miles" : `${miles(l.quantity)} mi`} × ${rate(l.rate_mills)}/mi`;
      return `${pct(l.pay_percent ?? 0)} of ${formatCents(l.base_cents ?? 0)}`;
    case "empty_miles":
      return `${miles(l.quantity ?? 0)} mi × ${rate(l.rate_mills ?? 0)}/mi`;
    case "detention":
      return `${pct(l.pay_percent ?? 0)} of ${formatCents(l.base_cents ?? 0)} detention`;
    case "escrow":
      return `Balance before ${formatCents(l.base_cents ?? 0)}`;
    default:
      return l.description ?? "";
  }
}

/** The line's name: its kind, with the load number for a load's line or an item tied to a load. */
export function lineTitle(l: Pick<SettlementLine, "kind" | "load_number">): string {
  return l.load_number ? `${lineKindLabel(l.kind)} · ${l.load_number}` : lineKindLabel(l.kind);
}

/** A signed amount as the sheet shows it: "−$150.00" for a deduction (formatCents, the one shared formatter). */
export const signedCents = formatCents;
