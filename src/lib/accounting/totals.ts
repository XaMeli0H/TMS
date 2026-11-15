// The totals line of an Accounting tab (Phase 5): how many, how much, and of
// the open invoices how many and how much are overdue. Integer cents. Pure.
import type { InvoiceStatus } from "@/types/database";
import { isOverdue } from "./dates";

export type TabTotals = { count: number; total_cents: number; overdue_count: number; overdue_cents: number };

/** Totals of `rows`; a row without a status (a load waiting for its invoice) is never overdue. */
export function tabTotals(rows: readonly { total_cents: number; status?: InvoiceStatus; due_on?: string }[], today: string): TabTotals {
  const out: TabTotals = { count: 0, total_cents: 0, overdue_count: 0, overdue_cents: 0 };
  for (const r of rows) {
    out.count += 1;
    out.total_cents += r.total_cents;
    if (r.status !== undefined && r.due_on !== undefined && isOverdue({ status: r.status, due_on: r.due_on }, today)) {
      out.overdue_count += 1;
      out.overdue_cents += r.total_cents;
    }
  }
  return out;
}
