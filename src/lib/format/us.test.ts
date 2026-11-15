import { formatUsPhone, isUsState, normalizeUsPhone } from "./us";

describe("US phones", () => {
  it("normalises to +1 and ten digits", () => {
    expect(normalizeUsPhone("+1 312.555.0143")).toBe("+13125550143");
    expect(normalizeUsPhone("(312) 555-0143")).toBe("+13125550143");
    expect(normalizeUsPhone("1-312-555-0143")).toBe("+13125550143");
    expect(formatUsPhone("+13125550143")).toBe("(312) 555-0143");
  });
  it("refuses short, foreign-looking or lettered numbers", () => {
    expect(normalizeUsPhone("555-0143")).toBeNull();
    expect(normalizeUsPhone("+44 20 7946 0958")).toBeNull();
    expect(normalizeUsPhone("312-555-0143 ext 2")).toBeNull();
    expect(normalizeUsPhone("(112) 555-0143")).toBeNull();
    expect(normalizeUsPhone("")).toBeNull();
  });
  it("formats only what it understands", () => {
    expect(formatUsPhone("12345")).toBe("12345");
  });
});

describe("isUsState", () => {
  it("exact upper-case codes", () => {
    expect(isUsState("IL")).toBe(true);
    expect(isUsState("DC")).toBe(true);
    expect(isUsState("il")).toBe(false);
  });
});
