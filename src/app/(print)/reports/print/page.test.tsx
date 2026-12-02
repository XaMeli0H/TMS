import { cleanup, render, screen } from "@testing-library/react";

const { money } = vi.hoisted(() => ({ money: { allowed: false } }));
const requireModule = vi.fn(async (...args: string[]) => {
  void args;
  return { organization: { id: "ORG", name: "Demo Carrier" }, timezone: "America/Chicago" };
});
vi.mock("@/lib/auth/guards", () => ({ requireModule: (...a: string[]) => requireModule(...a) }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string) => (m === "payroll" ? money.allowed : true) }));
const summary = {
  loads: 4, revenue_cents: 800_000, linehaul_cents: 700_000, loaded_tenths: 20_000, miles_loads: 4, miles_revenue_cents: 760_000, empty_tenths: 5_000, empty_base_loaded_tenths: 20_000,
  empty_known: 3, on_time: 1, on_time_known: 1, cancelled_loads: 0, cancelled_cents: 0, tonu_cents: 25_000, trucks: 2,
};
const getReportDispatcherMoney = vi.fn(async (...args: unknown[]) => {
  void args;
  return [{ member_id: "m1", commission_cents: 16_000, profit_cents: 240_000, profit_unknown: 1 }];
});
vi.mock("@/lib/reports/queries", () => ({
  getReportSummary: vi.fn(async () => summary),
  getReportTrend: vi.fn(async () => []),
  getReportTruckCosts: vi.fn(async () => []),
  getReportDispatcherMoney: (...a: unknown[]) => getReportDispatcherMoney(...a),
  getReportBreakdown: vi.fn(async () => [
    { key: "m1", name: "Dana", inactive: false, loads: 4, revenue_cents: 800_000, loaded_tenths: 20_000, miles_revenue_cents: 760_000, on_time: 1, on_time_known: 1, empty_tenths: 5_000, empty_known: 3, pending_cents: 12_500 },
  ]),
}));

import ReportsPrintPage from "./page";

beforeEach(() => {
  money.allowed = false;
  getReportDispatcherMoney.mockClear();
});
afterEach(cleanup);
const open = async () => render(await ReportsPrintPage({ searchParams: Promise.resolve({ by: "dispatchers", from: "2026-11-01", to: "2026-11-30" }) }));

it("is guarded by Reports and prints the period, the indicators and the table", async () => {
  await open();
  expect(requireModule).toHaveBeenCalledWith("reports", "view");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Report");
  expect(screen.getByText("Demo Carrier")).toBeInTheDocument();
  expect(screen.getAllByText(/Nov 1 – Nov 30, 2026/).length).toBeGreaterThan(0);
  expect(screen.getByRole("table", { name: "Dispatchers" })).toHaveTextContent("Dana");
  expect(screen.getByRole("columnheader", { name: "Pending charges" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to reports" })).toHaveAttribute("href", "/reports?from=2026-11-01&to=2026-11-30&by=dispatchers");
});

it("without payroll view it neither asks for nor prints commission and profit", async () => {
  await open();
  expect(getReportDispatcherMoney).not.toHaveBeenCalled();
  expect(screen.queryByText(/Commission|Estimated profit/)).toBeNull();
});

it("with both rights it prints them", async () => {
  money.allowed = true;
  await open();
  expect(getReportDispatcherMoney).toHaveBeenCalledWith("ORG", { from: "2026-11-01", to: "2026-11-30", key: "custom", previous: expect.anything(), clipped: false });
  expect(screen.getByRole("columnheader", { name: "Commission" })).toBeInTheDocument();
  expect(screen.getAllByText("$2,400 · 1 not known").length).toBe(2);
});
