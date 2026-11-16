import { parseCompletion, parseRepairFields, parseUnitKey, unitKey } from "./form";

const TODAY = "2026-11-15";
const ID = "0b5f4f1e-6c1a-4f3e-9a51-2f9e8c7d6b5a";
const good = { problem: " Air leak at the left brake chamber ", kind: "repair", urgency: "urgent", reported_on: "2026-11-14", reported_by: "Driver", odometer_mi: "412,380.5", parts: "1,250.50", labor: "300" };
const ctx = { unitType: "truck" as const, status: "reported" as const, today: TODAY };

describe("parseUnitKey", () => {
  it("reads truck:<id> and trailer:<id>, nothing else", () => {
    expect(parseUnitKey(unitKey("truck", ID))).toEqual({ type: "truck", id: ID });
    expect(parseUnitKey(`trailer:${ID.toUpperCase()}`)).toEqual({ type: "trailer", id: ID });
    for (const bad of ["", "truck", `bus:${ID}`, "truck:abc", `:${ID}`, null]) expect(parseUnitKey(bad)).toBeNull();
  });
});

describe("parseRepairFields", () => {
  it("trims, keeps cents and miles, and blanks become null", () => {
    const r = parseRepairFields(good, ctx);
    expect(r).toEqual({
      ok: true,
      value: {
        problem: "Air leak at the left brake chamber",
        kind: "repair",
        urgency: "urgent",
        reported_by: "Driver",
        reported_on: "2026-11-14",
        vendor: null,
        scheduled_on: null,
        odometer_mi: 412380.5,
        parts_cents: 125050,
        labor_cents: 30000,
        vendor_invoice_number: null,
        notes: null,
      },
    });
  });
  it("needs the problem, kind, urgency and reported day", () => {
    const r = parseRepairFields({}, ctx);
    expect(r).toEqual({ ok: false, fieldErrors: { problem: "required", kind: "required", urgency: "required", reported_on: "required" } });
  });
  it("refuses a reported day after today, a bad day, unknown choices and long texts", () => {
    const r = parseRepairFields({ ...good, reported_on: "2026-11-16", scheduled_on: "2026-02-30", kind: "paint", urgency: "now", problem: "x".repeat(501) }, ctx);
    expect(r.ok ? {} : r.fieldErrors).toEqual({ reported_on: "reported_date_invalid", scheduled_on: "invalid_date", kind: "invalid", urgency: "invalid", problem: "too_long" });
  });
  it("keeps a planned day from scheduled on, and both costs once completed", () => {
    expect(parseRepairFields(good, { ...ctx, status: "scheduled" })).toEqual({ ok: false, fieldErrors: { scheduled_on: "scheduled_date_required" } });
    const done = parseRepairFields({ ...good, scheduled_on: "2026-11-14", parts: "", labor: "0" }, { ...ctx, status: "completed" });
    expect(done).toEqual({ ok: false, fieldErrors: { parts: "cost_required" } });
  });
  it("fix wave 1115, item 4: refuses a planned day before the reported day; the reported day itself is fine", () => {
    expect(parseRepairFields({ ...good, scheduled_on: "2026-11-13" }, ctx)).toEqual({ ok: false, fieldErrors: { scheduled_on: "scheduled_date_before_report" } });
    expect(parseRepairFields({ ...good, scheduled_on: "2026-11-14" }, ctx)).toMatchObject({ ok: true, value: { scheduled_on: "2026-11-14" } });
  });
  it("refuses a slip of the year: a reported day before 1950, a planned day outside 1990 … today + 30 years (ACC-6)", () => {
    expect(parseRepairFields({ ...good, reported_on: "1900-01-01" }, ctx)).toEqual({ ok: false, fieldErrors: { reported_on: "date_out_of_range:1950-01-01:2026-11-15" } });
    expect(parseRepairFields({ ...good, scheduled_on: "2099-01-01" }, ctx)).toEqual({ ok: false, fieldErrors: { scheduled_on: "date_out_of_range:1990-01-01:2056-11-15" } });
  });
  it("fix wave 1115, item 5: an odometer that is not a number says how to type miles", () => {
    expect(parseRepairFields({ ...good, odometer_mi: "abc1.2.3" }, ctx)).toEqual({ ok: false, fieldErrors: { odometer_mi: "invalid_miles" } });
  });
  it("gives a trailer no odometer and checks money and miles", () => {
    expect(parseRepairFields(good, { ...ctx, unitType: "trailer" })).toEqual({ ok: false, fieldErrors: { odometer_mi: "odometer_truck_only" } });
    const r = parseRepairFields({ ...good, odometer_mi: "12.34", parts: "-5", labor: "2,000,000,000" }, ctx);
    expect(r.ok ? {} : r.fieldErrors).toEqual({ odometer_mi: "invalid_miles", parts: "invalid_money", labor: "out_of_range" });
  });
});

describe("parseCompletion", () => {
  const done = { today: TODAY, reportedOn: "2026-11-10" };
  it("needs a day and both costs; zero is a cost", () => {
    expect(parseCompletion({ completed_on: TODAY, parts: "0", labor: "$45.10" }, done)).toEqual({ ok: true, value: { completed_on: TODAY, parts_cents: 0, labor_cents: 4510 } });
    expect(parseCompletion({}, done)).toEqual({ ok: false, fieldErrors: { completed_on: "completed_date_required", parts: "cost_required", labor: "cost_required" } });
    expect(parseCompletion({ completed_on: "11/15/2026", parts: "abc", labor: "1" }, done)).toEqual({ ok: false, fieldErrors: { completed_on: "invalid_date", parts: "invalid_money" } });
  });
  it("judges the day with the costs in one pass: after today, before the report, a slip of the year (ACC-5, ACC-6)", () => {
    expect(parseCompletion({ completed_on: "2026-11-16", parts: "", labor: "1" }, done)).toEqual({ ok: false, fieldErrors: { completed_on: "completed_date_in_future", parts: "cost_required" } });
    expect(parseCompletion({ completed_on: "2026-11-09", parts: "1", labor: "" }, done)).toEqual({ ok: false, fieldErrors: { completed_on: "completed_date_before_report", labor: "cost_required" } });
    expect(parseCompletion({ completed_on: "1900-01-01", parts: "1", labor: "1" }, { today: TODAY, reportedOn: "1899-01-01" })).toEqual({
      ok: false,
      fieldErrors: { completed_on: "date_out_of_range:1950-01-01:2026-11-15" },
    });
    expect(parseCompletion({ completed_on: "2026-11-10", parts: "1", labor: "1" }, done).ok).toBe(true);
  });
});
