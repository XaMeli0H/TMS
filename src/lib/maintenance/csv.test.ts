import { repairOrdersCsv, type RepairCsvRow } from "./csv";

const row: RepairCsvRow = {
  ro_number: "RO-2611-0001",
  unit_type: "truck",
  unit_number: "1031",
  problem: "=Brake, \"left\"",
  kind: "repair",
  urgency: "urgent",
  status: "completed",
  reported_by: null,
  reported_on: "2026-11-10",
  vendor: "Lakeside Diesel",
  scheduled_on: "2026-11-11",
  completed_on: "2026-11-12",
  odometer_mi: 412380.5,
  parts_cents: 125050,
  labor_cents: 0,
  total_cents: 125050,
  vendor_invoice_number: "A-77",
};

describe("repairOrdersCsv", () => {
  it("writes one row per repair order with decimal dollars, days and guarded text", () => {
    const lines = repairOrdersCsv([row], "2026-11-15").replace("﻿", "").split("\r\n");
    expect(lines[0]).toBe("Repair order,Unit,Problem,Kind,Urgency,Status,Reported by,Reported on,Vendor,Scheduled for,Completed on,Days,Odometer (mi),Parts,Labor,Total,Vendor invoice");
    expect(lines[1]).toBe(`RO-2611-0001,Truck 1031,"'=Brake, ""left""",Repair,Urgent,Completed,,2026-11-10,Lakeside Diesel,2026-11-11,2026-11-12,2,412380.5,1250.50,0.00,1250.50,A-77`);
  });
});
