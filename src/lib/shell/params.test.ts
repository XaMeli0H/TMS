import { withParams } from "./params";

describe("withParams", () => {
  it("removes a key with null and adds one with a string", () => {
    expect(withParams("/loads", { tab: "active", id: "x" }, { id: null })).toBe("/loads?tab=active");
    expect(withParams("/loads", {}, { id: "42" })).toBe("/loads?id=42");
  });

  it("returns the bare path when nothing is left", () => {
    expect(withParams("/loads", { id: "x" }, { id: null })).toBe("/loads");
    expect(withParams("/loads", {}, {})).toBe("/loads");
  });

  it("replaces an existing key and keeps the others in order", () => {
    expect(withParams("/loads", { tab: "active", page: "2", id: "x" }, { page: "3" })).toBe("/loads?tab=active&page=3&id=x");
  });

  it("accepts URLSearchParams and does not change it", () => {
    const current = new URLSearchParams("tab=active&id=x");
    expect(withParams("/loads", current, { id: "y" })).toBe("/loads?tab=active&id=y");
    expect(current.toString()).toBe("tab=active&id=x");
  });

  it("keeps repeated values from a searchParams record and skips undefined", () => {
    expect(withParams("/loads", { "f.status": ["booked", "late"], q: undefined }, {})).toBe("/loads?f.status=booked&f.status=late");
    expect(withParams("/loads", { "f.status": ["booked", "late"] }, { "f.status": "late" })).toBe("/loads?f.status=late");
  });

  it("encodes values", () => {
    expect(withParams("/loads", {}, { q: "a b&c" })).toBe("/loads?q=a+b%26c");
  });
});
