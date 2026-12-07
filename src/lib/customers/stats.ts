// The broker card's "Last 90 days / All time" block from customer_stats (0049). Pure.
import { formatMiles, formatRatePerMile } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import type { CustomerStatsRow } from "@/types/database";

export type CustomerStatsLine = { label: string; d90: string; all: string };

const DASH = "—";

function figures(r: CustomerStatsRow): string[] {
  const loadedMi = r.loaded_tenths / 10;
  const allMi = r.all_tenths / 10;
  return [
    formatMiles(r.loads),
    formatCents(r.gross_cents),
    r.loads > 0 ? formatCents(Math.round(r.gross_cents / r.loads)) : DASH,
    formatRatePerMile(r.gross_cents, loadedMi) ?? DASH,
    formatRatePerMile(r.gross_cents, allMi) ?? DASH,
    r.avg_days_to_pay === null ? DASH : String(Math.round(Number(r.avg_days_to_pay))),
    formatCents(r.open_cents),
  ];
}

const LABELS = ["Loads", "Gross", "Average per load", "Rate per loaded mile", "Rate per mile, all miles", "Days to pay", "Open"];

/** One line per figure with the 90-day and all-time values; empty unless both periods came back. */
export function customerStatsRows(rows: readonly CustomerStatsRow[]): CustomerStatsLine[] {
  const d90 = rows.find((r) => r.period === "90d");
  const all = rows.find((r) => r.period === "all");
  if (!d90 || !all) return [];
  const a = figures(d90);
  const b = figures(all);
  return LABELS.map((label, i) => ({ label, d90: a[i], all: b[i] }));
}
