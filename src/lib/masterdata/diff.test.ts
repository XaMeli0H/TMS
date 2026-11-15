import { diffValues } from "./diff";

describe("diffValues", () => {
  it("lists only changed fields; empty string equals null", () => {
    expect(diffValues({ status: "active", vendor: null, year: 2022 }, { status: "needs_repair", vendor: "", year: 2022 })).toEqual({
      status: { from: "active", to: "needs_repair" },
    });
  });

  it("compares arrays by value and reports a field missing before as from null", () => {
    expect(diffValues({ tags: ["a"] }, { tags: ["a"] })).toEqual({});
    expect(diffValues({ tags: ["a"] }, { tags: ["a", "b"] })).toEqual({ tags: { from: ["a"], to: ["a", "b"] } });
    expect(diffValues({}, { notes: "x" })).toEqual({ notes: { from: null, to: "x" } });
  });
});
