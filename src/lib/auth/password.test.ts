import { passwordProblem } from "./password";

describe("passwordProblem", () => {
  it("accepts 10 to 72 bytes that match", () => {
    expect(passwordProblem("a".repeat(10), "a".repeat(10))).toBeNull();
    expect(passwordProblem("a".repeat(72), "a".repeat(72))).toBeNull();
  });
  it("asks for at least 10 characters", () => {
    expect(passwordProblem("a".repeat(9), "a".repeat(9))).toBe("Use at least 10 characters.");
  });
  it("caps the length at 72 bytes, counting multi-byte characters by their bytes", () => {
    expect(passwordProblem("a".repeat(73), "a".repeat(73))).toBe("This password is too long.");
    const cyr = "ж".repeat(36); // 72 bytes in UTF-8
    expect(passwordProblem(cyr, cyr)).toBeNull();
    const over = "ж".repeat(37); // 37 characters, 74 bytes
    expect(passwordProblem(over, over)).toBe("This password is too long.");
    const emoji = "🚚".repeat(19); // 19 characters (38 UTF-16 units), 76 bytes
    expect(passwordProblem(emoji, emoji)).toBe("This password is too long.");
  });
  it("requires the two entries to match", () => {
    expect(passwordProblem("a".repeat(12), "a".repeat(11) + "b")).toBe("The passwords do not match.");
  });
});
