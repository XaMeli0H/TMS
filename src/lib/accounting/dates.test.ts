import { addDays, dayIn, daysBetween, daysOverdue, dueOn, invoiceAgeDays, isCalendarDate, isOverdue, paymentTermsDays } from "./dates";

describe("invoice dates", () => {
  it("adds calendar days across months, years and a leap day", () => {
    expect(addDays("2026-11-15", 30)).toBe("2026-12-15");
    expect(addDays("2026-12-15", 30)).toBe("2027-01-14");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09"); // a clock change does not matter to a calendar day
    expect(addDays("2026-11-15", 0)).toBe("2026-11-15");
  });
  it("counts days between dates", () => {
    expect(daysBetween("2026-11-01", "2026-11-15")).toBe(14);
    expect(daysBetween("2026-11-15", "2026-11-01")).toBe(-14);
    expect(daysBetween("2026-03-01", "2026-03-31")).toBe(30);
  });
  it("knows a real calendar date", () => {
    expect(isCalendarDate("2026-02-28")).toBe(true);
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("2026-2-3")).toBe(false);
    expect(isCalendarDate(null)).toBe(false);
    expect(() => addDays("2026-02-30", 1)).toThrow(RangeError);
  });
  it("reads an instant's day in a zone", () => {
    // 03:30 UTC on Nov 16 is still Nov 15 in Chicago.
    expect(dayIn("2026-11-16T03:30:00Z", "America/Chicago")).toBe("2026-11-15");
    expect(dayIn("2026-11-16T03:30:00Z", "America/New_York")).toBe("2026-11-15");
    expect(dayIn("2026-11-16T06:00:00Z", "America/Chicago")).toBe("2026-11-16");
  });
  it("terms: the customer's, else the room's default, else 30", () => {
    expect(paymentTermsDays(45, 15)).toBe(45);
    expect(paymentTermsDays(0, 15)).toBe(0);
    expect(paymentTermsDays(null, 15)).toBe(15);
    expect(paymentTermsDays(undefined, null)).toBe(30);
    expect(dueOn("2026-11-15", 30)).toBe("2026-12-15");
  });
  it("age in days since the invoice date, never negative", () => {
    expect(invoiceAgeDays("2026-11-01", "2026-11-15")).toBe(14);
    expect(invoiceAgeDays("2026-11-15", "2026-11-15")).toBe(0);
    expect(invoiceAgeDays("2026-11-16", "2026-11-15")).toBe(0);
  });
  it("overdue: an issued invoice the day after its due date; paid and void never", () => {
    expect(isOverdue({ status: "issued", due_on: "2026-11-15" }, "2026-11-15")).toBe(false);
    expect(isOverdue({ status: "issued", due_on: "2026-11-14" }, "2026-11-15")).toBe(true);
    expect(daysOverdue({ status: "issued", due_on: "2026-11-10" }, "2026-11-15")).toBe(5);
    expect(isOverdue({ status: "paid", due_on: "2026-01-01" }, "2026-11-15")).toBe(false);
    expect(isOverdue({ status: "void", due_on: "2026-01-01" }, "2026-11-15")).toBe(false);
    expect(daysOverdue({ status: "paid", due_on: "2026-01-01" }, "2026-11-15")).toBe(0);
  });
});
