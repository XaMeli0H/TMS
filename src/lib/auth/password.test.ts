import { changePasswordProblems, ENTER_CURRENT, MISMATCH, passwordProblem, SAME_PASSWORD } from "./password";

describe("changePasswordProblems", () => {
  const current = "old-password-1";
  const next = "new-password-2";
  it("passes a filled current password and a valid, matching, different new one", () => {
    expect(changePasswordProblems(current, next, next)).toBeNull();
  });
  it("asks for the current password before anything reaches the server", () => {
    expect(changePasswordProblems("", next, next)).toEqual({ current: ENTER_CURRENT });
  });
  it("puts a short or long new password on the new field, and a mismatch on the confirmation", () => {
    expect(changePasswordProblems(current, "short", "short")).toEqual({ password: "Use at least 10 characters." });
    expect(changePasswordProblems(current, "a".repeat(73), "a".repeat(73))).toEqual({ password: "This password is too long." });
    expect(changePasswordProblems(current, next, `${next}x`)).toEqual({ confirm: MISMATCH });
  });
  it("refuses the current password as the new one", () => {
    expect(changePasswordProblems(current, current, current)).toEqual({ password: SAME_PASSWORD });
  });
  it("reports every field at once", () => {
    expect(changePasswordProblems("", "short", "short")).toEqual({ current: ENTER_CURRENT, password: "Use at least 10 characters." });
  });
});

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
