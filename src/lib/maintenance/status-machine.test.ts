import { advance, canCancel, cancel, isOpenRepair, nextStep, openRepairOf, plannedDayError, previousStatus, stepBack, type MachineRepair } from "./status-machine";

const base: MachineRepair = {
  status: "reported",
  urgency: "normal",
  reported_on: "2026-11-10",
  scheduled_on: null,
  completed_on: null,
  parts_cents: null,
  labor_cents: null,
};
const TODAY = "2026-11-15";
const at = (status: MachineRepair["status"], extra: Partial<MachineRepair> = {}): MachineRepair => ({ ...base, status, scheduled_on: status === "reported" ? null : "2026-11-12", ...extra });

describe("nextStep and previousStatus", () => {
  it("walks reported → scheduled → in service → completed, one step at a time", () => {
    expect(nextStep("reported")).toEqual({ to: "scheduled", label: "Schedule" });
    expect(nextStep("scheduled")).toEqual({ to: "in_service", label: "Start service" });
    expect(nextStep("in_service")).toEqual({ to: "completed", label: "Complete" });
    expect(nextStep("completed")).toBeNull();
    expect(nextStep("cancelled")).toBeNull();
  });
  it("steps back one state; never out of reported or cancelled", () => {
    expect(previousStatus("scheduled")).toBe("reported");
    expect(previousStatus("in_service")).toBe("scheduled");
    expect(previousStatus("completed")).toBe("in_service");
    expect(previousStatus("reported")).toBeNull();
    expect(previousStatus("cancelled")).toBeNull();
  });
});

describe("advance", () => {
  it("schedules only with a planned day", () => {
    expect(advance(base, {}, TODAY)).toEqual({ ok: false, code: "scheduled_date_required" });
    const r = advance({ ...base, scheduled_on: "2026-11-20" }, {}, TODAY);
    expect(r).toEqual({ ok: true, repair: { ...base, scheduled_on: "2026-11-20", status: "scheduled" } });
  });
  it("starts service from scheduled with nothing else", () => {
    expect(advance(at("scheduled"), {}, TODAY)).toEqual({ ok: true, repair: { ...at("scheduled"), status: "in_service" } });
  });
  it("completes with a day from the report through today and both costs (zero counts)", () => {
    const r = advance(at("in_service"), { completed_on: TODAY, parts_cents: 0, labor_cents: 12_500 }, TODAY);
    expect(r).toEqual({ ok: true, repair: { ...at("in_service"), status: "completed", completed_on: TODAY, parts_cents: 0, labor_cents: 12_500 } });
    expect(advance(at("in_service"), { completed_on: "2026-11-10", parts_cents: 1, labor_cents: 1 }, TODAY).ok).toBe(true);
  });
  it("refuses a completion without a day, a day after today, a day before the report, in that order", () => {
    const r = at("in_service");
    expect(advance(r, { parts_cents: 1, labor_cents: 1 }, TODAY)).toEqual({ ok: false, code: "completed_date_required" });
    expect(advance(r, { completed_on: "2026-11-16" }, TODAY)).toEqual({ ok: false, code: "completed_date_in_future" });
    expect(advance(r, { completed_on: "2026-11-09" }, TODAY)).toEqual({ ok: false, code: "completed_date_before_report" });
  });
  it("takes a stored cost when none is given; a missing one is cost_required, a negative one invalid_input", () => {
    const stored = at("in_service", { parts_cents: 4_000, labor_cents: null });
    expect(advance(stored, { completed_on: TODAY }, TODAY)).toEqual({ ok: false, code: "cost_required" });
    const ok = advance(stored, { completed_on: TODAY, labor_cents: 500 }, TODAY);
    expect(ok.ok && ok.repair.parts_cents).toBe(4_000);
    expect(advance(stored, { completed_on: TODAY, labor_cents: -1 }, TODAY)).toEqual({ ok: false, code: "invalid_input" });
  });
  it("has no step after completed or cancelled", () => {
    expect(advance(at("completed", { completed_on: TODAY, parts_cents: 0, labor_cents: 0 }), {}, TODAY)).toEqual({ ok: false, code: "no_next_step" });
    expect(advance(at("cancelled"), {}, TODAY)).toEqual({ ok: false, code: "no_next_step" });
  });
});

