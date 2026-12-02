import { describe, expect, it } from "vitest";
import { formatPercent2, parsePercent2 } from "./percent";

describe("parsePercent2", () => {
  it.each([["0", 0], ["100", 100], ["12.35", 12.35], [" 3 ", 3], ["2.5%", 2.5], [".5", 0.5], ["100.00", 100]])("reads %s", (t, want) => expect(parsePercent2(t)).toBe(want));
  it.each(["-1", "100.01", "1.234", "", "abc", "1,5", "1e1", ".", "%"])("refuses %s", (t) => expect(parsePercent2(t)).toBeNull());
  it("prints without useless zeros", () => {
    expect(formatPercent2(3)).toBe("3%");
    expect(formatPercent2(12.35)).toBe("12.35%");
    expect(formatPercent2(2.5)).toBe("2.5%");
  });
});
