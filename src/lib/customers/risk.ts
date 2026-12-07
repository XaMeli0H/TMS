// Spec 2026-12-04 (point 9): warning lines for a risky broker, shown under the
// customer field of the load form. Warns, never blocks. Pure.
import { formatCents } from "@/lib/format/money";

export type CustomerRiskInput = {
  status: string;
  credit_status: string;
  factoring_status: string;
  rating: number | null;
  credit_limit_cents: number | null;
};

/** Warning lines in a fixed order; empty when none. `openCents` null (unknown) skips the limit line. */
export function customerRisk(c: CustomerRiskInput, openCents: number | null): string[] {
  const out: string[] = [];
  if (c.status === "do_not_use") out.push("Marked do not use");
  if (c.credit_status === "declined") out.push("Credit declined");
  if (c.factoring_status === "declined") out.push("Factoring declined");
  if (c.rating === 1) out.push("Rated 1 of 5");
  if (c.credit_limit_cents !== null && openCents !== null && openCents > c.credit_limit_cents) {
    out.push(`Open ${formatCents(openCents)} is over the ${formatCents(c.credit_limit_cents)} limit`);
  }
  return out;
}
