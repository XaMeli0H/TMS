import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { cellText, coerceCell, matchOption, numberText, parseNumber, serialToIso, stateCode, toBool, toCents, toIsoDate, toMiles, zipText } from "./values";

describe("numbers, money and miles", () => {
  it("reads grouped and plain numbers, not sloppy ones", () => {
    expect(parseNumber("1,234.5")).toBe(1234.5);
    expect(parseNumber(" 42 ")).toBe(42);
    expect(parseNumber("-12")).toBe(-12);
    expect(parseNumber("$1,000")).toBe(1000);
    expect(parseNumber("(250.00)")).toBe(-250);
    expect(parseNumber("4,12")).toBeNull();
    expect(parseNumber("12a")).toBeNull();
    expect(parseNumber("")).toBeNull();
    expect(parseNumber(".")).toBeNull();
  });

  it("money becomes whole cents", () => {
    expect(toCents("$1,234.56")).toBe(123456);
    expect(toCents(12.345)).toBe(1235);
    expect(toCents("0.1")).toBe(10);
    expect(toCents("abc")).toBeNull();
    expect(toCents(null)).toBeNull();
  });

  it("miles are kept to the tenth, with or without the unit", () => {
    expect(toMiles("123,456.75 mi")).toBe(123456.8);
    expect(toMiles("412300 miles")).toBe(412300);
    expect(toMiles(98765.43)).toBe(98765.4);
    expect(toMiles("far")).toBeNull();
  });

  it("numbers print as plain digits", () => {
    expect(numberText(1031)).toBe("1031");
    expect(numberText(12345678901234)).toBe("12345678901234");
    expect(numberText(12.5)).toBe("12.5");
    expect(numberText(0.1 + 0.2)).toBe("0.3");
  });
});

describe("dates", () => {
  it("reads US, ISO, two-digit years, spreadsheet dates and serial numbers", () => {
    expect(toIsoDate("03/15/2027")).toBe("2027-03-15");
    expect(toIsoDate("3/5/2027")).toBe("2027-03-05");
    expect(toIsoDate("3-5-2027")).toBe("2027-03-05");
    expect(toIsoDate("2027-03-15")).toBe("2027-03-15");
    expect(toIsoDate("2027-03-15T00:00:00Z")).toBe("2027-03-15");
    expect(toIsoDate("3/15/27")).toBe("2027-03-15");
    expect(toIsoDate("3/15/45")).toBe("1945-03-15");
    expect(toIsoDate(new Date(Date.UTC(2027, 2, 15)))).toBe("2027-03-15");
    expect(toIsoDate(46461)).toBe("2027-03-15");
    expect(toIsoDate("46461")).toBe("2027-03-15");
  });

  it("refuses days that do not exist and other text", () => {
    expect(toIsoDate("02/30/2027")).toBeNull();
    expect(toIsoDate("13/01/2027")).toBeNull();
    expect(toIsoDate("next week")).toBeNull();
    expect(toIsoDate(true)).toBeNull();
    expect(serialToIso(0.5)).toBeNull();
  });
});

describe("choices, states, flags, ZIP codes", () => {
  it("matches an option by value or label, ignoring case and punctuation", () => {
    expect(matchOption("Operating lease", OWNERSHIP_OPTIONS)).toBe("operating_lease");
    expect(matchOption("operating_lease", OWNERSHIP_OPTIONS)).toBe("operating_lease");
    expect(matchOption("OWNER OPERATOR", OWNERSHIP_OPTIONS)).toBe("owner_operator");
    expect(matchOption("rented", OWNERSHIP_OPTIONS)).toBeNull();
  });

  it("reads states by code or name", () => {
    expect(stateCode(" il ")).toBe("IL");
    expect(stateCode("Illinois")).toBe("IL");
    expect(stateCode("new york")).toBe("NY");
    expect(stateCode("Ontario")).toBe("ONTARIO");
  });

  it("reads yes and no", () => {
    for (const y of ["Yes", "y", "TRUE", "1", "x", true, 1]) expect(toBool(y)).toBe(true);
    for (const n of ["No", "n", "false", "0", false, 0]) expect(toBool(n)).toBe(false);
    expect(toBool("maybe")).toBeNull();
  });

  it("gives ZIP codes their leading zeros back", () => {
    expect(zipText(2134)).toBe("02134");
    expect(zipText("2134")).toBe("02134");
    expect(zipText(606011234)).toBe("60601-1234");
    expect(zipText("21341234")).toBe("02134-1234");
    expect(zipText("60601-1234")).toBe("60601-1234");
    expect(zipText(" 60601 ")).toBe("60601");
  });
});

describe("coerceCell", () => {
  it("gives the form's strings, empty for an empty cell", () => {
    expect(coerceCell(null, "text")).toEqual({ value: "" });
    expect(coerceCell("   ", "date")).toEqual({ value: "" });
    expect(coerceCell(1031, "code")).toEqual({ value: "1031" });
    expect(coerceCell(" Volvo ", "text")).toEqual({ value: "Volvo" });
    expect(coerceCell("Owned", "enum", OWNERSHIP_OPTIONS)).toEqual({ value: "owned" });
    expect(coerceCell("rented", "enum", OWNERSHIP_OPTIONS)).toEqual({ value: "rented" });
    expect(coerceCell("Texas", "state")).toEqual({ value: "TX" });
    expect(coerceCell(2134, "zip")).toEqual({ value: "02134" });
    expect(coerceCell("2,019", "int")).toEqual({ value: "2019" });
    expect(coerceCell("41.8781", "decimal")).toEqual({ value: "41.8781" });
    expect(coerceCell("412,300.5 mi", "miles")).toEqual({ value: "412300.5" });
    expect(coerceCell("Yes", "bool")).toEqual({ value: "true" });
    expect(coerceCell("No", "bool")).toEqual({ value: "" });
    expect(coerceCell("dock 4; night,  hazmat", "tags")).toEqual({ value: "dock 4, night, hazmat" });
    expect(coerceCell(3125550100, "phone")).toEqual({ value: "3125550100" });
  });

  it("gives the forms' error codes for what cannot be read", () => {
    expect(coerceCell("soon", "date")).toEqual({ error: "invalid_date" });
    expect(coerceCell("lots", "miles")).toEqual({ error: "invalid_miles" });
    expect(coerceCell("maybe", "bool")).toEqual({ error: "invalid" });
    expect(coerceCell({ error: "#N/A" }, "text")).toEqual({ error: "invalid" });
    expect(coerceCell(new Date(Date.UTC(2020, 0, 1)), "vin")).toEqual({ error: "invalid" });
  });

  it("prints any cell for messages and editing", () => {
    expect(cellText(new Date(Date.UTC(2027, 2, 5)))).toBe("03/05/2027");
    expect(cellText(true)).toBe("Yes");
    expect(cellText({ error: "#REF!" })).toBe("#REF!");
    expect(cellText(null)).toBe("");
  });
});
