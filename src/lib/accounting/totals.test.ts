import { tabTotals } from "./totals";

describe("tab totals", () => {
  it("counts and sums in cents; overdue only for issued invoices past their due date", () => {
    const rows = [
      { total_cents: 125_000, status: "issued" as const, due_on: "2026-11-10" },
      { total_cents: 99_999, status: "issued" as const, due_on: "2026-11-15" },
      { total_cents: 1, status: "paid" as const, due_on: "2026-01-01" },
    ];
    expect(tabTotals(rows, "2026-11-15")).toEqual({ count: 3, total_cents: 225_000, overdue_count: 1, overdue_cents: 125_000 });
  });
  it("loads waiting for an invoice are never overdue; an empty tab is zero", () => {
    expect(tabTotals([{ total_cents: 10 }, { total_cents: 20 }], "2026-11-15")).toEqual({ count: 2, total_cents: 30, overdue_count: 0, overdue_cents: 0 });
    expect(tabTotals([], "2026-11-15")).toEqual({ count: 0, total_cents: 0, overdue_count: 0, overdue_cents: 0 });
  });
});
