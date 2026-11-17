import { render, screen, within } from "@testing-library/react";
import type { SettlementListRow, SettlementStatus } from "@/types/database";

vi.mock("@/lib/actions/payroll", () => ({ buildSettlements: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => "/payroll" }));

import { PayrollScreen, payrollTotalsText } from "./payroll-screen";

let n = 0;
function row(status: SettlementStatus, extra: Partial<SettlementListRow> = {}): SettlementListRow {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    organization_id: "11111111-1111-4111-8111-111111111111",
    settlement_number: `ST-2611-${String(n).padStart(4, "0")}`,
    driver_id: "22222222-2222-4222-8222-222222222222",
    driver_number: "D-101",
    driver_name: "Pat Example",
    driver_type: "company",
    week_start: "2026-11-10",
    week_end: "2026-11-16",
    pay_on: "2026-11-20",
    status,
    pay_method: "per_mile",
    loads_count: 1,
    loaded_mi: 100,
    empty_mi: 10,
    linehaul_cents: 100_000,
    fuel_surcharge_cents: 0,
    detention_cents: 0,
    gross_cents: 10_000,
    adjustments_cents: -1_000,
    earnings_cents: 10_000,
    deductions_cents: 1_000,
    net_cents: 9_000,
    approved_at: null,
    paid_on: null,
    payment_method: null,
    payment_reference: null,
    paid_at: null,
    sent_at: null,
    voided_at: null,
    void_note: null,
    created_at: "2026-11-17T15:00:00Z",
    updated_at: "2026-11-17T15:00:00Z",
    status_rank: 0,
    ...extra,
  };
}

describe("payroll totals line (QA MON-4)", () => {
  it("counts what it sums; void settlements are counted apart, never summed", () => {
    const rows = [...Array.from({ length: 8 }, () => row("draft")), row("void", { gross_cents: 99_999_999, net_cents: 99_999_999 })];
    expect(payrollTotalsText(rows)).toBe("8 settlements · Driver pay $800.00 · Settlement $720.00 · 1 void");
    expect(payrollTotalsText(rows.slice(0, 1))).toBe("1 settlement · Driver pay $100.00 · Settlement $90.00");
    expect(payrollTotalsText([])).toBe("0 settlements · Driver pay $0.00 · Settlement $0.00");
  });
});

describe("payroll table (QA MON-4)", () => {
  it("starts with the settlement number, the driver number, the driver and the state; a draft and a void of one driver differ in the first column", () => {
    const draft = row("draft");
    const voided = row("void");
    render(<PayrollScreen state={{ week: "2026-11-10", weeks: "2026-11-17", tab: "all" }} rows={[draft, voided]} unsettled={[]} canEdit={false} today="2026-11-17" selectedId={null} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.slice(0, 4)).toEqual(["Settlement #", "Driver #", "Driver", "Status"]);
    expect(headers).not.toContain("Number");
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getAllByRole("cell")[0].textContent).toBe(draft.settlement_number);
    expect(within(rows[1]).getAllByRole("cell")[0].textContent).toBe(voided.settlement_number);
    expect(within(rows[1]).getAllByRole("cell")[3].textContent).toBe("Void");
    expect(screen.getByText("1 settlement · Driver pay $100.00 · Settlement $90.00 · 1 void")).toBeTruthy();
  });

  it("the week strip keeps Older and Newer outside its scroll box, with visible words", () => {
    render(<PayrollScreen state={{ week: "2026-10-13", weeks: "2026-10-13", tab: "all" }} rows={[]} unsettled={[]} canEdit={false} today="2026-11-17" selectedId={null} />);
    const nav = screen.getByRole("navigation", { name: "Weeks" });
    const older = within(nav).getByRole("link", { name: "Older weeks" });
    const newer = within(nav).getByRole("link", { name: "Newer weeks" });
    expect(older.textContent).toContain("Older");
    expect(newer.textContent).toContain("Newer");
    // Direct children of the nav: the strip scrolls, the controls do not.
    expect(older.parentElement).toBe(nav);
    expect(newer.parentElement).toBe(nav);
    expect(nav.className).not.toContain("overflow-x-auto");
    expect(within(nav).getAllByRole("link", { name: /^Week #/ })[0].parentElement?.className).toContain("overflow-x-auto");
  });
});

describe("payroll on a phone (docs/mobile.md)", () => {
  it("the table is card rows: number, driver, state and the settlement first; type, miles and rate; driver pay and adjustments; the rest off the card", () => {
    const r = row("draft");
    render(<PayrollScreen state={{ week: "2026-11-10", weeks: "2026-11-17", tab: "all" }} rows={[r]} unsettled={[]} canEdit={false} today="2026-11-17" selectedId={null} />);
    expect(screen.getByRole("table")).toHaveAttribute("data-cards");
    const tr = screen.getAllByRole("row")[1];
    const role = (phone: string) => [...tr.querySelectorAll(`td[data-phone="${phone}"]`)].map((td) => td.textContent);
    expect(role("primary")).toEqual([r.settlement_number, r.driver_name, "Draft", "$90.00"]);
    expect(role("secondary")).toEqual(["Company", "$0.91/mi", "110 mi"]);
    expect(role("tertiary")).toEqual(["Driver pay $100.00", "Adjustments −$10.00"]);
    expect(tr.querySelectorAll('td[data-phone="hidden"]')).toHaveLength(8);
    // A tap anywhere on the card opens the settlement: the driver's link covers the card on a phone.
    expect(within(tr).getByRole("link", { name: r.driver_name }).className).toContain("max-md:after:inset-0");
  });
});
