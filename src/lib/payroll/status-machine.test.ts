import { approve, canMarkSent, canVoid, isEditable, markPaid, markSent, voidSettlement, type MachineSettlement } from "./status-machine";

const s = (x: Partial<MachineSettlement> = {}): MachineSettlement => ({ status: "draft", week_end: "2026-11-16", sent_at: null, paid_on: null, ...x });
const code = (r: { ok: boolean } & ({ code: string } | object)) => ("code" in r ? r.code : "ok");

describe("settlement states: draft → approved → paid, void from any but void", () => {
  it("approves a draft once its week has ended (the Monday is before today)", () => {
    expect(code(approve(s(), "2026-11-16"))).toBe("week_not_ended");
    expect(code(approve(s(), "2026-11-15"))).toBe("week_not_ended");
    expect(approve(s(), "2026-11-17")).toEqual({ ok: true, settlement: s({ status: "approved" }) });
    for (const status of ["approved", "paid", "void"] as const) expect(code(approve(s({ status }), "2026-12-01"))).toBe("not_draft");
  });

  it("marks an approved one paid: a day after the week and not after today, a listed method, a short reference", () => {
    const a = s({ status: "approved" });
    const today = "2026-11-20";
    expect(code(markPaid(s(), { paid_on: today, method: "ach" }, today))).toBe("not_approved");
    expect(code(markPaid(s({ status: "paid" }), { paid_on: today, method: "ach" }, today))).toBe("not_approved");
    expect(code(markPaid(a, { paid_on: null, method: "ach" }, today))).toBe("paid_date_invalid");
    expect(code(markPaid(a, { paid_on: "2026-11-21", method: "ach" }, today))).toBe("paid_date_invalid");
    expect(code(markPaid(a, { paid_on: "2026-11-16", method: "ach" }, today))).toBe("paid_date_invalid");
    expect(code(markPaid(a, { paid_on: "2026-11-17", method: "wire" }, today))).toBe("invalid_choice");
    expect(code(markPaid(a, { paid_on: "2026-11-17", method: null }, today))).toBe("invalid_choice");
    expect(code(markPaid(a, { paid_on: "2026-11-17", method: "check", reference: "x".repeat(101) }, today))).toBe("invalid_input");
    expect(markPaid(a, { paid_on: "2026-11-17", method: "check", reference: ` ${"x".repeat(100)} ` }, today)).toEqual({ ok: true, settlement: s({ status: "paid", paid_on: "2026-11-17" }) });
    // The day is checked before the method, as the database does.
    expect(code(markPaid(a, { paid_on: "2026-11-30", method: "wire" }, today))).toBe("paid_date_invalid");
  });

  it("marks the sheet sent once, after approval", () => {
    expect(code(markSent(s(), "2026-11-20T15:00:00Z"))).toBe("not_approved");
    expect(code(markSent(s({ status: "void" }), "2026-11-20T15:00:00Z"))).toBe("not_approved");
    expect(markSent(s({ status: "approved" }), "2026-11-20T15:00:00Z")).toEqual({ ok: true, settlement: s({ status: "approved", sent_at: "2026-11-20T15:00:00Z" }) });
    expect(code(markSent(s({ status: "paid", sent_at: "2026-11-20T15:00:00Z" }), "2026-11-21T15:00:00Z"))).toBe("already_sent");
    expect(canMarkSent({ status: "paid", sent_at: null })).toBe(true);
    expect(canMarkSent({ status: "draft", sent_at: null })).toBe(false);
  });

  it("voids any but a void one, with a note of at most 500 characters", () => {
    for (const status of ["draft", "approved", "paid"] as const) {
      expect(voidSettlement(s({ status }), "Wrong week")).toEqual({ ok: true, settlement: s({ status: "void" }) });
      expect(canVoid(status)).toBe(true);
    }
    expect(code(voidSettlement(s({ status: "void" }), "x"))).toBe("cannot_void");
    expect(code(voidSettlement(s(), "   "))).toBe("note_required");
    expect(code(voidSettlement(s(), null))).toBe("note_required");
    expect(code(voidSettlement(s(), "n".repeat(501)))).toBe("note_too_long");
    expect(code(voidSettlement(s(), "🚚".repeat(500)))).toBe("ok");
    expect(canVoid("void")).toBe(false);
  });

  it("only a draft's lines change", () => {
    expect(isEditable("draft")).toBe(true);
    for (const status of ["approved", "paid", "void"] as const) expect(isEditable(status)).toBe(false);
  });
});
