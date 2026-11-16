import { settlementsCsv, type SettlementCsvRow } from "./csv";

const row: SettlementCsvRow = {
  settlement_number: "ST-2611-0003",
  driver_number: "D-103",
  driver_name: "Angela Ruiz",
  driver_type: "company",
  week_start: "2026-11-10",
  week_end: "2026-11-16",
  pay_on: "2026-11-20",
  status: "approved",
  loads_count: 2,
  loaded_mi: 900,
  empty_mi: 100,
  linehaul_cents: 350_000,
  detention_cents: 22_500,
  fuel_surcharge_cents: 45_500,
  gross_cents: 100_000,
  adjustments_cents: -25_000,
  net_cents: 75_000,
  paid_on: null,
  sent_at: "2026-11-18T15:00:00Z",
};

describe("payroll CSV", () => {
  it("has the weekly payroll table's columns, plain values", () => {
    const [head, first] = settlementsCsv([row]).replace(/^﻿/, "").trim().split("\r\n");
    expect(head).toBe(
      "Driver number,Driver,Type,$/mi,Miles,% loaded,% empty,Loads,Linehaul,Detention,Fuel surcharge,Driver pay,Adjustments,Settlement,Settlement date,Status,Paid on,Sent,Settlement number,Week",
    );
    expect(first).toBe("D-103,Angela Ruiz,Company,1.00,1000.0,90.0,10.0,2,3500.00,225.00,455.00,1000.00,-250.00,750.00,2026-11-20,Approved,,Yes,ST-2611-0003,2026-11-10 to 2026-11-16");
  });
});
