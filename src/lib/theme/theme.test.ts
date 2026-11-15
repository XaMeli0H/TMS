import { htmlThemeAttr, parseThemeChoice } from "./theme";

describe("theme choice", () => {
  it("accepts the three known values and falls back to system", () => {
    expect(parseThemeChoice("dark")).toBe("dark");
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("system")).toBe("system");
    expect(parseThemeChoice("neon")).toBe("system");
    expect(parseThemeChoice(undefined)).toBe("system");
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice(1)).toBe("system");
  });
  it("sets no attribute for system", () => {
    expect(htmlThemeAttr("system")).toBeUndefined();
    expect(htmlThemeAttr("light")).toBe("light");
    expect(htmlThemeAttr("dark")).toBe("dark");
  });
});
