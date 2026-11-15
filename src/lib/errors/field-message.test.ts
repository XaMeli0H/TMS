import { errorMessage } from "./messages";
import { fieldErrorMessage } from "./field-message";

describe("fieldErrorMessage (fix wave E-6)", () => {
  const weight = { kind: "int", min: 0, max: 100000 } as const;
  const miles = { kind: "decimal", min: 0, max: 10000, scale: 1 } as const;

  it("says a number is expected for a number field that got something else", () => {
    expect(fieldErrorMessage("invalid", weight)).toBe("Enter a number.");
    expect(fieldErrorMessage("invalid", miles)).toBe("Enter a number.");
  });

  it("names the bounds, with thousands separators, for a value outside them", () => {
    expect(fieldErrorMessage("out_of_range", weight)).toBe("Enter a value from 0 to 100,000.");
    expect(fieldErrorMessage("out_of_range", miles)).toBe("Enter a value from 0 to 10,000.");
    expect(fieldErrorMessage("out_of_range", { kind: "decimal", min: 0, max: 9_999_999, scale: 1 })).toBe("Enter a value from 0 to 9,999,999.");
    expect(fieldErrorMessage("out_of_range", { kind: "int", min: 50, max: 5000 })).toBe("Enter a value from 50 to 5,000.");
  });

  it("shows decimals only when a bound has them", () => {
    expect(fieldErrorMessage("out_of_range", { kind: "decimal", min: 0.5, max: 99.25, scale: 2 })).toBe("Enter a value from 0.5 to 99.25.");
    expect(fieldErrorMessage("out_of_range", { kind: "decimal", min: -90, max: 90, scale: 6 })).toBe("Enter a value from -90 to 90.");
  });

  it("writes a range of years without a separator", () => {
    expect(fieldErrorMessage("out_of_range", { kind: "int", min: 1980, max: 2027 })).toBe("Enter a value from 1980 to 2027.");
  });

  it("keeps the code's own sentence for other codes, other kinds and no rule", () => {
    expect(fieldErrorMessage("required", weight)).toBe(errorMessage("required"));
    expect(fieldErrorMessage("invalid", { kind: "uuid" })).toBe(errorMessage("invalid"));
    expect(fieldErrorMessage("out_of_range")).toBe(errorMessage("out_of_range"));
    expect(fieldErrorMessage("invalid", undefined)).toBe(errorMessage("invalid"));
  });
});
