import { normalizeEmail, validateInvite } from "./invite";

describe("validateInvite", () => {
  it("contract value", () => {
    expect(validateInvite({ email: "not-an-email", fullName: "A" })).toMatchObject({ ok: false, field: "email" });
  });

  it("accepts an ordinary invite", () => {
    expect(validateInvite({ email: "dana.kowal@example.com", fullName: "Dana Kowal" })).toEqual({ ok: true });
    expect(validateInvite({ email: "  Dana@Example.com ", fullName: " Dana " })).toEqual({ ok: true });
  });

  it("rejects bad emails", () => {
    for (const email of ["", " ", "a@b", "@example.com", "a b@example.com", "a@exa mple.com", "a@@example.com", `${"x".repeat(250)}@example.com`]) {
      expect(validateInvite({ email, fullName: "A" }), email).toMatchObject({ ok: false, field: "email" });
    }
  });

  it("asks for a name of reasonable length", () => {
    expect(validateInvite({ email: "a@example.com", fullName: "" })).toEqual({ ok: false, field: "fullName", code: "name_required" });
    expect(validateInvite({ email: "a@example.com", fullName: "‏ \t" })).toEqual({ ok: false, field: "fullName", code: "name_required" });
    expect(validateInvite({ email: "a@example.com", fullName: "x".repeat(121) })).toEqual({ ok: false, field: "fullName", code: "name_too_long" });
  });

  it("checks the email before the name", () => {
    expect(validateInvite({ email: "nope", fullName: "" })).toMatchObject({ field: "email" });
  });
});

describe("normalizeEmail", () => {
  it("trims and lower-cases", () => {
    expect(normalizeEmail("  Dana@Example.COM ")).toBe("dana@example.com");
  });
});
