import { inTab, parsePayrollPanel, parsePayrollState, payrollExportHref, payrollHref, payrollPrintWeekHref, settlementSheetHref, stripHref } from "./screen";

const today = "2026-11-18"; // a Wednesday: today's week starts 2026-11-17

describe("the Payroll screen's URL", () => {
  it("opens on the last week that has ended, today's strip, the All tab", () => {
    expect(parsePayrollState({}, today)).toEqual({ week: "2026-11-10", weeks: "2026-11-17", tab: "all" });
  });

  it("reads any day as its week, never after today's week; unknown tabs fall back", () => {
    expect(parsePayrollState({ week: "2026-11-14", tab: "paid" }, today)).toMatchObject({ week: "2026-11-10", tab: "paid" });
    expect(parsePayrollState({ week: "2027-01-05" }, today)).toMatchObject({ week: "2026-11-17" });
    expect(parsePayrollState({ week: "nope", tab: "x" }, today)).toMatchObject({ week: "2026-11-10", tab: "all" });
  });

  it("keeps a paged strip as posted, and without one shows the chosen week on it", () => {
    expect(parsePayrollState({ week: "2026-11-10", weeks: "2026-09-29" }, today)).toMatchObject({ week: "2026-11-10", weeks: "2026-09-29" });
    expect(parsePayrollState({ week: "2026-08-04" }, today)).toMatchObject({ week: "2026-08-04", weeks: "2026-08-04" });
    expect(parsePayrollState({ weeks: "2027-03-02" }, today)).toMatchObject({ weeks: "2026-11-17" });
  });

  it("writes links back, the card and the strip pages", () => {
    const s = parsePayrollState({ week: "2026-11-10", tab: "draft" }, today);
    expect(payrollHref(s)).toBe("/payroll?week=2026-11-10&weeks=2026-11-17&tab=draft");
    expect(payrollHref(s, { tab: "all" }, { id: "abc" })).toBe("/payroll?week=2026-11-10&weeks=2026-11-17&id=abc");
    expect(payrollExportHref(s)).toBe("/payroll/export?week=2026-11-10&weeks=2026-11-17&tab=draft");
    expect(stripHref(s, -1, today)).toBe("/payroll?week=2026-11-10&weeks=2026-10-06&tab=draft");
    expect(stripHref(s, 1, today)).toBeNull();
    expect(stripHref({ ...s, weeks: "2026-10-06" }, 1, today)).toBe("/payroll?week=2026-11-10&weeks=2026-11-17&tab=draft");
    expect(payrollPrintWeekHref("2026-11-10")).toBe("/payroll/sheets?week=2026-11-10");
    expect(settlementSheetHref("abc")).toBe("/payroll/sheets/abc");
  });

  it("opens a card only for a uuid", () => {
    expect(parsePayrollPanel({ id: "AAAAAAAA-0000-4000-8000-000000000001" })).toEqual({ id: "aaaaaaaa-0000-4000-8000-000000000001" });
    expect(parsePayrollPanel({ id: "1" })).toEqual({ id: null });
  });

  it("lists void settlements only in All", () => {
    expect(inTab("all", "void")).toBe(true);
    expect(inTab("draft", "void")).toBe(false);
    expect(inTab("approved", "approved")).toBe(true);
  });
});
