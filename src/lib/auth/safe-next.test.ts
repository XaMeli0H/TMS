import { safeNextPath } from "./safe-next";

describe("safeNextPath (Review Focus 3)", () => {
  it("contract values: rejects everything that could leave the site", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "", null, 42]) {
      expect(safeNextPath(bad, "/home")).toBe("/home");
    }
  });

  it("contract value: keeps a same-site path with its query", () => {
    expect(safeNextPath("/loads?tab=active", "/home")).toBe("/loads?tab=active");
  });

  it("rejects paths that only become protocol-relative after normalisation", () => {
    for (const bad of ["/.//evil.com", "/a/..//evil.com", "/%2e//evil.com", "/\t/evil.com", "/\n/evil.com", "\\\\evil.com"]) {
      expect(safeNextPath(bad, "/home")).toBe("/home");
    }
  });

  it("refuses input longer than 2,000 characters", () => {
    expect(safeNextPath("/" + "a".repeat(1999), "/home")).toBe("/" + "a".repeat(1999));
    expect(safeNextPath("/" + "a".repeat(2000), "/home")).toBe("/home");
  });

  it("defaults the fallback to /", () => {
    expect(safeNextPath(undefined)).toBe("/");
  });

  it("keeps the hash", () => {
    expect(safeNextPath("/loads#row-3", "/home")).toBe("/loads#row-3");
  });
});