describe("stepBack", () => {
  it("goes back one state with a note; completed loses its day and keeps its costs", () => {
    const done = at("completed", { completed_on: TODAY, parts_cents: 100, labor_cents: 200 });
    expect(stepBack(done, " Invoice was wrong ")).toEqual({ ok: true, repair: { ...done, status: "in_service", completed_on: null } });
    expect(stepBack(at("scheduled"), "Vendor declined")).toEqual({ ok: true, repair: { ...at("scheduled"), status: "reported" } });
  });
  it("refuses no_previous_step first, then a blank note, then a long one", () => {
    expect(stepBack(base, "")).toEqual({ ok: false, code: "no_previous_step" });
    expect(stepBack(at("cancelled"), "x")).toEqual({ ok: false, code: "no_previous_step" });
    expect(stepBack(at("scheduled"), "   ")).toEqual({ ok: false, code: "note_required" });
    expect(stepBack(at("scheduled"), null)).toEqual({ ok: false, code: "note_required" });
    expect(stepBack(at("scheduled"), "x".repeat(501))).toEqual({ ok: false, code: "note_too_long" });
    expect(stepBack(at("scheduled"), "x".repeat(500)).ok).toBe(true);
  });
  it("counts characters as the database does (code points, not UTF-16 units)", () => {
    expect(stepBack(at("scheduled"), "🔧".repeat(500)).ok).toBe(true);
  });
});

describe("cancel", () => {
  it("cancels any state before completed, with or without a note", () => {
    for (const s of ["reported", "scheduled", "in_service"] as const) {
      expect(canCancel(s)).toBe(true);
      expect(cancel(at(s), null)).toEqual({ ok: true, repair: { ...at(s), status: "cancelled" } });
    }
  });
  it("refuses cannot_cancel for completed and cancelled, then a long note", () => {
    expect(canCancel("completed")).toBe(false);
    expect(cancel(at("completed"), null)).toEqual({ ok: false, code: "cannot_cancel" });
    expect(cancel(at("cancelled"), "x".repeat(600))).toEqual({ ok: false, code: "cannot_cancel" });
    expect(cancel(base, "x".repeat(501))).toEqual({ ok: false, code: "note_too_long" });
  });
});

describe("open repair (the loads' warning and picker mark)", () => {
  it("is a repair order in service, or an urgent one not completed or cancelled", () => {
    expect(isOpenRepair({ status: "in_service", urgency: "low" })).toBe(true);
    expect(isOpenRepair({ status: "reported", urgency: "urgent" })).toBe(true);
    expect(isOpenRepair({ status: "scheduled", urgency: "urgent" })).toBe(true);
    expect(isOpenRepair({ status: "scheduled", urgency: "normal" })).toBe(false);
    expect(isOpenRepair({ status: "completed", urgency: "urgent" })).toBe(false);
    expect(isOpenRepair({ status: "cancelled", urgency: "urgent" })).toBe(false);
  });
  it("picks the one in service first, then the latest reported, then the higher number", () => {
    const row = (ro_number: string, status: MachineRepair["status"], urgency: MachineRepair["urgency"], reported_on: string) => ({ ro_number, status, urgency, reported_on });
    expect(openRepairOf([row("RO-2611-0001", "reported", "urgent", "2026-11-14"), row("RO-2611-0002", "in_service", "normal", "2026-11-01")])?.ro_number).toBe("RO-2611-0002");
    expect(openRepairOf([row("RO-2611-0001", "reported", "urgent", "2026-11-01"), row("RO-2611-0002", "scheduled", "urgent", "2026-11-03")])?.ro_number).toBe("RO-2611-0002");
    expect(openRepairOf([row("RO-2611-0001", "reported", "urgent", "2026-11-03"), row("RO-2611-0002", "reported", "urgent", "2026-11-03")])?.ro_number).toBe("RO-2611-0002");
    expect(openRepairOf([row("RO-2611-0003", "completed", "urgent", "2026-11-03")])).toBeNull();
  });
});

describe("plannedDayError (fix wave 1115, item 4; guard_repair_order holds the same rule)", () => {
  it("refuses a planned day before the reported day; none, the same day or later is fine", () => {
    expect(plannedDayError({ reported_on: "2026-11-14", scheduled_on: "2026-11-13" })).toBe("scheduled_date_before_report");
    expect(plannedDayError({ reported_on: "2026-11-14", scheduled_on: "2026-11-14" })).toBeNull();
    expect(plannedDayError({ reported_on: "2026-11-14", scheduled_on: "2026-12-01" })).toBeNull();
    expect(plannedDayError({ reported_on: "2026-11-14", scheduled_on: null })).toBeNull();
  });
});
