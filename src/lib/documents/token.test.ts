import { createHash } from "node:crypto";
import { TOKEN_BYTES, generateUploadToken, hashUploadToken, hashesEqual, isWellFormedToken, isWellFormedTokenHash } from "./token";

describe("upload link token", () => {
  it("is 32 random bytes in base64url: 43 characters, no padding", () => {
    expect(TOKEN_BYTES).toBe(32);
    const t = generateUploadToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isWellFormedToken(t)).toBe(true);
    expect(Buffer.from(t, "base64url")).toHaveLength(32);
  });

  it("encodes the given random bytes exactly", () => {
    const fixed = (n: number) => Buffer.alloc(n, 0xfb);
    expect(generateUploadToken(fixed)).toBe(Buffer.alloc(32, 0xfb).toString("base64url"));
    expect(generateUploadToken(fixed)).toMatch(/^[-_A-Za-z0-9]+$/);
  });

  it("differs on every call", () => {
    const seen = new Set(Array.from({ length: 50 }, () => generateUploadToken()));
    expect(seen.size).toBe(50);
  });

  it("refuses malformed tokens before any lookup", () => {
    for (const bad of ["", "short", `${"a".repeat(42)}=`, `${"a".repeat(42)}+`, "a".repeat(44), `${"a".repeat(42)}/`, " ".repeat(43)]) {
      expect(isWellFormedToken(bad)).toBe(false);
    }
    expect(isWellFormedToken(undefined)).toBe(false);
  });
});

describe("hashUploadToken", () => {
  it("is the lowercase hex SHA-256 of the token's text, as the database stores it", () => {
    const t = "Zm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
    const want = createHash("sha256").update(t, "utf8").digest("hex");
    expect(hashUploadToken(t)).toBe(want);
    expect(hashUploadToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(isWellFormedTokenHash(hashUploadToken(t))).toBe(true);
  });

  it("is a known vector", () => {
    expect(hashUploadToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("recognises only the stored hash shape", () => {
    expect(isWellFormedTokenHash("A".repeat(64))).toBe(false);
    expect(isWellFormedTokenHash("a".repeat(63))).toBe(false);
    expect(isWellFormedTokenHash("g".repeat(64))).toBe(false);
  });
});

describe("hashesEqual (constant time)", () => {
  const h = hashUploadToken("abc");
  it("is true for the same hash only", () => {
    expect(hashesEqual(h, `${h}`)).toBe(true);
    expect(hashesEqual(h, hashUploadToken("abd"))).toBe(false);
  });
  it("is false, without throwing, for different lengths or empty input", () => {
    expect(hashesEqual(h, h.slice(1))).toBe(false);
    expect(hashesEqual("", "")).toBe(false);
    expect(hashesEqual(h, "")).toBe(false);
  });
});
