import { describe, expect, it } from "vitest";
import { dateTextToIso, hmToTimeText, isoToDateText, maskDateText, timeTextToHm } from "./date-text";

describe("date text (MM/DD/YYYY)", () => {
  it("shows ISO as US text", () => {
    expect(isoToDateText("2026-11-03")).toBe("11/03/2026");
    expect(isoToDateText("x")).toBe("");
    expect(isoToDateText(null)).toBe("");
  });

  it("reads US text and ISO back", () => {
    expect(dateTextToIso("11/03/2026")).toBe("2026-11-03");
    expect(dateTextToIso("1/3/2026")).toBe("2026-01-03");
    expect(dateTextToIso("2026-11-03")).toBe("2026-11-03");
    expect(dateTextToIso("")).toBe("");
    expect(dateTextToIso("  ")).toBe("");
  });

  it("refuses an impossible or half-typed date", () => {
    expect(dateTextToIso("02/31/2026")).toBeNull();
    expect(dateTextToIso("13/01/2026")).toBeNull();
    expect(dateTextToIso("11/03/202")).toBeNull();
    expect(dateTextToIso("11/03/0026")).toBeNull();
  });

  it("masks digits typed without separators and an ISO paste", () => {
    expect(maskDateText("11032026")).toBe("11/03/2026");
    expect(maskDateText("1103")).toBe("11/03");
    expect(maskDateText("11")).toBe("11");
    expect(maskDateText("110320269")).toBe("11/03/2026");
    expect(maskDateText("2026-11-03")).toBe("11/03/2026");
    expect(maskDateText("1/3/2026")).toBe("1/3/2026");
    expect(maskDateText("11/")).toBe("11/");
    expect(maskDateText("ab")).toBe("");
  });
});

describe("time text (12-hour)", () => {
  it("shows 24-hour time as AM/PM", () => {
    expect(hmToTimeText("00:05")).toBe("12:05 AM");
    expect(hmToTimeText("12:30")).toBe("12:30 PM");
    expect(hmToTimeText("21:30")).toBe("9:30 PM");
    expect(hmToTimeText("07:00")).toBe("7:00 AM");
    expect(hmToTimeText("")).toBe("");
    expect(hmToTimeText(undefined)).toBe("");
  });

  it("reads what people type", () => {
    const cases: [string, string][] = [
      ["9:30 PM", "21:30"],
      ["9:30p", "21:30"],
      ["930pm", "21:30"],
      ["9 pm", "21:00"],
      ["12 am", "00:00"],
      ["12:15 PM", "12:15"],
      ["21:30", "21:30"],
      ["7:05", "07:05"],
      ["0705", "07:05"],
      ["", ""],
    ];
    for (const [text, hm] of cases) expect(timeTextToHm(text), text).toBe(hm);
  });

  it("refuses an impossible or half-typed time", () => {
    for (const bad of ["13:00 PM", "9:60", "25:00", "0 pm", "9:3", "pm", "9:30 xm"]) expect(timeTextToHm(bad), bad).toBeNull();
  });
});
