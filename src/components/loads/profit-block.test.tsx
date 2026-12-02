import { cleanup, render, screen } from "@testing-library/react";
import type { LoadProfitRow } from "@/types/database";
import { ProfitBlock } from "./profit-block";

afterEach(cleanup);
const row: LoadProfitRow = {
  load_id: "a", revenue_cents: 300_000, lumper_cents: 0, driver_pay_cents: 90_000, driver_pay_settled: false,
  commission_cents: 6_000, truck_cost_cents: 80_000, cost_source: "fleet", profit_cents: 124_000, missing: null,
};

it("shows the parts, the note and the estimated profit", () => {
  render(<ProfitBlock row={row} />);
  expect(screen.getByText("Estimated profit", { selector: "dt" })).toBeInTheDocument();
  expect(screen.getByText("$1,240.00")).toBeInTheDocument();
  expect(screen.getByText("−$800.00")).toBeInTheDocument();
  expect(screen.getByText(/fleet average/)).toBeInTheDocument();
});

it("an unknown profit is a dash with the reason, never zero", () => {
  render(<ProfitBlock row={{ ...row, profit_cents: null, missing: "pay_terms", driver_pay_cents: null }} />);
  expect(screen.getByText(/No pay terms/)).toBeInTheDocument();
  expect(screen.queryByText("$0.00")).toBeNull();
});
