import { formatMiles } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import type { LoadTotals } from "@/lib/loads/types";

const COUNT = new Intl.NumberFormat("en-US");

/**
 * The totals of what the grid shows, in the grid's footer line:
 * "14 loads · $48,900 linehaul · $52,300 total · 6,210 loaded mi";
 * above the export cap the count only ("14,201 loads"). Sums are never
 * rounded: "$2,400.50 linehaul" (whole dollars without decimals).
 */
export function LoadFooter({ totals }: { totals: LoadTotals }) {
  const parts = [`${COUNT.format(totals.count)} ${totals.count === 1 ? "load" : "loads"}`];
  if (totals.sums) {
    parts.push(
      `${formatCents(totals.sums.linehaulCents, { cents: "if_any" })} linehaul`,
      `${formatCents(totals.sums.totalCents, { cents: "if_any" })} total`,
      `${formatMiles(totals.sums.loadedMi)} loaded mi`,
    );
  }
  const text = parts.join(" · ");
  // Cut with an ellipsis on a narrow list (the grid's footer stays one line); the whole line is the title.
  return (
    <span className="num" title={text}>
      {text}
    </span>
  );
}
