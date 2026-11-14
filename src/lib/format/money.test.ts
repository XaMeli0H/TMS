import { formatCents, parseDollarsToCents } from "./money";

describe("formatCents", () => {
  it("contract values", () => {
    expect(formatCents(650000)).toBe("$6,500.00");
    expect(formatCents(650000, { cents: false })).toBe("$6,500");
  });

  it("small, zero and negative amounts", () => {
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(-12345)).toBe("-$123.45");
  });

  it("without cents rounds to whole dollars", () => {
    expect(formatCents(650050, { cents: false })).toBe("$6,501");
    expect(formatCents(650049, { cents: false })).toBe("$6,500");
  });

  it("halves round away from zero, symmetrically", () => {
    expect(formatCents(-650050, { cents: false })).toBe("-$6,501");
    expect(formatCents(-650049, { cents: false })).toBe("-$6,500");
    expect(formatCents(-40, { cents: false })).toBe("$0");
  });
});

describe("parseDollarsToCents", () => {
  it("grouped thousands start with 1–9 (fix round 1, ruling 2)", () => {
    for (const x of ["0,500", "01,250", "$0,500", "00,125.50"]) expect(parseDollarsToCents(x), x).toBeNull();
    expect(parseDollarsToCents("1,000,000")).toBe(100000000);
    expect(parseDollarsToCents("0.50")).toBe(50);
    expect(parseDollarsToCents("0500")).toBe(50000);
  });

  it("refuses a misplaced comma and reads grouped thousands (polish A, item 7: already strict, pinned)", () => {
    for (const x of ["4,12", "1,2,3", ",5", "1,25", "1 250", "1,2500"]) expect(parseDollarsToCents(x), x).toBeNull();
    expect(parseDollarsToCents("1,250")).toBe(125000);
    expect(parseDollarsToCents("12,500.5")).toBe(1250050);
    expect(parseDollarsToCents("1,250.00")).toBe(125000);
  });

  it("contract values", () => {
    expect(parseDollarsToCents("6,500.5")).toBe(650050);
    expect(parseDollarsToCents("-5")).toBeNull();
    expect(parseDollarsToCents("abc")).toBeNull();
  });

  it("accepts a dollar sign, spaces and whole or two-decimal amounts", () => {
    expect(parseDollarsToCents(" $1,234.56 ")).toBe(123456);
    expect(parseDollarsToCents("2400")).toBe(240000);
    expect(parseDollarsToCents("0.07")).toBe(7);
    expect(parseDollarsToCents(".5")).toBe(50);
    expect(parseDollarsToCents("12.")).toBe(1200);
    expect(parseDollarsToCents("0")).toBe(0);
  });

  it("is exact where float arithmetic is not", () => {
    expect(parseDollarsToCents("1.15")).toBe(115);
    expect(parseDollarsToCents("4.35")).toBe(435);
  });

  it("rejects malformed input", () => {
    for (const bad of ["", " ", "$", "1.234", "6,50.5", "1,2345", "1e3", "12abc", "--5", "$-5", "(5)", "Infinity", "NaN", "1 000"]) {
      expect(parseDollarsToCents(bad)).toBeNull();
    }
  });

  it("rejects amounts beyond safe integer cents", () => {
    expect(parseDollarsToCents("999999999999999999")).toBeNull();
  });
});
