import { describe, expect, it } from "vitest";
import { arrangeSections, CARD_KEYS, toggleKey } from "./sections";

const blocks = [{ key: "a" }, { key: "b" }, { key: "c" }];
const prefs = (order: string[], hidden: string[] = []) => ({ order, hidden, widths: {} });

describe("arrangeSections", () => {
  it("keeps the order with no prefs", () => {
    expect(arrangeSections(blocks, null).map((x) => x.block.key)).toEqual(["a", "b", "c"]);
    expect(arrangeSections(blocks, null).every((x) => !x.hidden)).toBe(true);
  });
  it("applies the saved order", () => {
    expect(arrangeSections(blocks, prefs(["c", "a", "b"])).map((x) => x.block.key)).toEqual(["c", "a", "b"]);
  });
  it("ignores an unknown key", () => {
    expect(arrangeSections(blocks, prefs(["zzz", "b"])).map((x) => x.block.key)).toEqual(["b", "a", "c"]);
  });
  it("appends a new block", () => {
    expect(arrangeSections([...blocks, { key: "d" }], prefs(["c", "b", "a"])).map((x) => x.block.key)).toEqual(["c", "b", "a", "d"]);
  });
  it("flags a hidden block, ignoring unknown hidden keys", () => {
    const r = arrangeSections(blocks, prefs([], ["b", "zzz"]));
    expect(r.map((x) => x.hidden)).toEqual([false, true, false]);
  });
});

describe("toggleKey and CARD_KEYS", () => {
  it("adds and removes a key", () => {
    expect(toggleKey(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleKey(["a", "b"], "a")).toEqual(["b"]);
  });
  it("names the three cards", () => {
    expect(CARD_KEYS).toEqual({ truck: "card-truck", trailer: "card-trailer", driver: "card-driver" });
  });
});
