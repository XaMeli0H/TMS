import { clampWidth, MAX_WIDTH, mergeVisibleOrder, MIN_WIDTH, moveKey } from "./layout";

describe("moveKey", () => {
  it("moves a key to the place of another", () => {
    expect(moveKey(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveKey(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
  });
  it("returns the same order for the same or unknown keys", () => {
    expect(moveKey(["a", "b"], "a", "a")).toEqual(["a", "b"]);
    expect(moveKey(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });
});

describe("clampWidth", () => {
  it("rounds and clamps to the prefs limits", () => {
    expect(clampWidth(5)).toBe(MIN_WIDTH);
    expect(clampWidth(99999)).toBe(MAX_WIDTH);
    expect(clampWidth(120.6)).toBe(121);
    expect(clampWidth(Number.NaN)).toBe(MIN_WIDTH);
  });
});

describe("mergeVisibleOrder", () => {
  it("puts the new visible sequence into the visible slots and leaves hidden keys where they were", () => {
    expect(mergeVisibleOrder(["a", "h", "b", "c"], ["c", "a", "b"])).toEqual(["c", "h", "a", "b"]);
  });
});
