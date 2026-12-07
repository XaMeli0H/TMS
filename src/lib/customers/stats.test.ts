import { describe, expect, it } from "vitest";
import { customerStatsRows } from "./stats";

const row = (period: "90d" | "all", o: Partial<Record<string, number | null>> = {}) => ({
  period,
  loads: 4,
  gross_cents: 1000000,
  loaded_tenths: 40000,
  all_tenths: 50000,
  avg_days_to_pay: 31.4,
  open_cents: 250000,
  ...o,
});

describe("customerStatsRows", () => {
  it("shows both periods side by side, 90 days first", () => {
    expect(customerStatsRows([row("all"), row("90d")])).toEqual([
      { label: "Loads", d90: "4", all: "4" },
      { label: "Gross", d90: "$10,000.00", all: "$10,000.00" },
      { label: "Average per load", d90: "$2,500.00", all: "$2,500.00" },
      { label: "Rate per loaded mile", d90: "$2.50/mi", all: "$2.50/mi" },
      { label: "Rate per mile, all miles", d90: "$2.00/mi", all: "$2.00/mi" },
      { label: "Days to pay", d90: "31", all: "31" },
      { label: "Open", d90: "$2,500.00", all: "$2,500.00" },
    ]);
  });
  it("shows a dash where there is nothing to divide or no paid invoice", () => {
    const r = customerStatsRows([row("90d", { loads: 0, gross_cents: 0, loaded_tenths: 0, all_tenths: 0, avg_days_to_pay: null, open_cents: 0 }), row("all")]);
    expect(r.find((x) => x.label === "Average per load")?.d90).toBe("—");
    expect(r.find((x) => x.label === "Rate per loaded mile")?.d90).toBe("—");
    expect(r.find((x) => x.label === "Days to pay")?.d90).toBe("—");
    expect(r.find((x) => x.label === "Open")?.d90).toBe("$0.00");
  });
  it("is empty without rows", () => {
    expect(customerStatsRows([])).toEqual([]);
  });
});
